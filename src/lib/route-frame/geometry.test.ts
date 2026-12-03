import { describe, expect, it } from 'vitest';
import { buildReliefMeshData, RELIEF_MAX_CENTRELINE_POINTS, RELIEF_MAX_MESH_VERTICES, type ReliefMeshData } from './geometry';
import { simplifyFrameDisplayTrack } from './display';
import type { FrameLayout, FramePoint, FrameTrack } from './types';
import { createFrameTerrainSurface, type FrameTerrainTriangulation } from './terrain-surface';

const point = (lon: number, lat: number, elevation: number | null = null): FramePoint => ({ lat, lon, elevation, time: null });
const layout: FrameLayout = {
    width: 210, height: 297,
    mapRect: { x: 20, y: 40, width: 170, height: 180 },
    bounds: { west: 0, east: 10, south: 0, north: 10 },
    project: (point) => ({ x: 30 + point.lon * 10, y: 60 + point.lat * 10 }),
};
const track = (segments: FramePoint[][]): FrameTrack => ({
    name: 'Route', segments, distanceKm: 1, ascentM: null, durationSeconds: null,
    minElevation: null, maxElevation: null, pointCount: segments.flat().length, isSample: false,
});

function topTriangles(mesh: ReliefMeshData): number[][][] {
    const result: number[][][] = [];
    for (let index = 0; index < mesh.indices.length; index += 3) {
        const triangle = mesh.indices.slice(index, index + 3).map((vertex) => mesh.positions.slice(vertex * 3, vertex * 3 + 3));
        if (triangle.every((vertex) => vertex[2] > 0)) result.push(triangle);
    }
    return result;
}

function expectClosed(mesh: ReliefMeshData): void {
    const edges = new Map<string, number>();
    for (let index = 0; index < mesh.indices.length; index += 3) {
        for (let edge = 0; edge < 3; edge++) {
            const key = [mesh.indices[index + edge], mesh.indices[index + (edge + 1) % 3]].sort((a, b) => a - b).join(':');
            edges.set(key, (edges.get(key) ?? 0) + 1);
        }
    }
    expect([...edges.values()].every((count) => count === 2)).toBe(true);
}

function expectPositiveTop(mesh: ReliefMeshData): void {
    const triangles = topTriangles(mesh);
    expect(triangles.length).toBeGreaterThan(0);
    for (const [a, b, c] of triangles) {
        expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
    }
}

function topCoversPagePoint(mesh: ReliefMeshData, x: number, y: number): boolean {
    const px = x - layout.width / 2;
    const py = layout.height / 2 - y;
    return topTriangles(mesh).some(([a, b, c]) => [[a, b], [b, c], [c, a]].every(([from, to]) =>
        (to[0] - from[0]) * (py - from[1]) - (to[1] - from[1]) * (px - from[0]) >= -1e-9));
}

