import { base } from '$app/paths';
import { BUNDLED_FRAME_TERRAIN as bundledTerrain } from './bundled-terrain';
import { loadFrameTerrainTile } from './terrain';
import { drawFrameTerrainShade } from './hillshade';
import { getFrameContourStyle } from './contour-style';
import type { FrameContourStatus, FrameLayout, FrameTheme } from './types';

export type { FrameContourStatus } from './types';
export const FRAME_CONTOUR_ATTRIBUTION = 'Terrain Tiles (Mapzen, AWS Open Data; USGS, NOAA)';
const TILE_SIZE = 256;
const MAX_TILES = 30;
const MAX_GRID_WIDTH = 320;
const MAX_GRID_HEIGHT = 480;
const MAX_SEGMENTS = 120_000;
const MAX_WORK = 2_000_000;
const gridCache = new Map<string, FrameContourGrid>();
let bundledGrid: FrameContourGrid | undefined;

export interface FrameContourWorld { left: number; top: number; right: number; bottom: number }
export interface FrameContourGrid {
    width: number;
    height: number;
    values: Float32Array;
    world: FrameContourWorld;
}
export interface FrameContourSegment {
    /** Grid-relative coordinates in [0,1], independent of export resolution. */
    a: { x: number; y: number };
    b: { x: number; y: number };
    elevation: number;
    major: boolean;
}
export interface FrameContourGeometry { intervalM: number; segments: FrameContourSegment[] }

interface GeometryCacheEntry {
    density: number;
    geometry: FrameContourGeometry;
    segmentCount: number;
    siblings: Map<number, GeometryCacheEntry>;
}

/** Bounds geometry across all viewports and densities without retaining their grids. */
export class FrameContourGeometryCache {
    private readonly byGrid = new WeakMap<FrameContourGrid, Map<number, GeometryCacheEntry>>();
    private readonly recent = new Set<GeometryCacheEntry>();
    private segmentCount = 0;

    constructor(private readonly maxSegments = 200_000, private readonly maxEntries = 32) {}

    get(grid: FrameContourGrid, density: number): FrameContourGeometry | undefined {
        const entry = this.byGrid.get(grid)?.get(density);
        if (!entry) return undefined;
        this.recent.delete(entry);
        this.recent.add(entry);
        return entry.geometry;
    }

    set(grid: FrameContourGrid, density: number, geometry: FrameContourGeometry): void {
        let siblings = this.byGrid.get(grid);
        const previous = siblings?.get(density);
        if (previous) this.remove(previous);
        if (geometry.segments.length > this.maxSegments || this.maxEntries < 1) return;
        if (!siblings) {
            siblings = new Map();
            this.byGrid.set(grid, siblings);
        }
        const entry = { density, geometry, segmentCount: geometry.segments.length, siblings };
        siblings.set(density, entry);
        this.recent.add(entry);
        this.segmentCount += entry.segmentCount;
        while (this.segmentCount > this.maxSegments || this.recent.size > this.maxEntries) {
            this.remove(this.recent.values().next().value!);
        }
    }

    private remove(entry: GeometryCacheEntry): void {
        this.recent.delete(entry);
        entry.siblings.delete(entry.density);
        this.segmentCount -= entry.segmentCount;
    }
}

const geometryCache = new FrameContourGeometryCache();

function aborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Contour rendering aborted', 'AbortError');
}
function validHeight(height: number): boolean {
    return Number.isFinite(height) && height >= -12_000 && height <= 10_000;
}
function worldY(latitude: number): number {
    const radians = Math.max(-89.999999, Math.min(89.999999, latitude)) * Math.PI / 180;
    return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2;
}

/** Continuous Mercator X preserves a short date-line crossing. */
export function getFrameContourWorld(layout: FrameLayout): FrameContourWorld {
    const { west, east, north, south } = layout.bounds;
    const continuousEast = east < west ? east + 360 : east;
    const world = { left: (west + 180) / 360, right: (continuousEast + 180) / 360, top: worldY(north), bottom: worldY(south) };
    if (!Object.values(world).every(Number.isFinite) || world.right <= world.left || world.right - world.left > 1.000001 || world.bottom <= world.top) throw new Error('FRAME_CONTOUR_BOUNDS');
    return world;
}

