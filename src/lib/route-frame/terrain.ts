import { base } from '$app/paths';
import { unzlibSync } from 'fflate';
import { frameDistanceMeters } from './track';
import { computeFrameTrackStatistics } from './metrics';
import { fetchFrameTerrainResource, withFrameTerrainTimeout } from './terrain-request';
import type { FramePoint, FrameTrack } from './types';

const TILE_SIZE = 256;
const MAX_TILES = 30;
const terrainCache = new Map<string, Float32Array>();
const terrainInflight = new Map<string, Promise<Float32Array>>();
const terrainRefreshState = new Map<string, 'failed' | 'reload-canonical'>();
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_FAILED_TILES = 256;
const TILE_TIMEOUT_MS = 45_000;
let terrainCacheBytes = 0;
export const FRAME_TERRAIN_ATTRIBUTION = 'Terrain Tiles (Mapzen, AWS Open Data)';
const knownElevation = (height: number | null): height is number => height !== null && Number.isFinite(height);

export type FrameTerrainEncoding = 'terrarium' | 'mapbox-rgb' | 'tianditu-int16';
export interface FrameTerrainTileFormat {
    encoding?: FrameTerrainEncoding;
    tileSize?: 150 | 256 | 512;
}

/** The server validates/decompresses Tianditu's 150×150 signed metre samples. */
export function decodeFrameTerrainInt16(bytes: Uint8Array): Float32Array {
    if (bytes.byteLength !== 150 * 150 * 2) throw new Error('FRAME_TERRAIN_DECODE');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const heights = new Float32Array(150 * 150);
    for (let index = 0; index < heights.length; index++) {
        const value = view.getInt16(index * 2, true);
        if (value < -12_000 || value > 10_000) throw new Error('FRAME_TERRAIN_NODATA');
        heights[index] = value;
    }
    return heights;
}

function aborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

const rgbHeight = (red: number, green: number, blue: number, encoding: FrameTerrainEncoding) => encoding === 'mapbox-rgb'
    ? -10_000 + (red * 65536 + green * 256 + blue) * 0.1
    : red * 256 + green + blue / 256 - 32768;

function imageBorder(width: number, height: number, tileSize: number, encoding: FrameTerrainEncoding): number {
    if (width === tileSize && height === tileSize) return 0;
    if (encoding === 'mapbox-rgb' && width === tileSize + 2 && height === tileSize + 2) return 1;
    throw new Error('FRAME_TERRAIN_IMAGE');
}

