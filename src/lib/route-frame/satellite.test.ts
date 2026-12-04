import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameLayout } from './types';
import { FRAME_IMAGERY_PROVIDERS, type FrameImageryProvider } from './imagery-providers';

vi.mock('$app/paths', () => ({ base: '/voyage' }));

let satellite: typeof import('./satellite');
let fetchMock: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
let decodeMock: ReturnType<typeof vi.fn>;
let sourcesMock: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;
const bitmaps: Array<ImageBitmap & { id: string }> = [];
const mosaics: Array<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; width: number; height: number }> = [];

function bitmap(id = '', width = 256, height = 256): ImageBitmap & { id: string } {
    const result = { id, width, height, close: vi.fn() } as unknown as ImageBitmap & { id: string };
    bitmaps.push(result);
    return result;
}

function layout(bounds = { west: -5, east: 5, north: 5, south: -5 }): FrameLayout {
    return { width: 210, height: 297, mapRect: { x: 10, y: 20, width: 200, height: 260 }, bounds, project: () => ({ x: 0, y: 0 }) };
}

function worldLayout(left: number, top: number, right: number, bottom: number, size = 64): FrameLayout {
    const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
    return {
        width: size, height: size, mapRect: { x: 0, y: 0, width: size, height: size },
        bounds: { west: left * 360 - 180, east: right * 360 - 180, north: latitude(top), south: latitude(bottom) },
        project: () => ({ x: 0, y: 0 }),
    };
}

function singleTile(index = 0): FrameLayout {
    const x = 64 + index % 64, y = 64 + Math.floor(index / 64);
    return worldLayout((x + 0.1) / 256, (y + 0.1) / 256, (x + 0.9) / 256, (y + 0.9) / 256);
}

// The built-in Gulangyu sample's full-page viewport on a classic 2:3 poster.
function samplePosterLayout(): FrameLayout {
    return {
        width: 203.2, height: 304.8,
        mapRect: { x: 0, y: 0, width: 203.2, height: 304.8 },
        bounds: {
            west: 118.0522561956872, east: 118.07268040465449,
            north: 24.46131479352872, south: 24.433425276875866,
        },
        project: () => ({ x: 0, y: 0 }),
    };
}

function context() {
    return {
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(), globalAlpha: 0.7,
    } as unknown as CanvasRenderingContext2D;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
}

function coverageError(): Response {
    return new Response(JSON.stringify({ code: 'imagery_outside_coverage' }), { status: 422, headers: { 'content-type': 'application/json' } });
}

function requestedZoom(url: string): number {
    return Number(url.split('/').at(-3));
}