export function getFrameContourPlan(layout: FrameLayout) {
    const world = getFrameContourWorld(layout);
    for (let zoom = 15; zoom >= 0; zoom--) {
        const count = 2 ** zoom, pixels = count * TILE_SIZE;
        // One neighbouring sample is needed for interpolation at the viewport edge.
        const left = Math.floor((world.left * pixels - 1) / TILE_SIZE);
        const right = Math.floor((world.right * pixels + 1) / TILE_SIZE);
        const top = Math.max(0, Math.floor((world.top * pixels - 1) / TILE_SIZE));
        const bottom = Math.min(count - 1, Math.floor((world.bottom * pixels + 1) / TILE_SIZE));
        if ((right - left + 1) * Math.max(0, bottom - top + 1) > MAX_TILES) continue;
        const tiles = [];
        for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) {
            const wrappedX = ((x % count) + count) % count;
            tiles.push({ x, y, url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${wrappedX}/${y}.png` });
        }
        if (!tiles.length) throw new Error('FRAME_CONTOUR_BOUNDS');
        return { world, zoom, tiles };
    }
    throw new Error('FRAME_CONTOUR_BOUNDS');
}

function range(grid: FrameContourGrid): { minimum: number; maximum: number } {
    let minimum = Infinity, maximum = -Infinity;
    for (const height of grid.values) if (validHeight(height)) { minimum = Math.min(minimum, height); maximum = Math.max(maximum, height); }
    return { minimum, maximum };
}

/** The slider changes the true elevation interval, with nested levels at every step. */
export function getFrameContourInterval(grid: FrameContourGrid, density: number): number {
    const { minimum, maximum } = range(grid);
    const difference = maximum - minimum;
    if (!Number.isFinite(difference) || difference < 0.05) return 0;
    const target = difference / 24;
    const magnitude = 10 ** Math.floor(Math.log10(target));
    const fraction = target / magnitude;
    const nice = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
    const selected = Math.min(5, Math.max(1, Math.round(Number.isFinite(density) ? density : 3)));
    return Math.max(1, nice) * 2 ** (3 - selected);
}

/** Marching squares on real DEM samples. Invalid cells create gaps, never fake heights. */
export function extractFrameContours(grid: FrameContourGrid, density: number, signal?: AbortSignal): FrameContourGeometry {
    aborted(signal);
    if (grid.width < 2 || grid.height < 2 || grid.values.length !== grid.width * grid.height || grid.values.length > MAX_GRID_WIDTH * MAX_GRID_HEIGHT) throw new Error('FRAME_CONTOUR_GRID');
    const intervalM = getFrameContourInterval(grid, density);
    const segments: FrameContourSegment[] = [];
    if (!intervalM) return { intervalM, segments };
    let work = 0;
    const { width, height, values } = grid;
    for (let y = 0; y < height - 1; y++) {
        aborted(signal);
        for (let x = 0; x < width - 1; x++) {
            const heights = [values[y * width + x], values[y * width + x + 1], values[(y + 1) * width + x + 1], values[(y + 1) * width + x]];
            if (!heights.every(validHeight)) continue;
            const minimum = Math.min(...heights), maximum = Math.max(...heights);
            if (maximum - minimum < 1e-9) continue;
            const first = Math.ceil(minimum / intervalM), last = Math.floor(maximum / intervalM);
            for (let level = first; level <= last; level++) {
                if (++work > MAX_WORK || segments.length >= MAX_SEGMENTS) throw new Error('FRAME_CONTOUR_BUDGET');
                const elevation = level * intervalM;
                // The zero-metre plane is commonly open sea; omit its noisy shoreline.
                if (Math.abs(elevation) < 1e-9) continue;
                const mask = heights.reduce((mask, value, index) => mask | (value >= elevation ? 1 << index : 0), 0);
                if (mask === 0 || mask === 15) continue;
                const corners = [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }];
                const intersections = new Map<number, { x: number; y: number }>();
                for (let edge = 0; edge < 4; edge++) {
                    const next = (edge + 1) % 4;
                    if ((heights[edge] >= elevation) === (heights[next] >= elevation)) continue;
                    const fraction = (elevation - heights[edge]) / (heights[next] - heights[edge]);
                    intersections.set(edge, {
                        x: (corners[edge].x + (corners[next].x - corners[edge].x) * fraction) / (width - 1),
                        y: (corners[edge].y + (corners[next].y - corners[edge].y) * fraction) / (height - 1),
                    });
                }
                const edges = [...intersections.keys()];
                let pairs: number[][] = [];
                if (edges.length === 2) pairs = [edges];
                else if (edges.length === 4) {
                    // Asymptotic saddle decider keeps bilinear ridges connected consistently.
                    const q = (heights[0] - elevation) * (heights[2] - elevation) - (heights[1] - elevation) * (heights[3] - elevation);
                    pairs = q >= 0 ? [[0, 1], [2, 3]] : [[0, 3], [1, 2]];
                }
                for (const [a, b] of pairs) {
                    const start = intersections.get(a)!, end = intersections.get(b)!;
                    if (Math.hypot(start.x - end.x, start.y - end.y) > 1e-12) segments.push({ a: start, b: end, elevation, major: level % 5 === 0 });
                }
            }
        }
    }
    return { intervalM, segments };
}

async function fetchBytes(url: string, signal: AbortSignal, fetcher: typeof fetch): Promise<ArrayBuffer> {
    const response = await fetcher(url, { signal });
    if (!response.ok) throw new Error('FRAME_CONTOUR_HTTP');
    const bytes = await response.arrayBuffer();
    aborted(signal);
    return bytes;
}

function sampleGrid(source: FrameContourGrid, world: FrameContourWorld, width: number, height: number): FrameContourGrid {
    const values = new Float32Array(width * height);
    const pixel = (x: number, y: number) => source.values[Math.min(source.height - 1, Math.max(0, y)) * source.width + Math.min(source.width - 1, Math.max(0, x))];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const worldX = world.left + (world.right - world.left) * x / (width - 1);
        const worldY = world.top + (world.bottom - world.top) * y / (height - 1);
        const sx = (worldX - source.world.left) / (source.world.right - source.world.left) * (source.width - 1);
        const sy = (worldY - source.world.top) / (source.world.bottom - source.world.top) * (source.height - 1);
        const left = Math.floor(sx), top = Math.floor(sy), dx = sx - left, dy = sy - top;
        const neighbours = [pixel(left, top), pixel(left + 1, top), pixel(left, top + 1), pixel(left + 1, top + 1)];
        values[y * width + x] = neighbours.every(validHeight)
            ? (neighbours[0] * (1 - dx) + neighbours[1] * dx) * (1 - dy) + (neighbours[2] * (1 - dx) + neighbours[3] * dx) * dy : NaN;
    }
    return { width, height, values, world };
}

async function loadGrid(layout: FrameLayout, signal: AbortSignal, fetcher: typeof fetch): Promise<FrameContourGrid> {
    aborted(signal);
    const world = getFrameContourWorld(layout);
    const key = Object.values(world).map(value => value.toFixed(11)).join('/');
    const cached = gridCache.get(key);
    if (cached) return cached;
    const aspect = (world.bottom - world.top) / (world.right - world.left);
    const width = Math.max(2, Math.round(Math.min(MAX_GRID_WIDTH, MAX_GRID_HEIGHT / aspect)));
    const height = Math.max(2, Math.round(Math.min(MAX_GRID_HEIGHT, MAX_GRID_WIDTH * aspect)));
    const bundledWorld = bundledTerrain.world;
    let grid: FrameContourGrid;
    if (world.left >= bundledWorld.left && world.right <= bundledWorld.right && world.top >= bundledWorld.top && world.bottom <= bundledWorld.bottom) {
        if (!bundledGrid) {
            const bytes = await fetchBytes(`${base}/route-frame/terrain/gulangyu/elevation-dm.bin`, signal, fetcher);
            if (bytes.byteLength !== bundledTerrain.width * bundledTerrain.height * 2) throw new Error('FRAME_CONTOUR_GRID');
            const values = new Float32Array(bundledTerrain.width * bundledTerrain.height), view = new DataView(bytes);
            for (let index = 0; index < values.length; index++) {
                const value = view.getInt16(index * 2, true);
                values[index] = value === -32768 ? NaN : value / 10;
            }
            bundledGrid = { width: bundledTerrain.width, height: bundledTerrain.height, values, world: bundledWorld };
        }
        grid = sampleGrid(bundledGrid, world, width, height);
    } else {
        const plan = getFrameContourPlan(layout), tiles = new Map<string, Float32Array>();
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(6, plan.tiles.length) }, async () => {
            while (cursor < plan.tiles.length) {
                aborted(signal);
                const tile = plan.tiles[cursor++];
                const tileSignal = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
                tiles.set(`${tile.x}/${tile.y}`, await loadFrameTerrainTile(tile.url, { signal: tileSignal, fetcher }));
            }
        }));
        aborted(signal);
        const pixels = 2 ** plan.zoom * TILE_SIZE;
        const values = new Float32Array(width * height);
        const pixel = (x: number, y: number) => {
            const tileX = Math.floor(x / TILE_SIZE), tileY = Math.floor(y / TILE_SIZE);
            return tiles.get(`${tileX}/${tileY}`)?.[(y - tileY * TILE_SIZE) * TILE_SIZE + x - tileX * TILE_SIZE] ?? NaN;
        };
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const px = (world.left + (world.right - world.left) * x / (width - 1)) * pixels - 0.5;
            const py = (world.top + (world.bottom - world.top) * y / (height - 1)) * pixels - 0.5;
            const ix = Math.floor(px), iy = Math.floor(py), dx = px - ix, dy = py - iy;
            const neighbours = [pixel(ix, iy), pixel(ix + 1, iy), pixel(ix, iy + 1), pixel(ix + 1, iy + 1)];
            values[y * width + x] = neighbours.every(validHeight)
                ? (neighbours[0] * (1 - dx) + neighbours[1] * dx) * (1 - dy) + (neighbours[2] * (1 - dx) + neighbours[3] * dx) * dy : NaN;
        }
        // Keep only viewport samples; huge tile mosaics never become a second allocation.
        grid = { width, height, values, world };
    }
    aborted(signal);
    if (!grid.values.some(validHeight)) throw new Error('FRAME_CONTOUR_EMPTY_DATA');
    gridCache.set(key, grid);
    while (gridCache.size > 8) gridCache.delete(gridCache.keys().next().value!);
    return grid;
}

/** Shared DEM viewport for contours and the optional physical frame surface. */
export function loadFrameTerrainGrid(layout: FrameLayout, options: { signal?: AbortSignal; fetcher?: typeof fetch } = {}): Promise<FrameContourGrid> {
    return loadGrid(layout, options.signal ?? new AbortController().signal, options.fetcher ?? fetch);
}

/** Theme-matched real contours, painted atomically before the route and type. */
export async function drawFrameContours(
    context: CanvasRenderingContext2D,
    layout: FrameLayout,
    theme: FrameTheme,
    density: number,
    options: { signal?: AbortSignal; fetcher?: typeof fetch; terrainShading?: number; onStatus?: (status: FrameContourStatus, intervalM?: number) => void } = {},
): Promise<{ status: FrameContourStatus; intervalM: number; attribution: string }> {
    aborted(options.signal);
    options.onStatus?.('loading');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
        const grid = await loadGrid(layout, controller.signal, options.fetcher ?? fetch);
        aborted(controller.signal);
        const selected = Math.min(5, Math.max(1, Math.round(Number.isFinite(density) ? density : 3)));
        let geometry = geometryCache.get(grid, selected);
        if (!geometry) { geometry = extractFrameContours(grid, selected, controller.signal); geometryCache.set(grid, selected, geometry); }
        aborted(controller.signal);
        drawFrameTerrainShade(context, grid, layout, theme, options.terrainShading ?? 3);
        if (!geometry.segments.length) {
            options.onStatus?.('empty', geometry.intervalM);
            return { status: 'empty', intervalM: geometry.intervalM, attribution: FRAME_CONTOUR_ATTRIBUTION };
        }
        const style = getFrameContourStyle(theme, selected), scale = layout.width / 210;
        const { mapRect } = layout;
        context.save();
        try {
            context.beginPath(); context.rect(mapRect.x, mapRect.y, mapRect.width, mapRect.height); context.clip();
            context.lineCap = 'round'; context.lineJoin = 'round'; context.setLineDash([]);
            const gradient = (colour: string, opacity: number) => {
                const channels = colour.match(/[A-Fa-f0-9]{2}/g)!.map(value => parseInt(value, 16));
                const paint = context.createLinearGradient(0, mapRect.y, 0, mapRect.y + mapRect.height);
                for (const [position, amount] of [[0, 0], [0.12, 0.45], [0.20, 1], [0.60, 1], [0.71, 0.28], [0.80, 0], [1, 0]]) paint.addColorStop(position, `rgba(${channels.join(',')},${opacity * amount})`);
                return paint;
            };
            for (const major of [false, true]) {
                const stroke = major ? style.major : style.minor;
                context.beginPath();
                for (const segment of geometry.segments) if (segment.major === major) {
                    context.moveTo(mapRect.x + segment.a.x * mapRect.width, mapRect.y + segment.a.y * mapRect.height);
                    context.lineTo(mapRect.x + segment.b.x * mapRect.width, mapRect.y + segment.b.y * mapRect.height);
                }
                // Reuse the measured path for a slim paper-coloured casing;
                // it separates contours from hillshade and local photographs.
                context.strokeStyle = gradient(style.casing, stroke.casingOpacity);
                context.lineWidth = (stroke.widthMm + stroke.casingWidthMm) * scale;
                context.stroke();
                context.strokeStyle = gradient(style.ink, stroke.opacity);
                context.lineWidth = stroke.widthMm * scale;
                context.stroke();
            }
        } finally { context.restore(); }
        options.onStatus?.('ready', geometry.intervalM);
        return { status: 'ready', intervalM: geometry.intervalM, attribution: FRAME_CONTOUR_ATTRIBUTION };
    } catch (error) {
        aborted(options.signal);
        options.onStatus?.('unavailable');
        return { status: 'unavailable', intervalM: 0, attribution: '' };
    } finally {
        controller.abort(); clearTimeout(timeout);
        options.signal?.removeEventListener('abort', cancel);
    }
}
