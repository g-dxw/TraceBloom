import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FrameContourGrid } from './contours';
import { getFrameContourInterval } from './contours';
import { drawFrameLayeredTerrain, getFrameLayeredTerrainPixels } from './layered-terrain';
import { FRAME_THEMES, getFrameTheme } from './themes';
import type { FrameLayout } from './types';

vi.mock('$env/dynamic/public', () => ({ env: {} }));
vi.mock('$app/paths', () => ({ base: '' }));

function grid(sample: (x: number, y: number) => number, width = 128, height = 128): FrameContourGrid {
    return { width, height, world: { left: 0.5, right: 0.501, top: 0.4, bottom: 0.401 },
        values: Float32Array.from({ length: width * height }, (_, i) => sample(i % width, Math.floor(i / width))) };
}
const rgba = (raster: ReturnType<typeof getFrameLayeredTerrainPixels>, x: number, y: number) => [...raster.pixels.slice((y * raster.width + x) * 4, (y * raster.width + x) * 4 + 4)];
const lightness = (colour: number[]) => colour[0] * 0.2126 + colour[1] * 0.7152 + colour[2] * 0.0722;
const alphaSum = (pixels: Uint8ClampedArray) => pixels.reduce((sum, value, i) => sum + (i % 4 === 3 ? value : 0), 0);

/** A poster scaled to 400×600, including its actual alpha over the paper. */
function previewLightness(raster: ReturnType<typeof getFrameLayeredTerrainPixels>, theme: Parameters<typeof getFrameTheme>[0]) {
    const paper = getFrameTheme(theme).palette.paper;
    const background = lightness([1, 3, 5].map(offset => parseInt(paper.slice(offset, offset + 2), 16)));
    const width = raster.width / 3, height = raster.height / 3;
    const values = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let sum = 0;
        for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
            const offset = ((y * 3 + dy) * raster.width + x * 3 + dx) * 4;
            const alpha = raster.pixels[offset + 3] / 255;
            sum += lightness([raster.pixels[offset], raster.pixels[offset + 1], raster.pixels[offset + 2]]) * alpha + background * (1 - alpha);
        }
        values[y * width + x] = sum / 9;
    }
    return (x: number, y: number) => values[y * width + x];
}
afterEach(() => vi.unstubAllGlobals());