beforeEach(async () => {
    vi.resetModules();
    satellite = await import('./satellite');
    bitmaps.length = 0;
    mosaics.length = 0;
    fetchMock = vi.fn(async (url: string) => new Response(new Blob([url])));
    sourcesMock = vi.fn(async () => new Response(null, { status: 404 }));
    decodeMock = vi.fn(async (blob: Blob) => bitmap(await blob.text()));
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => url.endsWith('/imagery/sources') ? sourcesMock(url, init) : fetchMock(url, init));
    vi.stubGlobal('createImageBitmap', decodeMock);
    vi.stubGlobal('document', {
        createElement: vi.fn((tag: string) => {
            expect(tag).toBe('canvas');
            const ctx = { drawImage: vi.fn(), imageSmoothingEnabled: true } as unknown as CanvasRenderingContext2D;
            let width = 0, height = 0;
            const canvas = {
                get width() { return width; }, set width(value: number) { width = value; if (value) fixture.width = value; },
                get height() { return height; }, set height(value: number) { height = value; if (value) fixture.height = value; },
                getContext: vi.fn(() => ctx),
            } as unknown as HTMLCanvasElement;
            const fixture = { canvas, context: ctx, width: 0, height: 0 };
            mosaics.push(fixture);
            return canvas;
        }),
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('satellite viewport and output resolution', () => {
    it('selects the lowest sufficient zoom and uses higher detail for high DPI output', () => {
        const paper = worldLayout(0.501, 0.401, 0.531, 0.431);
        const preview = satellite.getFrameSatellitePlan(paper, 3);
        const print = satellite.getFrameSatellitePlan(paper, 12);
        expect(preview.zoom).toBe(5);
        expect(print.zoom).toBe(7);
        for (const [ratio, plan] of [[3, preview], [12, print]] as const) {
            expect(plan.world.width * 256 * 2 ** plan.zoom).toBeGreaterThanOrEqual(64 * ratio - 1e-6);
            expect(plan.world.height * 256 * 2 ** plan.zoom).toBeGreaterThanOrEqual(64 * ratio - 1e-6);
            expect(plan.world.width * 256 * 2 ** (plan.zoom - 1)).toBeLessThan(64 * ratio);
        }
    });

    it('retains enough real source detail for default and larger poster exports', () => {
        const paper = samplePosterLayout();
        const preview = satellite.getFrameSatellitePlan(paper, 3);
        const standard = satellite.getFrameSatellitePlan(paper, 1800 / paper.height);
        const large = satellite.getFrameSatellitePlan(paper, 3600 / paper.height);
        expect(preview).toMatchObject({ zoom: 16, tiles: expect.any(Array) });
        expect(preview.tiles).toHaveLength(30);
        expect(standard.zoom).toBe(17);
        expect(standard.tiles).toHaveLength(96);
        expect(large.zoom).toBe(18);
        expect(large.tiles).toHaveLength(345);
        for (const [longEdge, plan] of [[1800, standard], [3600, large]] as const) {
            expect(plan.world.height * 256 * 2 ** plan.zoom).toBeGreaterThanOrEqual(longEdge);
        }
        const lowResolutionSource = satellite.getFrameSatellitePlan(paper, 6000 / paper.height, 14);
        expect(lowResolutionSource.zoom).toBe(14);
        expect(lowResolutionSource.tiles).toHaveLength(4);
    });

    it('bounds huge exports at 384 tiles and tiny viewports at zoom 18', () => {
        const wide = satellite.getFrameSatellitePlan(worldLayout(-0.25, -0.2, 0.75, 1.2, 1e9), 12);
        expect(wide.tiles.length).toBeGreaterThan(0);
        expect(wide.tiles.length).toBeLessThanOrEqual(384);
        expect(new Set(wide.tiles.map(tile => tile.x)).size).toBeLessThanOrEqual(32);
        expect(new Set(wide.tiles.map(tile => tile.y)).size).toBeLessThanOrEqual(32);
        expect(wide.zoom).toBeLessThan(18);
        const tiny = satellite.getFrameSatellitePlan(worldLayout(0.50000001, 0.40000001, 0.50000002, 0.40000002), 12);
        expect(tiny.zoom).toBe(18);
        expect(tiny.tiles.length).toBeLessThanOrEqual(4);
    });

    it('limits each mosaic axis for very thin high resolution viewports', () => {
        const paper = worldLayout(0.1, 0.4, 0.9, 0.40000001, 1e9);
        const plan = satellite.getFrameSatellitePlan(paper, 12);
        expect(plan.tiles.length).toBeGreaterThan(0);
        expect(new Set(plan.tiles.map(tile => tile.x)).size).toBeLessThanOrEqual(32);
        expect(new Set(plan.tiles.map(tile => tile.y)).size).toBeLessThanOrEqual(32);
    });

    it('keeps date line drawing coordinates continuous while wrapping requested X', () => {
        const plan = satellite.getFrameSatellitePlan(layout({ west: 179.5, east: -179.5, north: 0.5, south: -0.5 }), 1);
        const count = 2 ** plan.zoom;
        expect(plan.tiles.some((tile) => tile.x === count && tile.wrappedX === 0)).toBe(true);
        expect(plan.tiles.some((tile) => tile.x === count - 1 && tile.wrappedX === count - 1)).toBe(true);
        expect(plan.world.right - plan.world.left).toBeCloseTo(1 / 360);
    });

    it('preserves polar margins while clamping tile Y and handles a viewport outside the tile world', () => {
        const plan = satellite.getFrameSatellitePlan(layout({ west: 0, east: 0.05, north: 86, south: 84.9 }));
        expect(plan.world.top).toBeLessThan(0);
        expect(plan.tiles.length).toBeGreaterThan(0);
        expect(plan.tiles.every((tile) => tile.y >= 0 && tile.y < 2 ** tile.z)).toBe(true);
        expect(satellite.getFrameSatellitePlan(layout({ west: 0, east: 0.05, north: 89, south: 86 })).tiles).toEqual([]);
    });

    it('rejects invalid bounds, degenerate geometry and invalid output sizes', () => {
        for (const bounds of [
            { west: NaN, east: 5, north: 5, south: -5 },
            { west: 0, east: 0, north: 5, south: -5 },
            { west: 0, east: 400, north: 5, south: -5 },
            { west: 0, east: 5, north: -5, south: 5 },
        ]) expect(() => satellite.getFrameSatellitePlan(layout(bounds))).toThrow();
        expect(() => satellite.getFrameSatellitePlan(layout(), Infinity)).toThrow();
        expect(() => satellite.getFrameSatellitePlan(layout(), 0)).toThrow();
        const paper = layout();
        paper.mapRect.width = 0;
        expect(() => satellite.getFrameSatellitePlan(paper)).toThrow();
    });

    it('honours a coverage ceiling while retaining the full geographic viewport', () => {
        const paper = singleTile();
        expect(satellite.getFrameSatellitePlan(paper, 12).zoom).toBe(10);
        const limited = satellite.getFrameSatellitePlan(paper, 12, 6);
        expect(limited.zoom).toBe(6);
        expect(limited.world).toEqual(satellite.getFrameSatellitePlan(paper, 12).world);
        for (const maxZoom of [-1, 19, 3.5, NaN]) expect(() => satellite.getFrameSatellitePlan(paper, 3, maxZoom)).toThrow();
    });
});

describe('satellite source selection and fallback', () => {
    function configure(...providers: FrameImageryProvider[]) {
        sourcesMock.mockImplementation(async () => Response.json({ providers }));
    }

    it('loads keyless EOX imagery at its native zoom limit and returns its complete credit', async () => {
        configure(FRAME_IMAGERY_PROVIDERS.eox);
        const tiny = worldLayout(0.50000001, 0.40000001, 0.50000002, 0.40000002);
        await expect(satellite.drawFrameSatelliteMap(context(), tiny, { pixelRatio: 12 })).resolves.toMatchObject({
            status: 'ready', provider: 'eox', zoom: 14, attribution: FRAME_IMAGERY_PROVIDERS.eox.attribution,
        });
        expect(fetchMock.mock.calls.every(([url]) => url.endsWith('?provider=eox'))).toBe(true);
        expect(sourcesMock).toHaveBeenCalledWith('/voyage/tools/route-frame/imagery/sources', expect.anything());
    });

    it('skips Tianditu overseas, falls back from Esri to EOX, and reuses the working source for edits and exports', async () => {
        configure(...Object.values(FRAME_IMAGERY_PROVIDERS));
        fetchMock.mockImplementation(async (url: string) => url.endsWith('?provider=esri') ? new Response(null, { status: 502 }) : new Response(new Blob([url])));
        const paper = singleTile(), statuses: string[] = [];
        await expect(satellite.drawFrameSatelliteMap(context(), paper, { onStatus: status => statuses.push(status) })).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.eox.attribution });
        expect(statuses).toEqual(['loading', 'ready']);
        expect(fetchMock.mock.calls.map(([url]) => new URL(url, 'https://tracebloom.test').searchParams.get('provider'))).toEqual(['esri', 'eox']);
        const requests = fetchMock.mock.calls.length;
        await satellite.drawFrameSatelliteMap(context(), paper);
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        await satellite.drawFrameSatelliteMap(context(), paper, { pixelRatio: 12 });
        expect(fetchMock.mock.calls.slice(requests).every(([url]) => url.endsWith('?provider=eox'))).toBe(true);
        expect(sourcesMock).toHaveBeenCalledOnce();
    });

    it('uses configured Tianditu first for a domestic viewport', async () => {
        configure(...Object.values(FRAME_IMAGERY_PROVIDERS));
        const paper = layout({ west: 118.05, east: 118.08, north: 24.48, south: 24.45 });
        await expect(satellite.drawFrameSatelliteMap(context(), paper)).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.tianditu.attribution });
        expect(fetchMock.mock.calls.every(([url]) => url.endsWith('?provider=tianditu'))).toBe(true);
    });

    it('discards a partially loaded primary source instead of mixing providers on the canvas', async () => {
        configure(FRAME_IMAGERY_PROVIDERS.esri, FRAME_IMAGERY_PROVIDERS.eox);
        const missing = deferred<Response>();
        fetchMock.mockImplementation(async (url: string) => url.includes('/8/65/64?provider=esri') ? missing.promise : new Response(new Blob([url])));
        const paper = worldLayout(64.1 / 256, 64.1 / 256, 65.9 / 256, 64.9 / 256);
        paper.width = paper.mapRect.width = 128;
        const ctx = context(), rendering = satellite.drawFrameSatelliteMap(ctx, paper);
        await vi.waitFor(() => expect(decodeMock).toHaveBeenCalledOnce());
        expect(ctx.drawImage).not.toHaveBeenCalled();
        missing.resolve(new Response(null, { status: 502 }));
        await expect(rendering).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.eox.attribution });
        expect(mosaics).toHaveLength(1);
        expect(vi.mocked(mosaics[0].context.drawImage).mock.calls.every(([image]) => (image as ImageBitmap & { id: string }).id.endsWith('?provider=eox'))).toBe(true);
    });

    it('does not carry one provider\'s missing-coverage zoom into the next provider', async () => {
        configure(FRAME_IMAGERY_PROVIDERS.esri, FRAME_IMAGERY_PROVIDERS.eox);
        fetchMock.mockImplementation(async (url: string) => url.endsWith('?provider=esri') ? coverageError() : new Response(new Blob([url])));
        await expect(satellite.drawFrameSatelliteMap(context(), singleTile())).resolves.toMatchObject({ status: 'ready', zoom: 8 });
        expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('?provider=esri')).map(([url]) => requestedZoom(url))).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('/8/64/64?provider=eox');
    });

    it('retries the primary source after the brief successful-fallback cache expires', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(0);
        configure(FRAME_IMAGERY_PROVIDERS.esri, FRAME_IMAGERY_PROVIDERS.eox);
        fetchMock.mockImplementation(async (url: string) => url.endsWith('?provider=esri') ? new Response(null, { status: 502 }) : new Response(new Blob([url])));
        const paper = singleTile();
        await satellite.drawFrameSatelliteMap(context(), paper);
        const requests = fetchMock.mock.calls.length;
        fetchMock.mockImplementation(async (url: string) => new Response(new Blob([url])));
        vi.setSystemTime(60_001);
        await expect(satellite.drawFrameSatelliteMap(context(), paper)).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.esri.attribution });
        expect(fetchMock.mock.calls.slice(requests).every(([url]) => url.endsWith('?provider=esri'))).toBe(true);
    });

    it('reports unavailable without painting when all configured sources fail', async () => {
        configure(FRAME_IMAGERY_PROVIDERS.esri, FRAME_IMAGERY_PROVIDERS.eox);
        fetchMock.mockImplementation(async () => new Response(null, { status: 502 }));
        const ctx = context(), statuses: string[] = [];
        await expect(satellite.drawFrameSatelliteMap(ctx, singleTile(), { onStatus: status => statuses.push(status) })).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        expect(statuses).toEqual(['loading', 'unavailable']);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('cancels metadata without starting provider requests or reporting unavailable', async () => {
        sourcesMock.mockImplementation(async () => new Promise(() => {}));
        const controller = new AbortController(), statuses: string[] = [];
        const rendering = satellite.drawFrameSatelliteMap(context(), singleTile(), { signal: controller.signal, onStatus: status => statuses.push(status) });
        const cancelled = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await cancelled;
        expect(fetchMock).not.toHaveBeenCalled();
        expect(statuses).toEqual(['loading']);
    });

    it('uses cached source metadata and tiles when metadata refresh fails offline', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(0);
        configure(FRAME_IMAGERY_PROVIDERS.eox);
        const paper = singleTile();
        await satellite.drawFrameSatelliteMap(context(), paper);
        const requests = fetchMock.mock.calls.length;
        vi.setSystemTime(60_001);
        sourcesMock.mockRejectedValue(new TypeError('Offline'));
        await expect(satellite.drawFrameSatelliteMap(context(), paper)).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.eox.attribution });
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        expect(sourcesMock).toHaveBeenCalledTimes(2);
    });

    it('tries the keyless source when metadata is temporarily unreachable', async () => {
        sourcesMock.mockRejectedValue(new TypeError('Network unavailable'));
        await expect(satellite.drawFrameSatelliteMap(context(), singleTile())).resolves.toMatchObject({ status: 'ready', attribution: FRAME_IMAGERY_PROVIDERS.eox.attribution });
        expect(fetchMock.mock.calls.every(([url]) => url.endsWith('?provider=eox'))).toBe(true);
    });
});