/** Decode data PNG bytes directly: image colour correction must never alter elevation RGB. */
export async function decodeFrameTerrainPng(bytes: Uint8Array, options: FrameTerrainTileFormat = {}): Promise<Float32Array> {
    const { encoding = 'terrarium', tileSize = TILE_SIZE } = options;
    if (!['terrarium', 'mapbox-rgb'].includes(encoding) || ![256, 512].includes(tileSize)) throw new Error('FRAME_TERRAIN_PNG');
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!signature.every((value, index) => bytes[index] === value) || bytes.length > 2_000_000) throw new Error('FRAME_TERRAIN_PNG');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks: Uint8Array[] = [];
    let channels = 0, width = 0, height = 0, total = 0;
    for (let offset = 8; offset + 12 <= bytes.length;) {
        const length = view.getUint32(offset);
        if (offset + length + 12 > bytes.length) throw new Error('FRAME_TERRAIN_PNG');
        const kind = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
        if (kind === 'IHDR') {
            if (length !== 13) throw new Error('FRAME_TERRAIN_PNG');
            width = view.getUint32(offset + 8); height = view.getUint32(offset + 12);
            channels = bytes[offset + 16] === 8 ? ({ 2: 3, 6: 4 } as Record<number, number>)[bytes[offset + 17]] ?? 0 : 0;
            if (bytes[offset + 18] || bytes[offset + 19] || bytes[offset + 20]) throw new Error('FRAME_TERRAIN_PNG');
        } else if (kind === 'IDAT') {
            chunks.push(bytes.slice(offset + 8, offset + 8 + length)); total += length;
        } else if (kind === 'IEND') break;
        offset += length + 12;
    }
    if (!channels || !total) throw new Error('FRAME_TERRAIN_PNG');
    let border: number;
    try { border = imageBorder(width, height, tileSize, encoding); }
    catch { throw new Error('FRAME_TERRAIN_PNG'); }
    const compressed = new Uint8Array(total);
    let cursor = 0;
    for (const chunk of chunks) { compressed.set(chunk, cursor); cursor += chunk.length; }
    const expected = height * (width * channels + 1);
    let decoded: Uint8Array;
    try {
        // The extra byte detects overflow: fflate deliberately truncates a supplied output buffer.
        decoded = unzlibSync(compressed, { out: new Uint8Array(expected + 1) });
        if (decoded.length !== expected) throw new Error('FRAME_TERRAIN_PNG');
        // Unlike DecompressionStream, fflate does not validate the zlib checksum.
        let a = 1, b = 0;
        for (let index = 0; index < decoded.length; index++) { a = (a + decoded[index]) % 65521; b = (b + a) % 65521; }
        const checksum = new DataView(compressed.buffer, compressed.byteOffset, compressed.byteLength).getUint32(compressed.length - 4);
        if (((b << 16 | a) >>> 0) !== checksum) throw new Error('FRAME_TERRAIN_PNG');
    } catch { throw new Error('FRAME_TERRAIN_PNG'); }
    const elevations = new Float32Array(tileSize * tileSize);
    const stride = width * channels;
    let previous = new Uint8Array(stride), row = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
        const offset = y * (stride + 1), filter = decoded[offset];
        if (filter > 4) throw new Error('FRAME_TERRAIN_PNG');
        for (let x = 0; x < stride; x++) {
            const left = x >= channels ? row[x - channels] : 0;
            const up = previous[x], upperLeft = x >= channels ? previous[x - channels] : 0;
            let predictor = 0;
            if (filter === 1) predictor = left;
            if (filter === 2) predictor = up;
            if (filter === 3) predictor = Math.floor((left + up) / 2);
            if (filter === 4) {
                const estimate = left + up - upperLeft;
                const dl = Math.abs(estimate - left), du = Math.abs(estimate - up), dc = Math.abs(estimate - upperLeft);
                predictor = dl <= du && dl <= dc ? left : du <= dc ? up : upperLeft;
            }
            row[x] = (decoded[offset + 1 + x] + predictor) & 255;
        }
        if (y >= border && y < border + tileSize) for (let x = 0; x < tileSize; x++) {
            const offset = (x + border) * channels;
            elevations[(y - border) * tileSize + x] = encoding === 'mapbox-rgb' && channels === 4 && row[offset + 3] === 0
                ? NaN : rgbHeight(row[offset], row[offset + 1], row[offset + 2], encoding);
        }
        [row, previous] = [previous, row];
    }
    return elevations;
}

/** Preserve the original 256px Terrarium contract used by track statistics. */
export function decodeTerrariumPng(bytes: Uint8Array): Promise<Float32Array> {
    return decodeFrameTerrainPng(bytes);
}

function canvasTerrainPixels(image: CanvasImageSource, width: number, height: number, tileSize: 256 | 512): Float32Array {
    let canvas: HTMLCanvasElement | undefined;
    try {
        const border = imageBorder(width, height, tileSize, 'mapbox-rgb');
        canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        let context: CanvasRenderingContext2D | null;
        try { context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' }); }
        catch { context = canvas.getContext('2d'); }
        if (!context) throw new Error('FRAME_TERRAIN_IMAGE');
        context.imageSmoothingEnabled = false;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(border, border, tileSize, tileSize);
        const elevations = new Float32Array(tileSize * tileSize);
        for (let index = 0; index < elevations.length; index++) {
            const offset = index * 4;
            // Canvas may round premultiplied RGB at fractional alpha; data samples must be opaque or absent.
            if (data[offset + 3] !== 0 && data[offset + 3] !== 255) throw new Error('FRAME_TERRAIN_IMAGE');
            elevations[index] = data[offset + 3] === 0 ? NaN : rgbHeight(data[offset], data[offset + 1], data[offset + 2], 'mapbox-rgb');
        }
        return elevations;
    } finally {
        if (canvas) { canvas.width = 0; canvas.height = 0; }
    }
}

/** Image has no colour-conversion opt-out; accept only profile-free lossless data for this fallback. */
function losslessWebpWithoutProfile(bytes: Uint8Array): boolean {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 20 || view.getUint32(4, true) + 8 !== bytes.length) return false;
    let lossless = false;
    for (let offset = 12; offset + 8 <= bytes.length;) {
        const kind = String.fromCharCode(...bytes.subarray(offset, offset + 4));
        const size = view.getUint32(offset + 4, true), end = offset + 8 + size;
        if (end > bytes.length || ['ICCP', 'EXIF', 'ANIM', 'ANMF', 'VP8 '].includes(kind)) return false;
        if (kind === 'VP8L') lossless = true;
        offset = end + (size % 2);
        if (offset === bytes.length) return lossless;
    }
    return false;
}

