import { describe, expect, it } from 'vitest';
import type { FrameContourGrid } from './contours';
import { FRAME_GLASS_BACK_Z_MM, FRAME_PAPER_Z_MM, FRAME_ROUTE_Z_MM, FRAME_TERRAIN_CLEARANCE_MM, getFrameTerrainMaxRiseMm } from './frame-depth';
import { createReliefGeometries } from './geometry';
import { createFrameTerrainSurface, FRAME_TERRAIN_SURFACE_BASE_Z_MM, FRAME_TERRAIN_SURFACE_MAX_HEIGHT, FRAME_TERRAIN_SURFACE_MAX_RISE_MM, FRAME_TERRAIN_SURFACE_MAX_WIDTH } from './terrain-surface';
import type { FrameLayout, FrameTrack } from './types';

const EARTH_CIRCUMFERENCE_M = 40_075_016.68557849;
const layout: FrameLayout = {
    width: 210, height: 297, mapRect: { x: 20, y: 60, width: 170, height: 155 },
    bounds: { west: 0, east: 1, north: 1, south: 0 }, project: () => ({ x: 105, y: 130 }),
};
function grid(sample: (x: number, y: number) => number, width = 17, height = 25): FrameContourGrid {
    const span = 10_000 / EARTH_CIRCUMFERENCE_M;
    return {
        width, height,
        world: { left: 0.5 - span / 2, right: 0.5 + span / 2, top: 0.5 - span * 297 / 210 / 2, bottom: 0.5 + span * 297 / 210 / 2 },
        values: Float32Array.from({ length: width * height }, (_, index) => sample(index % width, Math.floor(index / width))),
    };
}
const hill = () => grid((x, y) => 100 + 500 * Math.exp(-((x - 7) ** 2 + (y - 11) ** 2) / 18));

