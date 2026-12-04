import { base } from '$app/paths';
import { frameMapWorldPoint, type FrameMapTile } from './map';
import type { FrameLayout } from './types';
import { FRAME_IMAGERY_PROVIDERS, orderFrameImageryProviders, type FrameImageryProvider, type FrameImageryProviderId } from './imagery-providers';

export const FRAME_SATELLITE_ATTRIBUTION = '© 天地图';
const TILE_SIZE = 256;
const MAX_ZOOM = 18;
const MIN_TILES = 64;
// A render can hold at most 96 MiB of decoded tiles and a 96 MiB mosaic.
const MAX_TILES = 384;
const MAX_TILE_AXIS = 32;
// Keep a complete maximum-sized viewport reusable during design-only edits.
const MAX_CACHED_TILES = MAX_TILES;
const FETCH_CONCURRENCY = 6;
const REQUEST_TIMEOUT_MS = 25_000;
const RENDER_TIMEOUT_MS = 60_000;
const MAX_CACHED_CEILINGS = 32;
const CEILING_TTL_MS = 10 * 60_000;
const SOURCES_TTL_MS = 60_000;

type SatelliteProvider = FrameImageryProvider & { legacy?: boolean };
let cachedSources: { providers: SatelliteProvider[]; expiresAt: number } | undefined;

/** Cache completed metadata only: cancellation belongs to each render generation. */
async function getSatelliteProviders(layout: FrameLayout, signal: AbortSignal): Promise<SatelliteProvider[]> {
    if (cachedSources && cachedSources.expiresAt > Date.now()) {
        return cachedSources.providers[0]?.legacy ? cachedSources.providers : orderFrameImageryProviders(cachedSources.providers, layout.bounds);
    }
    let providers: SatelliteProvider[] | undefined;
    try {
        const response = await cancellableTask(fetch(`${base}/tools/route-frame/imagery/sources`, { signal }), signal);
        aborted(signal);
        if (response.ok) {
            const metadata = await cancellableTask(response.json(), signal);
            if (Array.isArray(metadata?.providers)) {
                providers = metadata.providers.filter((provider: FrameImageryProvider) => provider &&
                    ['tianditu', 'esri', 'eox'].includes(provider.id) && typeof provider.attribution === 'string' &&
                    provider.attribution.trim() && Number.isInteger(provider.maxZoom) && provider.maxZoom >= 0 && provider.maxZoom <= MAX_ZOOM);
            }
        } else if (response.status === 404 && !cachedSources) {
            // Compatibility with deployments that still expose only the original tile endpoint.
            providers = [{ id: 'tianditu', attribution: FRAME_SATELLITE_ATTRIBUTION, maxZoom: MAX_ZOOM, legacy: true }];
        }
    } catch { aborted(signal); }
    // A metadata outage must not prevent reuse of already decoded imagery.
    providers ??= cachedSources?.providers ?? [FRAME_IMAGERY_PROVIDERS.eox];
    aborted(signal);
    cachedSources = { providers, expiresAt: Date.now() + SOURCES_TTL_MS };
    return providers[0]?.legacy ? providers : orderFrameImageryProviders(providers, layout.bounds);
}

export interface FrameSatellitePlan {
    zoom: number;
    tiles: FrameMapTile[];
    world: { left: number; top: number; right: number; bottom: number; width: number; height: number };
}

export interface FrameSatelliteResult {
    status: 'ready' | 'unavailable';
    provider?: FrameImageryProviderId;
    attribution: string;
    zoom: number;
    tiles: number;
}

