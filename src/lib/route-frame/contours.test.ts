import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import manifest from '../../../static/route-frame/terrain/gulangyu/manifest.json';
import { BUNDLED_FRAME_TERRAIN } from './bundled-terrain';
import { drawFrameContours, extractFrameContours, FrameContourGeometryCache, getFrameContourInterval, getFrameContourPlan, getFrameContourWorld, type FrameContourGeometry, type FrameContourGrid } from './contours';
import { getFrameMapLayout } from './poster';
import { drawFrameTerrainShade } from './hillshade';
import { createSampleTrack, getFrameLayout } from './track';
import type { FrameLayout } from './types';

vi.mock('./hillshade', () => ({ drawFrameTerrainShade: vi.fn() }));
vi.mock('$env/dynamic/public', () => ({ env: {} }));

const world = { left: 0.2, right: 0.21, top: 0.3, bottom: 0.31 };
const grid = (width: number, height: number, sample: (x: number, y: number) => number): FrameContourGrid => ({
    width, height, world,
    values: Float32Array.from({ length: width * height }, (_, index) => sample(index % width, Math.floor(index / width))),
});
function context() {
    return {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), setLineDash: vi.fn(),
        moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    } as unknown as CanvasRenderingContext2D;
}
function layout(bounds = { west: 139, east: 139.02, north: 35.02, south: 35 }): FrameLayout {
    return { width: 210, height: 297, mapRect: { x: 0, y: 0, width: 210, height: 297 }, project: () => ({ x: 0, y: 0 }), bounds };
}
const sourceBinary = readFileSync(new URL('../../../static/route-frame/terrain/gulangyu/elevation-dm.bin', import.meta.url));

describe('contour geometry cache budget', () => {
    const geometry = (segmentCount: number): FrameContourGeometry => ({
        intervalM: 1,
        segments: Array.from({ length: segmentCount }, (_, index) => ({
            a: { x: 0, y: index / segmentCount }, b: { x: 1, y: index / segmentCount }, elevation: index + 1, major: false,
        })),
    });

    it('shares one segment budget across grids and densities, keeping recently accessed entries', () => {
        const cache = new FrameContourGeometryCache(8, 3);
        const a = grid(2, 2, () => 1), b = grid(2, 2, () => 2), c = grid(2, 2, () => 3);
        const sparse = geometry(3), dense = geometry(3), second = geometry(3), third = geometry(4);
        cache.set(a, 1, sparse);
        cache.set(a, 2, dense);
        expect(cache.get(a, 1)).toBe(sparse);
        cache.set(b, 1, second);
        expect(cache.get(a, 2)).toBeUndefined();
        expect(cache.get(b, 1)).toBe(second);
        expect(cache.get(a, 1)).toBe(sparse);
        cache.set(c, 1, third);
        expect(cache.get(b, 1)).toBeUndefined();
        expect(cache.get(a, 1)).toBe(sparse);
        expect(cache.get(c, 1)).toBe(third);
    });

    it('bounds empty geometries by entry count and refreshes their access order', () => {
        const cache = new FrameContourGeometryCache(8, 2);
        const a = grid(2, 2, () => 1), b = grid(2, 2, () => 2);
        const first = geometry(0), second = geometry(0), third = geometry(0);
        cache.set(a, 1, first);
        cache.set(a, 2, second);
        expect(cache.get(a, 1)).toBe(first);
        cache.set(b, 1, third);
        expect(cache.get(a, 2)).toBeUndefined();
        expect(cache.get(a, 1)).toBe(first);
        expect(cache.get(b, 1)).toBe(third);
    });

    it('releases replaced segment counts and skips entries larger than the total budget', () => {
        const cache = new FrameContourGeometryCache(8, 3);
        const a = grid(2, 2, () => 1), b = grid(2, 2, () => 2);
        const replacement = geometry(1), second = geometry(7);
        cache.set(a, 1, geometry(8));
        cache.set(a, 1, replacement);
        cache.set(b, 1, second);
        expect(cache.get(a, 1)).toBe(replacement);
        cache.set(a, 2, geometry(9));
        expect(cache.get(a, 2)).toBeUndefined();
        expect(cache.get(a, 1)).toBe(replacement);
        expect(cache.get(b, 1)).toBe(second);
    });
});