describe('measured paper terrain layers', () => {
    it('fills equal-height bands with constant colour and uses the existing contour intervals', () => {
        const source = grid(x => 100 + x);
        const raster = getFrameLayeredTerrainPixels(source, 'alpine', 5, 3);
        expect(raster.intervalM).toBe(getFrameContourInterval(source, 3));
        expect(raster.intervalM).toBe(10);
        expect(rgba(raster, 23, 64)).toEqual(rgba(raster, 26, 64));
        expect(lightness(rgba(raster, 33, 64))).toBeGreaterThan(lightness(rgba(raster, 23, 64)));
        const coarse = getFrameLayeredTerrainPixels(source, 'alpine', 5, 1);
        const dense = getFrameLayeredTerrainPixels(source, 'alpine', 5, 5);
        expect(dense.intervalM).toBeLessThan(coarse.intervalM);
        const changes = (image: typeof raster) => {
            let count = 0;
            for (let x = 1; x < image.width; x++) if (rgba(image, x, 64).join() !== rgba(image, x - 1, 64).join()) count++;
            return count;
        };
        expect(changes(dense)).toBeGreaterThan(changes(coarse));
    });

    it('casts southeast step shadows and lights the northwest leading edge of a paper sheet', () => {
        const rising = getFrameLayeredTerrainPixels(grid(x => x < 64 ? 100 : 300), 'forest', 5);
        const falling = getFrameLayeredTerrainPixels(grid(x => x < 64 ? 300 : 100), 'forest', 5);
        expect(lightness(rgba(rising, 64, 64))).toBeGreaterThan(lightness(rgba(rising, 90, 64)));
        expect(lightness(rgba(falling, 64, 64))).toBeLessThan(lightness(rgba(falling, 90, 64)));
        expect(lightness(rgba(rising, 90, 64))).toBeGreaterThan(lightness(rgba(rising, 30, 64)));
    });

    it.each(FRAME_THEMES)('keeps summits lighter than valleys in the %s palette', theme => {
        const raster = getFrameLayeredTerrainPixels(grid(x => x < 64 ? 100 : 300), theme, 5);
        expect(lightness(rgba(raster, 90, 90))).toBeGreaterThan(lightness(rgba(raster, 30, 90)));
    });

    it('preserves negative terrain and date-line continuity without changing measured elevations', () => {
        const positive = grid(x => 100 + x * 2), negative = grid(x => -400 + x * 2);
        const before = negative.values.slice();
        const a = getFrameLayeredTerrainPixels(positive, 'alpine', 3);
        const b = getFrameLayeredTerrainPixels(negative, 'alpine', 3);
        expect(b.pixels).toEqual(a.pixels);
        const crossing = { ...negative, world: { ...negative.world, left: 0.9995, right: 1.0005 } };
        expect(getFrameLayeredTerrainPixels(crossing, 'alpine', 3).pixels).toEqual(b.pixels);
        expect(negative.values).toEqual(before);
    });

    it('leaves missing measurements transparent without inventing cliffs beside holes', () => {
        const source = grid(x => x < 64 ? 300 : 100);
        for (let y = 20; y <= 25; y++) for (let x = 20; x <= 25; x++) source.values[y * 128 + x] = NaN;
        const raster = getFrameLayeredTerrainPixels(source, 'alpine', 5);
        expect(rgba(raster, 22, 22)[3]).toBe(0);
        expect(rgba(raster, 18, 22)).toEqual(rgba(raster, 10, 22));
        expect(rgba(raster, 26, 22)).toEqual(rgba(raster, 32, 22));
        const enlarged = getFrameLayeredTerrainPixels(source, 'alpine', 5, 3, { width: 256, height: 256 });
        expect(rgba(enlarged, 45, 45)[3]).toBe(0);
    });

    it('strengthens layer edges as well as opacity without recolouring band interiors', () => {
        const source = grid(x => x < 64 ? 300 : 100);
        const zero = getFrameLayeredTerrainPixels(source, 'forest', 0);
        expect(alphaSum(zero.pixels)).toBe(0);
        let previous = 0;
        const strongest = getFrameLayeredTerrainPixels(source, 'forest', 5);
        for (const strength of [1, 2, 3, 4, 5]) {
            const image = getFrameLayeredTerrainPixels(source, 'forest', strength);
            expect(alphaSum(image.pixels)).toBeGreaterThan(previous);
            expect(rgba(image, 90, 90).slice(0, 3)).toEqual(rgba(strongest, 90, 90).slice(0, 3));
            previous = alphaSum(image.pixels);
        }
        const weak = getFrameLayeredTerrainPixels(source, 'forest', 1);
        const edgeContrast = (image: typeof strongest) => lightness(rgba(image, 90, 64)) - lightness(rgba(image, 64, 64));
        expect(edgeContrast(strongest)).toBeGreaterThan(edgeContrast(weak));
        expect(rgba(weak, 64, 64).slice(0, 3)).not.toEqual(rgba(strongest, 64, 64).slice(0, 3));
    });

    it('leaves flat or absent DEM transparent and uses the normal strength for an invalid value', () => {
        const source = grid(x => 100 + x * 2);
        for (const height of [0, 300, -20, NaN, -32768]) expect(alphaSum(getFrameLayeredTerrainPixels(grid(() => height, 8, 8), 'alpine', 5).pixels)).toBe(0);
        expect(getFrameLayeredTerrainPixels(source, 'forest', NaN).pixels).toEqual(getFrameLayeredTerrainPixels(source, 'forest', 3).pixels);
    });

    it.each([
        { name: 'vertical', height: (x: number, _y: number) => x < 160 ? 300 : 100,
            edge: (position: number, distance: number) => [201 + distance, position], interior: (position: number) => [240, position] },
        { name: 'horizontal', height: (_x: number, y: number) => y < 240 ? 300 : 100,
            edge: (position: number, distance: number) => [position, 301 + distance], interior: (position: number) => [position, 340] },
        { name: 'northwest–southeast', height: (x: number, y: number) => x < y ? 300 : 100,
            edge: (position: number, distance: number) => [position + 2 + distance, position], interior: (position: number) => [position + 30, position] },
    ])('keeps the $name low-side layer edge visible when a 1200×1800 poster is reduced to one third', ({ height, edge, interior }) => {
        const source = grid(height, 320, 480);
        const raster = getFrameLayeredTerrainPixels(source, 'alpine', 3, 3, { width: 1200, height: 1800 });
        const preview = previewLightness(raster, 'alpine');
        const positions = [80, 100, 120, 140, 160];
        const average = (sample: (position: number) => number) => positions.reduce((sum, position) => sum + sample(position), 0) / positions.length;
        const bandInterior = average(position => { const [x, y] = interior(position); return preview(x, y); });
        // Search a short strip on the stable low plateau, outside the bilinear
        // transition. Its darkening must survive scaling, including edges that
        // run parallel to the main northwest light direction.
        const edgeLightness = Math.min(...[0, 1, 2].map(distance => average(position => {
            const [x, y] = edge(position, distance); return preview(x, y);
        })));
        expect(bandInterior - edgeLightness).toBeGreaterThan(4);
        const secondPixel = average(position => { const [x, y] = edge(position, 1); return preview(x, y); });
        expect(bandInterior - secondPixel).toBeGreaterThan(2.5);
    });

    it('bounds very large output and rejects malformed input before sampling', () => {
        const source = grid(() => 100, 8, 8);
        const bounded = getFrameLayeredTerrainPixels(source, 'alpine', 3, 3, { width: 1e9, height: 1e9 });
        expect(bounded.width).toBeLessThanOrEqual(2400); expect(bounded.height).toBeLessThanOrEqual(2400);
        expect(bounded.width * bounded.height).toBeLessThanOrEqual(3_000_000);
        for (const invalid of [
            { ...source, width: 1 }, { ...source, height: 1.5 }, { ...source, values: new Float32Array(3) },
            { ...source, width: 321, values: new Float32Array(321 * 8) },
            { ...source, world: { ...source.world, right: Infinity } },
        ]) expect(() => getFrameLayeredTerrainPixels(invalid, 'alpine')).toThrow('FRAME_LAYERED_TERRAIN_GRID');
        expect(() => getFrameLayeredTerrainPixels(source, 'alpine', 3, 3, { width: Infinity, height: 100 })).toThrow('FRAME_LAYERED_TERRAIN_SIZE');
    });
});