describe('real DEM frame surface', () => {
    it('keeps the poster north-up, its UV orientation and front-facing triangles', () => {
        const surface = createFrameTerrainSurface(grid((x, y) => x * 20 + y * 10), layout);
        const positions = surface.geometry.getAttribute('position'), uv = surface.geometry.getAttribute('uv');
        expect([positions.getX(0), positions.getY(0), positions.getZ(0)]).toEqual([-105, 148.5, 0]);
        expect([uv.getX(0), uv.getY(0)]).toEqual([0, 1]);
        expect([positions.getX(positions.count - 1), positions.getY(positions.count - 1)]).toEqual([105, -148.5]);
        expect([uv.getX(uv.count - 1), uv.getY(uv.count - 1)]).toEqual([1, 0]);
        const indices = surface.geometry.getIndex()!;
        for (let i = 0; i < indices.count; i += 3) {
            const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
            expect((positions.getX(b) - positions.getX(a)) * (positions.getY(c) - positions.getY(a))
                - (positions.getY(b) - positions.getY(a)) * (positions.getX(c) - positions.getX(a))).toBeGreaterThan(0);
        }
        expect(surface.heightAt(160, 120)).toBeGreaterThan(surface.heightAt(50, 120));
        expect(surface.heightAt(100, 165)).toBeGreaterThan(surface.heightAt(100, 90));
    });

    it('samples the actual final triangle at barycentric interior points, including the cell diagonal', () => {
        const surface = createFrameTerrainSurface(hill(), layout);
        const positions = surface.geometry.getAttribute('position'), indices = surface.geometry.getIndex()!;
        const { xs, ys, diagonal } = surface.triangulation;
        expect(diagonal).toBe('top-right-to-bottom-left');
        expect(xs.length * ys.length).toBe(positions.count);
        expect(Object.isFrozen(xs) && Object.isFrozen(ys) && Object.isFrozen(surface.triangulation)).toBe(true);
        for (let x = 0; x < xs.length; x++) expect(xs[x]).toBe(positions.getX(x) + layout.width / 2);
        for (let y = 0; y < ys.length; y++) expect(ys[y]).toBe(layout.height / 2 - positions.getY(y * xs.length));
        for (let offset = 0; offset < indices.count; offset += 101 * 3) {
            const triangle = [0, 1, 2].map(index => indices.getX(offset + index));
            const weights = [0.17, 0.29, 0.54];
            const x = triangle.reduce((sum, index, i) => sum + (positions.getX(index) + layout.width / 2) * weights[i], 0);
            const y = triangle.reduce((sum, index, i) => sum + (layout.height / 2 - positions.getY(index)) * weights[i], 0);
            const z = triangle.reduce((sum, index, i) => sum + positions.getZ(index) * weights[i], 0);
            expect(surface.heightAt(x, y)).toBeCloseTo(z, 6);
        }
        for (let index = 0; index < positions.count; index += 103) {
            expect(surface.heightAt(positions.getX(index) + 105, 148.5 - positions.getY(index))).toBeCloseTo(positions.getZ(index), 7);
        }
    });

    it('covers the complete backing with measured terrain, including former heading, footer and edge bands at A4 and A3', () => {
        for (const page of [layout, { ...layout, width: 297, height: 420 }]) {
            const source = grid((x, y) => 200 + x * 20 + y * 10);
            const scale = page.width / 210, surface = createFrameTerrainSurface(source, page);
            for (const y of [0, 20 * scale, 53 * scale, 215 * scale, page.height]) {
                for (const x of [0, 10 * scale, page.width / 2, page.width - 10 * scale, page.width]) {
                    const expected = surface.maxHeightMm * (x / page.width * 320 + y / page.height * 240) / 560;
                    expect(surface.heightAt(x, y)).toBeCloseTo(expected, 5);
                    if (x > 0 || y > 0) expect(surface.heightAt(x, y)).toBeGreaterThan(0);
                }
            }
            for (const x of [0, 5 * scale, 10 * scale, page.width - 10 * scale, page.width - 5 * scale, page.width]) {
                expect(surface.heightAt(x, 130 * scale)).toBeGreaterThan(0);
            }
        }
    });

    it('forms a watertight, outward-facing solid with exact matching top edges and a continuous bottom', () => {
        for (const source of [grid(() => 150), grid((x, y) => x * 20 + y * 10), hill()]) {
            const surface = createFrameTerrainSurface(source, layout);
            const vertexIds = new Map<string, number>();
            const edges = new Map<string, { count: number; direction: number }>();
            let volume = 0;
            for (const geometry of [surface.geometry, surface.baseGeometry]) {
                const positions = geometry.getAttribute('position'), indices = geometry.getIndex()!;
                const ids = Array.from({ length: positions.count }, (_, index) => {
                    const key = [positions.getX(index), positions.getY(index), positions.getZ(index)].join(',');
                    if (!vertexIds.has(key)) vertexIds.set(key, vertexIds.size);
                    return vertexIds.get(key)!;
                });
                for (let offset = 0; offset < indices.count; offset += 3) {
                    const points = [0, 1, 2].map(i => indices.getX(offset + i));
                    const [a, b, c] = points.map(i => [positions.getX(i), positions.getY(i), positions.getZ(i)]);
                    const ab = b.map((v, i) => v - a[i]), ac = c.map((v, i) => v - a[i]);
                    const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
                    expect(normal.reduce((sum, v) => sum + v * v, 0)).toBeGreaterThan(1e-12);
                    if (geometry === surface.geometry) expect(normal[2]).toBeGreaterThan(0);
                    else if ([a, b, c].every(p => p[2] === Math.fround(FRAME_TERRAIN_SURFACE_BASE_Z_MM))) expect(normal[2]).toBeLessThan(0);
                    else if ([a, b, c].every(p => p[0] === -layout.width / 2)) expect(normal[0]).toBeLessThan(0);
                    else if ([a, b, c].every(p => p[0] === layout.width / 2)) expect(normal[0]).toBeGreaterThan(0);
                    else if ([a, b, c].every(p => p[1] === -layout.height / 2)) expect(normal[1]).toBeLessThan(0);
                    else if ([a, b, c].every(p => p[1] === layout.height / 2)) expect(normal[1]).toBeGreaterThan(0);
                    else throw new Error('Terrain side is not on the backing boundary');
                    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2])
                        + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
                    for (let edge = 0; edge < 3; edge++) {
                        const from = ids[points[edge]], to = ids[points[(edge + 1) % 3]];
                        const key = `${Math.min(from, to)}:${Math.max(from, to)}`;
                        const use = edges.get(key) ?? { count: 0, direction: 0 };
                        use.count++; use.direction += from < to ? 1 : -1;
                        edges.set(key, use);
                    }
                }
            }
            // Welding by exact position also catches tiny cracks between top,
            // side segments and the separately shaded bottom cap.
            expect([...edges.values()].filter(edge => edge.count !== 2 || edge.direction !== 0)).toEqual([]);
            expect(volume).toBeGreaterThan(0);
            if (surface.flat || source.values[source.values.length - 1] === 560) {
                const expected = layout.width * layout.height * (surface.maxHeightMm / 2 - FRAME_TERRAIN_SURFACE_BASE_Z_MM);
                expect(Math.abs(volume - expected) / expected).toBeLessThan(1e-6);
            }
        }
    });

    it('keeps genuinely flat measured terrain flat without inventing mountains', () => {
        for (const source of [grid(() => 0), grid(() => -400), grid(x => 100 + x / 16 * 0.04)]) {
            const surface = createFrameTerrainSurface(source, layout, 5);
            expect(surface.flat).toBe(true);
            expect(surface.maxHeightMm).toBe(0);
            expect(surface.heightAt(105, 130)).toBe(0);
            const positions = surface.geometry.getAttribute('position');
            for (let index = 0; index < positions.count; index++) expect(positions.getZ(index)).toBe(0);
        }
    });

    it('preserves real below-sea-level land shape and does not mutate the DEM', () => {
        const positive = grid((x, y) => 100 + x * 20 + y * 10), negative = grid((x, y) => -1000 + x * 20 + y * 10);
        const before = negative.values.slice();
        const a = createFrameTerrainSurface(positive, layout), b = createFrameTerrainSurface(negative, layout);
        expect(b.geometry.getAttribute('position').array).toEqual(a.geometry.getAttribute('position').array);
        expect(negative.values).toEqual(before);
        expect(b.heightAt(160, 120)).toBeGreaterThan(b.heightAt(50, 120));
    });

    it('adjusts only height with strength and stays within the physical frame budget', () => {
        const source = hill(), surfaces = [1, 3, 5].map(strength => createFrameTerrainSurface(source, layout, strength));
        expect(surfaces[0].maxHeightMm).toBeGreaterThan(0);
        expect(surfaces[1].maxHeightMm).toBeGreaterThan(surfaces[0].maxHeightMm);
        expect(surfaces[2].maxHeightMm).toBeGreaterThan(surfaces[1].maxHeightMm);
        expect(surfaces[2].maxHeightMm).toBeLessThanOrEqual(FRAME_TERRAIN_SURFACE_MAX_RISE_MM);
        const a = surfaces[0].geometry.getAttribute('position'), b = surfaces[2].geometry.getAttribute('position');
        for (let index = 0; index < a.count; index++) {
            expect(a.getX(index)).toBe(b.getX(index)); expect(a.getY(index)).toBe(b.getY(index));
        }
        expect(createFrameTerrainSurface(source, layout, NaN).geometry.getAttribute('position').array).toEqual(surfaces[1].geometry.getAttribute('position').array);
        expect(createFrameTerrainSurface(source, layout, 100).maxHeightMm).toBe(surfaces[2].maxHeightMm);
        expect(createFrameTerrainSurface(source, layout, -10).maxHeightMm).toBe(surfaces[0].maxHeightMm);
    });

    it('raises capped mountain relief to 13.6 mm by default and 17 mm at maximum with smooth strength steps', () => {
        const source = grid(x => 100 + x * 100);
        for (const [strength, expected] of [[1, 5.95], [2, 9.35], [2.5, 11.475], [3, 13.6], [4, 15.3], [4.5, 16.15], [5, 17]]) {
            const surface = createFrameTerrainSurface(source, layout, strength);
            expect(surface.maxHeightMm).toBeCloseTo(expected, 5);
            expect(surface.heightAt(layout.width, layout.height / 2)).toBeCloseTo(expected, 5);
        }
        expect(createFrameTerrainSurface(source, layout).maxHeightMm).toBeCloseTo(13.6, 5);
    });

    it('keeps low-relief coasts proportional to their real measured elevation instead of normalizing them into mountains', () => {
        const coast = createFrameTerrainSurface(grid(x => x / 16 * 2), layout);
        const lowHill = createFrameTerrainSurface(grid(x => x / 16 * 10), layout);
        expect(coast.flat).toBe(false);
        expect(coast.maxHeightMm).toBeCloseTo(0.2352, 6);
        expect(lowHill.maxHeightMm).toBeCloseTo(1.176, 6);
        expect(lowHill.maxHeightMm / coast.maxHeightMm).toBeCloseTo(5, 6);
        expect(createFrameTerrainSurface(grid(x => x / 16 * 500), layout).maxHeightMm).toBeGreaterThan(lowHill.maxHeightMm * 10);
    });

    it('scales the complete mountain to the available cavity without clipping peaks or exaggerating low ground', () => {
        const source = grid(x => x * 100), before = source.values.slice();
        const budget = getFrameTerrainMaxRiseMm(1);
        const full = createFrameTerrainSurface(source, layout, 5, { maxRiseMm: budget });
        const shorter = createFrameTerrainSurface(source, layout, 5, { maxRiseMm: 9 });
        expect(full.maxHeightMm).toBeCloseTo(18.2, 5);
        expect(shorter.maxHeightMm).toBeCloseTo(9, 5);
        expect(full.rangeM).toBe(1600);
        for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
            expect(full.heightAt(layout.width * fraction, layout.height / 2)).toBeCloseTo(budget * fraction, 5);
            expect(shorter.heightAt(layout.width * fraction, layout.height / 2)).toBeCloseTo(9 * fraction, 5);
        }
        const coast = grid(x => x / 16 * 2);
        const coastWithBudget = createFrameTerrainSurface(coast, layout, 5, { maxRiseMm: budget });
        const coastWithDefault = createFrameTerrainSurface(coast, layout, 5);
        expect(coastWithBudget.maxHeightMm).toBe(coastWithDefault.maxHeightMm);
        expect(source.values).toEqual(before);
        for (const surface of [full, shorter, coastWithBudget, coastWithDefault]) { surface.geometry.dispose(); surface.baseGeometry.dispose(); }
    });

    it('bounds explicit height budgets and safely defaults malformed budgets', () => {
        const source = grid(x => x * 100);
        for (const maxRiseMm of [NaN, Infinity, -1]) {
            const surface = createFrameTerrainSurface(source, layout, 5, { maxRiseMm });
            expect(surface.maxHeightMm).toBeCloseTo(FRAME_TERRAIN_SURFACE_MAX_RISE_MM, 5);
            surface.geometry.dispose(); surface.baseGeometry.dispose();
        }
        for (const [requested, expected] of [[0, 0], [100, getFrameTerrainMaxRiseMm(0.5)]]) {
            const surface = createFrameTerrainSurface(source, layout, 5, { maxRiseMm: requested });
            expect(surface.maxHeightMm).toBeCloseTo(expected, 5);
            surface.geometry.dispose(); surface.baseGeometry.dispose();
        }
        expect(getFrameTerrainMaxRiseMm(NaN)).toBe(getFrameTerrainMaxRiseMm(1));
        expect(getFrameTerrainMaxRiseMm(-1)).toBe(getFrameTerrainMaxRiseMm(0.5));
        expect(getFrameTerrainMaxRiseMm(10)).toBe(getFrameTerrainMaxRiseMm(2));
    });

    it.each([0.5, 1, 1.6, 2])('fills the usable cavity while keeping relief %s and measured terrain below the inner glass', relief => {
        const maxRiseMm = getFrameTerrainMaxRiseMm(relief);
        const surface = createFrameTerrainSurface(grid(x => Math.min(x * 200, 1600)), layout, 5, { maxRiseMm });
        const routeLayout: FrameLayout = {
            ...layout,
            project: point => ({ x: point.lon * layout.width, y: (1 - point.lat) * layout.height }),
        };
        const track: FrameTrack = {
            name: 'Maximum relief clearance', distanceKm: 1, ascentM: null, durationSeconds: null,
            minElevation: null, maxElevation: null, pointCount: 2, isSample: false,
            segments: [[{ lat: 0.5, lon: 0.2, elevation: null, time: null }, { lat: 0.5, lon: 0.8, elevation: null, time: null }]],
        };
        const geometries = createReliefGeometries(track, routeLayout, {
            routeWidth: 3, relief,
            surfaceHeightAt: surface.heightAt, surfaceTriangulation: surface.triangulation,
        });
        expect(geometries.length).toBeGreaterThan(0);
        expect(surface.maxHeightMm).toBeCloseTo(maxRiseMm, 5);
        const terrain = surface.geometry.getAttribute('position');
        for (let index = 0; index < terrain.count; index++) {
            expect(terrain.getZ(index)).toBeLessThanOrEqual(maxRiseMm + 1e-6);
            expect(terrain.getZ(index) + FRAME_PAPER_Z_MM).toBeLessThan(FRAME_GLASS_BACK_Z_MM);
        }
        let highestRouteSceneZ = -Infinity;
        for (const geometry of geometries) {
            const route = geometry.getAttribute('position');
            for (let index = 0; index < route.count; index++) {
                const height = route.getZ(index);
                const measuredHeight = surface.heightAt(route.getX(index) + layout.width / 2, layout.height / 2 - route.getY(index));
                expect(Math.min(Math.abs(height - measuredHeight), Math.abs(height - measuredHeight - 1.2 * relief))).toBeLessThan(1e-5);
                expect(height + FRAME_ROUTE_Z_MM).toBeLessThan(FRAME_GLASS_BACK_Z_MM);
                highestRouteSceneZ = Math.max(highestRouteSceneZ, height + FRAME_ROUTE_Z_MM);
            }
            geometry.dispose();
        }
        expect(highestRouteSceneZ).toBeCloseTo(FRAME_GLASS_BACK_Z_MM - FRAME_TERRAIN_CLEARANCE_MM, 5);
        expect(FRAME_GLASS_BACK_Z_MM - highestRouteSceneZ).toBeGreaterThanOrEqual(FRAME_TERRAIN_CLEARANCE_MM - 3e-6);
        expect(highestRouteSceneZ).toBeLessThan(24.08);
        surface.geometry.dispose(); surface.baseGeometry.dispose();
    });

    it('uses real horizontal scale and latitude instead of stretching every route to the same height', () => {
        const source = grid(x => x / 16 * 10);
        const wide = { ...source, world: { ...source.world, left: 0.5 - (source.world.right - source.world.left), right: 0.5 + (source.world.right - source.world.left) } };
        const centerAtSixty = (1 - Math.asinh(Math.tan(Math.PI / 3)) / Math.PI) / 2;
        const atSixty = { ...source, world: { ...source.world, top: source.world.top - 0.5 + centerAtSixty, bottom: source.world.bottom - 0.5 + centerAtSixty } };
        const equator = createFrameTerrainSurface(source, layout).maxHeightMm;
        expect(createFrameTerrainSurface(wide, layout).maxHeightMm).toBeCloseTo(equator / 2, 6);
        expect(createFrameTerrainSurface(atSixty, layout).maxHeightMm).toBeCloseTo(equator * 2, 6);
    });

    it('rejects NoData anywhere in active terrain, including when all other heights are flat', () => {
        for (const badHeight of [NaN, Infinity, -32768, 12000]) {
            const source = grid(() => 100);
            source.values[12 * source.width + 8] = badHeight;
            expect(() => createFrameTerrainSurface(source, layout)).toThrow('FRAME_TERRAIN_SURFACE_DATA');
        }
        expect(() => createFrameTerrainSurface(grid(() => NaN), layout)).toThrow('FRAME_TERRAIN_SURFACE_DATA');
    });

    it('rejects missing terrain in every former flat band and at all four corners', () => {
        for (const [x, y] of [[0, 0], [16, 0], [0, 24], [16, 24], [8, 2], [8, 22], [0, 12], [16, 12]]) {
            const source = hill();
            source.values[y * source.width + x] = NaN;
            expect(() => createFrameTerrainSurface(source, layout)).toThrow('FRAME_TERRAIN_SURFACE_DATA');
        }
    });

    it('bounds upload size independently of DEM resolution and rejects malformed data before allocation', () => {
        const surface = createFrameTerrainSurface(grid((x, y) => x + y, 320, 480), layout);
        expect(surface.geometry.getAttribute('position').count).toBeLessThanOrEqual(FRAME_TERRAIN_SURFACE_MAX_WIDTH * FRAME_TERRAIN_SURFACE_MAX_HEIGHT);
        expect(surface.geometry.getIndex()!.count).toBeLessThanOrEqual((FRAME_TERRAIN_SURFACE_MAX_WIDTH - 1) * (FRAME_TERRAIN_SURFACE_MAX_HEIGHT - 1) * 6);
        const maxBoundary = 2 * (FRAME_TERRAIN_SURFACE_MAX_WIDTH + FRAME_TERRAIN_SURFACE_MAX_HEIGHT - 2);
        expect(surface.baseGeometry.getAttribute('position').count).toBeLessThanOrEqual(5 * maxBoundary + 1);
        expect(surface.baseGeometry.getIndex()!.count).toBeLessThanOrEqual(9 * maxBoundary);
        const source = hill();
        for (const invalid of [
            { ...source, width: 1 }, { ...source, height: 1.5 }, { ...source, values: new Float32Array(2) },
            { ...source, width: 321, values: new Float32Array(321 * source.height) },
            { ...source, world: { ...source.world, right: Infinity } },
            { ...source, world: { ...source.world, right: source.world.left } },
        ]) expect(() => createFrameTerrainSurface(invalid, layout)).toThrow('FRAME_TERRAIN_SURFACE_GRID');
        expect(() => createFrameTerrainSurface(source, { ...layout, width: 0 })).toThrow('FRAME_TERRAIN_SURFACE_GRID');
        for (const [x, y] of [[-1, 130], [211, 130], [100, -1], [100, 298], [NaN, 100]]) expect(surface.heightAt(x, y)).toBe(0);
    });
});
