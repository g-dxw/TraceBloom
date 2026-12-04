import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameLayout } from './types';
import type { FrameRenderTerrainSource } from './contours';

const publicEnv = vi.hoisted(() => ({ PUBLIC_MAPTILER_KEY: 'terrain-fixture' }));
vi.mock('$env/dynamic/public', () => ({ env: publicEnv }));
vi.mock('$app/paths', () => ({ base: '/trace' }));
vi.mock('./hillshade', () => ({ drawFrameTerrainShade: vi.fn() }));

let terrain: typeof import('./contours');
let shade: typeof import('./hillshade');
const source: FrameRenderTerrainSource = {
    provider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 512, minZoom: 0, maxZoom: 14,
    attribution: '© MapTiler © OpenStreetMap contributors',
    template: '/trace/tools/route-frame/terrain/maptiler/{z}/{x}/{y}',
};

function layout(): FrameLayout {
    return { width: 210, height: 297, mapRect: { x: 0, y: 0, width: 210, height: 297 },
        bounds: { west: 139, east: 139.02, north: 35.02, south: 35 }, project: () => ({ x: 0, y: 0 }) };
}

function context(): CanvasRenderingContext2D {
    return { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), setLineDash: vi.fn(),
        moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    } as unknown as CanvasRenderingContext2D;
}

function png(size: number, heightAt: (x: number, y: number) => number, encoding: 'mapbox-rgb' | 'terrarium' = 'mapbox-rgb'): ArrayBuffer {
    const raw = new Uint8Array(size * (size * 3 + 1));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const height = heightAt(x, y), value = Math.round(encoding === 'mapbox-rgb' ? (height + 10000) * 10 : (height + 32768) * 256);
        const offset = y * (size * 3 + 1) + 1 + x * 3;
        raw[offset] = Math.floor(value / 65536); raw[offset + 1] = Math.floor(value / 256) % 256; raw[offset + 2] = value % 256;
    }
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = 2;
    const chunk = (name: string, bytes: Uint8Array) => {
        const result = new Uint8Array(bytes.length + 12);
        new DataView(result.buffer).setUint32(0, bytes.length);
        result.set([...name].map(c => c.charCodeAt(0)), 4); result.set(bytes, 8);
        return result;
    };
    const chunks = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
    const result = new Uint8Array(chunks.reduce((sum, item) => sum + item.length, 0));
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result.buffer;
}

const metadata = (overrides: Record<string, unknown> = {}) => ({
    ...source, configuredProvider: 'maptiler', ...overrides,
});

