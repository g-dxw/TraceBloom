import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameRenderTerrainSource } from './contours';
import type { FrameLayout } from './types';

vi.mock('$app/paths', () => ({ base: '/trace' }));
vi.mock('./hillshade', () => ({ drawFrameTerrainShade: vi.fn() }));

const source: FrameRenderTerrainSource = {
    provider: 'tianditu', encoding: 'tianditu-int16', tileSize: 150, tiling: 'geographic',
    minZoom: 1, maxZoom: 12, attribution: '© 天地图',
    template: '/trace/tools/route-frame/terrain/tianditu/{z}/{x}/{y}',
};
const globalSource: FrameRenderTerrainSource = {
    provider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 256,
    minZoom: 0, maxZoom: 12, attribution: '© MapTiler',
    template: '/trace/tools/route-frame/terrain/maptiler/{z}/{x}/{y}',
};

// Only the poster bounds are retained; no private activity file is a fixture.
function viewport(): FrameLayout {
    return { width: 210, height: 315, mapRect: { x: 0, y: 0, width: 210, height: 315 },
        bounds: { west: 113.45929385414848, east: 113.71325514585158,
            north: 39.13535256452593, south: 38.839252716989186 },
        project: () => ({ x: 0, y: 0 }) };
}

function rawTile(heightAt: (x: number, y: number) => number): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(150 * 150 * 2), view = new DataView(bytes.buffer);
    for (let y = 0; y < 150; y++) for (let x = 0; x < 150; x++) view.setInt16((y * 150 + x) * 2, heightAt(x, y), true);
    return bytes;
}

function affineTile(level: number, x: number, y: number): Uint8Array<ArrayBuffer> {
    const edge = 360 / 2 ** level;
    const anchorX = Math.floor((viewport().bounds.west + 180) / edge);
    const anchorY = Math.floor((90 - viewport().bounds.north) / edge);
    return rawTile((sx, sy) => -900 + 2 * ((x - anchorX) * 149 + sx) + 3 * ((y - anchorY) * 149 + sy));
}

/** Global fallback fixture; the production data decoder checks PNG/zlib bytes. */
function constantMapboxPng(): ArrayBuffer {
    const size = 256, raw = new Uint8Array(size * (size * 3 + 1));
    const value = (100 + 10_000) * 10;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const index = y * (size * 3 + 1) + 1 + x * 3;
        raw[index] = value >>> 16; raw[index + 1] = value >>> 8 & 255; raw[index + 2] = value & 255;
    }
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = 2;
    const chunk = (name: string, bytes: Uint8Array) => {
        const result = new Uint8Array(bytes.length + 12);
        new DataView(result.buffer).setUint32(0, bytes.length);
        result.set([...name].map(character => character.charCodeAt(0)), 4); result.set(bytes, 8);
        return result;
    };
    const chunks = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
    const result = new Uint8Array(chunks.reduce((total, bytes) => total + bytes.length, 0));
    let offset = 0;
    for (const bytes of chunks) { result.set(bytes, offset); offset += bytes.length; }
    return result.buffer;
}

const globalPng = constantMapboxPng();
let terrain: typeof import('./contours');
let tiles: typeof import('./terrain');

function network(state: { failedLevels?: number[]; gate?: Promise<void> } = {}) {
    return vi.fn(async (input: string | URL | Request, _options?: RequestInit) => {
        const url = new URL(String(input), 'https://fixture.test');
        if (url.pathname.endsWith('/sources')) {
            if (state.gate) await state.gate;
            const selected = url.searchParams.get('region') === 'china' ? source : globalSource;
            return Response.json({ ...selected, configuredProvider: selected.provider });
        }
        const [provider, z, x, y] = url.pathname.split('/').slice(-4);
        if (provider === 'tianditu') {
            if (state.failedLevels?.includes(Number(z))) return new Response(null, { status: 400 });
            return new Response(affineTile(Number(z), Number(x), Number(y)).buffer,
                { headers: { 'content-type': 'application/octet-stream' } });
        }
        if (provider === 'maptiler') return new Response(globalPng.slice(0), { headers: { 'content-type': 'image/png' } });
        throw new Error('UNEXPECTED_TERRAIN_FIXTURE_REQUEST');
    });
}

