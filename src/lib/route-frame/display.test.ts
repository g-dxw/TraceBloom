import { describe, expect, it } from 'vitest';
import { simplifyFrameDisplayTrack } from './display';
import { getFrameLayout } from './track';
import { prepareFrameTrack } from './prepare';
import { smoothFrameElevation } from './terrain';
import { FRAME_COMPOSITIONS } from './themes';
import type { FramePoint, FrameTrack } from './types';

const METRES_PER_DEGREE = Math.PI * 6_371_008.8 / 180;

function point(x: number, y = 0, elevation: number | null = 20): FramePoint {
    return { lat: y / METRES_PER_DEGREE, lon: x / METRES_PER_DEGREE, elevation, time: x * 1000 };
}

function track(segments: FramePoint[][]): FrameTrack {
    return {
        name: 'Synthetic recorded activity', segments, distanceKm: 7.18,
        ascentM: 125, durationSeconds: 7224, elapsedSeconds: 8300,
        minElevation: 10, maxElevation: 80, samplingStepM: 3.3,
        rawPointCount: 738, pointCount: segments.reduce((sum, segment) => sum + segment.length, 0),
        elevationSource: 'terrain', isSample: false,
    };
}

function segmentDistance(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
    const dx = b.x - a.x, dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared)) : 0;
    return Math.hypot(p.x - a.x - dx * fraction, p.y - a.y - dy * fraction);
}

/** Measure the actual paper-space error, independently of the simplifier. */
function expectShapePreserved(source: FrameTrack, output: FramePoint[][]): void {
    for (const composition of FRAME_COMPOSITIONS) {
        const layout = getFrameLayout(source, 'A4', composition);
        source.segments.forEach((segment, index) => {
            const projected = output[index].map(layout.project);
            for (const original of segment) {
                const p = layout.project(original);
                let nearest = projected.length === 1 ? Math.hypot(p.x - projected[0].x, p.y - projected[0].y) : Infinity;
                for (let edge = 1; edge < projected.length; edge++) nearest = Math.min(nearest, segmentDistance(p, projected[edge - 1], projected[edge]));
                expect(nearest).toBeLessThanOrEqual(0.12001);
            }
        });
    }
}

