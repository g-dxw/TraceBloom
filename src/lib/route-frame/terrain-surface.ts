import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { FrameContourGrid } from './contours';
import { getFrameTerrainMaxRiseMm } from './frame-depth';
import type { FrameLayout } from './types';

const EARTH_CIRCUMFERENCE_M = 40_075_016.68557849;
const MAX_DEM_WIDTH = 320;
const MAX_DEM_HEIGHT = 480;
export const FRAME_TERRAIN_SURFACE_MAX_WIDTH = 128;
export const FRAME_TERRAIN_SURFACE_MAX_HEIGHT = 192;
/** The default reserves room for the thickest supported route below the glass. */
export const FRAME_TERRAIN_SURFACE_MAX_RISE_MM = getFrameTerrainMaxRiseMm(2);
/** The solid reaches the backing board when the paper sits at scene z = 2.3 mm. */
export const FRAME_TERRAIN_SURFACE_BASE_Z_MM = -0.3;
const STRENGTH_FACTORS = [0.35, 0.55, 0.8, 0.9, 1] as const;

export interface FrameTerrainTriangulation {
    /** Actual uploaded mesh columns and rows, in poster page millimetres. */
    readonly xs: readonly number[];
    readonly ys: readonly number[];
    readonly diagonal: 'top-right-to-bottom-left';
}

export interface FrameTerrainSurface {
    geometry: BufferGeometry;
    /** Solid sides and bottom, in the same local coordinates as the textured top. */
    baseGeometry: BufferGeometry;
    /** Grid boundaries for clipping route triangles to the measured terrain. */
    triangulation: FrameTerrainTriangulation;
    /** Height above the paper in millimetres, in the poster's page coordinates. */
    heightAt: (pageX: number, pageY: number) => number;
    maxHeightMm: number;
    rangeM: number;
    flat: boolean;
}

export interface FrameTerrainSurfaceOptions {
    /** Available height above the paper after reserving space for the route and glass. */
    maxRiseMm?: number;
}

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
const validHeight = (value: number) => Number.isFinite(value) && value >= -12_000 && value <= 10_000;

function interval(values: readonly number[], value: number): number {
    let left = 0, right = values.length - 1;
    while (left + 1 < right) {
        const middle = Math.floor((left + right) / 2);
        if (value < values[middle]) right = middle;
        else left = middle;
    }
    return Math.min(values.length - 2, left);
}

/**
 * A bounded, textured terrain solid raised by the measured DEM across the whole
 * paper. Typography sits on the front glass; no text bands flatten the terrain.
 * Missing terrain anywhere in the full backing is an explicit failure.
 * Heights use the full-page DEM's physical horizontal scale, with a capped
 * presentation exaggeration rather than inventing relief on flat ground.
 */