beforeEach(async () => {
    vi.resetModules();
    publicEnv.PUBLIC_MAPTILER_KEY = 'terrain-fixture';
    terrain = await import('./contours');
    shade = await import('./hillshade');
    vi.mocked(shade.drawFrameTerrainShade).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('independent rendering DEM sources', () => {
    it('samples native 512px Terrain RGB continuously across tiles and reuses one grid for hillshade, contours and 3D', async () => {
        const paper = layout(), plan = terrain.getFrameContourPlan(paper, source);
        const anchorX = Math.min(...plan.tiles.map(tile => tile.x)) * 512;
        const anchorY = Math.min(...plan.tiles.map(tile => tile.y)) * 512;
        const fetcher = vi.fn(async (url: string | URL | Request, _options?: RequestInit) => {
            const parsed = new URL(String(url), 'https://fixture.test');
            if (parsed.pathname.endsWith('/sources')) return Response.json(metadata());
            const [x, y] = parsed.pathname.split('/').slice(-2).map(Number);
            return new Response(png(512, (px, py) => 100 + (x * 512 + px - anchorX) * 0.1 + (y * 512 + py - anchorY) * 0.2));
        });
        const grid = await terrain.loadFrameTerrainGrid(paper, { fetcher });
        expect(grid).toMatchObject({ provider: 'maptiler', attribution: source.attribution });
        expect(grid.values.every(Number.isFinite)).toBe(true);
        for (const [x, y] of [[0, 0], [grid.width - 1, grid.height - 1], [Math.floor(grid.width / 2), Math.floor(grid.height / 2)]]) {
            const px = (grid.world.left + (grid.world.right - grid.world.left) * x / (grid.width - 1)) * 2 ** plan.zoom * 512 - 0.5;
            const py = (grid.world.top + (grid.world.bottom - grid.world.top) * y / (grid.height - 1)) * 2 ** plan.zoom * 512 - 0.5;
            expect(grid.values[y * grid.width + x]).toBeCloseTo(100 + (px - anchorX) * 0.1 + (py - anchorY) * 0.2, 3);
        }
        expect(fetcher).toHaveBeenCalledTimes(plan.tiles.length + 1);
        const status = vi.fn(), ctx = context();
        await expect(terrain.drawFrameTerrainLayer(ctx, paper, 'midnight', { fetcher, terrainShading: 4, onStatus: status })).resolves.toMatchObject({
            status: 'ready', attribution: source.attribution, provider: 'maptiler',
        });
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading', 'ready']);
        expect(shade.drawFrameTerrainShade).toHaveBeenLastCalledWith(ctx, grid, paper, 'midnight', 4);
        expect(ctx.stroke).not.toHaveBeenCalled();
        await expect(terrain.drawFrameContours(context(), paper, 'midnight', 3, { fetcher, terrainShading: 0 })).resolves.toMatchObject({
            status: 'ready', attribution: source.attribution,
        });
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher })).toBe(grid);
        terrain.resetFrameTerrainFailures();
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher })).toBe(grid);
        expect(fetcher).toHaveBeenCalledTimes(plan.tiles.length + 1);
        expect(fetcher.mock.calls.every(([, options]) => !(options as RequestInit | undefined)?.body)).toBe(true);
    });

    it('honours metadata zoom and 256px tile size without requesting more than 30 tiles', async () => {
        const configured = { ...source, tileSize: 256 as const, maxZoom: 9 };
        const plan = terrain.getFrameContourPlan(layout(), configured);
        expect(plan.zoom).toBe(9);
        expect(plan.tiles.length).toBeLessThanOrEqual(30);
        const data = png(256, () => 24.5);
        const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes('/sources')
            ? Response.json(metadata({ maxZoom: 9, tileSize: 256 })) : new Response(data.slice(0)));
        const grid = await terrain.loadFrameTerrainGrid(layout(), { fetcher });
        expect(grid.provider).toBe('maptiler');
        expect(grid.values.every(value => Math.abs(value - 24.5) < 0.001)).toBe(true);
        expect(fetcher.mock.calls.slice(1).every(([url]) => String(url).includes('/9/'))).toBe(true);
    });

    it('keeps bundled sample terrain local even with a configured MapTiler key', async () => {
        const bundled = await import('./bundled-terrain');
        const bounds = bundled.BUNDLED_FRAME_TERRAIN.world;
        const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
        const paper = { ...layout(), bounds: { west: (bounds.left + 1e-6) * 360 - 180, east: (bounds.right - 1e-6) * 360 - 180,
            north: latitude(bounds.top + 1e-6), south: latitude(bounds.bottom - 1e-6) } };
        const fetcher = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => new Response(new Int16Array(320 * 480).fill(1000).buffer));
        const grid = await terrain.loadFrameTerrainGrid(paper, { fetcher });
        expect(grid).toMatchObject({ provider: 'bundled', attribution: terrain.FRAME_CONTOUR_ATTRIBUTION });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(fetcher.mock.calls[0][0]).toBe('/trace/route-frame/terrain/gulangyu/elevation-dm.bin');
    });

    it('reuses an attributed AWS fallback during edits and retries tiles explicitly without discarding valid metadata', async () => {
        let available = false;
        const data = png(256, () => 45, 'terrarium'), configured = png(512, () => 60);
        const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes('/sources') ? Response.json(metadata())
            : String(url).includes('/terrain/maptiler/') ? available ? new Response(configured.slice(0)) : new Response(null, { status: 503 }) : new Response(data.slice(0)));
        const first = await terrain.drawFrameTerrainLayer(context(), layout(), 'midnight', { fetcher });
        expect(first).toMatchObject({ status: 'empty', provider: 'terrarium', attribution: terrain.FRAME_CONTOUR_ATTRIBUTION });
        const requests = fetcher.mock.calls.length;
        await terrain.drawFrameTerrainLayer(context(), layout(), 'nordic-frost', { fetcher, terrainShading: 5 });
        expect(fetcher).toHaveBeenCalledTimes(requests);
        available = true;
        terrain.resetFrameTerrainFailures();
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('maptiler');
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(1);
    });

    it('does not load any DEM at zero strength and reports unavailable if both real sources fail', async () => {
        const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
        await expect(terrain.drawFrameTerrainLayer(context(), layout(), 'midnight', { fetcher, terrainShading: 0 })).resolves.toEqual({ status: 'off', attribution: '' });
        expect(fetcher).not.toHaveBeenCalled();
        await expect(terrain.drawFrameTerrainLayer(context(), layout(), 'midnight', { fetcher })).resolves.toEqual({ status: 'unavailable', attribution: '' });
        expect(shade.drawFrameTerrainShade).not.toHaveBeenCalled();
    });

    it('keeps completed fallback terrain across metadata expiry and checks the source for a new viewport', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(0);
        let available = false;
        const fallback = png(256, () => 20, 'terrarium'), configured = png(512, () => 50);
        const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes('/sources')
            ? available ? Response.json(metadata()) : new Response(null, { status: 503 })
            : new Response((String(url).includes('/terrain/maptiler/') ? configured : fallback).slice(0)));
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        const requests = fetcher.mock.calls.length;
        available = true;
        vi.setSystemTime(59_999);
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        expect(fetcher).toHaveBeenCalledTimes(requests);
        vi.setSystemTime(60_001);
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        expect(fetcher).toHaveBeenCalledTimes(requests);
        const next = layout();
        next.bounds.east += 0.01;
        expect((await terrain.loadFrameTerrainGrid(next, { fetcher })).provider).toBe('maptiler');
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(3);
    });

    it('retries failed metadata immediately when explicitly requested', async () => {
        let available = false;
        const fallback = png(256, () => 20, 'terrarium'), configured = png(512, () => 50);
        const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes('/sources')
            ? available ? Response.json(metadata()) : new Response(null, { status: 503 })
            : new Response((String(url).includes('/terrain/maptiler/') ? configured : fallback).slice(0)));
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        const requests = fetcher.mock.calls.length;
        available = true;
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        expect(fetcher).toHaveBeenCalledTimes(requests);
        terrain.resetFrameTerrainFailures();
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('maptiler');
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(3);
    });

    it('rejects remote terrain templates and keeps all browser requests on the same origin', async () => {
        const data = png(256, () => 12, 'terrarium');
        const fetcher = vi.fn(async (url: string | URL | Request) => String(url).includes('/sources')
            ? Response.json(metadata({ template: 'https://unexpected.test/tiles/{z}/{x}/{y}.png' })) : new Response(data.slice(0)));
        expect((await terrain.loadFrameTerrainGrid(layout(), { fetcher })).provider).toBe('terrarium');
        expect(fetcher.mock.calls.every(([url]) => !String(url).includes('unexpected.test'))).toBe(true);
        expect(fetcher.mock.calls.every(([url]) => String(url).startsWith('/trace/'))).toBe(true);
        const requests = fetcher.mock.calls.length;
        await terrain.loadFrameTerrainGrid(layout(), { fetcher });
        expect(fetcher).toHaveBeenCalledTimes(requests);
    });

    it('propagates cancellation without publishing stale terrain or silently falling back', async () => {
        const controller = new AbortController(), status = vi.fn();
        const fetcher = vi.fn((_url: string | URL | Request, options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        }));
        const pending = terrain.drawFrameTerrainLayer(context(), layout(), 'midnight', { fetcher, signal: controller.signal, onStatus: status });
        await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetcher).toHaveBeenCalledOnce();
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading']);
        expect(shade.drawFrameTerrainShade).not.toHaveBeenCalled();
    });
});
