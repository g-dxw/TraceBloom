import GpxMetricsComputation from '../models/gpx/gpx-metrics-computation';
import { haversineDistance } from '../models/gpx/utils';
import type { FramePoint, FrameTrack } from './types';

type FrameStatistics = Pick<FrameTrack,
    'distanceKm' | 'ascentM' | 'minElevation' | 'maxElevation' | 'elapsedSeconds' | 'durationSeconds'>;

const RADIANS = Math.PI / 180;
const EARTH_RADIUS_M = 6_371_000;
const distance = (a: FramePoint, b: FramePoint) => haversineDistance(a.lat, a.lon, b.lat, b.lon);
const knownHeight = (value: number | null): value is number => value !== null && Number.isFinite(value);

/**
 * Estimate pauses from sustained, well-sampled dwell, without a walking-speed cutoff.
 * A candidate stays in a 20 x 20 m local box with less than 5 m vertical range.
 * Sparse intervals and steady slow progress remain movement. This cannot recover
 * device pause events that were omitted from the recording.
 */
function stationarySeconds(segment: FramePoint[]): number {
    if (segment.length < 4) return 0;
    let stopped = 0;
    let start = 0;
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    let minZ = knownHeight(segment[0].elevation) ? segment[0].elevation : null;
    let maxZ = minZ;
    let path = 0;
    const finish = (end: number) => {
        const seconds = (segment[end].time! - segment[start].time!) / 1000;
        if (end - start + 1 >= 4 && seconds >= 120
            && (path === 0 || distance(segment[start], segment[end]) / path <= 0.5)) stopped += seconds;
    };
    for (let i = 1; i < segment.length; i += 1) {
        const current = segment[i];
        const anchor = segment[start];
        const longitude = ((current.lon - anchor.lon + 180) % 360 + 360) % 360 - 180;
        const x = longitude * RADIANS * EARTH_RADIUS_M * Math.cos(anchor.lat * RADIANS);
        const y = (current.lat - anchor.lat) * RADIANS * EARTH_RADIUS_M;
        const nextMinX = Math.min(minX, x), nextMaxX = Math.max(maxX, x);
        const nextMinY = Math.min(minY, y), nextMaxY = Math.max(maxY, y);
        const nextMinZ = knownHeight(current.elevation) ? Math.min(minZ ?? Infinity, current.elevation) : minZ;
        const nextMaxZ = knownHeight(current.elevation) ? Math.max(maxZ ?? -Infinity, current.elevation) : maxZ;
        const gap = (current.time! - segment[i - 1].time!) / 1000;
        if (gap > 60 || nextMaxX - nextMinX > 20 || nextMaxY - nextMinY > 20
            || (nextMinZ !== null && nextMaxZ !== null && nextMaxZ - nextMinZ >= 5)) {
            finish(i - 1);
            start = i;
            minX = maxX = minY = maxY = path = 0;
            minZ = maxZ = knownHeight(current.elevation) ? current.elevation : null;
        } else {
            minX = nextMinX; maxX = nextMaxX; minY = nextMinY; maxY = nextMaxY;
            minZ = nextMinZ; maxZ = nextMaxZ;
            path += distance(segment[i - 1], current);
        }
    }
    finish(segment.length - 1);
    return stopped;
}

/** Reuse VoyageTrack's 5 m XY / 5 m elevation filtering on original recording points. */
export function computeFrameTrackStatistics(segments: FramePoint[][]): FrameStatistics {
    let distanceM = 0;
    let ascentM = 0;
    let elevationPairs = 0;
    let completeElevation = true;
    let durationSeconds = 0;
    let timePairs = 0;
    let completeTime = true;
    let minElevation: number | null = null;
    let maxElevation: number | null = null;

    for (const segment of segments) {
        // Independent recording segments must not share distance/elevation anchors.
        const metrics = new GpxMetricsComputation(5, 5);
        for (let i = 0; i < segment.length; i += 1) {
            const current = segment[i];
            metrics.addAndFilter({ $: { lat: current.lat, lon: current.lon }, ele: current.elevation });
            if (current.elevation !== null && Number.isFinite(current.elevation)) {
                minElevation = Math.min(minElevation ?? Infinity, current.elevation);
                maxElevation = Math.max(maxElevation ?? -Infinity, current.elevation);
            } else {
                // The shared model defaults missing elevations to zero; never expose
                // its derived climb until every measured elevation is available.
                completeElevation = false;
            }
            if (i === 0) continue;
            elevationPairs += 1;
            const previous = segment[i - 1];
            if (current.time !== null && previous.time !== null
                && Number.isFinite(current.time) && Number.isFinite(previous.time)
                && current.time >= previous.time) {
                durationSeconds += (current.time - previous.time) / 1000;
                timePairs += 1;
            } else {
                completeTime = false;
            }
        }
        distanceM += metrics.totalDistance;
        ascentM += metrics.totalElevationGainSmoothed;
    }

    const recordedSeconds = timePairs && completeTime ? durationSeconds : null;
    return {
        distanceKm: distanceM / 1000,
        ascentM: elevationPairs && completeElevation ? ascentM : null,
        minElevation,
        maxElevation,
        elapsedSeconds: recordedSeconds,
        durationSeconds: recordedSeconds === null ? null
            : Math.max(0, recordedSeconds - segments.reduce((total, segment) => total + stationarySeconds(segment), 0)),
    };
}
