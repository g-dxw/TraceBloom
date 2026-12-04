import { getFrameContourInterval, type FrameContourGrid } from './contours';
import { getFrameContourStyle } from './contour-style';
import { getFrameTheme } from './themes';
import type { FrameLayout, FrameTheme } from './types';

const MAX_GRID_WIDTH = 320;
const MAX_GRID_HEIGHT = 480;
const MAX_RASTER_PIXELS = 3_000_000;
const MAX_RASTER_AXIS = 2400;
const NO_DATA = -2147483648;
type Rgb = readonly [number, number, number];

export interface FrameLayeredTerrainPixels {
    width: number;
    height: number;
    intervalM: number;
    pixels: Uint8ClampedArray;
}

interface LayerGeometry {
    width: number;
    height: number;
    intervalM: number;
    minimum: number;
    maximum: number;
    levels: Int32Array;
    higherEdge: Uint8Array;
    lowerEdge: Uint8Array;
}

// Retain one bounded raster, rather than one multi-megapixel buffer per theme,
// strength, viewport and density. The source DEM remains immutable.
let recentGeometry: { grid: FrameContourGrid; key: string; geometry: LayerGeometry } | undefined;

const validHeight = (value: number) => Number.isFinite(value) && value >= -12_000 && value <= 10_000;
const strengthAmount = (value: number) => Math.min(5, Math.max(0, Number.isFinite(value) ? value : 3)) / 5;
const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const blend = (a: Rgb, b: Rgb, amount: number): Rgb => a.map((value, index) => Math.round(value + (b[index] - value) * amount)) as unknown as Rgb;

function rasterSize(grid: FrameContourGrid, size?: { width: number; height: number }) {
    const width = size?.width ?? grid.width, height = size?.height ?? grid.height;
    if (![width, height].every(value => Number.isFinite(value) && value >= 2)) throw new Error('FRAME_LAYERED_TERRAIN_SIZE');
    const scale = Math.min(1, MAX_RASTER_AXIS / width, MAX_RASTER_AXIS / height, Math.sqrt(MAX_RASTER_PIXELS / width / height));
    return { width: Math.max(2, Math.floor(width * scale)), height: Math.max(2, Math.floor(height * scale)) };
}

// Bounded chamfer distances stay on the same measured elevation band. They
// make contact shadows continuous around every contour orientation without
// outlining missing data or shifting the contour's geographic position.
function edgeDistances(levels: Int32Array, width: number, height: number) {
    const higherEdge = new Uint8Array(levels.length).fill(255);
    const lowerEdge = new Uint8Array(levels.length).fill(255);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        const i = y * width + x, level = levels[i];
        if (level === NO_DATA) continue;
        const a = levels[i - 1], b = levels[i + 1], c = levels[i - width], d = levels[i + width];
        if (a === NO_DATA || b === NO_DATA || c === NO_DATA || d === NO_DATA) continue;
        if (a > level || b > level || c > level || d > level) higherEdge[i] = 0;
        if (a < level || b < level || c < level || d < level) lowerEdge[i] = 0;
    }
    const relax = (i: number, neighbour: number, cost: number) => {
        if (levels[i] !== levels[neighbour]) return;
        higherEdge[i] = Math.min(higherEdge[i], higherEdge[neighbour] + cost);
        lowerEdge[i] = Math.min(lowerEdge[i], lowerEdge[neighbour] + cost);
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (levels[i] === NO_DATA) continue;
        if (x) relax(i, i - 1, 3);
        if (y) {
            relax(i, i - width, 3);
            if (x) relax(i, i - width - 1, 4);
            if (x < width - 1) relax(i, i - width + 1, 4);
        }
    }
    for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
        const i = y * width + x;
        if (levels[i] === NO_DATA) continue;
        if (x < width - 1) relax(i, i + 1, 3);
        if (y < height - 1) {
            relax(i, i + width, 3);
            if (x) relax(i, i + width - 1, 4);
            if (x < width - 1) relax(i, i + width + 1, 4);
        }
    }
    return { higherEdge, lowerEdge };
}

