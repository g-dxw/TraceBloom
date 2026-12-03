import { frameDistanceMeters } from './track';
import { computeFrameTrackStatistics } from './metrics';
import type { FramePoint, FrameTrack } from './types';

const TILE_SIZE = 256;
const MAX_TILES = 30;
const terrainCache = new Map<string, Float32Array>();
const MAX_CACHE = 32;
export const FRAME_TERRAIN_ATTRIBUTION = 'Terrain Tiles (Mapzen, AWS Open Data)';
const knownElevation = (height: number | null): height is number => height !== null && Number.isFinite(height);

function aborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** Decode data PNG bytes directly: image colour correction must never alter elevation RGB. */
export async function decodeTerrariumPng(bytes: Uint8Array): Promise<Float32Array> {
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
    if (!channels || width !== TILE_SIZE || height !== TILE_SIZE || !total) throw new Error('FRAME_TERRAIN_PNG');
    const compressed = new Uint8Array(total);
    let cursor = 0;
    for (const chunk of chunks) { compressed.set(chunk, cursor); cursor += chunk.length; }
    const expected = height * (width * channels + 1);
    const decoded = new Uint8Array(expected);
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    cursor = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (cursor + value.length > expected) throw new Error('FRAME_TERRAIN_PNG');
            decoded.set(value, cursor); cursor += value.length;
        }
        if (cursor !== expected) throw new Error('FRAME_TERRAIN_PNG');
    } finally { await reader.cancel(); }
    const elevations = new Float32Array(width * height);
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
        for (let x = 0; x < width; x++) elevations[y * width + x] = row[x * channels] * 256 + row[x * channels + 1] + row[x * channels + 2] / 256 - 32768;
        [row, previous] = [previous, row];
    }
    return elevations;
}

/** Shared raw DEM cache; callers own cancellation and request timeouts. */
export async function loadFrameTerrainTile(url: string, options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}): Promise<Float32Array> {
    aborted(options.signal);
    let heights = terrainCache.get(url);
    if (!heights) {
        const response = await (options.fetcher ?? fetch)(url, { signal: options.signal });
        if (!response.ok) throw new Error('FRAME_TERRAIN_HTTP');
        heights = await decodeTerrariumPng(new Uint8Array(await response.arrayBuffer()));
        aborted(options.signal);
        terrainCache.set(url, heights);
        while (terrainCache.size > MAX_CACHE) terrainCache.delete(terrainCache.keys().next().value!);
    }
    return heights;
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
        tiles.push({ x, y, wrappedX, url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${wrappedX}/${y}.png` });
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
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    // Large routes may need five sequential batches of public tiles.
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
        const plan = getFrameTerrainPlan({ ...track,
            segments: measurements.map((segment) => segment.filter((point) => !knownElevation(point.elevation))).filter((segment) => segment.length) });
        const tiles = new Map<string, Float32Array>();
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(6, plan.tiles.length) }, async () => {
            while (cursor < plan.tiles.length) {
                const tile = plan.tiles[cursor++];
                aborted(controller.signal);
                const tileSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
                const heights = await loadFrameTerrainTile(tile.url, { signal: tileSignal, fetcher });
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
