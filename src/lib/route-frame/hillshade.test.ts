import { describe, expect, it, vi, afterEach } from 'vitest';
import type { FrameContourGrid } from './contours';
import { drawFrameTerrainShade, getFrameTerrainShade, getFrameTerrainShadePixels } from './hillshade';
import type { FrameLayout } from './types';

const EARTH_CIRCUMFERENCE_M = 40_075_016.68557849;
const mercatorY = (latitude: number) => (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2;
function grid(sample: (x: number, y: number) => number, latitude = 0, width = 7, height = 7): FrameContourGrid {
    const centerY = mercatorY(latitude), span = 600 / EARTH_CIRCUMFERENCE_M;
    return {
        width, height,
        world: { left: 0.5, right: 0.5 + span, top: centerY - span / 2, bottom: centerY + span / 2 },
        values: Float32Array.from({ length: width * height }, (_, i) => sample(i % width, Math.floor(i / width))),
    };
}
const center = (source: FrameContourGrid) => getFrameTerrainShade(source).values[Math.floor(source.height / 2) * source.width + Math.floor(source.width / 2)];
const alphas = (pixels: Uint8ClampedArray) => pixels.filter((_, i) => i % 4 === 3);
afterEach(() => vi.unstubAllGlobals());

describe('measured terrain illumination', () => {
    it('leaves flat terrain, sea and wholly missing DEM transparent', () => {
        for (const height of [0, 25, 4000, -20, NaN, -32768]) {
            expect([...getFrameTerrainShade(grid(() => height)).values].every(value => value === 0)).toBe(true);
        }
    });

    it('lights the northwest face and shades the opposite face of a measured hill', () => {
        const source = grid((x, y) => 900 - 15 * ((x - 3) ** 2 + (y - 3) ** 2));
        const shade = getFrameTerrainShade(source);
        expect(shade.values[2 * 7 + 2]).toBeGreaterThan(0);
        expect(shade.values[4 * 7 + 4]).toBeLessThan(0);
        expect(shade.values[3 * 7 + 3]).toBe(0);
        expect([...shade.values].every(value => value >= -1 && value <= 1)).toBe(true);
    });

    it('uses the actual east/south metre slope with northwest 45-degree light', () => {
        const source = grid((x, y) => 500 + x * 20 + y * 10);
        const expectedIllumination = (0.2 * 0.5 + 0.1 * 0.5 + Math.SQRT1_2) / Math.hypot(0.2, 0.1, 1);
        expect(center(source)).toBeCloseTo((expectedIllumination - Math.SQRT1_2) * 2, 6);
        expect(center(grid((x, y) => 500 - x * 20 - y * 10))).toBeLessThan(0);
    });

    it('preserves measured relief in real depressions below sea level', () => {
        const positive = grid(x => 500 + x * 20);
        const negative = grid(x => -500 + x * 20);
        expect(center(negative)).toBeGreaterThan(0);
        expect(center(negative)).toBe(center(positive));
    });

    it('corrects Mercator pixel spacing by latitude instead of flattening polar slopes', () => {
        const equator = grid(x => 500 + x * 20);
        const sixtyDegrees = grid(x => 500 + x * 20, 60);
        const expectedAtSixty = (0.4 * 0.5 + Math.SQRT1_2) / Math.hypot(0.4, 1);
        expect(center(sixtyDegrees)).toBeCloseTo((expectedAtSixty - Math.SQRT1_2) * 2, 6);
        expect(center(sixtyDegrees)).toBeGreaterThan(center(equator));
    });

    it('scales north/south gradient independently on nonsquare sampled cells', () => {
        const source = grid((_x, y) => 500 + y * 10);
        source.world.bottom = source.world.top + 1200 / EARTH_CIRCUMFERENCE_M;
        // Middle row is only 300m from the equator, so its scale differs by < 1e-8.
        const expected = (0.05 * 0.5 + Math.SQRT1_2) / Math.hypot(0.05, 1);
        expect(center(source)).toBeCloseTo((expected - Math.SQRT1_2) * 2, 6);
    });

    it('does not interpolate across NoData or invent normals beyond the sampled edge', () => {
        const source = grid(x => 500 + x * 20, 0, 9, 9);
        source.values[4 * 9 + 4] = -32768;
        const shade = getFrameTerrainShade(source);
        for (let y = 3; y <= 5; y++) for (let x = 3; x <= 5; x++) expect(shade.values[y * 9 + x]).toBe(0);
        for (let i = 0; i < 9; i++) {
            expect(shade.values[i]).toBe(0); expect(shade.values[8 * 9 + i]).toBe(0);
            expect(shade.values[i * 9]).toBe(0); expect(shade.values[i * 9 + 8]).toBe(0);
        }
        expect(shade.values[2 * 9 + 2]).toBeGreaterThan(0);
    });

    it('reuses only the same immutable grid and never rewrites measured heights', () => {
        const source = grid(x => 500 + x * 20), before = source.values.slice();
        const shade = getFrameTerrainShade(source);
        expect(getFrameTerrainShade(source)).toBe(shade);
        expect(getFrameTerrainShade({ ...source })).not.toBe(shade);
        expect(source.values).toEqual(before);
    });

    it('rejects malformed dimensions, infinite bounds and oversized work before allocation', () => {
        const source = grid(() => 500);
        for (const invalid of [
            { ...source, width: 1 }, { ...source, height: 1.5 }, { ...source, values: new Float32Array(3) },
            { ...source, width: 321, values: new Float32Array(321 * source.height) },
            { ...source, world: { ...source.world, right: Infinity } },
            { ...source, world: { ...source.world, right: source.world.left } },
        ]) expect(() => getFrameTerrainShade(invalid)).toThrow('FRAME_HILLSHADE_GRID');
    });
});

describe('paper relief paint', () => {
    it('adjusts only alpha monotonically with strength, without recomputing terrain', () => {
        const source = grid((x, y) => 900 - 15 * ((x - 3) ** 2 + (y - 3) ** 2));
        const shade = getFrameTerrainShade(source), before = shade.values.slice();
        let previous = alphas(getFrameTerrainShadePixels(shade, 'alpine', 0));
        expect([...previous].every(value => value === 0)).toBe(true);
        for (const strength of [1, 2, 3, 4, 5]) {
            const current = alphas(getFrameTerrainShadePixels(shade, 'alpine', strength));
            expect([...current].every((value, i) => value >= previous[i])).toBe(true);
            expect(current.reduce((sum, value) => sum + value, 0)).toBeGreaterThan(previous.reduce((sum, value) => sum + value, 0));
            previous = current;
        }
        expect(shade.values).toEqual(before);
        expect(getFrameTerrainShadePixels(shade, 'alpine', -1)).toEqual(getFrameTerrainShadePixels(shade, 'alpine', 0));
        expect(getFrameTerrainShadePixels(shade, 'alpine', 8)).toEqual(getFrameTerrainShadePixels(shade, 'alpine', 5));
        expect(getFrameTerrainShadePixels(shade, 'alpine', NaN)).toEqual(getFrameTerrainShadePixels(shade, 'alpine', 3));
    });

    it('uses each paper palette for shadows and highlights while preserving clear margins', () => {
        const source = grid((x, y) => 900 - 15 * ((x - 3) ** 2 + (y - 3) ** 2));
        const shade = getFrameTerrainShade(source);
        const light = getFrameTerrainShadePixels(shade, 'alpine', 5);
        const dark = getFrameTerrainShadePixels(shade, 'midnight', 5);
        const shadow = (4 * 7 + 4) * 4, highlight = (2 * 7 + 2) * 4;
        expect(light[shadow]).toBeGreaterThan(dark[shadow]);
        expect(light[highlight]).toBeGreaterThan(light[shadow]);
        expect(dark[highlight]).toBeGreaterThan(dark[shadow]);
        for (const y of [0, 6]) for (let x = 0; x < 7; x++) expect(light[(y * 7 + x) * 4 + 3]).toBe(0);
    });

    it('draws only a DEM-size texture into the supplied map rectangle and restores canvas state', () => {
        const source = grid(x => 500 + x * 20);
        const image = { data: new Uint8ClampedArray(7 * 7 * 4) };
        const paint = { createImageData: vi.fn(() => image), putImageData: vi.fn() };
        const texture = { width: 0, height: 0, getContext: vi.fn(() => paint) };
        vi.stubGlobal('document', { createElement: vi.fn(() => texture) });
        const context = {
            save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), drawImage: vi.fn(),
            imageSmoothingEnabled: false, imageSmoothingQuality: 'low',
        };
        const layout = { width: 420, height: 594, mapRect: { x: 10, y: 20, width: 380, height: 500 } } as FrameLayout;
        drawFrameTerrainShade(context as unknown as CanvasRenderingContext2D, source, layout, 'alpine', 3);
        expect(texture.width).toBe(7); expect(texture.height).toBe(7);
        expect(paint.putImageData).toHaveBeenCalledWith(image, 0, 0);
        expect(context.rect).toHaveBeenCalledWith(10, 20, 380, 500);
        expect(context.drawImage).toHaveBeenCalledWith(texture, 10, 20, 380, 500);
        expect(context.restore).toHaveBeenCalledOnce();
        context.drawImage.mockImplementationOnce(() => { throw new Error('draw failed'); });
        expect(() => drawFrameTerrainShade(context as unknown as CanvasRenderingContext2D, source, layout, 'alpine', 3)).toThrow('draw failed');
        expect(context.restore).toHaveBeenCalledTimes(2);
    });

    it('needs no browser canvas when disabled or when the measured terrain is flat', () => {
        const context = {} as CanvasRenderingContext2D, layout = {} as FrameLayout;
        expect(() => drawFrameTerrainShade(context, grid(x => x * 20), layout, 'alpine', 0)).not.toThrow();
        expect(() => drawFrameTerrainShade(context, grid(() => 500), layout, 'alpine', 3)).not.toThrow();
    });

    it('rejects oversized or inconsistent externally supplied shade textures before allocation', () => {
        expect(() => getFrameTerrainShadePixels({ width: 10000, height: 10000, values: new Float32Array(0) }, 'alpine')).toThrow('FRAME_HILLSHADE_GRID');
        expect(() => getFrameTerrainShadePixels({ width: 3, height: 3, values: new Float32Array(8) }, 'alpine')).toThrow('FRAME_HILLSHADE_GRID');
    });
});
