import type { FrameContourGrid } from './contours';
import { getFrameTheme } from './themes';
import type { FrameLayout, FrameTheme } from './types';

const EARTH_CIRCUMFERENCE_M = 40_075_016.68557849;
const MAX_GRID_WIDTH = 320;
const MAX_GRID_HEIGHT = 480;
// East, south, up coordinates: 315-degree azimuth, 45-degree altitude.
const LIGHT_X = -0.5;
const LIGHT_Y = -0.5;
const LIGHT_Z = Math.SQRT1_2;
const shadeCache = new WeakMap<FrameContourGrid, FrameTerrainShade>();

export interface FrameTerrainShade {
    width: number;
    height: number;
    /** Signed diffuse contrast in [-1, 1]; flat and missing samples are zero. */
    values: Float32Array;
}

function validHeight(value: number): boolean {
    return Number.isFinite(value) && value >= -12_000 && value <= 10_000;
}

/**
 * Horn's 3x3 gradient on the measured DEM, with Mercator distances converted to
 * ground metres at each row. No vertical exaggeration or invented height is used.
 * Grids are immutable, shared DEM cache entries; weak keys retain no old viewport.
 */
export function getFrameTerrainShade(grid: FrameContourGrid): FrameTerrainShade {
    const cached = shadeCache.get(grid);
    if (cached) return cached;
    const { width, height, values, world } = grid;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 ||
        width > MAX_GRID_WIDTH || height > MAX_GRID_HEIGHT || values.length !== width * height ||
        !Object.values(world).every(Number.isFinite) || world.right <= world.left ||
        world.right - world.left > 1.000001 || world.bottom <= world.top) {
        throw new Error('FRAME_HILLSHADE_GRID');
    }
    const shade: FrameTerrainShade = { width, height, values: new Float32Array(width * height) };
    const mercatorDx = (world.right - world.left) * EARTH_CIRCUMFERENCE_M / (width - 1);
    const mercatorDy = (world.bottom - world.top) * EARTH_CIRCUMFERENCE_M / (height - 1);
    for (let y = 1; y < height - 1; y++) {
        const mercatorY = world.top + y / (height - 1) * (world.bottom - world.top);
        // cos(atan(sinh(n))) = sech(n), avoiding unstable polar conversions.
        const groundScale = 1 / Math.cosh(Math.PI * (1 - 2 * mercatorY));
        const dx = mercatorDx * groundScale, dy = mercatorDy * groundScale;
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || dx < 1e-6 || dy < 1e-6) {
            throw new Error('FRAME_HILLSHADE_GRID');
        }
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x, center = values[i];
            // Negative elevations can be real land depressions. The DEM alone
            // is not a land/water mask; only missing samples are excluded.
            if (!validHeight(center)) continue;
            const nw = values[i - width - 1], n = values[i - width], ne = values[i - width + 1];
            const w = values[i - 1], e = values[i + 1];
            const sw = values[i + width - 1], s = values[i + width], se = values[i + width + 1];
            if (![nw, n, ne, w, e, sw, s, se].every(validHeight)) continue;
            const dzdx = (ne + 2 * e + se - nw - 2 * w - sw) / (8 * dx);
            const dzdy = (sw + 2 * s + se - nw - 2 * n - ne) / (8 * dy);
            const illumination = (-dzdx * LIGHT_X - dzdy * LIGHT_Y + LIGHT_Z) / Math.hypot(dzdx, dzdy, 1);
            // Flat terrain is transparent. Tone contrast only, not terrain
            // exaggeration; gently suppress near-zero coastal quantisation.
            shade.values[i] = Math.max(-1, Math.min(1, (illumination - LIGHT_Z) * 2)) * Math.min(1, Math.abs(center) / 2);
        }
    }
    shadeCache.set(grid, shade);
    return shade;
}

type Rgb = readonly [number, number, number];
function rgb(hex: string): Rgb {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}
function blend(a: Rgb, b: Rgb, amount: number): Rgb {
    return a.map((value, i) => Math.round(value + (b[i] - value) * amount)) as unknown as Rgb;
}
function strengthAmount(strength: number): number {
    return Math.max(0, Math.min(5, Number.isFinite(strength) ? strength : 3)) / 5;
}
function smoothstep(a: number, b: number, value: number): number {
    const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

/** Theme and strength affect only the transparent paint, never the cached DEM shade. */
export function getFrameTerrainShadePixels(shade: FrameTerrainShade, theme: FrameTheme, strength = 3): Uint8ClampedArray {
    if (!Number.isInteger(shade.width) || !Number.isInteger(shade.height) || shade.width < 2 || shade.height < 2 ||
        shade.width > MAX_GRID_WIDTH || shade.height > MAX_GRID_HEIGHT || shade.values.length !== shade.width * shade.height) {
        throw new Error('FRAME_HILLSHADE_GRID');
    }
    const pixels = new Uint8ClampedArray(shade.width * shade.height * 4);
    const amount = strengthAmount(strength);
    if (!amount) return pixels;
    const look = getFrameTheme(theme), paper = rgb(look.palette.paper);
    const shadow = blend(paper, [0, 0, 0], look.isDark ? 0.85 : 0.58);
    const highlight = blend(paper, [255, 255, 255], look.isDark ? 0.6 : 0.93);
    for (let y = 0; y < shade.height; y++) {
        const position = y / (shade.height - 1);
        const fade = smoothstep(0, 0.22, position) * (1 - smoothstep(0.67, 1, position));
        for (let x = 0; x < shade.width; x++) {
            const i = y * shade.width + x, value = shade.values[i];
            if (!Number.isFinite(value) || !value) continue;
            const colour = value < 0 ? shadow : highlight;
            const opacity = value < 0 ? 0.65 : look.isDark ? 0.55 : 0.7;
            pixels[i * 4] = colour[0]; pixels[i * 4 + 1] = colour[1]; pixels[i * 4 + 2] = colour[2];
            pixels[i * 4 + 3] = Math.round(255 * Math.min(1, Math.abs(value)) * amount * opacity * fade);
        }
    }
    return pixels;
}

/** Paint a bounded DEM-size texture before contours, route and typography. */
export function drawFrameTerrainShade(
    context: CanvasRenderingContext2D,
    grid: FrameContourGrid,
    layout: FrameLayout,
    theme: FrameTheme,
    strength = 3,
): void {
    if (!strengthAmount(strength)) return;
    const shade = getFrameTerrainShade(grid);
    const pixels = getFrameTerrainShadePixels(shade, theme, strength);
    if (!pixels.some((value, i) => i % 4 === 3 && value > 0)) return;
    const texture = document.createElement('canvas');
    texture.width = shade.width; texture.height = shade.height;
    const paint = texture.getContext('2d');
    if (!paint) throw new Error('FRAME_HILLSHADE_CANVAS');
    const image = paint.createImageData(shade.width, shade.height);
    image.data.set(pixels);
    paint.putImageData(image, 0, 0);
    const { mapRect } = layout;
    context.save();
    try {
        context.beginPath(); context.rect(mapRect.x, mapRect.y, mapRect.width, mapRect.height); context.clip();
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(texture, mapRect.x, mapRect.y, mapRect.width, mapRect.height);
    } finally { context.restore(); }
}
