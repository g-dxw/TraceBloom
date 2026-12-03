import type { FramePoint, FrameTrack } from './types';

const EARTH_RADIUS_M = 6_371_008.8;
const METRES_PER_DEGREE = Math.PI * EARTH_RADIUS_M / 180;
const POINT_BUDGET = 50_000;
type XY = { x: number; y: number };
type Anchor = XY & { point: FramePoint };
interface PreparedSegment {
    anchors: Anchor[];
    closed: boolean;
    length: number;
    extent: number;
    fromPlane: (point: XY) => Pick<FramePoint, 'lat' | 'lon'>;
}

const distance = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y);
const wrapLongitude = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

/** Unwrap each path locally so date-line crossings remain a few metres wide. */
function projectSegment(segment: FramePoint[]): { anchors: Anchor[]; fromPlane: PreparedSegment['fromPlane'] } {
    let longitude = segment[0].lon;
    const unwrapped = [longitude];
    for (let index = 1; index < segment.length; index++) {
        longitude += wrapLongitude(segment[index].lon - segment[index - 1].lon);
        unwrapped.push(longitude);
    }
    const latitudeOrigin = segment.reduce((sum, point) => sum + point.lat, 0) / segment.length;
    const longitudeOrigin = unwrapped.reduce((sum, value) => sum + value, 0) / segment.length;
    const longitudeScale = METRES_PER_DEGREE * Math.max(1e-8, Math.cos(latitudeOrigin * Math.PI / 180));
    return {
        anchors: segment.map((point, index) => ({
            x: (unwrapped[index] - longitudeOrigin) * longitudeScale,
            y: (point.lat - latitudeOrigin) * METRES_PER_DEGREE,
            point,
        })),
        fromPlane: (point) => ({
            lat: Math.max(-90, Math.min(90, latitudeOrigin + point.y / METRES_PER_DEGREE)),
            lon: wrapLongitude(longitudeOrigin + point.x / longitudeScale),
        }),
    };
}

/** Remove isolated out-and-back GPS jumps, retaining both ends and all normal turns. */
function removeSpikes(input: Anchor[]): Anchor[] {
    let anchors = input;
    for (let pass = 0; pass < 3 && anchors.length > 2; pass++) {
        const next = [anchors[0]];
        for (let index = 1; index < anchors.length - 1; index++) {
            const before = next[next.length - 1];
            const current = anchors[index];
            const after = anchors[index + 1];
            const entry = distance(before, current), exit = distance(current, after);
            if (!(entry > 40 && exit > 40 && distance(before, after) < 0.4 * Math.min(entry, exit))) next.push(current);
        }
        next.push(anchors[anchors.length - 1]);
        if (next.length === anchors.length) break;
        anchors = next;
    }
    return anchors;
}

function lineLength(points: XY[], closed = false): number {
    let length = 0;
    for (let index = 1; index < points.length; index++) length += distance(points[index - 1], points[index]);
    if (closed && points.length > 1) length += distance(points[points.length - 1], points[0]);
    return length;
}

function prepareSegment(segment: FramePoint[]): PreparedSegment {
    const { anchors: projected, fromPlane } = projectSegment(segment);
    const clean = removeSpikes(projected);
    const thin = [clean[0]];
    for (const anchor of clean.slice(1)) if (distance(thin[thin.length - 1], anchor) >= 3) thin.push(anchor);
    // A stationary path still has a valid, finite pair for the editor.
    if (clean.length > 1 && thin.length === 1) thin.push(clean[clean.length - 1]);
    const sourceLength = lineLength(clean);
    const closed = thin.length > 2 && sourceLength > 1000 && distance(thin[0], thin[thin.length - 1]) < Math.max(60, sourceLength * 0.01);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const anchor of thin) {
        minX = Math.min(minX, anchor.x); maxX = Math.max(maxX, anchor.x);
        minY = Math.min(minY, anchor.y); maxY = Math.max(maxY, anchor.y);
    }
    return { anchors: thin, closed, length: lineLength(thin, closed), extent: Math.max(200, maxX - minX, maxY - minY), fromPlane };
}

