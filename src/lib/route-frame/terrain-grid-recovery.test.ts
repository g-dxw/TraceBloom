import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameRenderTerrainSource } from './contours';
import type { FrameLayout } from './types';

vi.mock('$app/paths', () => ({ base: '/trace' }));
vi.mock('./hillshade', () => ({ drawFrameTerrainShade: vi.fn() }));

const configured: FrameRenderTerrainSource = {
    provider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 512, minZoom: 0, maxZoom: 14,
    attribution: '© MapTiler © OpenStreetMap contributors',
    template: '/trace/tools/route-frame/terrain/maptiler/{z}/{x}/{y}',
};

// A 2:3 poster around Wutai's latitude, spanning four columns and five rows at z12.
// The fixture uses only a viewport; no activity file or external request is involved.
function largeViewport(): FrameLayout {
    const longitude = (tileX: number) => tileX / 4096 * 360 - 180;
    const latitude = (tileY: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * tileY / 4096))) * 180 / Math.PI;
    return {
        width: 210, height: 315, mapRect: { x: 0, y: 0, width: 210, height: 315 },
        bounds: { west: longitude(3339.1), east: longitude(3342.3), north: latitude(1563.1), south: latitude(1567.9) },
        project: () => ({ x: 105, y: 157.5 }),
    };
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
    return value >>> 0;
});

/** Valid data PNG, including chunk CRC and the zlib Adler checksum. */
function png(size: 256 | 512, encoding: 'mapbox-rgb' | 'terrarium', missing = false): ArrayBuffer {
    const channels = missing ? 4 : 3, stride = size * channels;
    const raw = new Uint8Array(size * (stride + 1));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const height = 1500 + x * 0.25 + y * 0.5;
        const value = Math.round(encoding === 'mapbox-rgb' ? (height + 10000) * 10 : (height + 32768) * 256);
        const offset = y * (stride + 1) + 1 + x * channels;
        raw[offset] = Math.floor(value / 65536); raw[offset + 1] = Math.floor(value / 256) % 256; raw[offset + 2] = value % 256;
        if (missing) raw[offset + 3] = 0;
    }
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = missing ? 6 : 2;
    const chunk = (name: string, bytes: Uint8Array) => {
        const result = new Uint8Array(bytes.length + 12), chunkView = new DataView(result.buffer);
        chunkView.setUint32(0, bytes.length);
        result.set([...name].map(character => character.charCodeAt(0)), 4); result.set(bytes, 8);
        let crc = 0xffffffff;
        for (let index = 4; index < bytes.length + 8; index++) crc = crcTable[(crc ^ result[index]) & 255] ^ crc >>> 8;
        chunkView.setUint32(bytes.length + 8, (crc ^ 0xffffffff) >>> 0);
        return result;
    };
    const chunks = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
    const bytes = new Uint8Array(chunks.reduce((sum, item) => sum + item.length, 0));
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes.buffer;
}

const maptilerPng = png(512, 'mapbox-rgb');
const noDataPng = png(512, 'mapbox-rgb', true);
const terrariumPng = png(256, 'terrarium');