describe('satellite imagery coverage fallback', () => {
    it('decreases one zoom at a time and paints only a complete successful level', async () => {
        fetchMock.mockImplementation(async (url: string) => requestedZoom(url) > 6 ? coverageError() : new Response(new Blob([url])));
        const ctx = context(), statuses: string[] = [];
        const result = await satellite.drawFrameSatelliteMap(ctx, singleTile(), { onStatus: (status) => statuses.push(status) });
        expect(result).toMatchObject({ status: 'ready', zoom: 6 });
        expect(fetchMock.mock.calls.map(([url]) => requestedZoom(url))).toEqual([8, 7, 6]);
        expect(statuses).toEqual(['loading', 'ready']);
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        expect(mosaics).toHaveLength(1);
        expect(vi.mocked(mosaics[0].context.drawImage).mock.calls.every(([image]) => requestedZoom((image as ImageBitmap & { id: string }).id) === 6)).toBe(true);
    });

    it('discards already decoded higher-level tiles rather than mixing levels', async () => {
        const missing = deferred<Response>();
        fetchMock.mockImplementation(async (url: string) => url.endsWith('/8/65/64') ? missing.promise : new Response(new Blob([url])));
        const paper = worldLayout(64.1 / 256, 64.1 / 256, 65.9 / 256, 64.9 / 256);
        paper.width = paper.mapRect.width = 128;
        const ctx = context(), rendering = satellite.drawFrameSatelliteMap(ctx, paper);
        await vi.waitFor(() => expect(decodeMock).toHaveBeenCalledOnce());
        expect(ctx.drawImage).not.toHaveBeenCalled();
        expect(mosaics).toHaveLength(0);
        missing.resolve(coverageError());
        await expect(rendering).resolves.toMatchObject({ status: 'ready', zoom: 7 });
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        expect(mosaics).toHaveLength(1);
        expect(vi.mocked(mosaics[0].context.drawImage).mock.calls.every(([image]) => requestedZoom((image as ImageBitmap & { id: string }).id) === 7)).toBe(true);
    });

    it('stops after the final zoom-zero attempt when every level lacks imagery', async () => {
        fetchMock.mockImplementation(async () => coverageError());
        const paper = worldLayout(0.50000001, 0.40000001, 0.50000002, 0.40000002), ctx = context();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'unavailable', attribution: '', zoom: 0 });
        expect(fetchMock.mock.calls.map(([url]) => requestedZoom(url))).toEqual(Array.from({ length: 19 }, (_, index) => 18 - index));
        expect(decodeMock).not.toHaveBeenCalled();
        expect(mosaics).toHaveLength(0);
        expect(ctx.drawImage).not.toHaveBeenCalled();
        fetchMock.mockImplementation(async (url: string) => new Response(new Blob([url])));
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready', zoom: 18 });
    });

    it.each([
        [503, '{"code":"imagery_outside_coverage"}'],
        [422, '{"code":"other_error"}'],
        [422, 'not-json'],
        [502, '{"code":"imagery_outside_coverage"}'],
    ])('does not downgrade ordinary failure %s with body %s', async (status, body) => {
        fetchMock.mockImplementation(async () => new Response(body, { status }));
        await expect(satellite.drawFrameSatelliteMap(context(), singleTile())).resolves.toMatchObject({ status: 'unavailable', zoom: 8 });
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(mosaics).toHaveLength(0);
    });

    it('stops fallback immediately when the caller cancels the lower-level request', async () => {
        fetchMock.mockImplementation(async (url: string) => requestedZoom(url) === 8 ? coverageError() : new Promise(() => {}));
        const controller = new AbortController(), ctx = context(), statuses: string[] = [];
        const rendering = satellite.drawFrameSatelliteMap(ctx, singleTile(), { signal: controller.signal, onStatus: (status) => statuses.push(status) });
        const cancelled = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        controller.abort(new DOMException('New viewport', 'AbortError'));
        await cancelled;
        expect(fetchMock.mock.calls.map(([url]) => requestedZoom(url))).toEqual([8, 7]);
        expect(statuses).toEqual(['loading']);
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('reuses a successful viewport ceiling and completed tiles for theme changes and higher DPI exports', async () => {
        fetchMock.mockImplementation(async (url: string) => requestedZoom(url) > 6 ? coverageError() : new Response(new Blob([url])));
        const paper = singleTile();
        await expect(satellite.drawFrameSatelliteMap(context(), paper)).resolves.toMatchObject({ status: 'ready', zoom: 6 });
        const requests = fetchMock.mock.calls.length, decodes = decodeMock.mock.calls.length;
        const next = context();
        next.globalAlpha = 0.2;
        await expect(satellite.drawFrameSatelliteMap(next, { ...paper, bounds: { ...paper.bounds } }, { pixelRatio: 12 })).resolves.toMatchObject({ status: 'ready', zoom: 6 });
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        expect(decodeMock).toHaveBeenCalledTimes(decodes);
        expect(next.globalAlpha).toBe(0.2);
    });

    it('expires a successful ceiling after ten minutes so newly available detail can be used', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(0);
        fetchMock.mockImplementation(async (url: string) => requestedZoom(url) > 7 ? coverageError() : new Response(new Blob([url])));
        const paper = singleTile();
        await expect(satellite.drawFrameSatelliteMap(context(), paper)).resolves.toMatchObject({ status: 'ready', zoom: 7 });
        const requests = fetchMock.mock.calls.length;
        fetchMock.mockImplementation(async (url: string) => new Response(new Blob([url])));
        vi.setSystemTime(10 * 60_000 - 1);
        await expect(satellite.drawFrameSatelliteMap(context(), paper, { pixelRatio: 12 })).resolves.toMatchObject({ status: 'ready', zoom: 7 });
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        vi.setSystemTime(10 * 60_000 + 1);
        await expect(satellite.drawFrameSatelliteMap(context(), paper, { pixelRatio: 12 })).resolves.toMatchObject({ status: 'ready', zoom: 10 });
        expect(fetchMock.mock.calls.slice(requests).every(([url]) => requestedZoom(url) === 10)).toBe(true);
    });

    it('bounds viewport ceilings at 32 entries and retains recently used bounds', async () => {
        fetchMock.mockImplementation(async (url: string) => requestedZoom(url) > 7 ? coverageError() : new Response(new Blob([url])));
        for (let index = 0; index < 32; index++) await satellite.drawFrameSatelliteMap(context(), singleTile(index));
        const highRequests = () => fetchMock.mock.calls.filter(([url]) => requestedZoom(url) === 8).length;
        expect(highRequests()).toBe(32);
        await satellite.drawFrameSatelliteMap(context(), singleTile(0));
        await satellite.drawFrameSatelliteMap(context(), singleTile(32));
        expect(highRequests()).toBe(33);
        await satellite.drawFrameSatelliteMap(context(), singleTile(0));
        expect(highRequests()).toBe(33);
        await satellite.drawFrameSatelliteMap(context(), singleTile(1));
        expect(highRequests()).toBe(34);
    });

    it('bounds the complete multi-level render at 60 seconds, including transports that ignore abort', async () => {
        vi.useFakeTimers();
        fetchMock.mockImplementation(async () => new Promise((resolve) => setTimeout(() => resolve(coverageError()), 20_000)));
        const ctx = context(), paper = worldLayout(0.50000001, 0.40000001, 0.50000002, 0.40000002);
        const rendering = satellite.drawFrameSatelliteMap(ctx, paper);
        await vi.advanceTimersByTimeAsync(60_000);
        await expect(rendering).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        expect(fetchMock.mock.calls.map(([url]) => requestedZoom(url))).toEqual([18, 17, 16]);
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });
});