async function imageTerrainWebp(bytes: Uint8Array, tileSize: 256 | 512, signal?: AbortSignal): Promise<Float32Array> {
    if (!losslessWebpWithoutProfile(bytes) || typeof Image === 'undefined'
        || typeof URL.createObjectURL !== 'function') throw new Error('FRAME_TERRAIN_IMAGE');
    aborted(signal);
    const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'image/webp' }));
    const image = new Image();
    try {
        await new Promise<void>((resolve, reject) => {
            const cleanup = () => { image.onload = null; image.onerror = null; signal?.removeEventListener('abort', cancel); };
            const cancel = () => { cleanup(); image.src = ''; reject(new DOMException('Aborted', 'AbortError')); };
            image.onload = () => { cleanup(); resolve(); };
            image.onerror = () => { cleanup(); reject(new Error('FRAME_TERRAIN_IMAGE')); };
            signal?.addEventListener('abort', cancel, { once: true });
            image.src = url;
            if (signal?.aborted) cancel();
        });
        aborted(signal);
        return canvasTerrainPixels(image, image.naturalWidth, image.naturalHeight, tileSize);
    } finally { image.src = ''; URL.revokeObjectURL(url); }
}

/** Read native data pixels; an unavailable bitmap API may fall back to a bounded object URL. */
async function decodeTerrainWebp(bytes: Uint8Array, tileSize: 256 | 512, signal?: AbortSignal): Promise<Float32Array> {
    if (bytes.length > 2_000_000 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF'
        || String.fromCharCode(...bytes.subarray(8, 12)) !== 'WEBP') throw new Error('FRAME_TERRAIN_IMAGE');
    aborted(signal);
    if (typeof createImageBitmap === 'function') {
        let bitmap: ImageBitmap | undefined;
        try {
            bitmap = await createImageBitmap(new Blob([bytes.slice().buffer], { type: 'image/webp' }), {
                premultiplyAlpha: 'none', colorSpaceConversion: 'none',
            });
            aborted(signal);
            return canvasTerrainPixels(bitmap, bitmap.width, bitmap.height, tileSize);
        } catch { aborted(signal); }
        finally { bitmap?.close(); }
    }
    return imageTerrainWebp(bytes, tileSize, signal);
}

function rememberTerrainTile(key: string, heights: Float32Array): void {
    const previous = terrainCache.get(key);
    if (previous) terrainCacheBytes -= previous.byteLength;
    terrainCache.delete(key);
    terrainCache.set(key, heights); terrainCacheBytes += heights.byteLength;
    while (terrainCacheBytes > MAX_CACHE_BYTES) {
        const oldest = terrainCache.keys().next().value!;
        terrainCacheBytes -= terrainCache.get(oldest)!.byteLength;
        terrainCache.delete(oldest);
    }
}

function markTerrainTileForRefresh(url: string, state: 'failed' | 'reload-canonical' = 'failed'): void {
    terrainRefreshState.delete(url); terrainRefreshState.set(url, state);
    while (terrainRefreshState.size > MAX_FAILED_TILES) terrainRefreshState.delete(terrainRefreshState.keys().next().value!);
}