/** Choose the lowest sufficient zoom within an output-sized, bounded tile budget. */
export function getFrameSatellitePlan(layout: FrameLayout, pixelRatio = 3, maxZoom = MAX_ZOOM): FrameSatellitePlan {
    const { west, south, east, north } = layout.bounds;
    const { x, y, width, height } = layout.mapRect;
    if (![west, south, east, north, x, y, width, height, pixelRatio].every(Number.isFinite)
        || width <= 0 || height <= 0 || pixelRatio <= 0 || !Number.isInteger(maxZoom)
        || maxZoom < 0 || maxZoom > MAX_ZOOM) throw new Error('Invalid satellite viewport');
    const continuousEast = east < west ? east + 360 : east;
    const topLeft = frameMapWorldPoint(north, west);
    const bottomRight = frameMapWorldPoint(south, continuousEast);
    const world = {
        left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y,
        width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y,
    };
    if (!(world.width > 0 && world.width <= 1.000001 && world.height > 0)) throw new Error('Invalid satellite extent');
    const resolution = Math.max(width * pixelRatio / (TILE_SIZE * world.width), height * pixelRatio / (TILE_SIZE * world.height));
    // Rounding the requested zoom up can double either target dimension; the
    // extra tile accounts for grid alignment. Small previews keep the existing
    // budget, while print output can retain real source detail. Source maxZoom
    // still limits lower-resolution imagery such as EOX.
    const tileBudget = Math.max(MIN_TILES, Math.min(MAX_TILES,
        (Math.ceil(2 * width * pixelRatio / TILE_SIZE) + 1)
        * (Math.ceil(2 * height * pixelRatio / TILE_SIZE) + 1)));
    // The tolerance prevents a round trip through latitude from promoting an exact power of two.
    const requestedZoom = Math.max(0, Math.min(maxZoom, Math.ceil(Math.log2(resolution) - 1e-10)));
    for (let zoom = requestedZoom; zoom >= 0; zoom--) {
        const count = 2 ** zoom;
        const minX = Math.floor(world.left * count);
        const maxX = Math.ceil(world.right * count) - 1;
        const minY = Math.max(0, Math.floor(world.top * count));
        const maxY = Math.min(count - 1, Math.ceil(world.bottom * count) - 1);
        const columns = maxX - minX + 1;
        const rows = Math.max(0, maxY - minY + 1);
        // Also bound long, thin canvases to 8192 pixels on either axis.
        if (columns * rows > tileBudget || columns > MAX_TILE_AXIS || rows > MAX_TILE_AXIS) continue;
        const tiles: FrameMapTile[] = [];
        if (rows) for (let x = minX; x <= maxX; x++) {
            for (let y = minY; y <= maxY; y++) {
                tiles.push({ z: zoom, x, y, wrappedX: ((x % count) + count) % count });
            }
        }
        return { zoom, tiles, world };
    }
    throw new Error('Unable to plan satellite tiles');
}

function abortReason(signal: AbortSignal): unknown {
    return signal.reason ?? new DOMException('Satellite rendering aborted', 'AbortError');
}

function aborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw abortReason(signal);
}

/** Keep time limits effective even when a fetch wrapper does not forward cancellation. */
function cancellableTask<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const cancel = () => {
            settled = true;
            signal.removeEventListener('abort', cancel);
            reject(abortReason(signal));
        };
        signal.addEventListener('abort', cancel, { once: true });
        task.then((value) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', cancel);
            resolve(value);
        }, (error) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', cancel);
            reject(error);
        });
        if (signal.aborted) cancel();
    });
}

interface BitmapLease {
    bitmap: ImageBitmap;
    references: number;
    cached: boolean;
}

// Only completed decodes are shared. Each generation owns its pending requests and cancellation.
const tileCache = new Map<string, BitmapLease>();
const zoomCeilings = new Map<string, { zoom: number; expiresAt: number }>();
const sourceChoices = new Map<string, { id: FrameImageryProvider['id']; expiresAt: number }>();

function viewportKey(layout: FrameLayout): string {
    const { west, south, east, north } = layout.bounds;
    return JSON.stringify([west, south, east, north]);
}

function getZoomCeiling(key: string): number | undefined {
    const cached = zoomCeilings.get(key);
    if (!cached) return;
    zoomCeilings.delete(key);
    if (cached.expiresAt <= Date.now()) return;
    zoomCeilings.set(key, cached);
    return cached.zoom;
}

function cacheZoomCeiling(key: string, zoom: number): void {
    const existing = getZoomCeiling(key);
    // A concurrent, higher-resolution generation may have learned a lower ceiling.
    if (existing !== undefined && existing <= zoom) return;
    zoomCeilings.set(key, { zoom, expiresAt: Date.now() + CEILING_TTL_MS });
    while (zoomCeilings.size > MAX_CACHED_CEILINGS) zoomCeilings.delete(zoomCeilings.keys().next().value!);
}

class SatelliteCoverageError extends Error {}

function acquireCachedTile(url: string): BitmapLease | undefined {
    const cached = tileCache.get(url);
    if (cached) {
        tileCache.delete(url);
        tileCache.set(url, cached);
        cached.references++;
    }
    return cached;
}

function cacheTile(url: string, bitmap: ImageBitmap): BitmapLease {
    const existing = acquireCachedTile(url);
    if (existing) {
        bitmap.close();
        return existing;
    }
    const lease = { bitmap, references: 1, cached: true };
    tileCache.set(url, lease);
    while (tileCache.size > MAX_CACHED_TILES) {
        const oldestUrl = tileCache.keys().next().value!;
        const oldest = tileCache.get(oldestUrl)!;
        tileCache.delete(oldestUrl);
        oldest.cached = false;
        if (!oldest.references) oldest.bitmap.close();
    }
    return lease;
}

function releaseTile(lease: BitmapLease): void {
    lease.references--;
    if (!lease.cached && !lease.references) lease.bitmap.close();
}

