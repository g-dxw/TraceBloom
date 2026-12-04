import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameLayout } from './types';

vi.mock('$app/paths', () => ({ base: '' }));

const metadataUrl = 'https://tiles.openfreemap.org/planet';
const tileBytes = Uint8Array.from(readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url)));
const onlineLayout: FrameLayout = {
    width: 210, height: 297,
    mapRect: { x: 0, y: 0, width: 210, height: 297 },
    bounds: { west: 106.061, east: 106.079, north: 24.46, south: 24.436 },
    project: () => ({ x: 0, y: 0 }),
};
const metadata = (version = 'current') => Response.json({ tiles: [`https://tiles.openfreemap.org/${version}/{z}/{x}/{y}.pbf`] });
const tile = () => new Response(tileBytes);

function context() {
    return {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
        fillRect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
        fill: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(),
        fillStyle: '', strokeStyle: '', lineWidth: 0, lineCap: '', lineJoin: '',
    } as unknown as CanvasRenderingContext2D;
}

beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('vector map network recovery', () => {
    it('recovers from a single transient metadata failure without reporting unavailable', async () => {
        let metadataCalls = 0;
        const fetcher = vi.fn(async (url: string) => {
            if (url === metadataUrl) return ++metadataCalls === 1 ? new Response(null, { status: 503 }) : metadata();
            return tile();
        });
        vi.stubGlobal('fetch', fetcher);
        const { drawFrameVectorMap } = await import('./map');
        const statuses: string[] = [];
        const pending = drawFrameVectorMap(context(), onlineLayout, 'midnight', { onStatus: status => statuses.push(status) });
        await vi.advanceTimersByTimeAsync(200);
        expect((await pending).status).toBe('ready');
        expect(metadataCalls).toBe(2);
        expect(statuses).toEqual(['loading', 'ready']);
    });

    it('retries only the tile that failed and preserves the complete map', async () => {
        const tileCalls = new Map<string, number>();
        let failedUrl: string | undefined;
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url === metadataUrl) return metadata();
            tileCalls.set(url, (tileCalls.get(url) ?? 0) + 1);
            if (!failedUrl) { failedUrl = url; return new Response(null, { status: 503 }); }
            return tile();
        }));
        const { drawFrameVectorMap } = await import('./map');
        const statuses: string[] = [];
        const ctx = context();
        const pending = drawFrameVectorMap(ctx, onlineLayout, 'midnight', { onStatus: status => statuses.push(status) });
        await vi.advanceTimersByTimeAsync(200);
        expect((await pending).status).toBe('ready');
        expect(tileCalls.get(failedUrl!)).toBe(2);
        expect([...tileCalls].filter(([url]) => url !== failedUrl).every(([, count]) => count === 1)).toBe(true);
        expect(statuses).toEqual(['loading', 'ready']);
        expect(ctx.fillRect).toHaveBeenCalledOnce();
    });

    it('stops after two attempts when the metadata service stays unavailable', async () => {
        const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
        vi.stubGlobal('fetch', fetcher);
        const { drawFrameVectorMap } = await import('./map');
        const statuses: string[] = [];
        const ctx = context();
        const pending = drawFrameVectorMap(ctx, onlineLayout, 'midnight', { onStatus: status => statuses.push(status) });
        await vi.advanceTimersByTimeAsync(200);
        expect((await pending).status).toBe('unavailable');
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(statuses).toEqual(['loading', 'unavailable']);
        expect(ctx.fillRect).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('limits persistent tile failures to two attempts per requested tile', async () => {
        const tileCalls = new Map<string, number>();
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            if (url === metadataUrl) return metadata();
            tileCalls.set(url, (tileCalls.get(url) ?? 0) + 1);
            return new Response(null, { status: 503 });
        }));
        const { drawFrameVectorMap } = await import('./map');
        const ctx = context();
        const pending = drawFrameVectorMap(ctx, onlineLayout, 'midnight');
        await vi.advanceTimersByTimeAsync(200);
        expect((await pending).status).toBe('unavailable');
        expect(tileCalls.size).toBeGreaterThan(0);
        expect([...tileCalls.values()].every(count => count === 2)).toBe(true);
        expect(ctx.fillRect).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels the pending retry without reporting the cancelled map as unavailable', async () => {
        const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
        vi.stubGlobal('fetch', fetcher);
        const { drawFrameVectorMap } = await import('./map');
        const controller = new AbortController();
        const statuses: string[] = [];
        const pending = drawFrameVectorMap(context(), onlineLayout, 'midnight', {
            signal: controller.signal, onStatus: status => statuses.push(status),
        });
        const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(25);
        controller.abort();
        await cancelled;
        await vi.advanceTimersByTimeAsync(200);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(statuses).toEqual(['loading']);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('refreshes an obsolete tile template on retry and keeps successful tiles reusable', async () => {
        let metadataCalls = 0;
        const fetcher = vi.fn(async (url: string, _init?: RequestInit) => {
            if (url === metadataUrl) return metadata(++metadataCalls === 1 ? 'obsolete' : 'current');
            return url.includes('/obsolete/') ? new Response(null, { status: 404 }) : tile();
        });
        vi.stubGlobal('fetch', fetcher);
        const map = await import('./map');
        expect((await map.drawFrameVectorMap(context(), onlineLayout, 'midnight')).status).toBe('unavailable');
        expect(fetcher.mock.calls.every(([, init]) => !init || !('cache' in init))).toBe(true);
        map.resetFrameMapFailures();
        expect((await map.drawFrameVectorMap(context(), onlineLayout, 'midnight')).status).toBe('ready');
        expect(metadataCalls).toBe(2);
        expect(fetcher.mock.calls.filter(([url]) => url === metadataUrl)[1][1]).toMatchObject({ cache: 'reload' });
        expect(fetcher.mock.calls.filter(([url]) => url !== metadataUrl).every(([, init]) => !init || !('cache' in init))).toBe(true);
        const completedTiles = fetcher.mock.calls.filter(([url]) => url !== metadataUrl).length;
        map.resetFrameMapFailures();
        expect((await map.drawFrameVectorMap(context(), onlineLayout, 'midnight')).status).toBe('ready');
        expect(metadataCalls).toBe(3);
        expect(fetcher.mock.calls.filter(([url]) => url !== metadataUrl)).toHaveLength(completedTiles);
    });

    it('prevents metadata from before a reset from overwriting the new template', async () => {
        let resolveOld!: (response: Response) => void;
        let metadataCalls = 0;
        const fetcher = vi.fn(async (url: string) => {
            if (url === metadataUrl) {
                if (++metadataCalls === 1) return new Promise<Response>(resolve => { resolveOld = resolve; });
                return metadata('current');
            }
            return tile();
        });
        vi.stubGlobal('fetch', fetcher);
        const map = await import('./map');
        const oldRender = map.drawFrameVectorMap(context(), onlineLayout, 'midnight');
        await vi.advanceTimersByTimeAsync(0);
        expect(metadataCalls).toBe(1);
        map.resetFrameMapFailures();
        expect((await map.drawFrameVectorMap(context(), onlineLayout, 'midnight')).status).toBe('ready');
        resolveOld(metadata('obsolete'));
        expect((await oldRender).status).toBe('ready');
        fetcher.mockClear();
        const movedLayout = {
            ...onlineLayout,
            bounds: { ...onlineLayout.bounds, west: onlineLayout.bounds.west + 1, east: onlineLayout.bounds.east + 1 },
        };
        expect((await map.drawFrameVectorMap(context(), movedLayout, 'midnight')).status).toBe('ready');
        expect(metadataCalls).toBe(2);
        expect(fetcher.mock.calls.length).toBeGreaterThan(0);
        expect(fetcher.mock.calls.every(([url]) => url.includes('/current/'))).toBe(true);
    });
});