/** Preserve source parameters and fragments while replacing only the fixed same-origin retry flag. */
function refreshedTerrainTileUrl(url: string): string {
    const fragment = url.indexOf('#'), resource = fragment < 0 ? url : url.slice(0, fragment);
    const hash = fragment < 0 ? '' : url.slice(fragment);
    const query = resource.indexOf('?'), path = query < 0 ? resource : resource.slice(0, query);
    const parameters = query < 0 ? [] : resource.slice(query + 1).split('&').filter(parameter => parameter && !/^retry(?:=|$)/.test(parameter));
    parameters.push('retry=1');
    return `${path}?${parameters.join('&')}${hash}`;
}

/** Cancelling one consumer never aborts another consumer of the same finite shared task. */
function waitForTerrainTile(task: Promise<Float32Array>, signal?: AbortSignal): Promise<Float32Array> {
    aborted(signal);
    if (!signal) return task;
    return new Promise((resolve, reject) => {
        const cancel = () => { signal.removeEventListener('abort', cancel); reject(new DOMException('Aborted', 'AbortError')); };
        signal.addEventListener('abort', cancel, { once: true });
        task.then(value => { signal.removeEventListener('abort', cancel); resolve(value); }, error => {
            signal.removeEventListener('abort', cancel); reject(error);
        });
    });
}

/** LRU raw DEM cache with finite shared requests, independent of an individual preview's lifetime. */
export async function loadFrameTerrainTile(url: string, options: FrameTerrainTileFormat & { signal?: AbortSignal; fetcher?: typeof fetch } = {}): Promise<Float32Array> {
    aborted(options.signal);
    const { encoding = 'terrarium', tileSize = TILE_SIZE } = options;
    const key = `${encoding}/${tileSize}:${url}`;
    const heights = terrainCache.get(key);
    if (heights) {
        terrainCache.delete(key); terrainCache.set(key, heights);
        return heights;
    }
    let task = terrainInflight.get(key);
    if (!task) {
        const recovery = terrainRefreshState.get(url), refresh = recovery === 'failed';
        task = withFrameTerrainTimeout(async signal => {
            const response = await fetchFrameTerrainResource(refresh ? refreshedTerrainTileUrl(url) : url, {
                signal, fetcher: options.fetcher, ...(recovery ? { cache: 'reload' as const } : {}),
            });
            const bytes = new Uint8Array(await response.arrayBuffer());
            aborted(signal);
            let decoded: Float32Array;
            if (encoding === 'tianditu-int16') {
                if (tileSize !== 150) throw new Error('FRAME_TERRAIN_DECODE');
                decoded = decodeFrameTerrainInt16(bytes);
            } else {
                if (tileSize === 150) throw new Error('FRAME_TERRAIN_IMAGE');
                decoded = bytes[0] === 137 || encoding === 'terrarium'
                    ? await decodeFrameTerrainPng(bytes, { encoding, tileSize })
                    : await decodeTerrainWebp(bytes, tileSize, signal);
            }
            aborted(signal);
            return decoded;
        }, { timeoutMs: TILE_TIMEOUT_MS }).then(decoded => {
            // Let the caller reject incomplete coverage, but do not make a transient NoData response sticky.
            if (decoded.every(height => Number.isFinite(height) && height >= -12_000 && height <= 10_000)) {
                rememberTerrainTile(key, decoded);
                // The forced URL is no-store: a later miss must also replace any old canonical browser response.
                if (refresh) markTerrainTileForRefresh(url, 'reload-canonical');
                else terrainRefreshState.delete(url);
            } else markTerrainTileForRefresh(url);
            return decoded;
        }, error => {
            if (!(error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) markTerrainTileForRefresh(url);
            throw error;
        });
        terrainInflight.set(key, task);
        // Keep cleanup handled even when every waiting preview has been cancelled.
        void task.then(() => terrainInflight.delete(key), () => terrainInflight.delete(key));
    }
    return waitForTerrainTile(task, options.signal);
}

const worldX = (longitude: number, zoom: number) => (longitude + 180) / 360 * 2 ** zoom * TILE_SIZE;
const worldY = (latitude: number, zoom: number) => {
    const radians = Math.max(-85.05, Math.min(85.05, latitude)) * Math.PI / 180;
    return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * 2 ** zoom * TILE_SIZE;
};

export function getFrameTerrainPlan(track: FrameTrack) {
    const points = track.segments.flat();
    if (!points.length) throw new Error('FRAME_NO_POINTS');
    const anchor = points[0].lon;
    const unwrap = (longitude: number) => anchor + ((longitude - anchor + 540) % 360) - 180;
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const point of points) {
        west = Math.min(west, unwrap(point.lon)); east = Math.max(east, unwrap(point.lon));
        south = Math.min(south, point.lat); north = Math.max(north, point.lat);
    }
    let zoom = 15;
    let bounds;
    for (; zoom >= 0; zoom--) {
        const limit = 2 ** zoom - 1;
        bounds = {
            left: Math.floor(worldX(west - 0.002, zoom) / TILE_SIZE),
            right: Math.floor(worldX(east + 0.002, zoom) / TILE_SIZE),
            top: Math.max(0, Math.min(limit, Math.floor(worldY(north + 0.002, zoom) / TILE_SIZE))),
            bottom: Math.max(0, Math.min(limit, Math.floor(worldY(south - 0.002, zoom) / TILE_SIZE))),
        };
        if ((bounds.right - bounds.left + 1) * (bounds.bottom - bounds.top + 1) <= MAX_TILES) break;
    }
    if (!bounds || zoom < 0) throw new Error('FRAME_TERRAIN_BOUNDS');
    const tiles = [];
    for (let x = bounds.left; x <= bounds.right; x++) for (let y = bounds.top; y <= bounds.bottom; y++) {
        const wrappedX = ((x % 2 ** zoom) + 2 ** zoom) % 2 ** zoom;
        tiles.push({ x, y, wrappedX, url: `${base}/tools/route-frame/terrain/terrarium/${zoom}/${wrappedX}/${y}` });
    }
    return { zoom, tiles, unwrap };
}

