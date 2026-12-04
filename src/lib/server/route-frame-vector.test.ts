import { PbfWriter } from 'pbf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const params = { z: '10', x: '815', y: '423' };
let api: typeof import('./route-frame-vector');

function vectorBytes(padding = 0, geometry = [9, 0, 0, 10, 2, 2]): Uint8Array<ArrayBuffer> {
    const writer = new PbfWriter();
    writer.writeMessage(3, (_unused, layer) => {
        layer.writeStringField(1, 'transportation');
        layer.writeVarintField(15, 2);
        layer.writeVarintField(5, 4096);
        layer.writeMessage(2, (_nothing, feature) => {
            feature.writeVarintField(3, 2);
            feature.writePackedVarint(4, geometry);
        }, null);
    }, null);
    if (padding) writer.writeBytesField(16, new Uint8Array(padding));
    return new Uint8Array(writer.finish());
}

function tileResponse(bytes = vectorBytes(), headers: HeadersInit = { 'content-type': 'application/vnd.mapbox-vector-tile' }): Response {
    return new Response(bytes.slice().buffer, { headers });
}

function fetcher(response = tileResponse()) {
    return vi.fn<typeof fetch>().mockResolvedValue(response);
}

async function expectFailure(response: Response, status: number, code: string): Promise<void> {
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code, message: code });
}

