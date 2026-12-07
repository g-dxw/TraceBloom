import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    classifyFrameMapFeature,
    decodeFrameMapTile,
    drawFrameVectorMap,
    frameMapWorldPoint,
    getFrameMapPlan,
    getFrameMapStyle,
    projectFrameMapPoint,
} from './map';
import type { FrameLayout } from './types';

vi.mock('$app/paths', () => ({ base: '' }));

const staticRoot = new URL('../../../static/', import.meta.url);
function tileData(name = '14-13565-7044.pbf'): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(readFileSync(new URL(`route-frame/maps/gulangyu/${name}`, staticRoot)));
}

const sampleBounds = {
    west: 118.06104896165385, east: 118.07925103834617,
    north: 24.46014938011315, south: 24.43671470592462,
};
function layout(bounds = sampleBounds): FrameLayout {
    return { width: 210, height: 297, mapRect: { x: 0, y: 0, width: 210, height: 297 }, bounds, project: () => ({ x: 0, y: 0 }) };
}

function context() {
    return {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(),
        fillRect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(),
        fill: vi.fn(), stroke: vi.fn(), setLineDash: vi.fn(),
        fillStyle: '', strokeStyle: '', lineWidth: 0, lineCap: '', lineJoin: '',
    } as unknown as CanvasRenderingContext2D;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('real OpenFreeMap snapshot', () => {
    it('decodes real building footprints, roads and water with polygon holes', () => {
        const features = decodeFrameMapTile(tileData());
        expect(features.filter((feature) => feature.kind === 'building').length).toBeGreaterThan(500);
        expect(features.filter((feature) => feature.kind === 'road').length).toBeGreaterThan(50);
        expect(features.some((feature) => feature.kind === 'water' && feature.paths.length > 1)).toBe(true);
        expect(features.every((feature) => feature.paths.every((path) => path.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))))).toBe(true);
    });

    it('verifies all bundled files against the acquisition manifest', () => {
        const manifest = JSON.parse(readFileSync(new URL('route-frame/maps/gulangyu/manifest.json', staticRoot), 'utf8'));
        expect(manifest.tiles).toHaveLength(9);
        expect(manifest.sourceTileJSON).toBe('https://tiles.openfreemap.org/planet');
        let buildings = 0;
        for (const tile of manifest.tiles) {
            const data = tileData(`${tile.z}-${tile.x}-${tile.y}.pbf`);
            expect(data.byteLength).toBe(tile.bytes);
            expect(createHash('sha256').update(data).digest('hex')).toBe(tile.sha256);
            buildings += decodeFrameMapTile(data).filter((feature) => feature.kind === 'building').length;
        }
        expect(buildings).toBeGreaterThan(1000);
    });

    it('rejects empty and malformed PBF rather than pretending a map is ready', () => {
        expect(() => decodeFrameMapTile(new Uint8Array())).toThrow('Empty map tile');
        expect(() => decodeFrameMapTile(new Uint8Array([0xff, 0xff, 0xff]))).toThrow();
        expect(() => decodeFrameMapTile(new Uint8Array([8, 1]))).toThrow();
    });
});

describe('map viewport planning and projection', () => {
    it('covers the entire sample paper using the bundled two-tile snapshot', () => {
        const plan = getFrameMapPlan(layout());
        expect(plan.source).toBe('bundled');
        expect(plan.zoom).toBe(14);
        expect(plan.tiles.map((tile) => `${tile.x}/${tile.y}`)).toEqual(['13565/7043', '13565/7044']);
    });

    it('reduces wide routes to at most 36 tiles', () => {
        const plan = getFrameMapPlan(layout({ west: -150, east: 120, north: 70, south: -60 }));
        expect(plan.zoom).toBeLessThan(14);
        expect(plan.tiles.length).toBeGreaterThan(0);
        expect(plan.tiles.length).toBeLessThanOrEqual(36);
    });

    it('wraps network X at the date line while keeping drawing X continuous', () => {
        const plan = getFrameMapPlan(layout({ west: 179.99, east: -179.99, north: 0.01, south: -0.01 }));
        expect(plan.tiles.some((tile) => tile.x === 16384 && tile.wrappedX === 0)).toBe(true);
        const leftTile = plan.tiles.find((tile) => tile.x === 16383)!;
        const rightTile = plan.tiles.find((tile) => tile.x === 16384 && tile.y === leftTile.y)!;
        const left = projectFrameMapPoint({ x: 1, y: 0.5 }, leftTile, plan, layout());
        const right = projectFrameMapPoint({ x: 0, y: 0.5 }, rightTile, plan, layout());
        expect(left.x).toBeCloseTo(right.x, 8);
    });

    it('preserves projected polar margins while requesting only valid tile Y', () => {
        const plan = getFrameMapPlan(layout({ west: 0, east: 0.05, north: 86, south: 84.9 }));
        expect(plan.world.top).toBeLessThan(0);
        expect(plan.tiles.every((tile) => tile.y >= 0 && tile.y < 2 ** tile.z)).toBe(true);
        expect(frameMapWorldPoint(0, 0)).toEqual({ x: 0.5, y: 0.5 });
    });

    it('projects the same Mercator coordinate into the exact paper position', () => {
        const paper = layout({ west: -0.01, east: 0.01, north: 0.01, south: -0.01 });
        const plan = getFrameMapPlan(paper);
        const tile = plan.tiles.find((item) => item.x === 8192 && item.y === 8192)!;
        const point = projectFrameMapPoint({ x: 0, y: 0 }, tile, plan, paper);
        expect(point.x).toBeCloseTo(105, 6);
        expect(point.y).toBeCloseTo(148.5, 6);
    });
});