/** A shared spacing keeps both densification stages inside one global point budget. */
function budgetStep(segments: Array<{ length: number; closed: boolean; count: number }>, nominal: number): number {
    const reserve = segments.reduce((sum, segment) => sum + (segment.count < 2 ? 1 : segment.closed ? 3 : 2), 0);
    if (reserve > POINT_BUDGET) throw new Error('FRAME_POINT_LIMIT');
    const length = segments.reduce((sum, segment) => sum + segment.length, 0);
    if (length === 0) return nominal;
    if (reserve === POINT_BUDGET) return Infinity;
    // The extra reserved endpoint per segment also covers the closing vertex.
    return Math.max(nominal, length / (POINT_BUDGET - reserve) * (1 + Number.EPSILON * 16));
}

function resample(points: XY[], spacing: number, closed: boolean): XY[] {
    if (points.length < 2) return points.map((point) => ({ ...point }));
    const path = closed ? [...points, points[0]] : points;
    const cumulative = [0];
    for (let index = 1; index < path.length; index++) cumulative.push(cumulative[index - 1] + distance(path[index - 1], path[index]));
    const length = cumulative[cumulative.length - 1];
    if (!Number.isFinite(spacing)) return closed ? [{ ...path[0] }, { ...path[Math.floor(path.length / 2)] }] : [{ ...path[0] }, { ...path[path.length - 1] }];
    if (length < 1e-9) return [{ ...path[0] }, { ...path[path.length - 1] }];
    const samples: XY[] = [];
    const limit = closed ? Math.max(0, length - spacing / 2) : length;
    let cursor = 0;
    for (let travelled = 0; travelled <= limit + 1e-9; travelled += spacing) {
        for (; cursor < path.length - 2 && cumulative[cursor + 1] < travelled; cursor++) { /* advance along the path */ }
        const edgeLength = cumulative[cursor + 1] - cumulative[cursor];
        const t = edgeLength > 0 ? (travelled - cumulative[cursor]) / edgeLength : 0;
        samples.push({ x: path[cursor].x + (path[cursor + 1].x - path[cursor].x) * t, y: path[cursor].y + (path[cursor + 1].y - path[cursor].y) * t });
    }
    if (!closed && distance(samples[samples.length - 1], path[path.length - 1]) > spacing / 4) samples.push({ ...path[path.length - 1] });
    if (samples.length === 1) samples.push({ ...path[path.length - 1] });
    return samples;
}

/** Eight metres of Gaussian position smoothing, with periodic edges only for a genuine loop. */
function smoothPositions(points: XY[], spacing: number, closed: boolean): XY[] {
    const sigma = 8 / spacing;
    if (sigma < 0.5 || !Number.isFinite(sigma)) return points.map((point) => ({ ...point }));
    const radius = Math.ceil(sigma * 3);
    const weights: number[] = [];
    let weightSum = 0;
    for (let offset = -radius; offset <= radius; offset++) { const weight = Math.exp(-offset * offset / (2 * sigma * sigma)); weights.push(weight); weightSum += weight; }
    return points.map((_point, index) => {
        let x = 0, y = 0;
        for (let offset = -radius; offset <= radius; offset++) {
            const source = closed ? ((index + offset) % points.length + points.length) % points.length : Math.max(0, Math.min(points.length - 1, index + offset));
            const weight = weights[offset + radius];
            x += points[source].x * weight; y += points[source].y * weight;
        }
        return { x: x / weightSum, y: y / weightSum };
    });
}

