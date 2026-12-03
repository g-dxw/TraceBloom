import { describe, expect, it } from 'vitest';
import { computeFrameTrackStatistics } from './metrics';
import type { FramePoint } from './types';

const metresPerDegree = Math.PI * 6_371_000 / 180;

function point(eastM: number, elevation: number | null = 100, seconds: number | null = null): FramePoint {
    return { lat: 0, lon: eastM / metresPerDegree, elevation, time: seconds === null ? null : seconds * 1000 };
}

describe('frame recording statistics', () => {
    it('counts the first recorded edge, its climb and its complete duration', () => {
        const stats = computeFrameTrackStatistics([[point(0, 100, 0), point(10, 110, 60)]]);

        expect(stats.distanceKm).toBeCloseTo(0.01, 9);
        expect(stats.ascentM).toBe(10);
        expect(stats.elapsedSeconds).toBe(60);
        expect(stats.durationSeconds).toBe(60);
    });

    it('does not turn small repeated elevation noise into cumulative ascent', () => {
        const heights = [100, 102, 99, 101, 100];
        const stats = computeFrameTrackStatistics([heights.map((height, i) => point(i * 10, height))]);

        expect(stats.ascentM).toBe(0);
        expect(stats.minElevation).toBe(99);
        expect(stats.maxElevation).toBe(102);
    });

    it('keeps a gradual climb when its accumulated height reaches the existing threshold', () => {
        const stats = computeFrameTrackStatistics([
            [100, 101, 102, 103, 104, 105].map((height, i) => point(i * 10, height)),
        ]);

        expect(stats.ascentM).toBe(5);
        expect(stats.distanceKm).toBeCloseTo(0.05, 9);
    });

    it('accumulates short horizontal steps before evaluating their elevation change', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100), point(2, 103), point(4, 106), point(6, 109),
        ]]);

        expect(stats.distanceKm).toBeCloseTo(0.006, 9);
        expect(stats.ascentM).toBe(9);
    });

    it('does not bridge independent segments when summing distance, ascent or recorded time', () => {
        const stats = computeFrameTrackStatistics([
            [point(0, 100, 0), point(10, 110, 10)],
            [point(10_000, 1000, 86_400), point(10_010, 1010, 86_410)],
        ]);

        expect(stats.distanceKm).toBeCloseTo(0.02, 9);
        expect(stats.ascentM).toBe(20);
        expect(stats.elapsedSeconds).toBe(20);
        expect(stats.durationSeconds).toBe(20);
        expect(stats.minElevation).toBe(100);
        expect(stats.maxElevation).toBe(1010);
    });

    it('keeps ascent unknown for missing elevations without losing known extrema', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100), point(10, null), point(20, 120),
        ]]);

        expect(stats.ascentM).toBeNull();
        expect(stats.minElevation).toBe(100);
        expect(stats.maxElevation).toBe(120);
        expect(stats.distanceKm).toBeCloseTo(0.02, 9);
    });

    it.each([null, Number.NaN, -1])(
        'keeps duration unknown when a timestamp is missing, invalid or goes backwards: %s', (invalid) => {
            const stats = computeFrameTrackStatistics([[
                point(0, 100, 0), point(10, 110, 10), point(20, 120, invalid),
            ]]);

            expect(stats.elapsedSeconds).toBeNull();
            expect(stats.durationSeconds).toBeNull();
            expect(stats.ascentM).toBe(20);
        },
    );

});

describe('automatic frame movement duration', () => {
    it('retains slow but steady climbing instead of using a minimum speed cutoff', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(3, 101, 30), point(6, 102, 60),
            point(9, 103, 90), point(12, 104, 120), point(15, 105, 150),
        ]]);

        expect(stats.elapsedSeconds).toBe(150);
        expect(stats.durationSeconds).toBe(150);
    });

    it('retains out-and-back travel that extends beyond a compact dwell area', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(15, 100, 30), point(30, 100, 60),
            point(15, 100, 90), point(0, 100, 120),
        ]]);

        expect(stats.elapsedSeconds).toBe(120);
        expect(stats.durationSeconds).toBe(120);
        expect(stats.distanceKm).toBeCloseTo(0.06, 9);
    });

    it('deducts sustained compact back-and-forth dwell while retaining its recorded distance', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(6, 100, 30), point(12, 100, 60),
            point(6, 100, 90), point(0, 100, 120),
        ]]);

        expect(stats.elapsedSeconds).toBe(120);
        expect(stats.durationSeconds).toBe(0);
        expect(stats.distanceKm).toBeCloseTo(0.024, 9);
    });

    it('preserves vertical progress even when the route returns to its starting height', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(0, 103, 30), point(0, 106, 60),
            point(0, 103, 90), point(0, 100, 120),
        ]]);

        expect(stats.elapsedSeconds).toBe(120);
        expect(stats.durationSeconds).toBe(120);
        expect(stats.maxElevation! - stats.minElevation!).toBe(6);
    });

    it('does not classify sparse stationary-looking endpoints as a confirmed stop', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(2, 100, 40), point(-2, 100, 80), point(0, 100, 200),
        ]]);

        expect(stats.elapsedSeconds).toBe(200);
        expect(stats.durationSeconds).toBe(200);
    });

    it('flushes a stop at the end of the recording and retains the incoming edge', () => {
        const stats = computeFrameTrackStatistics([[
            point(-30, 100, 0), point(0, 100, 30), point(2, 100, 60),
            point(-2, 100, 90), point(1, 100, 120), point(0, 100, 150), point(0, 100, 180),
        ]]);

        expect(stats.elapsedSeconds).toBe(180);
        expect(stats.durationSeconds).toBe(30);
    });

    it('retains the incoming and outgoing edges around a confirmed dwell', () => {
        const stats = computeFrameTrackStatistics([[
            point(-30, 100, 0), point(0, 100, 30), point(2, 100, 60),
            point(-2, 100, 90), point(1, 100, 120), point(0, 100, 150),
            point(0, 100, 180), point(30, 100, 210),
        ]]);

        expect(stats.elapsedSeconds).toBe(210);
        expect(stats.durationSeconds).toBe(60);
    });

    it('handles zero-path stops and flushes every independent segment without counting their gap', () => {
        const stats = computeFrameTrackStatistics([
            [0, 30, 60, 90, 120].map(seconds => point(0, 100, seconds)),
            [86_400, 86_430, 86_460, 86_490, 86_520].map(seconds => point(10_000, 900, seconds)),
        ]);

        expect(stats.elapsedSeconds).toBe(240);
        expect(stats.durationSeconds).toBe(0);
        expect(stats.distanceKm).toBe(0);
    });

    it('does not combine short independent dwell fragments into a longer stop', () => {
        const stats = computeFrameTrackStatistics([
            [0, 30, 60].map(seconds => point(0, 100, seconds)),
            [86_400, 86_430, 86_460].map(seconds => point(0, 100, seconds)),
        ]);

        expect(stats.elapsedSeconds).toBe(120);
        expect(stats.durationSeconds).toBe(120);
    });

    it('does not turn missing elevations into a fictitious climb that prevents a positional dwell', () => {
        const stats = computeFrameTrackStatistics([[
            point(0, 100, 0), point(0, null, 30), point(0, 100, 60),
            point(0, null, 90), point(0, 100, 120),
        ]]);

        expect(stats.elapsedSeconds).toBe(120);
        expect(stats.durationSeconds).toBe(0);
        expect(stats.ascentM).toBeNull();
        expect(stats.minElevation).toBe(100);
        expect(stats.maxElevation).toBe(100);
    });
});