describe('real elevation contour geometry', () => {
    it('places a planar elevation line at its actual interpolated location', () => {
        const source = grid(3, 3, (x) => x * 20);
        const result = extractFrameContours(source, 1);
        expect(result.intervalM).toBe(8);
        const level = result.segments.filter(segment => segment.elevation === 8);
        expect(level).toHaveLength(2);
        for (const segment of level) {
            expect(segment.a.x).toBeCloseTo(0.2);
            expect(segment.b.x).toBeCloseTo(0.2);
        }
        expect(level.map(segment => [segment.a.y, segment.b.y].sort())).toEqual([[0, 0.5], [0.5, 1]]);
    });

    it('adds nested elevation levels monotonically as density increases', () => {
        const source = grid(31, 31, (x, y) => 100 * Math.exp(-((x - 15) ** 2 + (y - 15) ** 2) / 70));
        let previousCount = 0;
        let previousInterval = Infinity;
        let previousLevels: number[] = [];
        for (const density of [1, 2, 3, 4, 5]) {
            const result = extractFrameContours(source, density);
            const levels = [...new Set(result.segments.map(segment => segment.elevation))];
            expect(result.intervalM).toBeLessThan(previousInterval);
            expect(result.segments.length).toBeGreaterThan(previousCount);
            expect(previousLevels.every(level => levels.includes(level))).toBe(true);
            previousInterval = result.intervalM;
            previousCount = result.segments.length;
            previousLevels = levels;
        }
    });

    it('forms closed hill loops without joining adjacent elevations', () => {
        const source = grid(21, 21, (x, y) => Math.max(0, 100 - (x - 10) ** 2 - (y - 10) ** 2));
        const result = extractFrameContours(source, 3);
        for (const elevation of new Set(result.segments.map(segment => segment.elevation))) {
            const degree = new Map<string, number>();
            for (const segment of result.segments.filter(segment => segment.elevation === elevation)) {
                for (const point of [segment.a, segment.b]) {
                    const key = `${point.x.toFixed(9)}/${point.y.toFixed(9)}`;
                    degree.set(key, (degree.get(key) ?? 0) + 1);
                }
            }
            expect([...degree.values()].every(count => count === 2)).toBe(true);
        }
    });

    it('uses the bilinear saddle decider instead of drawing an arbitrary crossing', () => {
        const source = grid(2, 2, (x, y) => x === y ? 100 : 20);
        const segments = extractFrameContours(source, 3).segments.filter(segment => segment.elevation === 40);
        expect(segments).toHaveLength(2);
        expect(segments.some(segment => segment.a.y === 0 && segment.b.x === 1)).toBe(true);
        expect(segments.some(segment => segment.a.y === 1 && segment.b.x === 0)).toBe(true);
    });

    it('leaves NoData cells empty and preserves legitimate negative terrain', () => {
        const source = grid(3, 2, x => x * 10 - 30);
        const negative = extractFrameContours(source, 3);
        expect(negative.segments.length).toBeGreaterThan(0);
        expect(negative.segments.every(segment => segment.elevation < 0)).toBe(true);
        source.values[1] = -32768;
        expect(extractFrameContours(source, 3).segments).toHaveLength(0);
    });

    it('does not invent contours over a flat sea or absent measurements', () => {
        expect(extractFrameContours(grid(4, 4, () => 0), 5)).toEqual({ intervalM: 0, segments: [] });
        expect(extractFrameContours(grid(4, 4, () => NaN), 3)).toEqual({ intervalM: 0, segments: [] });
        const source = grid(3, 3, x => x - 1);
        expect(extractFrameContours(source, 5).segments.every(segment => segment.elevation !== 0)).toBe(true);
    });

    it('bounds malformed grids and highly noisy geometry rather than freezing rendering', () => {
        expect(() => extractFrameContours({ ...grid(2, 2, () => 1), width: 3000 }, 5)).toThrow('FRAME_CONTOUR_GRID');
        expect(() => extractFrameContours(grid(320, 480, (x, y) => (x + y) % 2 ? 100 : 0), 5)).toThrow('FRAME_CONTOUR_BUDGET');
    });

    it('accepts only finite slider values and keeps the five intervals strictly ordered', () => {
        const source = grid(3, 3, x => x * 0.1);
        const intervals = [1, 2, 3, 4, 5].map(density => getFrameContourInterval(source, density));
        expect(intervals).toEqual([4, 2, 1, 0.5, 0.25]);
        expect(getFrameContourInterval(source, NaN)).toBe(intervals[2]);
    });
});

