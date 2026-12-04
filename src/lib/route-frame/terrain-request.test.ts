import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchFrameTerrainResource, withFrameTerrainTimeout } from './terrain-request';

const url = 'https://terrain.test/tile.png?key=private';
const never = () => new Promise<Response>(() => {});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('bounded terrain resource requests', () => {
    it('forwards an explicit cache policy on every bounded retry', async () => {
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response('fresh'));
        const request = fetchFrameTerrainResource(url, { fetcher, cache: 'reload' });
        await vi.advanceTimersByTimeAsync(150);
        expect(await (await request).text()).toBe('fresh');
        expect(fetcher).toHaveBeenCalledTimes(2);
        for (const call of fetcher.mock.calls) expect(call).toEqual([url, expect.objectContaining({ cache: 'reload', signal: expect.anything() })]);
    });

    it('leaves normal requests on the browser default cache policy', async () => {
        const fetcher = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => new Response('cached'));
        await fetchFrameTerrainResource(url, { fetcher });
        expect(fetcher.mock.calls[0][1]).not.toHaveProperty('cache');
    });

    it('returns only after the complete body is available and preserves response metadata', async () => {
        let stream!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
        const fetcher = vi.fn(async () => new Response(body, { status: 201, statusText: 'Created', headers: { 'x-source': 'terrain' } }));
        let completed = false;
        const request = fetchFrameTerrainResource(url, { fetcher }).then(response => { completed = true; return response; });
        await vi.advanceTimersByTimeAsync(1);
        stream.enqueue(Uint8Array.of(10, 20));
        await vi.advanceTimersByTimeAsync(1);
        expect(completed).toBe(false);
        stream.enqueue(Uint8Array.of(30));
        stream.close();
        const response = await request;
        expect(response.status).toBe(201);
        expect(response.statusText).toBe('Created');
        expect(response.headers.get('x-source')).toBe('terrain');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(Uint8Array.of(10, 20, 30));
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([408, 429, 500, 503])('retries transient HTTP %i once', async (status) => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(new Response('retry', { status }))
            .mockResolvedValueOnce(new Response('ready'));
        const request = fetchFrameTerrainResource(url, { fetcher });
        await vi.advanceTimersByTimeAsync(150);
        expect(await (await request).text()).toBe('ready');
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([400, 401, 403, 404])('does not retry HTTP %i and returns a URL-free structured failure', async (status) => {
        const fetcher = vi.fn(async () => new Response('denied', { status }));
        const request = fetchFrameTerrainResource(url, { fetcher });
        await expect(request).rejects.toMatchObject({ message: 'FRAME_TERRAIN_HTTP', status });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('retries network failures and body-read failures', async () => {
        const broken = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new TypeError(`body disconnected ${url}`)); } });
        const fetcher = vi.fn()
            .mockRejectedValueOnce(new TypeError(`offline ${url}`))
            .mockResolvedValueOnce(new Response('ready'));
        const first = fetchFrameTerrainResource(url, { fetcher });
        await vi.advanceTimersByTimeAsync(150);
        expect(await (await first).text()).toBe('ready');
        const bodyFetcher = vi.fn()
            .mockResolvedValueOnce(new Response(broken))
            .mockResolvedValueOnce(new Response('complete'));
        const second = fetchFrameTerrainResource(url, { fetcher: bodyFetcher });
        await vi.advanceTimersByTimeAsync(150);
        expect(await (await second).text()).toBe('complete');
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(bodyFetcher).toHaveBeenCalledTimes(2);
    });

    it('bounds fetches that ignore abort and caps requested attempts at two', async () => {
        const signals: AbortSignal[] = [];
        const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
            signals.push(init!.signal!);
            return never();
        });
        const request = fetchFrameTerrainResource(url, { fetcher, attempts: 100, timeoutMs: 25 });
        const rejection = expect(request).rejects.toMatchObject({ name: 'TimeoutError', message: 'FRAME_TERRAIN_TIMEOUT' });
        await vi.advanceTimersByTimeAsync(200);
        await rejection;
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(signals.every(signal => signal.aborted)).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('includes a stalled response body in the request timeout and retries it', async () => {
        const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(Uint8Array.of(1)); } });
        const fetcher = vi.fn()
            .mockResolvedValueOnce(new Response(body))
            .mockResolvedValueOnce(new Response('complete'));
        const request = fetchFrameTerrainResource(url, { fetcher, timeoutMs: 25 });
        await vi.advanceTimersByTimeAsync(175);
        expect(await (await request).text()).toBe('complete');
        expect(fetcher).toHaveBeenCalledTimes(2);
        const signal = fetcher.mock.calls[0][1].signal as AbortSignal;
        expect(signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['fetch', 'body', 'backoff'] as const)('cancels during %s without another attempt', async (stage) => {
        const controller = new AbortController();
        const fetcher = vi.fn(stage === 'fetch' ? never : async () => stage === 'backoff'
            ? new Response('retry', { status: 503 })
            : new Response(new ReadableStream()));
        const request = fetchFrameTerrainResource(url, { fetcher, signal: controller.signal });
        const rejection = expect(request).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(1);
        controller.abort();
        await rejection;
        await vi.advanceTimersByTimeAsync(50_000);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('does not invoke the fetcher for an already canceled request', async () => {
        const controller = new AbortController();
        controller.abort();
        const fetcher = vi.fn(never);
        await expect(fetchFrameTerrainResource(url, { fetcher, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('allows one attempt and removes sensitive network error details', async () => {
        const fetcher = vi.fn(async () => { throw new TypeError(`failed to fetch ${url}`); });
        await expect(fetchFrameTerrainResource(url, { fetcher, attempts: 1 })).rejects.toMatchObject({ name: 'TypeError', message: 'FRAME_TERRAIN_NETWORK' });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('preserves nonretryable HTTP failures even when their error body never completes', async () => {
        const cancel = vi.fn();
        const body = new ReadableStream({ cancel });
        const fetcher = vi.fn(async () => new Response(body, { status: 403 }));
        await expect(fetchFrameTerrainResource(url, { fetcher, timeoutMs: 10 })).rejects.toMatchObject({ message: 'FRAME_TERRAIN_HTTP', status: 403 });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(cancel).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('reports the final retryable HTTP status after at most two attempts', async () => {
        const fetcher = vi.fn(async () => new Response('', { status: 503 }));
        const request = fetchFrameTerrainResource(url, { fetcher });
        const rejection = expect(request).rejects.toMatchObject({ message: 'FRAME_TERRAIN_HTTP', status: 503 });
        await vi.advanceTimersByTimeAsync(150);
        await rejection;
        expect(fetcher).toHaveBeenCalledTimes(2);
    });
});

describe('terrain operation deadlines', () => {
    it('works without AbortSignal.any or AbortSignal.timeout', async () => {
        vi.stubGlobal('AbortSignal', class {});
        const fetcher = vi.fn(async () => new Response('terrain'));
        expect(await (await fetchFrameTerrainResource(url, { fetcher })).text()).toBe('terrain');
        const request = withFrameTerrainTimeout(() => new Promise(() => {}), { timeoutMs: 10 });
        const rejection = expect(request).rejects.toMatchObject({ name: 'TimeoutError' });
        await vi.advanceTimersByTimeAsync(10);
        await rejection;
    });

    it('detaches parent cancellation and clears timers after completion', async () => {
        const controller = new AbortController();
        const remove = vi.spyOn(controller.signal, 'removeEventListener');
        expect(await withFrameTerrainTimeout(async () => 42, { signal: controller.signal, timeoutMs: 10 })).toBe(42);
        expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
        expect(vi.getTimerCount()).toBe(0);
        controller.abort();
    });

    it('does not start an operation canceled before its first microtask', async () => {
        const controller = new AbortController();
        const operation = vi.fn(async () => 42);
        const request = withFrameTerrainTimeout(operation, { signal: controller.signal, timeoutMs: 10 });
        controller.abort();
        await expect(request).rejects.toMatchObject({ name: 'AbortError' });
        expect(operation).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });
});