describe('route frame relief geometry', () => {
    it('constructs the relief from reduced route points instead of the full measurement path', () => {
        const source = track([Array.from({ length: 201 }, (_value, index) => point(index / 100, 0, 100 + index / 2))]);
        const reduced = simplifyFrameDisplayTrack(source);
        expect(reduced.displayPointCount).toBe(2);
        const [mesh] = buildReliefMeshData(reduced, layout, { relief: 1, routeWidth: 1.6 });
        const [endpointMesh] = buildReliefMeshData(track([[source.segments[0][0], source.segments[0].at(-1)!]]), layout, { relief: 1, routeWidth: 1.6 });
        expect(mesh).toEqual(endpointMesh);
        expect(mesh.centreline.length).toBeLessThan(source.pointCount / 5);
        expect(mesh.centreline[0].height).toBe(2.4);
        expect(mesh.centreline.at(-1)?.height).toBe(4.9);
        expectClosed(mesh);
    });

    it('keeps the complete measurement range and missing-height fallback when using display points', () => {
        const source = track([[point(0, 0, 0), point(1, 0, 100), point(2, 0, 50)]]);
        const reduced: FrameTrack = { ...source, displaySegments: [[source.segments[0][0], source.segments[0][2]]], displayPointCount: 2 };
        const [mesh] = buildReliefMeshData(reduced, layout, { relief: 1, routeWidth: 1.6 });
        // Even if a display path omits the range maximum, retained points must
        // keep the same height scale rather than stretching to a new maximum.
        expect(mesh.centreline[0].height).toBe(2.4);
        expect(mesh.centreline.at(-1)?.height).toBe(3.65);

        const incomplete = { ...reduced, segments: [[source.segments[0][0], point(1, 0), source.segments[0][2]]] };
        const [flat] = buildReliefMeshData(incomplete, layout, { relief: 2, routeWidth: 1.6 });
        expect(new Set(flat.centreline.map((entry) => entry.height))).toEqual(new Set([2.4]));
        expectClosed(flat);
    });

    it('keeps disconnected segments as separate closed solids at the poster projection', () => {
        const meshes = buildReliefMeshData(track([[point(0, 0), point(1, 0)], [point(6, 5), point(7, 5)]]), layout, { relief: 1, routeWidth: 1.6 });
        expect(meshes).toHaveLength(2);
        expect(meshes[0].centreline[0]).toMatchObject({ x: 30, y: 60 });
        expect(meshes[1].centreline[0]).toMatchObject({ x: 90, y: 110 });
        for (const mesh of meshes) {
            const vertexCount = mesh.positions.length / 3;
            expect(mesh.indices.every((index) => index >= 0 && index < vertexCount)).toBe(true);
            expectClosed(mesh);
        }
    });

    it('uses a flat relief for absent elevation at every relief setting', () => {
        for (const relief of [0.5, 1, 2]) {
            const [mesh] = buildReliefMeshData(track([[point(0, 0), point(2, 3), point(4, 0)]]), layout, { relief, routeWidth: 1.6 });
            expect(new Set(mesh.centreline.map((point) => point.height))).toEqual(new Set([2.4]));
            expect(mesh.positions.every(Number.isFinite)).toBe(true);
        }
        const [incomplete] = buildReliefMeshData(track([[point(0, 0, 100), point(2, 3), point(4, 0, 300)]]), layout, { relief: 2, routeWidth: 1.6 });
        expect(new Set(incomplete.centreline.map((point) => point.height))).toEqual(new Set([2.4]));
    });

    it('preserves real elevation ordering and increases relief without moving the route', () => {
        const input = track([[point(0, 0, 100), point(2, 0, 300)]]);
        const [subtle] = buildReliefMeshData(input, layout, { relief: 0.5, routeWidth: 0.8 });
        const [bold] = buildReliefMeshData(input, layout, { relief: 2, routeWidth: 3 });
        expect(bold.centreline.at(-1)?.height).toBeGreaterThan(subtle.centreline.at(-1)?.height ?? 0);
        expect(bold.centreline.map(({ x, y }) => [x, y])).toEqual(subtle.centreline.map(({ x, y }) => [x, y]));
        expect(bold.centreline[0].height).toBe(2.4);
        expect(bold.centreline.at(-1)?.height).toBeLessThan(13);
    });

    it('discards repeated positions and incomplete single-point segments', () => {
        const meshes = buildReliefMeshData(track([[point(1, 1)], [point(0, 0), point(0, 0), point(1, 1)]]), layout, { relief: 1, routeWidth: 1.6 });
        expect(meshes).toHaveLength(1);
        expect(meshes[0].positions.every(Number.isFinite)).toBe(true);
    });

    it('winds the top surface towards the viewer so standard front-face materials show it', () => {
        const [mesh] = buildReliefMeshData(track([[point(0, 0), point(1, 0)]]), layout, { relief: 1, routeWidth: 1.6 });
        expectPositiveTop(mesh);
        expectClosed(mesh);
    });

    it('keeps round caps, reversals, crossings and short zigzags inside the intended stroke', () => {
        const cases = [
            [point(0, 0), point(2, 0), point(0, 0)],
            [point(0, 0), point(2, 0), point(0.02, 0.01), point(2, 0.02)],
            [point(0, 0), point(0.03, 0.03), point(0.06, 0), point(0.09, 0.03), point(0.12, 0)],
            [point(0, 0), point(4, 4), point(0, 4), point(4, 0)],
        ];
        const width = 1.6;
        for (const segment of cases) {
            const [mesh] = buildReliefMeshData(track([segment]), layout, { relief: 1, routeWidth: width });
            expectPositiveTop(mesh);
            expectClosed(mesh);
            const projected = segment.map((entry) => layout.project(entry));
            for (let index = 0; index < mesh.positions.length; index += 3) {
                const x = mesh.positions[index] + layout.width / 2;
                const y = layout.height / 2 - mesh.positions[index + 1];
                let nearest = Infinity;
                for (let edge = 1; edge < projected.length; edge++) {
                    const a = projected[edge - 1];
                    const b = projected[edge];
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const fraction = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
                    nearest = Math.min(nearest, Math.hypot(x - a.x - dx * fraction, y - a.y - dy * fraction));
                }
                expect(nearest).toBeLessThanOrEqual(width / 2 + 0.002);
            }
        }
        const [straight] = buildReliefMeshData(track([[point(0, 0), point(2, 0)]]), layout, { relief: 1, routeWidth: width });
        const minimumX = Math.min(...straight.positions.filter((_value, index) => index % 3 === 0));
        expect(minimumX).toBeCloseTo(30 - layout.width / 2 - width / 2, 1);
    });

    it('preserves the interior hole of a closed loop instead of filling across it', () => {
        const [mesh] = buildReliefMeshData(track([[
            point(0, 0), point(4, 0), point(4, 4), point(0, 4), point(0, 0),
        ]]), layout, { relief: 1, routeWidth: 1.6 });
        expectPositiveTop(mesh);
        expectClosed(mesh);
        expect(topCoversPagePoint(mesh, 50, 80)).toBe(false);
        expect(topCoversPagePoint(mesh, 50, 60)).toBe(true);
        expect(topCoversPagePoint(mesh, 10, 80)).toBe(false);
    });

    it('retains elevation peaks along an otherwise straight simplified footprint', () => {
        const [mesh] = buildReliefMeshData(track([[
            point(0, 0, 100), point(2, 0, 300), point(4, 0, 100),
        ]]), layout, { relief: 1, routeWidth: 1.6 });
        const heights = mesh.positions.filter((_value, index) => index % 3 === 2);
        expect(Math.max(...heights)).toBeGreaterThan(7);
        expect(mesh.centreline.find((entry) => entry.x === 50)?.height).toBe(7.4);
        expectPositiveTop(mesh);
        expectClosed(mesh);
    });

    it('bounds a 50k point cross-page zigzag globally while retaining every turn and segment endpoint', () => {
        const segment = Array.from({ length: 25_000 }, (_, index) => point(index % 2 === 0 ? 0 : 20, 0));
        const second = segment.map((entry) => ({ ...entry, lat: 5 }));
        const meshes = buildReliefMeshData(track([segment, second]), layout, { relief: 1, routeWidth: 1.6 });
        const centrelineCount = meshes.reduce((total, mesh) => total + mesh.centreline.length, 0);
        expect(meshes).toHaveLength(2);
        expect(centrelineCount).toBeLessThanOrEqual(RELIEF_MAX_CENTRELINE_POINTS);
        expect(centrelineCount).toBe(50_000);
        expect(meshes[0].centreline[0]).toMatchObject({ x: 30, y: 60 });
        expect(meshes[0].centreline.at(-1)).toMatchObject({ x: 230, y: 60 });
        expect(meshes[1].centreline[0]).toMatchObject({ x: 30, y: 110 });
        expect(meshes[1].centreline.at(-1)).toMatchObject({ x: 230, y: 110 });
        expect(meshes.reduce((total, mesh) => total + mesh.positions.length / 3, 0)).toBeLessThanOrEqual(RELIEF_MAX_MESH_VERTICES);
        for (const mesh of meshes) {
            expect(mesh.centreline.every((entry, index) => index === 0 || Math.abs(entry.x - mesh.centreline[index - 1].x) === 200)).toBe(true);
            expect(mesh.positions.every(Number.isFinite)).toBe(true);
            expectPositiveTop(mesh);
            expectClosed(mesh);
        }
    });

    it('uses the terrain for every route top and bottom vertex instead of independent GPX relief', () => {
        const surfaceHeightAt = (x: number, y: number) => 3 + x * x / 1000 + y / 70;
        const source = track([[point(0, 0, 100), point(2, 3, 9000), point(4, 0, -500)]]);
        for (const relief of [0.5, 1, 2]) {
            const options = { relief, routeWidth: 1.6, surfaceHeightAt };
            const [mesh] = buildReliefMeshData(source, layout, options);
            // Replacing all GPX measurements must leave the terrain-following
            // geometry unchanged. The activity measurements remain untouched.
            const other = track([source.segments[0].map(entry => ({ ...entry, elevation: null }))]);
            expect(buildReliefMeshData(other, layout, options)).toEqual([mesh]);
            for (let index = 0; index < mesh.positions.length; index += 3) {
                const x = mesh.positions[index] + layout.width / 2, y = layout.height / 2 - mesh.positions[index + 1];
                const difference = mesh.positions[index + 2] - surfaceHeightAt(x, y);
                expect(Math.min(Math.abs(difference), Math.abs(difference - 1.2 * relief))).toBeLessThan(1e-10);
            }
            for (const point of mesh.centreline) expect(point.height).toBeCloseTo(surfaceHeightAt(point.x, point.y) + 1.2 * relief, 10);
            expectClosed(mesh);
        }
        expect(source.segments[0][1].elevation).toBe(9000);
    });

    it('cuts route faces at the real terrain grid so a sparse straight route cannot disappear through a narrow peak', () => {
        const grid: FrameTerrainTriangulation = {
            xs: [0, 40, 78, 80, 82, 120, 160, 210], ys: [0, 55, 60, 65, 297],
            diagonal: 'top-right-to-bottom-left',
        };
        const value = (x: number, y: number) => x === 80 && y >= 55 && y <= 65 ? 14 : 0;
        const surfaceHeightAt = (x: number, y: number) => {
            const column = Math.min(grid.xs.length - 2, Math.max(0, grid.xs.findIndex((next, index) => index > 0 && next >= x) - 1));
            const row = Math.min(grid.ys.length - 2, Math.max(0, grid.ys.findIndex((next, index) => index > 0 && next >= y) - 1));
            const left = grid.xs[column], right = grid.xs[column + 1], top = grid.ys[row], bottom = grid.ys[row + 1];
            const dx = (x - left) / (right - left), dy = (y - top) / (bottom - top);
            const a = value(left, top), b = value(right, top), c = value(left, bottom), d = value(right, bottom);
            return dx + dy <= 1 ? a + (b - a) * dx + (c - a) * dy : d + (c - d) * (1 - dx) + (b - d) * (1 - dy);
        };
        const source = track([[point(0, 0), point(10, 0)]]);
        const errorInsideTopFaces = (mesh: ReliefMeshData) => {
            let maximum = 0;
            const count = mesh.positions.length / 6;
            for (let face = 0; face < mesh.indices.length; face += 3) {
                const indices = mesh.indices.slice(face, face + 3);
                if (indices.some(index => index >= count)) continue;
                const [a, b, c] = indices.map(index => mesh.positions.slice(index * 3, index * 3 + 3));
                for (const [u, v] of [[1 / 3, 1 / 3], [0.1, 0.2], [0.3, 0.6], [0.7, 0.2]]) {
                    const x = a[0] * (1 - u - v) + b[0] * u + c[0] * v + layout.width / 2;
                    const y = layout.height / 2 - (a[1] * (1 - u - v) + b[1] * u + c[1] * v);
                    const z = a[2] * (1 - u - v) + b[2] * u + c[2] * v;
                    maximum = Math.max(maximum, Math.abs(z - surfaceHeightAt(x, y) - 0.6));
                }
            }
            return maximum;
        };
        const [unsplit] = buildReliefMeshData(source, layout, { relief: 0.5, routeWidth: 3, surfaceHeightAt });
        expect(errorInsideTopFaces(unsplit)).toBeGreaterThan(1);
        const [mesh] = buildReliefMeshData(source, layout, { relief: 0.5, routeWidth: 3, surfaceHeightAt, surfaceTriangulation: grid });
        expect(errorInsideTopFaces(mesh)).toBeLessThan(1e-5);
        expect(mesh.positions.length / 3).toBeLessThanOrEqual(RELIEF_MAX_MESH_VERTICES);
        expectClosed(mesh);
    });

    it('keeps terrain routes closed around holes, intersections, retracing and grid-aligned boundaries', () => {
        const grid: FrameTerrainTriangulation = {
            xs: [0, 30, 40, 50, 60, 70, 80, 120, 210], ys: [0, 60, 70, 80, 90, 100, 120, 180, 297],
            diagonal: 'top-right-to-bottom-left',
        };
        const options = { relief: 1, routeWidth: 1.6, surfaceHeightAt: (x: number, y: number) => x / 40 + y / 60, surfaceTriangulation: grid };
        const cases = [
            [point(0, 0), point(4, 4), point(0, 4), point(4, 0)],
            [point(0, 0), point(4, 0), point(4, 4), point(0, 4), point(0, 0)],
            [point(0, 0), point(4, 0), point(0, 0)],
        ];
        for (const segment of cases) {
            const [mesh] = buildReliefMeshData(track([segment]), layout, options);
            expect(mesh.positions.every(Number.isFinite)).toBe(true);
            expectClosed(mesh);
            const count = mesh.positions.length / 6;
            for (let face = 0; face < mesh.indices.length; face += 3) {
                const indices = mesh.indices.slice(face, face + 3);
                if (indices.some(index => index >= count)) continue;
                const [a, b, c] = indices.map(index => mesh.positions.slice(index * 3, index * 3 + 3));
                expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
            }
        }
    });

    it('matches the final uploaded real DEM triangles across irregular winding routes', () => {
        const width = 15, height = 21;
        const surface = createFrameTerrainSurface({
            width, height,
            values: Float32Array.from({ length: width * height }, (_value, index) => 400 + 300 * Math.sin(index * 0.813) + 200 * Math.cos(index * 0.493)),
            world: { left: 0.5, right: 0.5002, top: 0.5, bottom: 0.5003 },
        }, layout, 5);
        try {
            const source = track([Array.from({ length: 12 }, (_value, index) => point(
                1 + (Math.sin(index * 4.234) + 1) * 6, 1 + (Math.cos(index * 3.23) + 1) * 7,
            ))]);
            const [mesh] = buildReliefMeshData(source, layout, {
                relief: 0.5, routeWidth: 1.6, surfaceHeightAt: surface.heightAt, surfaceTriangulation: surface.triangulation,
            });
            expectClosed(mesh);
            // Include Float32 upload rounding, as the renderer does. At the
            // steepest triangles the remaining error stays below 0.0001 mm.
            const uploaded = Float32Array.from(mesh.positions), count = mesh.positions.length / 6;
            for (let face = 0; face < mesh.indices.length; face += 9) {
                const indices = mesh.indices.slice(face, face + 3);
                if (indices.some(index => index >= count)) continue;
                const [a, b, c] = indices.map(index => uploaded.slice(index * 3, index * 3 + 3));
                const x = (a[0] + b[0] + c[0]) / 3 + layout.width / 2;
                const y = layout.height / 2 - (a[1] + b[1] + c[1]) / 3;
                const z = (a[2] + b[2] + c[2]) / 3;
                expect(Math.abs(z - surface.heightAt(x, y) - 0.6)).toBeLessThan(0.0001);
            }
        } finally {
            surface.geometry.dispose(); surface.baseGeometry.dispose();
        }
    });
});