describe('atomic, geographically aligned satellite drawing', () => {
    it('clips to the paper and places the equator and Greenwich at the route viewport centre', async () => {
        const paper = layout(), ctx = context();
        const statuses: string[] = [];
        const plan = satellite.getFrameSatellitePlan(paper);
        const result = await satellite.drawFrameSatelliteMap(ctx, paper, { onStatus: (status) => statuses.push(status) });
        expect(result).toEqual({ status: 'ready', provider: 'tianditu', attribution: '© 天地图', zoom: plan.zoom, tiles: plan.tiles.length });
        expect(statuses).toEqual(['loading', 'ready']);
        expect(ctx.rect).toHaveBeenCalledWith(10, 20, 200, 260);
        expect(ctx.clip).toHaveBeenCalledOnce();
        const centreTile = plan.tiles.findIndex((tile) => tile.x === 2 ** (plan.zoom - 1) && tile.y === 2 ** (plan.zoom - 1));
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        const mosaic = mosaics[0];
        const [, tileX, tileY] = vi.mocked(mosaic.context.drawImage).mock.calls[centreTile];
        const [, x, y, width, height] = vi.mocked(ctx.drawImage).mock.calls[0];
        expect(Number(x) + Number(tileX) / mosaic.width * Number(width)).toBeCloseTo(110, 6);
        expect(Number(y) + Number(tileY) / mosaic.height * Number(height)).toBeCloseTo(150, 6);
        expect(ctx.restore).toHaveBeenCalledOnce();
        expect(ctx.globalAlpha).toBe(0.7);
        expect(fetchMock).toHaveBeenCalledTimes(plan.tiles.length);
        expect(fetchMock.mock.calls.every(([url]) => url.startsWith('/voyage/tools/route-frame/imagery/'))).toBe(true);
    });

    it('draws adjacent date line tiles without a gap or wrapped jump', async () => {
        const paper = layout({ west: 179.5, east: -179.5, north: 0.5, south: -0.5 });
        const plan = satellite.getFrameSatellitePlan(paper, 1), ctx = context();
        await satellite.drawFrameSatelliteMap(ctx, paper, { pixelRatio: 1 });
        const count = 2 ** plan.zoom;
        const left = plan.tiles.findIndex((tile) => tile.x === count - 1);
        const right = plan.tiles.findIndex((tile) => tile.x === count && tile.y === plan.tiles[left].y);
        const mosaic = mosaics[0];
        const leftCall = vi.mocked(mosaic.context.drawImage).mock.calls[left];
        const rightCall = vi.mocked(mosaic.context.drawImage).mock.calls[right];
        expect(Number(leftCall[1]) + 256).toBe(Number(rightCall[1]));
        expect(rightCall[2]).toBeCloseTo(Number(leftCall[2]), 7);
        expect((rightCall[0] as ImageBitmap & { id: string }).id).toContain(`/${plan.zoom}/0/`);
        const [, x, , width] = vi.mocked(ctx.drawImage).mock.calls[0];
        expect(Number(x) + Number(rightCall[1]) / mosaic.width * Number(width)).toBeCloseTo(110, 6);
    });

    it('copies native tiles to an opaque integer grid and resamples the entire bounded mosaic only once', async () => {
        const paper = worldLayout(0.501, 0.401, 0.531, 0.431), ctx = context();
        const plan = satellite.getFrameSatellitePlan(paper, 12);
        await satellite.drawFrameSatelliteMap(ctx, paper, { pixelRatio: 12 });
        const mosaic = mosaics[0];
        const copies = vi.mocked(mosaic.context.drawImage).mock.calls;
        expect(copies).toHaveLength(plan.tiles.length);
        expect(copies.every((call) => (call as unknown[]).length === 3 && Number(call[1]) % 256 === 0 && Number(call[2]) % 256 === 0)).toBe(true);
        expect(new Set(copies.map((call) => `${call[1]},${call[2]}`)).size).toBe(plan.tiles.length);
        expect(Math.max(...copies.map((call) => Number(call[1]))) + 256).toBe(mosaic.width);
        expect(Math.max(...copies.map((call) => Number(call[2]))) + 256).toBe(mosaic.height);
        // Every allocated pixel is covered by one native, unscaled tile. There
        // are no independent fractional edges to blend with a transparent canvas.
        expect(mosaic.width * mosaic.height).toBe(plan.tiles.length * 256 * 256);
        expect(mosaic.width * mosaic.height).toBeLessThanOrEqual(64 * 256 * 256);
        expect(mosaic.context.imageSmoothingEnabled).toBe(false);
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        expect(vi.mocked(ctx.drawImage).mock.calls[0][0]).toBe(mosaic.canvas);
        expect(mosaic.canvas.width).toBe(0);
        expect(mosaic.canvas.height).toBe(0);
    });

    it.each([[1800, 96], [3600, 345]])('composites a %i-pixel export and reuses its complete viewport for design edits', async (longEdge, tileCount) => {
        const paper = samplePosterLayout(), ctx = context();
        const createCanvas = document.createElement.bind(document);
        vi.mocked(document.createElement).mockImplementationOnce((...args) => {
            const canvas = createCanvas(...args) as HTMLCanvasElement;
            vi.mocked(canvas.getContext('2d')!.drawImage).mockImplementation((image) => {
                expect((image as ImageBitmap).close).not.toHaveBeenCalled();
            });
            return canvas;
        });
        const result = await satellite.drawFrameSatelliteMap(ctx, paper, { pixelRatio: longEdge / paper.height });
        expect(result).toMatchObject({ status: 'ready', tiles: tileCount });
        expect(fetchMock).toHaveBeenCalledTimes(tileCount);
        const mosaic = mosaics[0];
        expect(mosaic.context.drawImage).toHaveBeenCalledTimes(tileCount);
        expect(mosaic.width * mosaic.height).toBe(tileCount * 256 * 256);
        expect(mosaic.width * mosaic.height).toBeLessThanOrEqual(384 * 256 * 256);
        expect(mosaic.width).toBeLessThanOrEqual(8192);
        expect(mosaic.height).toBeLessThanOrEqual(8192);
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        expect(mosaic.canvas.width).toBe(0);
        expect(mosaic.canvas.height).toBe(0);
        await expect(satellite.drawFrameSatelliteMap(ctx, paper, { pixelRatio: longEdge / paper.height })).resolves.toMatchObject({
            status: 'ready', tiles: tileCount,
        });
        expect(fetchMock).toHaveBeenCalledTimes(tileCount);
        expect(decodeMock).toHaveBeenCalledTimes(tileCount);
        expect(mosaics[1].canvas.width).toBe(0);
        expect(mosaics[1].canvas.height).toBe(0);
        expect(bitmaps.every(image => !vi.mocked(image.close).mock.calls.length)).toBe(true);
    });

    it('preserves the empty Mercator margin above the north tile boundary', async () => {
        const paper = layout({ west: 0, east: 0.05, north: 86, south: 84.9 }), ctx = context();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready' });
        const [, , y] = vi.mocked(ctx.drawImage).mock.calls[0];
        expect(y).toBeGreaterThan(paper.mapRect.y);
        expect(ctx.rect).toHaveBeenCalledWith(paper.mapRect.x, paper.mapRect.y, paper.mapRect.width, paper.mapRect.height);
    });

    it('waits for every tile before drawing and limits simultaneous requests to six', async () => {
        const pending: Array<ReturnType<typeof deferred<Response>>> = [];
        fetchMock.mockImplementation(() => {
            const request = deferred<Response>();
            pending.push(request);
            return request.promise;
        });
        const paper = worldLayout(0.501, 0.401, 0.531, 0.431), ctx = context();
        const total = satellite.getFrameSatellitePlan(paper, 12).tiles.length;
        expect(total).toBeGreaterThan(6);
        const rendering = satellite.drawFrameSatelliteMap(ctx, paper, { pixelRatio: 12 });
        await vi.waitFor(() => expect(pending).toHaveLength(6));
        expect(ctx.drawImage).not.toHaveBeenCalled();
        let finished = 0;
        while (finished < total) {
            const batchEnd = pending.length;
            expect(batchEnd - finished).toBeLessThanOrEqual(6);
            for (; finished < batchEnd; finished++) pending[finished].resolve(new Response(new Blob(['tile'])));
            if (finished < total) {
                await vi.waitFor(() => expect(pending.length).toBeGreaterThan(finished));
                expect(ctx.drawImage).not.toHaveBeenCalled();
            }
        }
        await expect(rendering).resolves.toMatchObject({ status: 'ready', tiles: total });
        expect(ctx.drawImage).toHaveBeenCalledOnce();
        expect(mosaics[0].context.drawImage).toHaveBeenCalledTimes(total);
    });

    it('reuses completed tiles for repeated renders without changing compositing opacity', async () => {
        const paper = layout(), first = context(), second = context();
        await satellite.drawFrameSatelliteMap(first, paper);
        const requests = fetchMock.mock.calls.length;
        second.globalAlpha = 0.2;
        await satellite.drawFrameSatelliteMap(second, paper);
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        expect(decodeMock).toHaveBeenCalledTimes(requests);
        expect(vi.mocked(mosaics[1].context.drawImage).mock.calls[0][0]).toBe(vi.mocked(mosaics[0].context.drawImage).mock.calls[0][0]);
        expect(second.globalAlpha).toBe(0.2);
        expect(bitmaps.every((image) => !vi.mocked(image.close).mock.calls.length)).toBe(true);
    });

    it('paints no partial imagery when any tile fails and retries the missing tile', async () => {
        fetchMock.mockImplementationOnce(async () => new Response('', { status: 503 }));
        const paper = layout(), ctx = context(), statuses: string[] = [];
        const result = await satellite.drawFrameSatelliteMap(ctx, paper, { onStatus: (status) => statuses.push(status) });
        expect(result).toMatchObject({ status: 'unavailable', attribution: '' });
        expect(statuses).toEqual(['loading', 'unavailable']);
        expect(ctx.save).not.toHaveBeenCalled();
        expect(ctx.drawImage).not.toHaveBeenCalled();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready' });
    });

    it('rejects invalid image data or dimensions without caching or drawing it', async () => {
        const ctx = context(), paper = singleTile();
        decodeMock.mockRejectedValueOnce(new Error('Invalid image'));
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        const invalid = bitmap('broken', 128, 256);
        decodeMock.mockResolvedValueOnce(invalid);
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        expect(invalid.close).toHaveBeenCalledOnce();
        expect(ctx.drawImage).not.toHaveBeenCalled();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready' });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('reports unsupported polar extents without making requests', async () => {
        const ctx = context();
        await expect(satellite.drawFrameSatelliteMap(ctx, layout({ west: 0, east: 0.05, north: 89, south: 86 }))).resolves.toMatchObject({ status: 'unavailable', attribution: '', tiles: 0 });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('does not paint when a staging canvas is unavailable, releases it and can retry cached tiles', async () => {
        const failedCanvas = { width: 0, height: 0, getContext: vi.fn(() => null) } as unknown as HTMLCanvasElement;
        vi.mocked(document.createElement).mockReturnValueOnce(failedCanvas);
        const ctx = context(), paper = singleTile();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        expect(ctx.drawImage).not.toHaveBeenCalled();
        expect(failedCanvas.width).toBe(0);
        expect(failedCanvas.height).toBe(0);
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready' });
        expect(fetchMock).toHaveBeenCalledOnce();
    });
});

describe('satellite request cancellation and resource ownership', () => {
    it('propagates cancellation before requests, including when all tiles are cached', async () => {
        const paper = singleTile(), ctx = context();
        const statuses: string[] = [];
        const signal = AbortSignal.abort(new DOMException('Track replaced', 'AbortError'));
        await expect(satellite.drawFrameSatelliteMap(ctx, paper, { signal, onStatus: (status) => statuses.push(status) })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).not.toHaveBeenCalled();
        await satellite.drawFrameSatelliteMap(ctx, paper);
        const requests = fetchMock.mock.calls.length;
        await expect(satellite.drawFrameSatelliteMap(context(), paper, { signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        expect(statuses).not.toContain('unavailable');
    });

    it('cancels in-flight requests without painting or reporting a provider failure', async () => {
        const requestSignals: AbortSignal[] = [];
        fetchMock.mockImplementation((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
            requestSignals.push(signal!);
            signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
        }));
        const controller = new AbortController(), ctx = context(), statuses: string[] = [];
        const rendering = satellite.drawFrameSatelliteMap(ctx, layout(), { signal: controller.signal, onStatus: (status) => statuses.push(status) });
        await vi.waitFor(() => expect(requestSignals.length).toBeGreaterThan(0));
        controller.abort(new DOMException('Changed theme', 'AbortError'));
        await expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
        expect(requestSignals.every((signal) => signal.aborted)).toBe(true);
        expect(ctx.drawImage).not.toHaveBeenCalled();
        expect(statuses).toEqual(['loading']);
    });

    it('times out a stalled tile and leaves the canvas untouched', async () => {
        vi.useFakeTimers();
        fetchMock.mockImplementation((_url: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
            signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
        }));
        const ctx = context(), rendering = satellite.drawFrameSatelliteMap(ctx, singleTile());
        await vi.advanceTimersByTimeAsync(25_000);
        await expect(rendering).resolves.toMatchObject({ status: 'unavailable', attribution: '' });
        expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('returns promptly during decoding and closes a bitmap produced after cancellation', async () => {
        const decoding = deferred<ImageBitmap>();
        decodeMock.mockReturnValueOnce(decoding.promise);
        const controller = new AbortController(), paper = singleTile(), ctx = context();
        const rendering = satellite.drawFrameSatelliteMap(ctx, paper, { signal: controller.signal });
        const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(decodeMock).toHaveBeenCalledOnce());
        controller.abort(new DOMException('Replaced preview', 'AbortError'));
        await rejected;
        const late = bitmap('late');
        decoding.resolve(late);
        await vi.waitFor(() => expect(late.close).toHaveBeenCalledOnce());
        expect(ctx.drawImage).not.toHaveBeenCalled();
        await expect(satellite.drawFrameSatelliteMap(ctx, paper)).resolves.toMatchObject({ status: 'ready' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('rechecks cancellation when a decode finishes before any drawing or cache insertion', async () => {
        const controller = new AbortController(), decoded = bitmap('cancelled');
        decodeMock.mockImplementationOnce(async () => {
            controller.abort(new DOMException('Replaced viewport', 'AbortError'));
            return decoded;
        });
        const ctx = context();
        await expect(satellite.drawFrameSatelliteMap(ctx, singleTile(), { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(decoded.close).toHaveBeenCalledOnce());
        expect(ctx.drawImage).not.toHaveBeenCalled();
        await expect(satellite.drawFrameSatelliteMap(ctx, singleTile())).resolves.toMatchObject({ status: 'ready' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not commit a staged mosaic after cancellation and releases its pixel allocation', async () => {
        const controller = new AbortController(), ctx = context(), statuses: string[] = [];
        const createCanvas = document.createElement.bind(document);
        vi.mocked(document.createElement).mockImplementationOnce((...args) => {
            const canvas = createCanvas(...args) as HTMLCanvasElement;
            vi.mocked(canvas.getContext('2d')!.drawImage).mockImplementationOnce(() => controller.abort(new DOMException('Replaced preview', 'AbortError')));
            return canvas;
        });
        await expect(satellite.drawFrameSatelliteMap(ctx, layout(), {
            signal: controller.signal, onStatus: (status) => statuses.push(status),
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(ctx.drawImage).not.toHaveBeenCalled();
        expect(mosaics[0].canvas.width).toBe(0);
        expect(mosaics[0].canvas.height).toBe(0);
        expect(statuses).toEqual(['loading']);
    });

    it('does not let cancellation of one generation cancel another generation of the same tile', async () => {
        const requests: Array<{ signal: AbortSignal; response: ReturnType<typeof deferred<Response>> }> = [];
        fetchMock.mockImplementation((_url: string, { signal }: RequestInit) => {
            const response = deferred<Response>();
            signal!.addEventListener('abort', () => response.reject(signal!.reason), { once: true });
            requests.push({ signal: signal!, response });
            return response.promise;
        });
        const controller = new AbortController(), paper = singleTile(), ctx = context();
        const first = satellite.drawFrameSatelliteMap(context(), paper, { signal: controller.signal });
        const second = satellite.drawFrameSatelliteMap(ctx, paper);
        await vi.waitFor(() => expect(requests).toHaveLength(2));
        const cancelled = expect(first).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort(new DOMException('Replaced preview', 'AbortError'));
        requests[1].response.resolve(new Response(new Blob(['tile'])));
        await cancelled;
        await expect(second).resolves.toMatchObject({ status: 'ready' });
        expect(ctx.drawImage).toHaveBeenCalledOnce();
    });

    it('bounds completed bitmap storage and evicts the least recently used tile', async () => {
        for (let index = 0; index < 384; index++) await satellite.drawFrameSatelliteMap(context(), singleTile(index));
        expect(fetchMock).toHaveBeenCalledTimes(384);
        const oldest = bitmaps[0], second = bitmaps[1];
        await satellite.drawFrameSatelliteMap(context(), singleTile(0));
        await satellite.drawFrameSatelliteMap(context(), singleTile(384));
        expect(fetchMock).toHaveBeenCalledTimes(385);
        expect(oldest.close).not.toHaveBeenCalled();
        expect(second.close).toHaveBeenCalledOnce();
        await satellite.drawFrameSatelliteMap(context(), singleTile(1));
        expect(fetchMock).toHaveBeenCalledTimes(386);
    });

    it('shares a completed bitmap after concurrent decodes and releases the duplicate', async () => {
        const requests = [deferred<ImageBitmap>(), deferred<ImageBitmap>()];
        decodeMock.mockReturnValueOnce(requests[0].promise).mockReturnValueOnce(requests[1].promise);
        const paper = singleTile(), first = context(), second = context();
        const renderingA = satellite.drawFrameSatelliteMap(first, paper);
        const renderingB = satellite.drawFrameSatelliteMap(second, paper);
        await vi.waitFor(() => expect(decodeMock).toHaveBeenCalledTimes(2));
        const retained = bitmap('retained'), duplicate = bitmap('duplicate');
        requests[0].resolve(retained);
        await renderingA;
        requests[1].resolve(duplicate);
        await renderingB;
        expect(vi.mocked(mosaics[0].context.drawImage).mock.calls[0][0]).toBe(retained);
        expect(vi.mocked(mosaics[1].context.drawImage).mock.calls[0][0]).toBe(retained);
        expect(duplicate.close).toHaveBeenCalledOnce();
        expect(retained.close).not.toHaveBeenCalled();
    });

    it('keeps an evicted bitmap alive while another viewport is still waiting to draw it', async () => {
        await satellite.drawFrameSatelliteMap(context(), singleTile());
        const retained = bitmaps[0], stalled = deferred<Response>();
        const paper = worldLayout(64.1 / 256, 64.1 / 256, 65.9 / 256, 64.9 / 256);
        paper.width = paper.mapRect.width = 128;
        fetchMock.mockImplementation(async (url: string) => url.endsWith('/8/65/64') ? stalled.promise : new Response(new Blob([url])));
        const ctx = context(), rendering = satellite.drawFrameSatelliteMap(ctx, paper);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/voyage/tools/route-frame/imagery/8/65/64', expect.anything()));
        for (let index = 128; index < 513; index++) await satellite.drawFrameSatelliteMap(context(), singleTile(index));
        expect(retained.close).not.toHaveBeenCalled();
        expect(ctx.drawImage).not.toHaveBeenCalled();
        stalled.resolve(new Response(new Blob(['last tile'])));
        await expect(rendering).resolves.toMatchObject({ status: 'ready' });
        expect(vi.mocked(mosaics.at(-1)!.context.drawImage).mock.calls[0][0]).toBe(retained);
        expect(retained.close).toHaveBeenCalledOnce();
    });
});
