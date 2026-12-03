import type { FrameTrack } from './types';

export interface FrameJourneyLocation {
    country?: string;
    province?: string;
    city?: string;
}

export interface FrameJourneyDates {
    start: string;
    end: string;
}

function calendarDay(value: string): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const timestamp = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
        ? timestamp / 86_400_000 : null;
}

function calendarDays(dates: FrameJourneyDates | undefined | null): number | null {
    if (!dates) return null;
    const start = calendarDay(dates.start), end = calendarDay(dates.end);
    return start !== null && end !== null && start <= end ? end - start + 1 : null;
}

/** Recording dates stay separate from exercise duration and drawing filters. */
export function getFrameJourneyDates(track: FrameTrack, timeZone?: string): FrameJourneyDates | null {
    let first = Infinity, last = -Infinity;
    for (const segment of track.measurementSegments ?? track.segments) {
        for (const point of segment) {
            if (point.time === null || !Number.isFinite(point.time) || !Number.isFinite(new Date(point.time).getTime())) continue;
            first = Math.min(first, point.time);
            last = Math.max(last, point.time);
        }
    }
    const recording = track.recordingTimes;
    if (first === Infinity && recording && Number.isSafeInteger(recording.start) && Number.isSafeInteger(recording.end)
        && recording.start <= recording.end && Number.isFinite(new Date(recording.start).getTime())
        && Number.isFinite(new Date(recording.end).getTime())) {
        first = recording.start;
        last = recording.end;
    }
    if (first === Infinity) return track.journeyDates && calendarDays(track.journeyDates) !== null ? { ...track.journeyDates } : null;
    try {
        const formatter = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {}) });
        const date = (time: number) => {
            const parts = formatter.formatToParts(time);
            const field = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
            return `${field('year').padStart(4, '0')}-${field('month')}-${field('day')}`;
        };
        const dates = { start: date(first), end: date(last) };
        return calendarDays(dates) !== null ? dates : null;
    } catch {
        return null;
    }
}

/** Only the representative coordinate is needed to resolve broad place names. */
export function getFrameJourneyAnchor(track: FrameTrack): { lat: number; lon: number } | null {
    for (const segment of track.measurementSegments ?? track.segments) {
        for (const { lat, lon } of segment) {
            if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return { lat, lon };
        }
    }
    return null;
}

/** Missing hierarchy levels and unknown recording dates are simply omitted. */
export function formatFrameJourneySubtitle(location: FrameJourneyLocation | null, dates: FrameJourneyDates | null): string {
    const seen = new Set<string>();
    const parts = [location?.country, location?.province, location?.city].flatMap((value) => {
        const text = value?.trim();
        if (!text || seen.has(text.toLocaleLowerCase('en'))) return [];
        seen.add(text.toLocaleLowerCase('en'));
        return [text];
    });
    const days = calendarDays(dates);
    if (dates && days !== null) {
        const start = dates.start.replaceAll('-', '.'), end = dates.end.replaceAll('-', '.');
        parts.push(start === end ? start : `${start}–${end}`, `${days} ${days === 1 ? 'DAY' : 'DAYS'}`);
    }
    return parts.join(' · ');
}