/** Image decoding itself cannot be cancelled; close any result arriving after cancellation. */
function decodeBitmap(blob: Blob, signal: AbortSignal): Promise<ImageBitmap> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const cancel = () => {
            settled = true;
            signal.removeEventListener('abort', cancel);
            reject(abortReason(signal));
        };
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) { cancel(); return; }
        Promise.resolve().then(() => createImageBitmap(blob)).then((bitmap) => {
            if (settled) { bitmap.close(); return; }
            settled = true;
            signal.removeEventListener('abort', cancel);
            resolve(bitmap);
        }, (error) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', cancel);
            reject(error);
        });
    });
}

async function loadTile(tile: FrameMapTile, signal: AbortSignal, provider: SatelliteProvider): Promise<BitmapLease> {
    aborted(signal);
    const url = `${base}/tools/route-frame/imagery/${tile.z}/${tile.wrappedX}/${tile.y}${provider.legacy ? '' : `?provider=${provider.id}`}`;
    const cached = acquireCachedTile(url);
    if (cached) return cached;
    const controller = new AbortController();
    const cancel = () => controller.abort(abortReason(signal));
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(new DOMException('Satellite request timed out', 'TimeoutError')), REQUEST_TIMEOUT_MS);
    let bitmap: ImageBitmap | undefined;
    try {
        aborted(signal);
        const response = await cancellableTask(fetch(url, { signal: controller.signal }).then((response) => {
            if (controller.signal.aborted) {
                void response.body?.cancel().catch(() => {});
                throw abortReason(controller.signal);
            }
            return response;
        }), controller.signal);
        aborted(controller.signal);
        if (!response.ok) {
            if (response.status === 422) {
                let code: unknown;
                try { code = (await cancellableTask(response.json(), controller.signal))?.code; } catch { /* Other errors remain unavailable. */ }
                aborted(controller.signal);
                if (code === 'imagery_outside_coverage') throw new SatelliteCoverageError('Satellite zoom is outside imagery coverage');
            }
            throw new Error(`Satellite request failed: ${response.status}`);
        }
        const blob = await cancellableTask(response.blob(), controller.signal);
        aborted(controller.signal);
        bitmap = await decodeBitmap(blob, controller.signal);
        aborted(controller.signal);
        if (bitmap.width !== TILE_SIZE || bitmap.height !== TILE_SIZE) throw new Error('Invalid satellite tile dimensions');
        const lease = cacheTile(url, bitmap);
        bitmap = undefined;
        return lease;
    } finally {
        bitmap?.close();
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
    }
}

/** Each zoom is a separate atomic generation; failed levels never reach the mosaic. */
async function loadViewport(plan: FrameSatellitePlan, signal: AbortSignal, provider: SatelliteProvider): Promise<BitmapLease[]> {
    const loaded: Array<BitmapLease | undefined> = new Array(plan.tiles.length);
    const controller = new AbortController();
    const cancel = () => controller.abort(abortReason(signal));
    signal.addEventListener('abort', cancel, { once: true });
    let next = 0;
    try {
        aborted(signal);
        const workers = Array.from({ length: Math.min(FETCH_CONCURRENCY, plan.tiles.length) }, async () => {
            try {
                while (next < plan.tiles.length) {
                    aborted(controller.signal);
                    const index = next++;
                    loaded[index] = await loadTile(plan.tiles[index], controller.signal, provider);
                }
            } catch (error) {
                controller.abort(error);
                throw error;
            }
        });
        const results = await Promise.allSettled(workers);
        aborted(signal);
        const failed = results.find((result) => result.status === 'rejected');
        if (failed?.status === 'rejected') throw failed.reason;
        return loaded as BitmapLease[];
    } catch (error) {
        for (const lease of loaded) if (lease) releaseTile(lease);
        throw error;
    } finally {
        controller.abort();
        signal.removeEventListener('abort', cancel);
    }
}