describe('map semantics and drawing', () => {
    it('keeps line and polygon semantics separate and ignores labels', () => {
        expect(classifyFrameMapFeature('transportation', { class: 'trunk' }, 2)).toEqual({ kind: 'road', className: 'major' });
        expect(classifyFrameMapFeature('transportation', { class: 'path' }, 3)).toBeNull();
        expect(classifyFrameMapFeature('building', {}, 2)).toBeNull();
        expect(classifyFrameMapFeature('place', { class: 'city' }, 1)).toBeNull();
        expect(classifyFrameMapFeature('landuse', { class: 'residential' }, 3)).toEqual({ kind: 'land', className: 'urban' });
    });

    it('matches the measured charcoal road hierarchy and map colours', () => {
        const style = getFrameMapStyle('midnight');
        expect(style.background).toBe('#111316');
        expect(style.building).toBe('#30353B');
        expect(style.water).toBe('#101C27');
        expect(Object.values(style.road).map((entry) => entry[1])).toEqual([0.12, 0.16, 0.24, 0.34, 0.42, 0.52, 0.62, 0.45]);
    });

    it('paints nothing when one required tile fails', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('7044.pbf') ? new Response('', { status: 503 }) : new Response(tileData('14-13565-7043.pbf'))));
        const ctx = context();
        const statuses: string[] = [];
        const result = await drawFrameVectorMap(ctx, layout(), 'midnight', { onStatus: (status) => statuses.push(status) });
        expect(result.status).toBe('unavailable');
        expect(result.featureCount).toBe(0);
        expect(ctx.save).not.toHaveBeenCalled();
        expect(ctx.fillRect).not.toHaveBeenCalled();
        expect(statuses).toEqual(['loading', 'unavailable']);
    });

    it('renders real bundled buildings, water and roads without external requests', async () => {
        const fetchMock = vi.fn(async (url: string) => new Response(tileData(url.split('/').at(-1)!)));
        vi.stubGlobal('fetch', fetchMock);
        const ctx = context();
        const result = await drawFrameVectorMap(ctx, layout(), 'midnight');
        expect(result.status).toBe('ready');
        expect(result.source).toBe('bundled');
        expect(result.featureCounts.building).toBeGreaterThan(500);
        expect(result.featureCounts.road).toBeGreaterThan(50);
        expect(result.featureCounts.water).toBeGreaterThan(0);
        expect(fetchMock.mock.calls.every(([url]) => url.startsWith('/route-frame/maps/gulangyu/'))).toBe(true);
        expect(ctx.fill).toHaveBeenCalledWith('evenodd');
        expect(ctx.stroke).toHaveBeenCalled();
        expect(ctx.save).toHaveBeenCalledOnce();
        expect(ctx.restore).toHaveBeenCalledOnce();

        const fetchedTiles = fetchMock.mock.calls.length;
        const enhanced = context();
        const stronger = await drawFrameVectorMap(enhanced, layout(), 'midnight', { mapContrast: 100 });
        expect(stronger.featureCounts).toEqual(result.featureCounts);
        expect(fetchMock).toHaveBeenCalledTimes(fetchedTiles);
        expect(enhanced.moveTo).toHaveBeenCalledTimes(vi.mocked(ctx.moveTo).mock.calls.length);
        expect(vi.mocked(enhanced.moveTo).mock.calls).toEqual(vi.mocked(ctx.moveTo).mock.calls);
        expect(vi.mocked(enhanced.lineTo).mock.calls).toEqual(vi.mocked(ctx.lineTo).mock.calls);
        expect(enhanced.lineWidth).toBe(ctx.lineWidth);
        expect(enhanced.fillStyle).not.toBe(ctx.fillStyle);
        expect(enhanced.strokeStyle).not.toBe(ctx.strokeStyle);
    });

    it('projects named landmarks from the same cached tiles when enabled', async () => {
        vi.resetModules();
        const { drawFrameVectorMap: draw } = await import('./map');
        const fetchMock = vi.fn(async (url: string) => new Response(tileData(url.split('/').at(-1)!)));
        vi.stubGlobal('fetch', fetchMock);
        const paper = layout();
        const withoutLandmarks = await draw(context(), paper, 'midnight');
        expect(withoutLandmarks.status).toBe('ready');
        expect(withoutLandmarks).not.toHaveProperty('landmarks');
        const fetchedTiles = fetchMock.mock.calls.length;
        expect(fetchedTiles).toBe(withoutLandmarks.tiles);

        const withLandmarks = await draw(context(), paper, 'midnight', { includeLandmarks: true });
        expect(withLandmarks.status).toBe('ready');
        expect(withLandmarks.featureCounts).toEqual(withoutLandmarks.featureCounts);
        expect(fetchMock).toHaveBeenCalledTimes(fetchedTiles);
        expect(withLandmarks.landmarks?.some(({ names }) => Object.values(names).includes('日光岩'))).toBe(true);
        expect(withLandmarks.landmarks?.every(({ point }) => (
            point.x >= 0 && point.x <= paper.width && point.y >= 0 && point.y <= paper.height
        ))).toBe(true);
    });

    it('propagates cancellation without marking it as a provider failure', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const signal = AbortSignal.abort(new DOMException('User replaced track', 'AbortError'));
        const statuses: string[] = [];
        await expect(drawFrameVectorMap(context(), layout(), 'midnight', { signal, onStatus: (status) => statuses.push(status) })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(statuses).not.toContain('unavailable');
    });
});