function mapMeasurements(segment: PreparedSegment, positions: XY[]): FramePoint[] {
    const anchors = segment.closed ? [...segment.anchors, segment.anchors[0]] : segment.anchors;
    const cumulative = [0];
    for (let index = 1; index < anchors.length; index++) cumulative.push(cumulative[index - 1] + distance(anchors[index - 1], anchors[index]));
    const length = cumulative[cumulative.length - 1];
    let cursor = 0;
    const optional = (a: number | null, b: number | null, fraction: number) => {
        a = a !== null && Number.isFinite(a) ? a : null;
        b = b !== null && Number.isFinite(b) ? b : null;
        return fraction <= 1e-9 ? a : fraction >= 1 - 1e-9 ? b : a === null || b === null ? null : a + (b - a) * fraction;
    };
    return positions.map((position, index) => {
        if (anchors.length === 1) return { ...segment.fromPlane(position), elevation: optional(anchors[0].point.elevation, null, 0), time: optional(anchors[0].point.time, null, 0) };
        const sourceDistance = length * index / Math.max(1, positions.length - (segment.closed ? 0 : 1));
        for (; cursor < anchors.length - 2 && cumulative[cursor + 1] < sourceDistance; cursor++) { /* source measurement interval */ }
        const edge = cumulative[cursor + 1] - cumulative[cursor];
        const t = edge > 0 ? Math.max(0, Math.min(1, (sourceDistance - cumulative[cursor]) / edge)) : 0;
        return { ...segment.fromPlane(position), elevation: optional(anchors[cursor].point.elevation, anchors[cursor + 1].point.elevation, t), time: optional(anchors[cursor].point.time, anchors[cursor + 1].point.time, t) };
    });
}

/**
 * Clean only the visual path while preserving recording statistics and original
 * measurement points. Drawing filters never decide whether recorded movement or
 * time should count towards the activity.
 */
export function prepareFrameTrack(track: FrameTrack): FrameTrack {
    let sourceCount = 0;
    for (const segment of track.segments) for (let index = 0; index < segment.length; index++) {
        const point = segment[index];
        if (++sourceCount > POINT_BUDGET) throw new Error('FRAME_POINT_LIMIT');
        if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon) || point.lat < -90 || point.lat > 90 || point.lon < -180 || point.lon > 180) throw new Error('FRAME_INVALID_COORDINATE');
    }
    if (sourceCount < 2) throw new Error('FRAME_NO_POINTS');
    const sourceSegments = track.segments.filter((segment) => segment.length > 0);
    const prepared = sourceSegments.map(prepareSegment);
    const stageSpacing = budgetStep(prepared.map((segment) => ({ ...segment, count: segment.anchors.length })), 2);
    const smooth = prepared.map((segment) => smoothPositions(resample(segment.anchors, stageSpacing, segment.closed), stageSpacing, segment.closed));
    const extent = prepared.reduce((maximum, segment) => Math.max(maximum, segment.extent), 200);
    const nominalSpacing = Math.min(25, Math.max(2, Math.round(extent * 0.002 * 10) / 10));
    const finalSpacing = budgetStep(prepared.map((segment, index) => ({ length: lineLength(smooth[index], segment.closed), closed: segment.closed, count: smooth[index].length })), nominalSpacing);
    const segments = prepared.map((segment, index) => {
        const positions = resample(smooth[index], finalSpacing, segment.closed);
        const points = mapMeasurements(segment, positions);
        if (segment.closed && points.length > 1) points.push({ ...points[0] });
        return points;
    });
    const pointCount = segments.reduce((sum, segment) => sum + segment.length, 0);
    if (pointCount > POINT_BUDGET) throw new Error('FRAME_POINT_LIMIT');
    return {
        ...track, segments,
        measurementSegments: track.measurementSegments ?? track.segments,
        // Position filtering invalidates any previously selected display path.
        displaySegments: undefined, displayPointCount: undefined,
        rawPointCount: track.rawPointCount ?? sourceCount,
        samplingStepM: Number.isFinite(finalSpacing) ? finalSpacing : Math.max(nominalSpacing, prepared.reduce((sum, segment) => sum + segment.length, 0)),
        pointCount,
    };
}
