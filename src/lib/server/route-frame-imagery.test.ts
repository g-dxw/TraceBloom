import { subtle } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTE_FRAME_IMAGERY_COVERAGE_PLACEHOLDER_SHA256, ROUTE_FRAME_IMAGERY_MAX_BYTES, ROUTE_FRAME_IMAGERY_TIMEOUT_MS, serveRouteFrameImagery, serveRouteFrameImagerySources } from './route-frame-imagery';
import { FRAME_IMAGERY_PROVIDERS } from '$lib/route-frame/imagery-providers';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const params = { z: '10', x: '815', y: '423' };

function coverageCandidate() {
    const bytes = new Uint8Array(4769);
    bytes.set(png);
    return bytes;
}

function tileResponse(bytes: Uint8Array = png, headers: HeadersInit = { 'content-type': 'image/png' }) {
    return new Response(new Uint8Array(bytes).buffer, { headers });
}

function fetcher(response = tileResponse()) {
    return vi.fn<typeof fetch>().mockResolvedValue(response);
}

async function expectFailure(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code, message: code });
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('standalone route-frame imagery proxy', () => {
    it('exposes only configured source metadata and never credentials', async () => {
        const response = serveRouteFrameImagerySources({ privateKey: 'private-key', publicKey: 'public-key', arcgisKey: 'arcgis-secret' });
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        const payload = await response.json();
        expect(payload).toEqual({ providers: [FRAME_IMAGERY_PROVIDERS.tianditu, FRAME_IMAGERY_PROVIDERS.esri, FRAME_IMAGERY_PROVIDERS.eox] });
        expect(JSON.stringify(payload)).not.toMatch(/private-key|public-key|arcgis-secret|token=/);
    });

    it('always makes the keyless global source available and ignores blank credentials', async () => {
        const response = serveRouteFrameImagerySources({ privateKey: ' ', publicKey: '', arcgisKey: ' ' });
        expect(await response.json()).toEqual({ providers: [FRAME_IMAGERY_PROVIDERS.eox] });
        const head = serveRouteFrameImagerySources({}, true);
        expect(head.status).toBe(200);
        expect(await head.text()).toBe('');
    });

    it('fetches the fixed 2016 CC BY EOX mosaic without a key', async () => {
        const fetch = fetcher();
        const response = await serveRouteFrameImagery({ params, provider: 'eox', fetch, privateKey: 'unused-tianditu-secret', arcgisKey: 'unused-arcgis-secret' });
        expect(response.status).toBe(200);
        const [input, options] = fetch.mock.calls[0];
        expect(String(input)).toBe('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/10/423/815.jpg');
        expect(options?.redirect).toBe('error');
        expect(options?.credentials).toBe('omit');
        expect(new Headers(options?.headers).has('authorization')).toBe(false);
        expect(response.headers.get('x-imagery-provider')).toBe('eox');
        expect(decodeURIComponent(response.headers.get('x-imagery-attribution')!)).toBe(FRAME_IMAGERY_PROVIDERS.eox.attribution);
    });

    it('uses the formal authenticated Esri imagery endpoint with correctly ordered tile coordinates', async () => {
        const fetch = fetcher();
        const response = await serveRouteFrameImagery({ params, provider: 'esri', arcgisKey: ' arcgis-secret ', privateKey: 'unused-tianditu-secret', fetch });
        expect(response.status).toBe(200);
        const url = new URL(String(fetch.mock.calls[0][0]));
        expect(url.origin).toBe('https://ibasemaps-api.arcgis.com');
        expect(url.pathname).toBe('/arcgis/rest/services/World_Imagery/MapServer/tile/10/423/815');
        expect(Object.fromEntries(url.searchParams)).toEqual({ token: 'arcgis-secret' });
        expect(response.headers.get('x-imagery-provider')).toBe('esri');
        expect(decodeURIComponent(response.headers.get('x-imagery-attribution')!)).toBe(FRAME_IMAGERY_PROVIDERS.esri.attribution);
        expect(Array.from(response.headers.values()).join(' ')).not.toContain('arcgis-secret');
    });

    it('does not substitute a Tianditu key for missing Esri credentials', async () => {
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params, provider: 'esri', privateKey: 'private-key', fetch }), 503, 'imagery_not_configured');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['', 'google', 'https://example.com/tile', '__proto__'])('rejects unrecognized source %s before any fetch', async provider => {
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params, provider, fetch }), 400, 'invalid_imagery_provider');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('rejects EOX requests beyond its native detail ceiling', async () => {
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params: { z: '15', x: '815', y: '423' }, provider: 'eox', fetch }), 422, 'imagery_outside_coverage');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['eox', 'esri'])('sanitizes and validates %s responses through the same raster protections', async provider => {
        const response = await serveRouteFrameImagery({ params, provider, arcgisKey: 'secret', fetch: fetcher(new Response('private upstream error secret', { headers: { 'content-type': 'image/jpeg', 'set-cookie': 'private=value' } })) });
        expect(response.headers.has('set-cookie')).toBe(false);
        await expectFailure(response, 502, 'imagery_upstream_invalid');
    });

    it('does not apply the Tianditu placeholder fingerprint to other providers', async () => {
        const digest = vi.spyOn(subtle, 'digest');
        const response = await serveRouteFrameImagery({ params, provider: 'eox', fetch: fetcher(tileResponse(coverageCandidate())) });
        expect(response.status).toBe(200);
        expect(digest).not.toHaveBeenCalled();
    });

    it('fails predictably without a configured key or account lookups', async () => {
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params, fetch, privateKey: ' ', publicKey: '' }), 503, 'imagery_not_configured');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('rejects invalid coordinates before contacting the source', async () => {
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params: { z: '18', x: '262144', y: '0' }, fetch, privateKey: 'private-key' }), 400, 'invalid_imagery_coordinates');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('uses only the fixed imagery layer, prefers the private key, and returns safe image headers', async () => {
        const fetch = fetcher();
        const response = await serveRouteFrameImagery({ params, fetch, privateKey: ' private-key ', publicKey: 'public-key' });
        expect(response.status).toBe(200);
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('content-length')).toBe(String(png.length));
        expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(fetch).toHaveBeenCalledOnce();
        const [input, options] = fetch.mock.calls[0];
        const url = new URL(String(input));
        expect(url.origin).toBe('https://t0.tianditu.gov.cn');
        expect(url.pathname).toBe('/img_w/wmts');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            SERVICE: 'WMTS', REQUEST: 'GetTile', VERSION: '1.0.0', LAYER: 'img', STYLE: 'default',
            TILEMATRIXSET: 'w', FORMAT: 'tiles', TILEMATRIX: '10', TILEROW: '423', TILECOL: '815', tk: 'private-key',
        });
        expect(options?.redirect).toBe('error');
        expect(options?.credentials).toBe('omit');
        expect(new Headers(options?.headers).get('User-Agent')).toBe('TraceBloom');
        expect(new Headers(options?.headers).has('authorization')).toBe(false);
        expect(new Headers(options?.headers).has('cookie')).toBe(false);
        expect(Array.from(response.headers.values()).join(' ')).not.toContain('private-key');
    });

    it('supports the existing public environment key when no private key exists', async () => {
        const fetch = fetcher();
        const response = await serveRouteFrameImagery({ params, fetch, privateKey: ' ', publicKey: ' public-key ' });
        expect(response.status).toBe(200);
        expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('tk')).toBe('public-key');
    });

    it.each([
        ['image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0])],
        ['image/jpg', new Uint8Array([0xff, 0xd8, 0xff, 0])],
        ['IMAGE/PNG; charset=binary', png],
        ['image/webp', new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80])],
    ])('accepts a bounded %s raster response', async (contentType, bytes) => {
        const response = await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(bytes, { 'content-type': contentType })) });
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe(contentType.startsWith('image/jp') ? 'image/jpeg' : contentType.split(';')[0].toLowerCase());
    });

    it.each([400, 401, 403, 404, 429, 500, 503])('sanitizes upstream HTTP %s without caching or forwarding its body', async status => {
        const fetch = fetcher(new Response('secret source details and private-key', { status, headers: { 'content-type': 'image/png', 'set-cookie': 'provider-secret' } }));
        const response = await serveRouteFrameImagery({ params, privateKey: 'private-key', fetch });
        expect(response.headers.has('set-cookie')).toBe(false);
        await expectFailure(response, 502, 'imagery_upstream_invalid');
    });

    it.each(['text/html', 'application/json', 'image/svg+xml', 'application/octet-stream', ''])('rejects an unsafe or absent content type %s', async contentType => {
        const headers: HeadersInit = contentType ? { 'content-type': contentType } : {};
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(png, headers)) }), 502, 'imagery_upstream_invalid');
    });

    it('rejects an error body disguised as an image', async () => {
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(new Response('Invalid token private-key', { headers: { 'content-type': 'image/png' } })) }), 502, 'imagery_upstream_invalid');
    });

    it('recognizes the exact coverage fingerprint before rejecting the provider\'s mislabeled PNG', async () => {
        const knownDigest = Uint8Array.from(ROUTE_FRAME_IMAGERY_COVERAGE_PLACEHOLDER_SHA256.match(/../g)!, byte => Number.parseInt(byte, 16));
        const digest = vi.spyOn(subtle, 'digest').mockResolvedValueOnce(knownDigest.buffer);
        const candidate = coverageCandidate();
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(candidate, { 'content-type': 'image/jpg' })) }), 422, 'imagery_outside_coverage');
        expect(digest).toHaveBeenCalledWith('SHA-256', candidate);
    });

    it('keeps an equally sized ordinary raster available when its exact fingerprint differs', async () => {
        const ordinaryRaster = coverageCandidate();
        const digest = vi.spyOn(subtle, 'digest').mockResolvedValueOnce(new Uint8Array(32).buffer);
        const response = await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(ordinaryRaster)) });
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(ordinaryRaster);
        expect(digest).toHaveBeenCalledOnce();
    });

    it('still rejects a same-size mislabeled image when its fingerprint is unknown', async () => {
        vi.spyOn(subtle, 'digest').mockResolvedValueOnce(new Uint8Array(32).buffer);
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(coverageCandidate(), { 'content-type': 'image/jpeg' })) }), 502, 'imagery_upstream_invalid');
    });

    it('omits the body on a HEAD response outside coverage', async () => {
        const knownDigest = Uint8Array.from(ROUTE_FRAME_IMAGERY_COVERAGE_PLACEHOLDER_SHA256.match(/../g)!, byte => Number.parseInt(byte, 16));
        vi.spyOn(subtle, 'digest').mockResolvedValueOnce(knownDigest.buffer);
        const response = await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(tileResponse(coverageCandidate())), head: true });
        expect(response.status).toBe(422);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.text()).toBe('');
    });

    it('rejects a declared oversized response and cancels its body', async () => {
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({ cancel });
        const fetch = fetcher(new Response(body, { headers: { 'content-type': 'image/png', 'content-length': String(ROUTE_FRAME_IMAGERY_MAX_BYTES + 1) } }));
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch }), 502, 'imagery_upstream_invalid');
        expect(cancel).toHaveBeenCalledOnce();
    });

    it('enforces the byte limit even if content-length is missing or false', async () => {
        const cancel = vi.fn();
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(png);
                controller.enqueue(new Uint8Array(ROUTE_FRAME_IMAGERY_MAX_BYTES));
            },
            cancel,
        });
        const fetch = fetcher(new Response(body, { headers: { 'content-type': 'image/png', 'content-length': '1' } }));
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch }), 502, 'imagery_upstream_invalid');
        expect(cancel).toHaveBeenCalledOnce();
    });

    it('sanitizes transport errors that contain upstream credentials', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error('request to https://source?tk=private-key failed'));
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'private-key', fetch }), 502, 'imagery_upstream_unavailable');
    });

    it('times out an upstream that never responds, even if it ignores abort', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(() => {}));
        const pending = serveRouteFrameImagery({ params, privateKey: 'key', fetch });
        await vi.advanceTimersByTimeAsync(ROUTE_FRAME_IMAGERY_TIMEOUT_MS);
        await expectFailure(await pending, 504, 'imagery_upstream_timeout');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    it('also bounds a response body that stalls after its headers arrive', async () => {
        vi.useFakeTimers();
        const cancel = vi.fn();
        const fetch = fetcher(new Response(new ReadableStream<Uint8Array>({ cancel }), { headers: { 'content-type': 'image/png' } }));
        const pending = serveRouteFrameImagery({ params, privateKey: 'key', fetch });
        await vi.advanceTimersByTimeAsync(ROUTE_FRAME_IMAGERY_TIMEOUT_MS);
        await expectFailure(await pending, 504, 'imagery_upstream_timeout');
        expect(cancel).toHaveBeenCalledOnce();
    });

    it('cancels a disconnected request without caching it', async () => {
        const controller = new AbortController();
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(() => {}));
        const pending = serveRouteFrameImagery({ params, privateKey: 'key', fetch, signal: controller.signal });
        controller.abort();
        await expectFailure(await pending, 499, 'imagery_request_cancelled');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    it('does not start an upstream request after the client has already disconnected', async () => {
        const controller = new AbortController();
        controller.abort();
        const fetch = fetcher();
        await expectFailure(await serveRouteFrameImagery({ params, privateKey: 'key', fetch, signal: controller.signal }), 499, 'imagery_request_cancelled');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('returns metadata without a body for a HEAD request', async () => {
        const response = await serveRouteFrameImagery({ params, privateKey: 'key', fetch: fetcher(), head: true });
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('');
        expect(response.headers.get('content-length')).toBe(String(png.length));
    });

    it('does not send an error body on HEAD requests', async () => {
        const response = await serveRouteFrameImagery({ params, fetch: fetcher(), head: true });
        expect(response.status).toBe(503);
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(await response.text()).toBe('');
    });
});