beforeEach(async () => {
    vi.resetModules();
    terrain = await import('./contours');
    tiles = await import('./terrain');
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('native Tianditu DEM format', () => {
    it('preserves signed and zero metre samples and respects a byte view offset without browser image APIs', () => {
        vi.stubGlobal('DecompressionStream', undefined);
        vi.stubGlobal('createImageBitmap', undefined);
        const raw = rawTile((x, y) => x + y - 149);
        const storage = new Uint8Array(raw.length + 7); storage.set(raw, 3);
        const values = tiles.decodeFrameTerrainInt16(storage.subarray(3, 3 + raw.length));
        expect(values).toHaveLength(22500);
        expect(values[0]).toBe(-149);
        expect(values[149]).toBe(0);
        expect(values.at(-1)).toBe(149);
        expect(tiles.decodeFrameTerrainInt16(rawTile(() => 0)).every(value => value === 0)).toBe(true);
    });

    it.each([0, 44999, 45001, 90000])('rejects %i-byte bodies instead of guessing their dimensions', length => {
        expect(() => tiles.decodeFrameTerrainInt16(new Uint8Array(length))).toThrow('FRAME_TERRAIN_DECODE');
    });

    it.each([-32768, -12001, 10001, 32767])('rejects implausible or sentinel height %i', height => {
        const bytes = rawTile(() => 0);
        new DataView(bytes.buffer).setInt16(22500, height, true);
        expect(() => tiles.decodeFrameTerrainInt16(bytes)).toThrow('FRAME_TERRAIN_NODATA');
    });
});

describe('geographic Tianditu viewport integration', () => {
    it('plans the verified Wutai extent in 20 geographic tiles and bounds larger posters to 30 requests', () => {
        const plan = terrain.getFrameContourPlan(viewport(), source);
        expect(plan.zoom).toBe(12);
        expect(plan.tiles).toHaveLength(20);
        expect(new Set(plan.tiles.map(tile => tile.x))).toEqual(new Set([3338, 3339, 3340, 3341]));
        expect(new Set(plan.tiles.map(tile => tile.y))).toEqual(new Set([578, 579, 580, 581, 582]));
        const wide = { ...viewport(), bounds: { west: 75, east: 134, north: 53, south: 19 } };
        const reduced = terrain.getFrameContourPlan(wide, source);
        expect(reduced.zoom).toBeLessThan(12);
        expect(reduced.tiles.length).toBeLessThanOrEqual(30);
        expect(reduced.tiles.every(tile => tile.y >= 0 && tile.y < 2 ** (reduced.zoom - 1))).toBe(true);
        expect(reduced.tiles.every(tile => tile.url.includes(`/tianditu/${reduced.zoom}/`))).toBe(true);
    });

    it('reprojects every sample across tile seams using 149 geographic intervals and inverse Mercator latitude', async () => {
        const fetcher = network(), paper = viewport();
        const grid = await terrain.loadFrameTerrainGrid(paper, { fetcher });
        expect(grid).toMatchObject({ provider: 'tianditu', attribution: '© 天地图', width: 320, height: 480 });
        // An independently defined continuous affine field is reproduced by bilinear interpolation.
        const edge = 360 / 4096, anchorLongitude = -180 + 3338 * edge, anchorLatitude = 90 - 578 * edge;
        let maximumError = 0;
        for (let y = 0; y < grid.height; y++) {
            const mercatorY = grid.world.top + (grid.world.bottom - grid.world.top) * y / (grid.height - 1);
            const latitude = (2 * Math.atan(Math.exp(Math.PI * (1 - 2 * mercatorY))) - Math.PI / 2) * 180 / Math.PI;
            for (let x = 0; x < grid.width; x++) {
                const longitude = paper.bounds.west + (paper.bounds.east - paper.bounds.west) * x / (grid.width - 1);
                const expected = -900 + 2 * 149 * (longitude - anchorLongitude) / edge + 3 * 149 * (anchorLatitude - latitude) / edge;
                maximumError = Math.max(maximumError, Math.abs(grid.values[y * grid.width + x] - expected));
            }
        }
        expect(maximumError).toBeLessThan(0.0002);
        expect(grid.values.some(value => value < 0)).toBe(true);
        expect(grid.values.some(value => value > 0)).toBe(true);
        expect(fetcher).toHaveBeenCalledTimes(21);
        expect(fetcher.mock.calls[0][0]).toBe('/trace/tools/route-frame/terrain/sources?region=china');
        expect(fetcher.mock.calls.every(([, options]) => !options?.body)).toBe(true);
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher })).toBe(grid);
        terrain.resetFrameTerrainFailures();
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher })).toBe(grid);
        expect(fetcher).toHaveBeenCalledTimes(21);
    });

    it('keeps independent China and global source tasks during concurrent imports and later viewport edits', async () => {
        let release!: () => void;
        const fetcher = network({ gate: new Promise<void>(resolve => release = resolve) });
        const overseas = { ...viewport(), bounds: { west: 139, east: 139.1, north: 35.1, south: 35 } };
        const chinaPending = terrain.loadFrameTerrainGrid(viewport(), { fetcher });
        const globalPending = terrain.loadFrameTerrainGrid(overseas, { fetcher });
        await vi.waitFor(() => expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(2));
        release();
        const [china, global] = await Promise.all([chinaPending, globalPending]);
        expect(china.provider).toBe('tianditu'); expect(global.provider).toBe('maptiler');
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources')).map(([url]) => String(url)).sort())
            .toEqual(['/trace/tools/route-frame/terrain/sources', '/trace/tools/route-frame/terrain/sources?region=china']);
        await terrain.loadFrameTerrainGrid({ ...viewport(), bounds: { ...viewport().bounds, east: 113.72 } }, { fetcher });
        await terrain.loadFrameTerrainGrid({ ...overseas, bounds: { ...overseas.bounds, east: 139.11 } }, { fetcher });
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(2);
    });

    it('tries a coarser domestic level before global services and explicitly retries the primary level', async () => {
        const state = { failedLevels: [12] }, fetcher = network(state);
        const recovered = await terrain.loadFrameTerrainGrid(viewport(), { fetcher });
        expect(recovered.provider).toBe('tianditu');
        expect(fetcher.mock.calls.some(([url]) => String(url).includes('/tianditu/11/'))).toBe(true);
        expect(fetcher.mock.calls.some(([url]) => String(url).includes('/terrain/maptiler/'))).toBe(false);
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(1);
        state.failedLevels = [];
        terrain.resetFrameTerrainFailures();
        const restored = await terrain.loadFrameTerrainGrid(viewport(), { fetcher });
        expect(restored.provider).toBe('tianditu');
        expect(restored).not.toBe(recovered);
        expect(fetcher.mock.calls.some(([url]) => /\/tianditu\/12\/.*\?retry=1/.test(String(url)))).toBe(true);
    });

    it('recovers both failed domestic levels with MapTiler and restores Tianditu on explicit retry', async () => {
        const state = { failedLevels: [12, 11] }, fetcher = network(state);
        const fallback = await terrain.loadFrameTerrainGrid(viewport(), { fetcher });
        expect(fallback).toMatchObject({ provider: 'maptiler', attribution: '© MapTiler' });
        expect(fallback.values.every(value => value === 100)).toBe(true);
        state.failedLevels = [];
        expect(await terrain.loadFrameTerrainGrid(viewport(), { fetcher })).toBe(fallback);
        terrain.resetFrameTerrainFailures();
        const restored = await terrain.loadFrameTerrainGrid(viewport(), { fetcher });
        expect(restored.provider).toBe('tianditu');
        expect(restored).not.toBe(fallback);
        expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'))).toHaveLength(2);
    });
});