function gaussian(values: number[], sigma: number, closed: boolean): number[] {
    if (sigma < 0.5 || values.length < 2) return values.slice();
    const radius = Math.ceil(3 * sigma);
    const weights = Array.from({ length: radius * 2 + 1 }, (_, index) => Math.exp(-((index - radius) ** 2) / (2 * sigma * sigma)));
    const sum = weights.reduce((total, weight) => total + weight, 0);
    return values.map((_, index) => {
        let total = 0;
        for (let offset = -radius; offset <= radius; offset++) {
            const source = closed ? ((index + offset) % values.length + values.length) % values.length : Math.max(0, Math.min(values.length - 1, index + offset));
            total += values[source] * weights[offset + radius];
        }
        return total / sum;
    });
}

/** Explicit presentation filtering; canonical measurements and statistics stay untouched. */
export function smoothFrameElevation(track: FrameTrack, source: 'file' | 'terrain'): FrameTrack {
    let known = false;
    const segments = track.segments.map((segment) => {
        if (!segment.length) return [];
        if (segment.some((point) => !knownElevation(point.elevation))) {
            known ||= segment.some((point) => knownElevation(point.elevation));
            return segment.map((point) => ({ ...point, elevation: knownElevation(point.elevation) ? point.elevation : null }));
        }
        let length = 0;
        for (let index = 1; index < segment.length; index++) length += frameDistanceMeters(segment[index - 1], segment[index]);
        const step = Math.max(2, track.samplingStepM ?? length / Math.max(1, segment.length - 1));
        const closed = length > 1000 && frameDistanceMeters(segment[0], segment[segment.length - 1]) < Math.max(60, length * 0.01);
        const half = (Math.round(100 / step) | 1) >> 1;
        const values = segment.map((point) => point.elevation!);
        const medians = values.map((_, index) => {
            const window = [];
            for (let offset = -half; offset <= half; offset++) {
                const position = closed ? ((index + offset) % values.length + values.length) % values.length : Math.max(0, Math.min(values.length - 1, index + offset));
                window.push(values[position]);
            }
            window.sort((a, b) => a - b);
            return window[Math.floor(window.length / 2)];
        });
        const filtered = gaussian(medians, 10 / step, closed);
        known = true;
        return segment.map((point, index) => ({ ...point, elevation: filtered[index] }));
    });
    // Display samples include elevation values; select them again after a correction.
    return { ...track, segments, measurementSegments: track.measurementSegments ?? track.segments,
        displaySegments: undefined, displayPointCount: undefined,
        elevationSource: known ? track.elevationSource && track.elevationSource !== 'none' ? track.elevationSource : source : 'none' };
}