export function createFrameTerrainSurface(
    grid: FrameContourGrid,
    layout: FrameLayout,
    strength = 3,
    options: FrameTerrainSurfaceOptions = {},
): FrameTerrainSurface {
    const { width, height, values, world } = grid;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 ||
        width > MAX_DEM_WIDTH || height > MAX_DEM_HEIGHT || values.length !== width * height ||
        !Object.values(world).every(Number.isFinite) || world.right <= world.left ||
        world.right - world.left > 1.000001 || world.bottom <= world.top ||
        !Number.isFinite(layout.width) || !Number.isFinite(layout.height) || layout.width <= 0 || layout.height <= 0) {
        throw new Error('FRAME_TERRAIN_SURFACE_GRID');
    }
    let minimum = Infinity, maximum = -Infinity;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const elevation = values[y * width + x];
        if (validHeight(elevation)) {
            minimum = Math.min(minimum, elevation);
            maximum = Math.max(maximum, elevation);
        } else {
            throw new Error('FRAME_TERRAIN_SURFACE_DATA');
        }
    }
    if (!Number.isFinite(minimum)) throw new Error('FRAME_TERRAIN_SURFACE_DATA');
    const rangeM = maximum - minimum;
    const middleY = (world.top + world.bottom) / 2;
    const groundWidthM = (world.right - world.left) * EARTH_CIRCUMFERENCE_M / Math.cosh(Math.PI * (1 - 2 * middleY));
    if (!Number.isFinite(groundWidthM) || groundWidthM < 1e-6) throw new Error('FRAME_TERRAIN_SURFACE_GRID');
    const selected = clamp(Number.isFinite(strength) ? strength : 3, 1, 5);
    const lowerStrength = Math.floor(selected) - 1;
    const strengthFraction = selected - Math.floor(selected);
    const strengthFactor = STRENGTH_FACTORS[lowerStrength] + strengthFraction *
        (STRENGTH_FACTORS[Math.min(STRENGTH_FACTORS.length - 1, lowerStrength + 1)] - STRENGTH_FACTORS[lowerStrength]);
    const flat = rangeM < 0.05;
    const requestedMaxRiseMm = options.maxRiseMm;
    const maxRiseMm = typeof requestedMaxRiseMm === 'number' && Number.isFinite(requestedMaxRiseMm) && requestedMaxRiseMm >= 0
        ? Math.min(requestedMaxRiseMm, getFrameTerrainMaxRiseMm(0.5))
        : FRAME_TERRAIN_SURFACE_MAX_RISE_MM;
    // One linear scale preserves all relative heights, including capped peaks.
    const amplitude = flat ? 0 : Math.min(maxRiseMm, rangeM * layout.width / groundWidthM * 7) * strengthFactor;
    const sample = (pageX: number, pageY: number) => {
        const sx = clamp(pageX / layout.width, 0, 1) * (width - 1);
        const sy = clamp(pageY / layout.height, 0, 1) * (height - 1);
        const left = Math.min(width - 2, Math.floor(sx)), top = Math.min(height - 2, Math.floor(sy));
        const dx = sx - left, dy = sy - top;
        const neighbours = [values[top * width + left], values[top * width + left + 1],
            values[(top + 1) * width + left], values[(top + 1) * width + left + 1]];
        const weights = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];
        let elevation = 0;
        for (let index = 0; index < 4; index++) if (weights[index] > 1e-12) {
            if (!validHeight(neighbours[index])) throw new Error('FRAME_TERRAIN_SURFACE_DATA');
            elevation += neighbours[index] * weights[index];
        }
        return elevation;
    };
    const aspect = layout.height / layout.width;
    const columnCount = Math.max(8, Math.floor(Math.min(FRAME_TERRAIN_SURFACE_MAX_WIDTH, FRAME_TERRAIN_SURFACE_MAX_HEIGHT / aspect)));
    const rowCount = Math.max(8, Math.floor(Math.min(FRAME_TERRAIN_SURFACE_MAX_HEIGHT, FRAME_TERRAIN_SURFACE_MAX_WIDTH * aspect)));
    const xs = Array.from({ length: columnCount }, (_, index) => layout.width * index / (columnCount - 1));
    const ys = Array.from({ length: rowCount }, (_, index) => layout.height * index / (rowCount - 1));
    const positions = new Float32Array(xs.length * ys.length * 3);
    const uv = new Float32Array(xs.length * ys.length * 2);
    const heights = new Float32Array(xs.length * ys.length);
    let maxHeightMm = 0;
    for (let y = 0; y < ys.length; y++) for (let x = 0; x < xs.length; x++) {
        const index = y * xs.length + x;
        const elevation = sample(xs[x], ys[y]);
        heights[index] = flat ? 0 : amplitude * clamp((elevation - minimum) / rangeM, 0, 1);
        positions[index * 3] = xs[x] - layout.width / 2;
        positions[index * 3 + 1] = layout.height / 2 - ys[y];
        positions[index * 3 + 2] = heights[index];
        uv[index * 2] = xs[x] / layout.width;
        uv[index * 2 + 1] = 1 - ys[y] / layout.height;
        maxHeightMm = Math.max(maxHeightMm, heights[index]);
    }
    const indices: number[] = [];
    for (let y = 0; y < ys.length - 1; y++) for (let x = 0; x < xs.length - 1; x++) {
        const a = y * xs.length + x, b = a + 1, c = a + xs.length, d = c + 1;
        // Page +Y points down; these wind towards the scene's +Z viewer.
        indices.push(a, c, b, b, c, d);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    // Sample the exact uploaded Float32 geometry and its diagonal, rather than
    // resampling the DEM bilinearly (which can leave a route inside a triangle).
    const uploaded = geometry.getAttribute('position');
    // Counterclockwise boundary as seen from +Z. Copy the uploaded coordinates
    // exactly so both geometries meet with no cracks, including Float32 rounding.
    const boundary: number[] = [];
    for (let y = 0; y < ys.length; y++) boundary.push(y * xs.length);
    for (let x = 1; x < xs.length; x++) boundary.push((ys.length - 1) * xs.length + x);
    for (let y = ys.length - 2; y >= 0; y--) boundary.push(y * xs.length + xs.length - 1);
    for (let x = xs.length - 2; x > 0; x--) boundary.push(x);
    const basePositions: number[] = [], baseIndices: number[] = [];
    for (let edge = 0; edge < boundary.length; edge++) {
        const a = boundary[edge], b = boundary[(edge + 1) % boundary.length];
        const index = basePositions.length / 3;
        // Separate side vertices keep the four rectangular walls' normals crisp.
        basePositions.push(
            uploaded.getX(a), uploaded.getY(a), uploaded.getZ(a),
            uploaded.getX(b), uploaded.getY(b), uploaded.getZ(b),
            uploaded.getX(a), uploaded.getY(a), FRAME_TERRAIN_SURFACE_BASE_Z_MM,
            uploaded.getX(b), uploaded.getY(b), FRAME_TERRAIN_SURFACE_BASE_Z_MM,
        );
        baseIndices.push(index, index + 2, index + 1, index + 1, index + 2, index + 3);
    }
    const bottomCenter = basePositions.length / 3;
    basePositions.push(0, 0, FRAME_TERRAIN_SURFACE_BASE_Z_MM);
    for (const index of boundary) basePositions.push(uploaded.getX(index), uploaded.getY(index), FRAME_TERRAIN_SURFACE_BASE_Z_MM);
    for (let edge = 0; edge < boundary.length; edge++) {
        // Reverse the boundary for an outward-facing -Z bottom.
        baseIndices.push(bottomCenter, bottomCenter + 1 + (edge + 1) % boundary.length, bottomCenter + 1 + edge);
    }
    const baseGeometry = new BufferGeometry();
    baseGeometry.setAttribute('position', new Float32BufferAttribute(basePositions, 3));
    baseGeometry.setIndex(baseIndices);
    baseGeometry.computeVertexNormals();
    baseGeometry.computeBoundingSphere();
    const pageXs = Object.freeze(xs.map((_value, index) => uploaded.getX(index) + layout.width / 2));
    const pageYs = Object.freeze(ys.map((_value, index) => layout.height / 2 - uploaded.getY(index * xs.length)));
    const triangulation: FrameTerrainTriangulation = Object.freeze({ xs: pageXs, ys: pageYs, diagonal: 'top-right-to-bottom-left' });
    const heightAt = (pageX: number, pageY: number): number => {
        if (!Number.isFinite(pageX) || !Number.isFinite(pageY) || pageX < 0 || pageX > layout.width || pageY < 0 || pageY > layout.height) return 0;
        const x = interval(pageXs, pageX), y = interval(pageYs, pageY);
        const dx = clamp((pageX - pageXs[x]) / (pageXs[x + 1] - pageXs[x]), 0, 1);
        const dy = clamp((pageY - pageYs[y]) / (pageYs[y + 1] - pageYs[y]), 0, 1);
        const index = y * xs.length + x;
        const a = heights[index], b = heights[index + 1], c = heights[index + xs.length], d = heights[index + xs.length + 1];
        return dx + dy <= 1 ? a + (b - a) * dx + (c - a) * dy
            : d + (c - d) * (1 - dx) + (b - d) * (1 - dy);
    };
    return { geometry, baseGeometry, triangulation, heightAt, maxHeightMm, rangeM, flat };
}
