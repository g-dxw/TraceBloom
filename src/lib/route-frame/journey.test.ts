import { describe, expect, it } from 'vitest';
import { formatFrameJourneySubtitle, getFrameJourneyAnchor, getFrameJourneyDates } from './journey';
import { createSampleTrack } from './track';
import type { FramePoint } from './types';

const point = (time: string | null, lat = 24.45, lon = 118.06): FramePoint => ({
    lat, lon, elevation: null, time: time === null ? null : Date.parse(time),
});

describe('frame journey subtitle', () => {
    it('uses ordered unique place levels and a single recorded day without changing Latin day units', () => {
        const track = { ...createSampleTrack(), measurementSegments: undefined, segments: [[point('2026-06-22T01:00:00Z'), point('2026-06-22T04:00:00Z')]] };
        const dates = getFrameJourneyDates(track, 'Asia/Shanghai');
        expect(dates).toEqual({ start: '2026-06-22', end: '2026-06-22' });
        expect(formatFrameJourneySubtitle({ country: ' 中国 ', province: '福建', city: '厦门' }, dates)).toBe('中国 · 福建 · 厦门 · 2026.06.22 · 1 DAY');
        expect(formatFrameJourneySubtitle({ country: 'Singapore', province: ' SINGAPORE ', city: ' ' }, null)).toBe('Singapore');
    });

    it('finds the complete original range despite unordered records and a closed smoothed path', () => {
        const original = [[point('2024-03-01T02:00:00Z'), point(null)], [point('2024-02-28T23:00:00Z'), point('2024-02-29T03:00:00Z')]];
        const track = { ...createSampleTrack(), measurementSegments: original, segments: [[point('2026-06-22T01:00:00Z'), point('2026-06-22T01:00:00Z')]], durationSeconds: 60 };
        const before = structuredClone(track);
        const dates = getFrameJourneyDates(track, 'UTC');
        expect(dates).toEqual({ start: '2024-02-28', end: '2024-03-01' });
        expect(formatFrameJourneySubtitle(null, dates)).toBe('2024.02.28–2024.03.01 · 3 DAYS');
        expect(getFrameJourneyDates(track, 'Asia/Shanghai')).toEqual({ start: '2024-02-29', end: '2024-03-01' });
        expect(getFrameJourneyAnchor(track)).toEqual({ lat: 24.45, lon: 118.06 });
        expect(track).toEqual(before);
    });

    it('uses only known coarse sample dates when recording times are unavailable', () => {
        const sample = createSampleTrack();
        expect(sample.measurementSegments?.flat().every((point) => point.time === null)).toBe(true);
        expect(getFrameJourneyDates(sample, 'UTC')).toEqual({ start: '2026-06-22', end: '2026-06-22' });
        expect(getFrameJourneyDates({ ...sample, journeyDates: undefined }, 'UTC')).toBeNull();
        expect(formatFrameJourneySubtitle(null, null)).toBe('');
        expect(getFrameJourneyAnchor({ ...sample, measurementSegments: [[point(null, NaN), point(null, 91), point(null, 24, -181)]], segments: [] })).toBeNull();
    });

    it('formats file-wide recording milliseconds in the requested timezone without assigning times to route geometry', () => {
        const track = {
            ...createSampleTrack(),
            recordingTimes: { start: Date.parse('2023-03-10T15:30:00Z'), end: Date.parse('2023-03-10T16:30:00Z') },
        };
        const before = structuredClone(track);
        expect(getFrameJourneyDates(track, 'UTC')).toEqual({ start: '2023-03-10', end: '2023-03-10' });
        const localDates = getFrameJourneyDates(track, 'Asia/Shanghai');
        expect(localDates).toEqual({ start: '2023-03-10', end: '2023-03-11' });
        expect(formatFrameJourneySubtitle(null, localDates)).toBe('2023.03.10–2023.03.11 · 2 DAYS');
        expect(track).toEqual(before);
        expect(track.measurementSegments?.flat().every(point => point.time === null)).toBe(true);
    });

    it('keeps original point times ahead of file-wide recording times and known coarse dates', () => {
        const track = {
            ...createSampleTrack(),
            measurementSegments: [[point('2024-02-28T23:00:00Z'), point('2024-03-01T02:00:00Z')]],
            recordingTimes: { start: 1678504837746, end: 1678526237614 },
        };
        expect(getFrameJourneyDates(track, 'UTC')).toEqual({ start: '2024-02-28', end: '2024-03-01' });
        expect(getFrameJourneyDates(track, 'Asia/Shanghai')).toEqual({ start: '2024-02-29', end: '2024-03-01' });
    });

    it('restores the activity day from the known two-step-route summary independently of movement duration', () => {
        const track = {
            ...createSampleTrack(),
            durationSeconds: 12600.201,
            elapsedSeconds: 21399,
            recordingTimes: { start: 1678504837746, end: 1678526237614 },
        };
        const dates = getFrameJourneyDates(track, 'Asia/Shanghai');
        expect(dates).toEqual({ start: '2023-03-11', end: '2023-03-11' });
        expect(formatFrameJourneySubtitle(null, dates)).toBe('2023.03.11 · 1 DAY');
        expect(track.durationSeconds).toBe(12600.201);
    });

    it.each([
        { start: NaN, end: 1678526237614 },
        { start: 1678504837746, end: Infinity },
        { start: 1678526237614, end: 1678504837746 },
        { start: 8640000000000001, end: 8640000000000001 },
    ])('ignores invalid recording bounds %o and retains the existing coarse-date fallback', recordingTimes => {
        const track = { ...createSampleTrack(), recordingTimes };
        expect(getFrameJourneyDates(track, 'Asia/Shanghai')).toEqual({ start: '2026-06-22', end: '2026-06-22' });
        expect(getFrameJourneyDates({ ...track, journeyDates: undefined }, 'UTC')).toBeNull();
    });

    it('rejects invalid or reversed calendar ranges instead of inventing dates or day counts', () => {
        for (const dates of [{ start: '2026-02-29', end: '2026-03-01' }, { start: '2026-12-03', end: '2026-12-02' }, { start: '2026-6-22', end: '2026-06-22' }]) {
            expect(getFrameJourneyDates({ ...createSampleTrack(), journeyDates: dates })).toBeNull();
            expect(formatFrameJourneySubtitle({ city: '厦门' }, dates)).toBe('厦门');
        }
        expect(getFrameJourneyDates({ ...createSampleTrack(), measurementSegments: [[{ ...point(null), time: NaN }, { ...point(null), time: Infinity }]], journeyDates: undefined })).toBeNull();
    });
});
