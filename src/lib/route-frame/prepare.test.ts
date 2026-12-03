import { describe, expect, it } from 'vitest';
import { prepareFrameTrack } from './prepare';
import { frameDistanceMeters, parseFrameTrack } from './track';
import type { FramePoint, FrameTrack } from './types';

const METRES_PER_DEGREE = Math.PI * 6_371_008.8 / 180;
function point(x: number, y = 0, time: number | null = null, elevation: number | null = 20): FramePoint {
    return { lat: y / METRES_PER_DEGREE, lon: x / METRES_PER_DEGREE, elevation, time: time === null ? null : time * 1000 };
}
function track(segments: FramePoint[][]): FrameTrack {
    const heights = segments.flat().map((point) => point.elevation).filter((height): height is number => height !== null);
    const pairs = segments.flatMap((segment) => segment.slice(1).map((point, index) => [segment[index], point] as const));
    const seconds = pairs.length && pairs.every(([a, b]) => a.time !== null && b.time !== null && b.time >= a.time)
        ? pairs.reduce((sum, [a, b]) => sum + (b.time! - a.time!) / 1000, 0) : null;
    return {
        name: 'Original file', segments,
        distanceKm: pairs.reduce((sum, [a, b]) => sum + frameDistanceMeters(a, b) / 1000, 0),
        ascentM: pairs.length && pairs.every(([a, b]) => a.elevation !== null && b.elevation !== null)
            ? pairs.reduce((sum, [a, b]) => sum + Math.max(0, b.elevation! - a.elevation!), 0) : null,
        durationSeconds: seconds, elapsedSeconds: seconds,
        minElevation: heights.length ? Math.min(...heights) : null, maxElevation: heights.length ? Math.max(...heights) : null,
        elevationSource: heights.length ? 'file' : 'none',
        pointCount: segments.reduce((sum, segment) => sum + segment.length, 0), isSample: false,
    };
}