function delayedResponse(response: Response, delayMs: number, signal?: AbortSignal | null): Promise<Response> {
    if (!delayMs) return Promise.resolve(response);
    return new Promise((resolve, reject) => {
        const cleanup = () => signal?.removeEventListener('abort', cancel);
        const cancel = () => { clearTimeout(timer); cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
        const timer = setTimeout(() => { cleanup(); resolve(response); }, delayMs);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
    });
}

function network(options: { tileDelayMs?: number; metadataDelayMs?: number; state?: { unavailable?: boolean; noData?: boolean } } = {}) {
    let active = 0, maximumActive = 0;
    const fetcher = vi.fn(async (url: string | URL | Request, request?: RequestInit) => {
        const path = String(url).split('?')[0];
        if (path.endsWith('/sources')) return delayedResponse(Response.json({ ...configured, configuredProvider: 'maptiler' }), options.metadataDelayMs ?? 0, request?.signal);
        if (!path.startsWith('/trace/tools/route-frame/terrain/')) throw new Error('UNEXPECTED_TERRAIN_FIXTURE_REQUEST');
        const bytes = path.includes('/maptiler/') ? options.state?.noData ? noDataPng : maptilerPng : terrariumPng;
        const response = options.state?.unavailable ? new Response(null, { status: 503 }) : new Response(bytes.slice(0));
        active++; maximumActive = Math.max(maximumActive, active);
        try { return await delayedResponse(response, options.tileDelayMs ?? 0, request?.signal); }
        finally { active--; }
    });
    const metadataRequests = () => fetcher.mock.calls.filter(([url]) => String(url).includes('/sources'));
    const tileRequests = () => fetcher.mock.calls.filter(([url]) => !String(url).includes('/sources'));
    return { fetcher, metadataRequests, tileRequests, maximumActive: () => maximumActive };
}

const context = () => ({}) as CanvasRenderingContext2D;
let terrain: typeof import('./contours');
let surface: typeof import('./terrain-surface');
let shade: typeof import('./hillshade');

beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(0);
    terrain = await import('./contours');
    surface = await import('./terrain-surface');
    shade = await import('./hillshade');
    vi.mocked(shade.drawFrameTerrainShade).mockClear();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('terrain viewport recovery contract', () => {
    it('finishes a twenty-tile poster after sixty seconds with six workers and eighteen-second tiles', async () => {
        const paper = largeViewport(), plan = terrain.getFrameContourPlan(paper, configured);
        expect(plan).toMatchObject({ zoom: 12 });
        expect(plan.tiles).toHaveLength(20);
        const remote = network({ tileDelayMs: 18_000 }), status = vi.fn();
        let finished = false;
        const pending = terrain.drawFrameTerrainLayer(context(), paper, 'midnight', { fetcher: remote.fetcher, onStatus: status })
            .then(result => { finished = true; return result; });
        await vi.advanceTimersByTimeAsync(60_001);
        expect(finished).toBe(false);
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading']);
        await vi.advanceTimersByTimeAsync(12_000);
        await expect(pending).resolves.toMatchObject({ status: 'ready', provider: 'maptiler' });
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading', 'ready']);
        expect(remote.maximumActive()).toBe(6);
        expect(remote.metadataRequests()).toHaveLength(1);
        expect(remote.tileRequests()).toHaveLength(20);
        expect(shade.drawFrameTerrainShade).toHaveBeenCalledOnce();
    });

    it('shares metadata and tile batches while one of two consumers cancels', async () => {
        const paper = largeViewport(), controller = new AbortController();
        const remote = network({ metadataDelayMs: 100, tileDelayMs: 50 });
        const first = terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher, signal: controller.signal });
        const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
        const second = terrain.loadFrameTerrainGrid({ ...paper }, { fetcher: remote.fetcher });
        await vi.advanceTimersByTimeAsync(0);
        expect(remote.metadataRequests()).toHaveLength(1);
        controller.abort(); await cancelled;
        expect(remote.metadataRequests()[0][1]?.signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(300);
        const grid = await second;
        expect(grid.provider).toBe('maptiler');
        expect(remote.metadataRequests()).toHaveLength(1);
        expect(remote.tileRequests()).toHaveLength(20);
        expect(new Set(remote.tileRequests().map(([url]) => String(url))).size).toBe(20);
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher })).toBe(grid);
    });

    it('allows all thirty MapTiler tiles to retry when the default source plan has only twelve tiles', async () => {
        const paper: FrameLayout = {
            ...largeViewport(),
            bounds: { west: 83.67205078125, east: 84.11115234375, north: 43.31878355265154, south: 42.99821936435479 },
        };
        expect(terrain.getFrameContourPlan(paper).tiles).toHaveLength(12);
        expect(terrain.getFrameContourPlan(paper, configured).tiles).toHaveLength(30);
        const attempts = new Map<string, number>();
        const fetcher = vi.fn(async (url: string | URL | Request, request?: RequestInit) => {
            const path = String(url).split('?')[0];
            if (path.endsWith('/sources')) return Response.json({ ...configured, configuredProvider: 'maptiler' });
            const attempt = (attempts.get(path) ?? 0) + 1;
            attempts.set(path, attempt);
            return delayedResponse(attempt === 1 ? new Response(null, { status: 503 }) : new Response(maptilerPng.slice(0)), 19_500, request?.signal);
        });
        let finished = false;
        const pending = terrain.loadFrameTerrainGrid(paper, { fetcher }).then(result => { finished = true; return result; });
        // The previous budget used the smaller 256px plan and expired at 190s.
        await vi.advanceTimersByTimeAsync(190_001);
        expect(finished).toBe(false);
        await vi.advanceTimersByTimeAsync(6000);
        await expect(pending).resolves.toMatchObject({ provider: 'maptiler' });
        expect(attempts.size).toBe(30);
        expect([...attempts.values()].every(count => count === 2)).toBe(true);
    });

    it('reuses the pending viewport when a new title render subscribes inside the five-hundred-millisecond grace period', async () => {
        const paper = largeViewport(), controller = new AbortController(), remote = network({ tileDelayMs: 1000 });
        const oldRender = terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher, signal: controller.signal });
        const cancelled = expect(oldRender).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(0);
        expect(remote.tileRequests()).toHaveLength(6);
        controller.abort(); await cancelled;
        await vi.advanceTimersByTimeAsync(400);
        const titleEdit = { ...paper, bounds: { ...paper.bounds }, title: 'New poster title' };
        const nextRender = terrain.loadFrameTerrainGrid(titleEdit, { fetcher: remote.fetcher });
        await vi.advanceTimersByTimeAsync(4000);
        await expect(nextRender).resolves.toMatchObject({ provider: 'maptiler' });
        expect(remote.metadataRequests()).toHaveLength(1);
        expect(remote.tileRequests()).toHaveLength(20);
        expect(new Set(remote.tileRequests().map(([url]) => String(url))).size).toBe(20);
    });

    it('reuses a completed grid without network after metadata has expired for more than twenty-four hours', async () => {
        const paper = largeViewport(), remote = network();
        const grid = await terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher });
        const requests = remote.fetcher.mock.calls.length;
        vi.setSystemTime(24 * 60 * 60 * 1000 + 1);
        expect(await terrain.loadFrameTerrainGrid({ ...paper }, { fetcher: remote.fetcher })).toBe(grid);
        expect(remote.fetcher).toHaveBeenCalledTimes(requests);
        expect(remote.metadataRequests()).toHaveLength(1);
    });

    it('recovers NoData through lower-zoom AWS, builds a complete 3D surface, and refetches damaged source tiles on explicit retry', async () => {
        const paper = largeViewport(), state = { noData: true }, remote = network({ state });
        const originalPlan = terrain.getFrameContourPlan(paper, configured);
        const recovered = await terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher });
        expect(recovered.provider).toBe('terrarium');
        expect(recovered.values.every(Number.isFinite)).toBe(true);
        const awsRequests = remote.tileRequests().filter(([url]) => String(url).includes('/terrarium/'));
        expect(awsRequests.length).toBeGreaterThan(0);
        expect(awsRequests.length).toBeLessThan(originalPlan.tiles.length);
        expect(awsRequests.every(([url]) => Number(String(url).split('/').at(-3)) < originalPlan.zoom)).toBe(true);
        const physical = surface.createFrameTerrainSurface(recovered, paper);
        try {
            expect(physical.flat).toBe(false);
            expect(physical.maxHeightMm).toBeGreaterThan(0);
            expect(Array.from(physical.geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true);
        } finally { physical.geometry.dispose(); physical.baseGeometry.dispose(); }
        const before = remote.tileRequests().filter(([url]) => String(url).includes('/maptiler/')).length;
        expect(before).toBe(originalPlan.tiles.length);
        state.noData = false;
        terrain.resetFrameTerrainFailures();
        const restored = await terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher });
        expect(restored.provider).toBe('maptiler');
        expect(restored.values.every(Number.isFinite)).toBe(true);
        expect(restored).not.toBe(recovered);
        expect(remote.tileRequests().filter(([url]) => String(url).includes('/maptiler/'))).toHaveLength(before + originalPlan.tiles.length);
        const requests = remote.fetcher.mock.calls.length;
        expect(await terrain.loadFrameTerrainGrid(paper, { fetcher: remote.fetcher })).toBe(restored);
        expect(remote.fetcher).toHaveBeenCalledTimes(requests);
    });

    it('clears failed tasks so explicit retry can fetch healthy terrain and leave the unavailable state', async () => {
        const paper = largeViewport(), state = { unavailable: true }, remote = network({ state }), status = vi.fn();
        const failed = terrain.drawFrameTerrainLayer(context(), paper, 'midnight', { fetcher: remote.fetcher, onStatus: status });
        await vi.advanceTimersByTimeAsync(1000);
        await expect(failed).resolves.toMatchObject({ status: 'unavailable' });
        expect(status.mock.calls.map(call => call[0])).toEqual(['loading', 'unavailable']);
        const failures = remote.tileRequests().length;
        expect(failures).toBeGreaterThan(0);
        state.unavailable = false;
        terrain.resetFrameTerrainFailures();
        await expect(terrain.drawFrameTerrainLayer(context(), paper, 'midnight', { fetcher: remote.fetcher })).resolves.toMatchObject({ status: 'ready', provider: 'maptiler' });
        expect(remote.tileRequests().length).toBeGreaterThan(failures);
        expect(remote.metadataRequests()).toHaveLength(1);
        expect(shade.drawFrameTerrainShade).toHaveBeenCalledOnce();
    });
});