function geometry(grid: FrameContourGrid, density: number, size?: { width: number; height: number }): LayerGeometry {
    const { width: sw, height: sh, values, world } = grid;
    if (!Number.isInteger(sw) || !Number.isInteger(sh) || sw < 2 || sh < 2 || sw > MAX_GRID_WIDTH || sh > MAX_GRID_HEIGHT
        || values.length !== sw * sh || !Object.values(world).every(Number.isFinite) || world.right <= world.left
        || world.right - world.left > 1.000001 || world.bottom <= world.top) throw new Error('FRAME_LAYERED_TERRAIN_GRID');
    const { width, height } = rasterSize(grid, size);
    const selected = Math.min(5, Math.max(1, Math.round(Number.isFinite(density) ? density : 3)));
    const key = `${width}/${height}/${selected}`;
    if (recentGeometry?.grid === grid && recentGeometry.key === key) return recentGeometry.geometry;
    const intervalM = getFrameContourInterval(grid, selected);
    const levels = new Int32Array(width * height).fill(NO_DATA);
    let minimum = Infinity, maximum = -Infinity;
    if (intervalM) {
        // Interpolate the measured DEM BEFORE quantization. A 1200×1800 poster
        // gets crisp curved layer boundaries, rather than enlarged 320px steps.
        for (let y = 0; y < height; y++) {
            const sy = y / (height - 1) * (sh - 1), top = Math.floor(sy), bottom = Math.min(sh - 1, top + 1), dy = sy - top;
            for (let x = 0; x < width; x++) {
                const sx = x / (width - 1) * (sw - 1), left = Math.floor(sx), right = Math.min(sw - 1, left + 1), dx = sx - left;
                const a = values[top * sw + left], b = values[top * sw + right], c = values[bottom * sw + left], d = values[bottom * sw + right];
                if (![a, b, c, d].every(validHeight)) continue;
                const heightM = (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
                // Absolute sea-level anchor matches contours and remains stable
                // when a viewport moves. Negative land elevations remain valid.
                const level = Math.floor(heightM / intervalM);
                levels[y * width + x] = level;
                minimum = Math.min(minimum, level); maximum = Math.max(maximum, level);
            }
        }
    }
    const result = { width, height, intervalM, minimum, maximum, levels, ...edgeDistances(levels, width, height) };
    recentGeometry = { grid, key, geometry: result };
    return result;
}

/** Quantized paper colours and directional step shadows, without smooth hillshade. */
export function getFrameLayeredTerrainPixels(
    grid: FrameContourGrid,
    theme: FrameTheme,
    strength = 3,
    density = 3,
    size?: { width: number; height: number },
): FrameLayeredTerrainPixels {
    const layers = geometry(grid, density, size);
    const { width, height, levels, higherEdge, lowerEdge, intervalM, minimum, maximum } = layers;
    const pixels = new Uint8ClampedArray(width * height * 4), amount = strengthAmount(strength);
    if (!amount || !intervalM || !Number.isFinite(minimum) || minimum === maximum) return { width, height, intervalM, pixels };
    const look = getFrameTheme(theme), paper = rgb(look.palette.paper);
    const tint = blend(rgb(getFrameContourStyle(theme).ink), rgb(look.map.land.wood), 0.25);
    const valley = blend(tint, [0, 0, 0], look.isDark ? 0.48 : 0.30);
    const summit = blend(tint, blend(paper, [255, 255, 255], look.isDark ? 0.72 : 0.32), 0.84);
    const colours: Rgb[] = [];
    for (let level = minimum; level <= maximum; level++) colours.push(blend(valley, summit, (level - minimum) / (maximum - minimum)));
    const alpha = Math.round(245 * (0.62 + 0.38 * amount));
    // At 1200×1800 a 10px cast and 2–3px contact edge survive a phone-sized
    // preview. Strength controls relief depth as well as opacity. All sizes
    // follow the static poster raster, never the viewer's zoom or DPR.
    const scale = Math.min(width / 1200, height / 1800);
    const radius = Math.min(24, Math.max(1, Math.round(scale * (5 + amount * 9))));
    const contact = Math.max(1, scale * (1.5 + amount * 1.5));
    const rim = Math.max(1, scale * (1.2 + amount * 1.3));
    const depth = 0.5 + amount * 0.5;
    const castWeights = Float32Array.from({ length: radius }, (_, i) => 0.68 * depth * (1 - i / radius) ** 1.35);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const index = y * width + x, level = levels[index];
        if (level === NO_DATA) continue;
        const contactFade = Math.max(0, 1 - higherEdge[index] / (contact * 3));
        const rimFade = Math.max(0, 1 - lowerEdge[index] / (rim * 3));
        let shadow = 0.34 * depth * contactFade ** 0.8;
        let highlight = 0.11 * depth * rimFade;
        // A broad northwest light uses three rays so diagonal contours remain
        // readable. Stop each ray at NoData rather than casting across holes.
        let nwOpen = true, nOpen = true, wOpen = true;
        for (let distance = 1; distance <= radius; distance++) {
            const weight = castWeights[distance - 1];
            if (nwOpen && x >= distance && y >= distance) {
                const neighbour = levels[(y - distance) * width + x - distance];
                nwOpen = neighbour !== NO_DATA;
                if (neighbour > level) shadow = Math.max(shadow, weight);
                if (neighbour !== NO_DATA && neighbour < level && distance <= rim) highlight = Math.max(highlight, 0.30 * depth * (1 - (distance - 1) / rim));
            }
            if (nOpen && y >= distance) {
                const neighbour = levels[(y - distance) * width + x];
                nOpen = neighbour !== NO_DATA;
                if (neighbour > level) shadow = Math.max(shadow, weight * 0.62);
            }
            if (wOpen && x >= distance) {
                const neighbour = levels[y * width + x - distance];
                wOpen = neighbour !== NO_DATA;
                if (neighbour > level) shadow = Math.max(shadow, weight * 0.62);
            }
        }
        const colour = colours[level - minimum], offset = index * 4;
        for (let channel = 0; channel < 3; channel++) {
            const lit = colour[channel] + (255 - colour[channel]) * highlight;
            pixels[offset + channel] = Math.round(lit * (1 - shadow));
        }
        pixels[offset + 3] = alpha;
    }
    return { width, height, intervalM, pixels };
}