beforeEach(async () => {
    vi.resetModules();
    api = await import('./route-frame-vector');
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('same-origin poster vector map proxy', () => {
    it.each([
        {}, { z: '15', x: '0', y: '0' }, { z: '0', x: '1', y: '0' },
        { z: '-1', x: '0', y: '0' }, { z: '10', x: '0815', y: '0' },
        { z: '10', x: '1024', y: '0' }, { z: '10', x: '0', y: '1024' },
        { z: '10', x: '../planet', y: '0' }, { z: '10', x: 'https://evil.test', y: '0' },
        { z: '1e1', x: '0', y: '0' }, { z: '10', x: '0', y: '0?key=secret' },
    ])('rejects invalid tile coordinates without an upstream request: %j', async invalid => {
        const fetch = fetcher();
        await expectFailure(await api.serveRouteFrameVector({ params: invalid, fetch }), 400, 'invalid_vector_coordinates');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('requests only the fixed latest OpenFreeMap tiles with no forwarded credentials', async () => {
        const bytes = vectorBytes();
        const fetch = fetcher(tileResponse(bytes, {
            'content-type': 'application/vnd.mapbox-vector-tile; charset=binary',
            'set-cookie': 'upstream-session=secret',
            authorization: 'private-upstream-secret',
        }));
        const response = await api.serveRouteFrameVector({ params, fetch });
        expect(response.status).toBe(200);
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
        expect(fetch).toHaveBeenCalledOnce();
        const [url, init] = fetch.mock.calls[0];
        expect(String(url)).toBe('https://tiles.openfreemap.org/planet/latest/10/815/423.pbf');
        expect(init?.credentials).toBe('omit');
        expect(init?.redirect).toBe('error');
        const headers = new Headers(init?.headers);
        expect(headers.has('authorization')).toBe(false);
        expect(headers.has('cookie')).toBe(false);
        expect(response.headers.has('set-cookie')).toBe(false);
        expect(response.headers.has('authorization')).toBe(false);
        expect(response.headers.get('content-type')).toBe('application/vnd.mapbox-vector-tile');
        expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it.each(['application/x-protobuf', 'application/protobuf', 'APPLICATION/VND.MAPBOX-VECTOR-TILE'])('accepts valid vector bytes labeled %s', async type => {
        const response = await api.serveRouteFrameVector({ params, fetch: fetcher(tileResponse(vectorBytes(), { 'content-type': type })) });
        expect(response.status).toBe(200);
    });

    it.each(['text/html', 'application/json', 'image/png', 'application/octet-stream', ''])('rejects non-vector MIME type %s', async type => {
        const response = await api.serveRouteFrameVector({ params, fetch: fetcher(tileResponse(vectorBytes(), { 'content-type': type })) });
        await expectFailure(response, 502, 'vector_upstream_invalid');
    });

    it.each([
        new Uint8Array(), new TextEncoder().encode('<html>upstream error</html>'),
        new Uint8Array([26, 127, 0]), // Layer extends past its message boundary.
        new Uint8Array([26, 2, 10, 127]), // Truncated nested layer string.
        new Uint8Array([26, 8, 10, 1, 97, 120, 2, 18, 1, 128]), // Incomplete feature varint.
        vectorBytes(0, [9, 0, 0, 14]), // Unknown geometry operation.
        vectorBytes(0, [9, 0, 0, 0xffffffff]), // Excessive command repeat count.
    ])('rejects invalid protobuf despite a successful upstream vector MIME type', async bytes => {
        const fetch = vi.fn<typeof globalThis.fetch>()
            .mockResolvedValueOnce(tileResponse(bytes))
            .mockResolvedValueOnce(tileResponse());
        await expectFailure(await api.serveRouteFrameVector({ params, fetch }), 502, 'vector_upstream_invalid');
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2); // Invalid bodies never enter the cache.
    });

    it.each([301, 401, 403, 404, 500, 503])('sanitizes upstream HTTP %s and does not cache errors', async status => {
        const fetch = vi.fn<typeof globalThis.fetch>()
            .mockResolvedValueOnce(new Response('private upstream details', { status, headers: { 'content-type': 'application/vnd.mapbox-vector-tile' } }))
            .mockResolvedValueOnce(tileResponse());
        await expectFailure(await api.serveRouteFrameVector({ params, fetch }), 502, 'vector_upstream_invalid');
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
    });

    it('preserves a bounded rate-limit response with no provider details', async () => {
        await expectFailure(await api.serveRouteFrameVector({ params, fetch: fetcher(new Response('secret', { status: 429 })) }), 429, 'vector_upstream_rate_limited');
    });

    it.each(['-1', '0', 'NaN', '1.5', '999999999'])('rejects invalid or excessive declared length %s before reading', async length => {
        const response = await api.serveRouteFrameVector({ params, fetch: fetcher(tileResponse(vectorBytes(), {
            'content-type': 'application/vnd.mapbox-vector-tile', 'content-length': length,
        })) });
        await expectFailure(response, 502, 'vector_upstream_invalid');
    });

    it('bounds the actual streaming body independently of content-length', async () => {
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new Uint8Array(api.ROUTE_FRAME_VECTOR_MAX_BYTES));
                controller.enqueue(new Uint8Array(1));
                controller.close();
            },
        });
        const response = await api.serveRouteFrameVector({ params, fetch: fetcher(new Response(body, { headers: { 'content-type': 'application/x-protobuf', 'content-length': '1' } })) });
        await expectFailure(response, 502, 'vector_upstream_invalid');
    });

    it('shares simultaneous requests while cancelling only the requesting consumer', async () => {
        let release!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(resolve => { release = resolve; }));
        const firstController = new AbortController();
        const first = api.serveRouteFrameVector({ params, fetch, signal: firstController.signal });
        const second = api.serveRouteFrameVector({ params, fetch });
        expect(fetch).toHaveBeenCalledOnce();
        firstController.abort();
        await expectFailure(await first, 499, 'vector_request_cancelled');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
        release(tileResponse());
        expect((await second).status).toBe(200);
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('does not start a request when its consumer was already cancelled', async () => {
        const controller = new AbortController();
        controller.abort();
        const fetch = fetcher();
        await expectFailure(await api.serveRouteFrameVector({ params, fetch, signal: controller.signal }), 499, 'vector_request_cancelled');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['headers', 'body'])('times out stalled %s even when upstream ignores abort and permits a retry', async stage => {
        vi.useFakeTimers();
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce(() => stage === 'headers'
            ? new Promise(() => {})
            : Promise.resolve(new Response(new ReadableStream(), { headers: { 'content-type': 'application/x-protobuf' } })))
            .mockResolvedValueOnce(tileResponse());
        const pending = api.serveRouteFrameVector({ params, fetch });
        await vi.advanceTimersByTimeAsync(api.ROUTE_FRAME_VECTOR_TIMEOUT_MS);
        await expectFailure(await pending, 504, 'vector_upstream_timeout');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
    });

    it('expires cached tiles so latest map updates become visible', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => tileResponse());
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(api.ROUTE_FRAME_VECTOR_CACHE_TTL_MS);
        expect((await api.serveRouteFrameVector({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('evicts cached bytes under many large tiles', async () => {
        const bytes = vectorBytes(api.ROUTE_FRAME_VECTOR_MAX_BYTES - 256);
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => tileResponse(bytes));
        const count = Math.ceil(api.ROUTE_FRAME_VECTOR_CACHE_BYTES / bytes.byteLength) + 1;
        for (let x = 0; x < count; x++) {
            expect((await api.serveRouteFrameVector({ params: { z: '10', x: String(x), y: '0' }, fetch })).status).toBe(200);
        }
        await api.serveRouteFrameVector({ params: { z: '10', x: '0', y: '0' }, fetch });
        expect(fetch).toHaveBeenCalledTimes(count + 1);
    });

    it('caps distinct in-flight downloads but still lets consumers share an existing one', async () => {
        const releases: Array<(response: Response) => void> = [];
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(resolve => { releases.push(resolve); }));
        const pending = Array.from({ length: api.ROUTE_FRAME_VECTOR_MAX_INFLIGHT }, (_unused, x) =>
            api.serveRouteFrameVector({ params: { z: '10', x: String(x), y: '0' }, fetch }));
        const shared = api.serveRouteFrameVector({ params: { z: '10', x: '0', y: '0' }, fetch });
        await expectFailure(await api.serveRouteFrameVector({ params: { z: '10', x: '100', y: '0' }, fetch }), 503, 'vector_upstream_busy');
        expect(fetch).toHaveBeenCalledTimes(api.ROUTE_FRAME_VECTOR_MAX_INFLIGHT);
        releases.forEach(release => release(tileResponse()));
        const responses = await Promise.all([...pending, shared]);
        expect(responses.every(response => response.status === 200)).toBe(true);
    });

    it('returns bodyless HEAD success and failure with the same validation', async () => {
        const head = await api.serveRouteFrameVector({ params, fetch: fetcher(), head: true });
        expect(head.status).toBe(200);
        expect(head.headers.get('content-length')).toBe(String(vectorBytes().length));
        expect(await head.text()).toBe('');
        const invalid = await api.serveRouteFrameVector({ params: {}, fetch: fetcher(), head: true });
        expect(invalid.status).toBe(400);
        expect(await invalid.text()).toBe('');
    });
});