describe('frame activity presentation preparation', () => {
    it('removes isolated GPS spikes only from drawing while retaining recorded distance and normal corners', () => {
        const raw = track([[point(0, 0), point(100, 600), point(200, 0), point(200, 200), point(400, 200)]]);
        const result = prepareFrameTrack(raw);
        expect(result.distanceKm).toBe(raw.distanceKm);
        expect(result.distanceKm).toBeGreaterThan(1.6);
        expect(result.segments[0].some((point) => point.lat * METRES_PER_DEGREE > 250)).toBe(false);
        expect(result.segments[0].some((point) => point.lat * METRES_PER_DEGREE > 190)).toBe(true);
        expect(result.rawPointCount).toBe(5);
    });

    it('keeps a real slow climb of 60 metres and 200 seconds through the import preparation chain', () => {
        const points = [[0, 0, 100], [30, 100, 120], [60, 200, 140]].map(([x, seconds, elevation]) =>
            `<trkpt lat="0" lon="${x / METRES_PER_DEGREE}"><ele>${elevation}</ele><time>${new Date(seconds * 1000).toISOString()}</time></trkpt>`).join('');
        const parsed = parseFrameTrack(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`, 'slow-climb.gpx');
        const prepared = prepareFrameTrack(parsed);
        expect(prepared.distanceKm).toBeCloseTo(0.06, 6);
        expect(prepared.durationSeconds).toBe(200);
        expect(prepared.elapsedSeconds).toBe(200);
        expect(prepared.ascentM).toBe(40);
        expect(prepared.measurementSegments).toBe(parsed.segments);
    });

    it('never changes source statistics when a visual loop is smoothed and automatically closed', () => {
        const source = {
            ...track([[point(0, 0, 0, 12), point(500, 0, 100, 70), point(500, 500, 200, 35), point(0, 500, 300, 130), point(0, 2, 600, 80)]]),
            distanceKm: 2.25, distanceSource: 'file' as const, durationSeconds: 540, elapsedSeconds: 600,
            durationSource: 'file' as const, ascentM: 153, minElevation: 12, maxElevation: 130,
            rawPointCount: 42,
        };
        const snapshot = JSON.stringify(source);
        const result = prepareFrameTrack(source);
        for (const key of ['distanceKm', 'distanceSource', 'durationSeconds', 'durationSource', 'elapsedSeconds', 'ascentM', 'minElevation', 'maxElevation', 'rawPointCount', 'elevationSource'] as const) {
            expect(result[key], key).toBe(source[key]);
        }
        expect(result.segments[0].length).toBeGreaterThan(source.segments[0].length);
        expect(result.segments[0][0]).toEqual(result.segments[0].at(-1));
        expect(result.measurementSegments).toBe(source.segments);
        expect(JSON.stringify(source)).toBe(snapshot);
        expect(prepareFrameTrack(result).measurementSegments).toBe(source.segments);
    });

    it('never joins independent segments or includes the time gap between them', () => {
        const result = prepareFrameTrack(track([
            [point(0, 0, 0), point(100, 0, 50)],
            [point(10_000, 10_000, 10000), point(10_100, 10_000, 10060)],
        ]));
        expect(result.segments).toHaveLength(2);
        expect(result.distanceKm).toBeCloseTo(0.2, 5);
        expect(result.durationSeconds).toBe(110);
        expect(result.elapsedSeconds).toBe(110);
        expect(result.segments[0].at(-1)!.lon).toBeLessThan(result.segments[1][0].lon - 0.05);
    });

    it('does not infer a recording time or elevation for a demonstration path', () => {
        const result = prepareFrameTrack({ ...track([[point(0, 0, null, null), point(400, 200, null, null)]]), isSample: true });
        expect(result.isSample).toBe(true);
        expect(result.durationSeconds).toBeNull(); expect(result.elapsedSeconds).toBeNull();
        expect(result.elevationSource).toBe('none');
        expect(result.segments.flat().every((point) => point.elevation === null && point.time === null)).toBe(true);
    });

    it('preserves missing elevation intervals instead of filling them from neighbouring known points', () => {
        const source = track([[point(0, 0, 0, 10), point(100, 0, 50, null), point(200, 0, 100, 40), point(300, 0, 150, 50)]]);
        source.ascentM = null;
        const result = prepareFrameTrack(source);
        expect(result.ascentM).toBeNull();
        expect(result.segments[0][0].elevation).toBe(10);
        expect(result.segments[0].at(-1)!.elevation).toBe(50);
        expect(result.segments[0].some((point) => point.elevation === null)).toBe(true);
        expect(result.elevationSource).toBe('file');
    });

    it('unwraps the date line for statistics and geometry instead of circling the earth', () => {
        const result = prepareFrameTrack(track([[{ lat: 35, lon: 179.999, elevation: 0, time: 0 }, { lat: 35.001, lon: -179.999, elevation: 10, time: 120000 }]]));
        expect(result.distanceKm).toBeGreaterThan(0.2);
        expect(result.distanceKm).toBeLessThan(0.3);
        expect(result.pointCount).toBeLessThan(150);
        expect(result.segments.flat().every((point) => Math.abs(point.lon) > 179.99)).toBe(true);
        expect(frameDistanceMeters(result.segments[0][0], result.segments[0].at(-1)!)).toBeLessThan(300);
    });

    it('enforces one 50000 point budget across very long sparse segments', () => {
        const result = prepareFrameTrack(track(Array.from({ length: 12 }, (_value, index) => [
            { lat: index, lon: -70, elevation: null, time: null },
            { lat: index, lon: -30, elevation: null, time: null },
        ])));
        expect(result.segments).toHaveLength(12);
        expect(result.pointCount).toBeLessThanOrEqual(50000);
        expect(result.pointCount).toBeGreaterThan(40000);
        expect(result.samplingStepM).toBeGreaterThan(25);
        expect(result.segments.flat().every((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))).toBe(true);
    });

});