/** Complete source measurements only; independent segments never create a climb between recordings. */
function elevationStatistics(segments: FramePoint[][]): Pick<FrameTrack, 'ascentM' | 'minElevation' | 'maxElevation'> {
    if (segments.some(segment => segment.some(point => !knownElevation(point.elevation)))) {
        throw new Error('FRAME_TERRAIN_INCOMPLETE');
    }
    const { ascentM, minElevation, maxElevation } = computeFrameTrackStatistics(segments);
    return { ascentM, minElevation, maxElevation };
}

/** Fill absent file heights only. Public terrain tiles never receive the local GPX. */
export async function resolveFrameElevation(track: FrameTrack, options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}): Promise<FrameTrack> {
    const { signal, fetcher = fetch } = options;
    aborted(signal);
    const measurements = track.measurementSegments ?? track.segments;
    const hasFileElevation = measurements.some((segment) => segment.some((point) => knownElevation(point.elevation)));
    const hasMissingElevation = measurements.some((segment) => segment.some((point) => !knownElevation(point.elevation)));
    const existingSource = track.elevationSource === 'terrain' || track.elevationSource === 'mixed' ? track.elevationSource : 'file';
    const original: FrameTrack = { ...track, measurementSegments: measurements,
        elevationSource: hasFileElevation ? existingSource : 'none' as const };
    // A valid recorded elevation profile needs no network or replacement by a lower-resolution DEM.
    if (!hasMissingElevation) return original;
    const plan = getFrameTerrainPlan({ ...track,
        segments: measurements.map((segment) => segment.filter((point) => !knownElevation(point.elevation))).filter((segment) => segment.length) });
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    // Thirty tiles require five waves; each tile includes two bounded network attempts and decoding.
    const timeout = setTimeout(() => controller.abort(), Math.ceil(plan.tiles.length / 6) * TILE_TIMEOUT_MS + 5_000);
    try {
        const tiles = new Map<string, Float32Array>();
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(6, plan.tiles.length) }, async () => {
            while (cursor < plan.tiles.length) {
                const tile = plan.tiles[cursor++];
                aborted(controller.signal);
                const heights = await loadFrameTerrainTile(tile.url, { signal: controller.signal, fetcher });
                tiles.set(`${tile.x}/${tile.y}`, heights);
            }
        }));
        aborted(controller.signal);
        const pixel = (x: number, y: number) => {
            const tileX = Math.floor(x / TILE_SIZE), tileY = Math.floor(y / TILE_SIZE);
            const height = tiles.get(`${tileX}/${tileY}`)?.[(y - tileY * TILE_SIZE) * TILE_SIZE + x - tileX * TILE_SIZE] ?? NaN;
            return Number.isFinite(height) && height >= -12_000 && height <= 10_000 ? height : NaN;
        };
        const heightAt = (point: FramePoint) => {
            if (knownElevation(point.elevation)) return { ...point };
            const x = worldX(plan.unwrap(point.lon), plan.zoom) - 0.5, y = worldY(point.lat, plan.zoom) - 0.5;
            const left = Math.floor(x), top = Math.floor(y), dx = x - left, dy = y - top;
            const elevation = (pixel(left, top) * (1 - dx) + pixel(left + 1, top) * dx) * (1 - dy) + (pixel(left, top + 1) * (1 - dx) + pixel(left + 1, top + 1) * dx) * dy;
            if (!Number.isFinite(elevation) || elevation < -12_000 || elevation > 10_000) throw new Error('FRAME_TERRAIN_INCOMPLETE');
            return { ...point, elevation };
        };
        const segments = measurements.map((segment) => segment.map(heightAt));
        return { ...track, ...elevationStatistics(segments), segments, measurementSegments: segments,
            pointCount: segments.reduce((count, segment) => count + segment.length, 0),
            displaySegments: undefined, displayPointCount: undefined,
            elevationSource: hasFileElevation ? 'mixed' : 'terrain' };
    } catch (error) {
        aborted(signal);
        // Missing DEM cannot turn a partial file into a complete recorded statistic.
        return original;
    } finally {
        controller.abort(); clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
    }
}