/** Load all imagery before painting, using the same Mercator viewport as the route and terrain. */
export async function drawFrameSatelliteMap(
    context: CanvasRenderingContext2D,
    fullPageLayout: FrameLayout,
    options: {
        pixelRatio?: number;
        signal?: AbortSignal;
        onStatus?: (status: 'loading' | 'ready' | 'unavailable' | 'off') => void;
    } = {},
): Promise<FrameSatelliteResult> {
    let plan: FrameSatellitePlan | undefined;
    let mosaic: HTMLCanvasElement | undefined;
    let loaded: BitmapLease[] = [];
    const controller = new AbortController();
    const cancel = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(new DOMException('Satellite rendering timed out', 'TimeoutError')), RENDER_TIMEOUT_MS);
    try {
        aborted(options.signal);
        options.onStatus?.('loading');
        let providers = await getSatelliteProviders(fullPageLayout, controller.signal);
        const sourceKey = `${providers.map(provider => provider.id).join(',')}:${viewportKey(fullPageLayout)}`;
        const previousSource = sourceChoices.get(sourceKey);
        sourceChoices.delete(sourceKey);
        if (previousSource && previousSource.expiresAt > Date.now()) {
            sourceChoices.set(sourceKey, previousSource);
            providers = [...providers.filter(provider => provider.id === previousSource.id), ...providers.filter(provider => provider.id !== previousSource.id)];
        }
        let selectedProvider: SatelliteProvider | undefined;
        for (const provider of providers) {
            const key = `${provider.id}:${viewportKey(fullPageLayout)}`;
            let ceiling = Math.min(getZoomCeiling(key) ?? MAX_ZOOM, provider.maxZoom);
            let downgraded = false;
            // Each provider and each zoom is atomic. Never paint a partial source.
            while (true) {
                aborted(controller.signal);
                plan = getFrameSatellitePlan(fullPageLayout, options.pixelRatio, ceiling);
                if (!plan.tiles.length) throw new Error('Satellite viewport is outside the supported tile world');
                try {
                    loaded = await loadViewport(plan, controller.signal, provider);
                    selectedProvider = provider;
                    // Briefly remember a working source so design edits/export do not
                    // repeatedly wait on an unavailable primary provider.
                    sourceChoices.set(sourceKey, { id: provider.id, expiresAt: previousSource?.id === provider.id && previousSource.expiresAt > Date.now() ? previousSource.expiresAt : Date.now() + SOURCES_TTL_MS });
                    while (sourceChoices.size > MAX_CACHED_CEILINGS) sourceChoices.delete(sourceChoices.keys().next().value!);
                    if (downgraded) cacheZoomCeiling(key, plan.zoom);
                    break;
                } catch (error) {
                    aborted(controller.signal);
                    if (!(error instanceof SatelliteCoverageError) || plan.zoom === 0) break;
                    ceiling = plan.zoom - 1;
                    downgraded = true;
                }
            }
            if (selectedProvider) break;
        }
        if (!selectedProvider || !plan) throw new Error('Satellite imagery sources are unavailable');
        aborted(options.signal);
        aborted(controller.signal);
        const { mapRect } = fullPageLayout;
        const count = 2 ** plan.zoom;
        const minX = Math.min(...plan.tiles.map((tile) => tile.x));
        const maxX = Math.max(...plan.tiles.map((tile) => tile.x));
        const minY = Math.min(...plan.tiles.map((tile) => tile.y));
        const maxY = Math.max(...plan.tiles.map((tile) => tile.y));
        mosaic = document.createElement('canvas');
        mosaic.width = (maxX - minX + 1) * TILE_SIZE;
        mosaic.height = (maxY - minY + 1) * TILE_SIZE;
        const mosaicContext = mosaic.getContext('2d');
        if (!mosaicContext) throw new Error('FRAME_CANVAS_UNAVAILABLE');
        // Native-size copies land on integer pixels. Scaling neighbouring tiles
        // independently leaves antialiased, partially transparent edge pixels.
        // Resample only the completed mosaic so interior tile borders stay opaque.
        mosaicContext.imageSmoothingEnabled = false;
        for (let index = 0; index < plan.tiles.length; index++) {
            const tile = plan.tiles[index];
            mosaicContext.drawImage(loaded[index]!.bitmap, (tile.x - minX) * TILE_SIZE, (tile.y - minY) * TILE_SIZE);
        }
        aborted(options.signal);
        const x = mapRect.x + (minX / count - plan.world.left) / plan.world.width * mapRect.width;
        const y = mapRect.y + (minY / count - plan.world.top) / plan.world.height * mapRect.height;
        context.save();
        try {
            context.beginPath();
            context.rect(mapRect.x, mapRect.y, mapRect.width, mapRect.height);
            context.clip();
            context.drawImage(mosaic, x, y,
                (maxX - minX + 1) / (count * plan.world.width) * mapRect.width,
                (maxY - minY + 1) / (count * plan.world.height) * mapRect.height);
        } finally {
            context.restore();
        }
        options.onStatus?.('ready');
        return { status: 'ready', provider: selectedProvider.id, attribution: selectedProvider.attribution, zoom: plan.zoom, tiles: plan.tiles.length };
    } catch (error) {
        aborted(options.signal);
        options.onStatus?.('unavailable');
        return { status: 'unavailable', attribution: '', zoom: plan?.zoom ?? 0, tiles: plan?.tiles.length ?? 0 };
    } finally {
        if (mosaic) { mosaic.width = 0; mosaic.height = 0; }
        clearTimeout(timeout);
        controller.abort();
        options.signal?.removeEventListener('abort', cancel);
        for (const lease of loaded) if (lease) releaseTile(lease);
    }
}