/** Static, output-resolution paper layers drawn once into the geographic map rectangle. */
export function drawFrameLayeredTerrain(
    context: CanvasRenderingContext2D,
    grid: FrameContourGrid,
    layout: FrameLayout,
    theme: FrameTheme,
    strength = 3,
    density = 3,
): void {
    if (!strengthAmount(strength)) return;
    const { mapRect } = layout;
    if (![mapRect.x, mapRect.y, mapRect.width, mapRect.height].every(Number.isFinite) || mapRect.width <= 0 || mapRect.height <= 0) throw new Error('FRAME_LAYERED_TERRAIN_SIZE');
    const transform = context.getTransform?.();
    const scaleX = transform ? Math.hypot(transform.a, transform.b) : 1;
    const scaleY = transform ? Math.hypot(transform.c, transform.d) : 1;
    const raster = getFrameLayeredTerrainPixels(grid, theme, strength, density, {
        width: Math.max(grid.width, Math.ceil(mapRect.width * scaleX)),
        height: Math.max(grid.height, Math.ceil(mapRect.height * scaleY)),
    });
    if (!raster.pixels.some((value, index) => index % 4 === 3 && value > 0)) return;
    const texture = document.createElement('canvas');
    texture.width = raster.width; texture.height = raster.height;
    try {
        const paint = texture.getContext('2d');
        if (!paint) throw new Error('FRAME_LAYERED_TERRAIN_CANVAS');
        const image = paint.createImageData(raster.width, raster.height);
        image.data.set(raster.pixels); paint.putImageData(image, 0, 0);
        context.save();
        try {
            context.beginPath(); context.rect(mapRect.x, mapRect.y, mapRect.width, mapRect.height); context.clip();
            context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
            context.drawImage(texture, mapRect.x, mapRect.y, mapRect.width, mapRect.height);
        } finally { context.restore(); }
    } finally { texture.width = 0; texture.height = 0; }
}