describe('static output resolution drawing', () => {
    it('draws a 1200×1800 texture once at the real canvas scale and releases its allocation', () => {
        const image = { data: new Uint8ClampedArray(1200 * 1800 * 4) };
        const paint = { createImageData: vi.fn(() => image), putImageData: vi.fn() };
        const texture = { width: 0, height: 0, getContext: vi.fn(() => paint) };
        vi.stubGlobal('document', { createElement: vi.fn(() => texture) });
        const context = { getTransform: () => ({ a: 6, b: 0, c: 0, d: 6 }), save: vi.fn(), restore: vi.fn(),
            beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(), imageSmoothingEnabled: false, imageSmoothingQuality: 'low' };
        const layout = { width: 200, height: 300, mapRect: { x: 2, y: 4, width: 200, height: 300 } } as FrameLayout;
        drawFrameLayeredTerrain(context as unknown as CanvasRenderingContext2D, grid((x, y) => x * 2 + y * 3, 32, 48), layout, 'forest', 3);
        expect(paint.createImageData).toHaveBeenCalledWith(1200, 1800);
        expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(texture, 2, 4, 200, 300);
        expect(context.rect).toHaveBeenCalledWith(2, 4, 200, 300);
        expect(context.restore).toHaveBeenCalledOnce();
        expect(texture).toMatchObject({ width: 0, height: 0 });
    });

    it('needs no canvas when disabled and releases its texture after a drawing failure', () => {
        expect(() => drawFrameLayeredTerrain({} as CanvasRenderingContext2D, {} as FrameContourGrid, {} as FrameLayout, 'forest', 0)).not.toThrow();
        const paint = { createImageData: vi.fn(() => ({ data: new Uint8ClampedArray(8 * 8 * 4) })), putImageData: vi.fn() };
        const texture = { width: 0, height: 0, getContext: vi.fn(() => paint) };
        vi.stubGlobal('document', { createElement: vi.fn(() => texture) });
        const context = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(() => { throw new Error('draw failed'); }) };
        const layout = { width: 8, height: 8, mapRect: { x: 0, y: 0, width: 8, height: 8 } } as FrameLayout;
        expect(() => drawFrameLayeredTerrain(context as unknown as CanvasRenderingContext2D, grid(x => x * 10, 8, 8), layout, 'forest')).toThrow('draw failed');
        expect(context.restore).toHaveBeenCalledOnce();
        expect(texture).toMatchObject({ width: 0, height: 0 });
    });
});