describe('frame display path simplification', () => {
    it('discards stale display samples after position or elevation filtering', () => {
        const source = track([Array.from({ length: 100 }, (_, index) => point(index * 5, 0, 20 + index % 3))]);
        const simplified = simplifyFrameDisplayTrack(source);
        for (const filtered of [prepareFrameTrack(simplified), smoothFrameElevation(simplified, 'file')]) {
            expect(filtered.displaySegments).toBeUndefined();
            expect(filtered.displayPointCount).toBeUndefined();
            const rebuilt = simplifyFrameDisplayTrack(filtered);
            expect(rebuilt.displaySegments!.flat().every(sample => filtered.segments[0].includes(sample))).toBe(true);
        }
    });

    it('keeps both sides of unknown elevation intervals without filling the gap', () => {
        const points = Array.from({ length: 100 }, (_, index) => point(index * 5, 0, index >= 30 && index < 60 ? null : 20));
        const result = simplifyFrameDisplayTrack(track([points]));
        expect(result.displaySegments![0]).toEqual([points[0], points[29], points[30], points[59], points[60], points[99]]);
    });

    it('draws a dense straight recording using just its endpoints', () => {
        const source = track([Array.from({ length: 5000 }, (_, index) => point(index))]);
        const result = simplifyFrameDisplayTrack(source);
        expect(result.displaySegments).toEqual([[source.segments[0][0], source.segments[0].at(-1)]]);
        expect(result.displayPointCount).toBe(2);
    });

    it('reduces a smooth winding path while respecting every composition paper-space error', () => {
        const source = track([Array.from({ length: 3001 }, (_, index) => point(index, 140 * Math.sin(index / 180)))]);
        const result = simplifyFrameDisplayTrack(source);
        expect(result.displayPointCount).toBeLessThan(300);
        expect(result.displayPointCount).toBeGreaterThan(20);
        expectShapePreserved(source, result.displaySegments!);
    });

    it('retains the far end and return side of a narrow hairpin', () => {
        const source = track([[
            ...Array.from({ length: 501 }, (_, index) => point(index * 2)),
            ...Array.from({ length: 20 }, (_, index) => point(1000, index + 1)),
            ...Array.from({ length: 500 }, (_, index) => point(998 - index * 2, 20)),
        ]]);
        const result = simplifyFrameDisplayTrack(source);
        const display = result.displaySegments![0];
        expect(display[0]).toEqual(source.segments[0][0]);
        expect(display.at(-1)).toEqual(source.segments[0].at(-1));
        expect(display.some(p => p.lon * METRES_PER_DEGREE > 999 && p.lat * METRES_PER_DEGREE < 1)).toBe(true);
        expect(display.some(p => p.lon * METRES_PER_DEGREE > 999 && p.lat * METRES_PER_DEGREE > 19)).toBe(true);
        expectShapePreserved(source, result.displaySegments!);
    });

    it('keeps an explicit closed loop and its shape instead of collapsing to one point', () => {
        const ring = Array.from({ length: 1000 }, (_, index) => point(500 * Math.cos(index / 1000 * 2 * Math.PI), 500 * Math.sin(index / 1000 * 2 * Math.PI)));
        ring.push({ ...ring[0] });
        const source = track([ring]);
        const result = simplifyFrameDisplayTrack(source);
        const display = result.displaySegments![0];
        expect(display[0]).toEqual(display.at(-1));
        expect(display.length).toBeGreaterThan(20);
        expect(display.length).toBeLessThan(200);
        expectShapePreserved(source, result.displaySegments!);
    });

    it('preserves independent segment boundaries, singletons, and segment endpoints', () => {
        const source = track([
            Array.from({ length: 100 }, (_, index) => point(index)),
            [point(5000, 9000)],
            Array.from({ length: 100 }, (_, index) => point(10_000 + index, 20_000)),
        ]);
        const result = simplifyFrameDisplayTrack(source);
        expect(result.displaySegments).toEqual(source.segments.map(segment => segment.length > 1 ? [segment[0], segment.at(-1)] : segment));
        expect(result.displayPointCount).toBe(5);
    });

    it('simplifies a date-line crossing in the same local projection as the map', () => {
        const source = track([Array.from({ length: 1001 }, (_, index) => {
            const lon = 179.995 + index * 0.00001;
            return { lat: 35 + Math.sin(index / 80) * 0.0003, lon: lon > 180 ? lon - 360 : lon, elevation: null, time: null };
        })]);
        const result = simplifyFrameDisplayTrack(source);
        expect(result.displayPointCount).toBeLessThan(150);
        expect(result.displaySegments![0].some(p => p.lon < 0)).toBe(true);
        expect(result.displaySegments![0].some(p => p.lon > 0)).toBe(true);
        expectShapePreserved(source, result.displaySegments!);
    });

    it('preserves the full calculation path, all activity statistics, and the caller data', () => {
        const source = track([Array.from({ length: 100 }, (_, index) => point(index))]);
        const snapshot = structuredClone(source);
        const result = simplifyFrameDisplayTrack(source);
        const { displaySegments, displayPointCount, ...calculations } = result;
        expect(calculations).toEqual(source);
        expect(result.segments).toBe(source.segments);
        expect(source).toEqual(snapshot);
        expect(displaySegments![0].length).toBeLessThan(source.segments[0].length);
        expect(displayPointCount).toBe(displaySegments!.reduce((sum, segment) => sum + segment.length, 0));
    });

    it('keeps vertical terrain features even when the route is geographically straight', () => {
        const source = track([Array.from({ length: 1001 }, (_, index) => point(index, 0, 20 + 30 * Math.sin(index / 1000 * Math.PI)))]);
        const result = simplifyFrameDisplayTrack(source);
        const display = result.displaySegments![0];
        expect(display.length).toBeGreaterThan(3);
        expect(display.length).toBeLessThan(100);
        let cursor = 0;
        for (const original of source.segments[0]) {
            while (cursor < display.length - 2 && display[cursor + 1].lon < original.lon) cursor++;
            const a = display[cursor], b = display[cursor + 1];
            const fraction = (original.lon - a.lon) / (b.lon - a.lon);
            const elevation = a.elevation! + (b.elevation! - a.elevation!) * fraction;
            expect(Math.abs(original.elevation! - elevation)).toBeLessThanOrEqual(0.25001);
        }
    });

    it('handles a full 50000 point recording without recursive stack overflow', () => {
        const source = track([Array.from({ length: 50_000 }, (_, index) => point(index / 10, 10 * Math.sin(index / 700)))]);
        const result = simplifyFrameDisplayTrack(source);
        expect(result.pointCount).toBe(50_000);
        expect(result.displayPointCount).toBeLessThan(1000);
        expect(result.displaySegments![0][0]).toEqual(source.segments[0][0]);
        expect(result.displaySegments![0].at(-1)).toEqual(source.segments[0].at(-1));
    });

    it('handles many short independent recordings under the shared source budget', () => {
        const source = track(Array.from({ length: 12_500 }, (_, index) => [point(index * 5), point(index * 5 + 1), point(index * 5 + 2), point(index * 5 + 3)]));
        const result = simplifyFrameDisplayTrack(source);
        expect(result.displaySegments).toHaveLength(12_500);
        expect(result.displayPointCount).toBe(25_000);
        result.displaySegments!.forEach((segment, index) => {
            expect(segment).toEqual([source.segments[index][0], source.segments[index].at(-1)]);
        });
    });
});