describe('contour terrain coverage and data use', () => {
    it('plans a short continuous date-line viewport and caps world-scale tile requests', () => {
        const crossing = getFrameContourPlan(layout({ west: 179.999, east: -179.999, north: 10.001, south: 9.999 }));
        expect(crossing.world.right - crossing.world.left).toBeCloseTo(0.002 / 360);
        expect(crossing.tiles.length).toBeLessThanOrEqual(4);
        expect(crossing.tiles.some(tile => tile.url.includes('/0/'))).toBe(true);
        const global = getFrameContourPlan(layout({ west: -180, east: 180, north: 85, south: -85 }));
        expect(global.tiles.length).toBeLessThanOrEqual(30);
    });

    it('rejects empty or singular viewports', () => {
        expect(() => getFrameContourPlan(layout({ west: 1, east: 1, north: 2, south: 1 }))).toThrow('FRAME_CONTOUR_BOUNDS');
        expect(() => getFrameContourPlan(layout({ west: 1, east: 2, north: 1, south: 2 }))).toThrow('FRAME_CONTOUR_BOUNDS');
    });

    it('bundles a verifiable real terrain grid covering every default composition and paper size', () => {
        expect(sourceBinary.byteLength).toBe(manifest.width * manifest.height * 2);
        expect(BUNDLED_FRAME_TERRAIN).toEqual({ width: manifest.width, height: manifest.height, world: manifest.world });
        expect(createHash('sha256').update(sourceBinary).digest('hex')).toBe(manifest.sha256);
        expect(manifest.sourceTiles).toHaveLength(4);
        for (const size of ['A4', 'A3'] as const) for (const composition of ['classic', 'summit', 'ridge'] as const) {
            const viewport = getFrameContourWorld(getFrameMapLayout(getFrameLayout(createSampleTrack(), size, composition)));
            expect(viewport.left).toBeGreaterThan(manifest.world.left);
            expect(viewport.right).toBeLessThan(manifest.world.right);
            expect(viewport.top).toBeGreaterThan(manifest.world.top);
            expect(viewport.bottom).toBeLessThan(manifest.world.bottom);
        }
    });

    it('uses local real data once, then reuses it across themes and density changes', async () => {
        const viewport = getFrameMapLayout(getFrameLayout(createSampleTrack(), 'A4'));
        const fetcher = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => new Response(sourceBinary.slice().buffer));
        const ctx = context(), status = vi.fn();
        const sparse = await drawFrameContours(ctx, viewport, 'midnight', 1, { fetcher, onStatus: status });
        expect(sparse.status).toBe('ready');
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading', 'ready']);
        expect(ctx.stroke).toHaveBeenCalledTimes(4);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0][0]).toBe('/route-frame/terrain/gulangyu/elevation-dm.bin');
        expect(drawFrameTerrainShade).toHaveBeenLastCalledWith(ctx, expect.objectContaining({ width: expect.any(Number), values: expect.any(Float32Array) }), viewport, 'midnight', 3);
        expect(vi.mocked(drawFrameTerrainShade).mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(ctx.stroke).mock.invocationCallOrder[0]);
        const denseContext = context();
        const dense = await drawFrameContours(denseContext, viewport, 'nordic-frost', 5, { fetcher, terrainShading: 0 });
        expect(dense.status).toBe('ready');
        expect(drawFrameTerrainShade).toHaveBeenLastCalledWith(denseContext, expect.any(Object), viewport, 'nordic-frost', 0);
        expect(dense.intervalM).toBeLessThan(sparse.intervalM);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body');
    });

    it('reports unavailable when real terrain cannot be fetched and paints no substitute', async () => {
        const ctx = context(), status = vi.fn();
        const fetcher = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => new Response('', { status: 503 }));
        const result = await drawFrameContours(ctx, layout(), 'midnight', 3, { fetcher, onStatus: status });
        expect(result).toEqual({ status: 'unavailable', intervalM: 0, attribution: '' });
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading', 'unavailable']);
        expect(ctx.stroke).not.toHaveBeenCalled();
        // Both the configured request and the smaller recovery batch retry at
        // most once. Permanent failure must still stop without a request loop.
        expect(fetcher.mock.calls.length).toBeLessThanOrEqual(26);
        for (const [url] of fetcher.mock.calls) {
            expect(fetcher.mock.calls.filter(([other]) => String(other) === String(url)).length).toBeLessThanOrEqual(2);
        }
    });

    it('propagates cancellation before or during requests without publishing stale output', async () => {
        const controller = new AbortController(), ctx = context(), status = vi.fn();
        const fetcher = vi.fn((_url: string | URL | Request, options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        }));
        const result = drawFrameContours(ctx, layout({ west: 104, east: 104.01, north: 30.51, south: 30.5 }), 'alpine', 3, { fetcher, signal: controller.signal, onStatus: status });
        controller.abort();
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(ctx.stroke).not.toHaveBeenCalled();
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading']);
        await expect(drawFrameContours(ctx, layout(), 'alpine', 3, { fetcher, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });
});
