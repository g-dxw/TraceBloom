import { getFrameLayout } from './track';
import { FRAME_COMPOSITIONS } from './themes';
import type { FrameLayout, FramePoint, FrameTrack } from './types';

// Smaller than one quarter of the narrowest route stroke, even on the A3 print.
const PAPER_TOLERANCE_MM = 0.12;
const HEIGHT_TOLERANCE_M = 0.25;
const POINT_LIMIT = 50_000;
const hasHeight = (point: FramePoint) => point.elevation !== null && Number.isFinite(point.elevation);

/** Select existing smoothed points; never add samples or alter their measurements. */
function simplifySegment(segment: FramePoint[], layout: FrameLayout): FramePoint[] {
    if (segment.length <= 2) return segment.slice();
    const positions = segment.map(layout.project);
    const keep = new Uint8Array(segment.length);
    const boundaries = [0];
    keep[0] = keep[segment.length - 1] = 1;
    // Retain both sides of missing-height intervals so relief cannot acquire
    // invented elevations when known samples on either side are simplified.
    for (let index = 1; index < segment.length; index++) {
        if (hasHeight(segment[index]) !== hasHeight(segment[index - 1])) {
            for (const boundary of [index - 1, index]) {
                keep[boundary] = 1;
                if (boundary > boundaries[boundaries.length - 1]) boundaries.push(boundary);
            }
        }
    }
    if (boundaries[boundaries.length - 1] !== segment.length - 1) boundaries.push(segment.length - 1);
    const stack: Array<[number, number]> = [];
    for (let index = 1; index < boundaries.length; index++) stack.push([boundaries[index - 1], boundaries[index]]);

    // Iterative Douglas-Peucker avoids recursive stack overflow. Split very
    // unbalanced large ranges halfway to bound work on pathological GPS paths;
    // this retains a few extra samples without relaxing the visual error limit.
    while (stack.length) {
        const [first, last] = stack.pop()!;
        if (last - first < 2) continue;
        const a = positions[first], b = positions[last];
        const dx = b.x - a.x, dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const startHeight = segment[first].elevation, endHeight = segment[last].elevation;
        let largestError = 1, split = -1;
        for (let index = first + 1; index < last; index++) {
            const point = positions[index];
            const fraction = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0;
            const errorX = point.x - a.x - dx * fraction, errorY = point.y - a.y - dy * fraction;
            let error = (errorX * errorX + errorY * errorY) / PAPER_TOLERANCE_MM ** 2;
            const elevation = segment[index].elevation;
            if (hasHeight(segment[first]) && hasHeight(segment[last]) && hasHeight(segment[index])) {
                const heightError = (elevation! - startHeight! - (endHeight! - startHeight!) * fraction) / HEIGHT_TOLERANCE_M;
                error = Math.max(error, heightError * heightError);
            }
            if (error > largestError) { largestError = error; split = index; }
        }
        if (split < 0) continue;
        const length = last - first;
        if (length > 512 && Math.min(split - first, last - split) < length / 8) split = first + Math.floor(length / 2);
        keep[split] = 1;
        stack.push([first, split], [split, last]);
    }
    return segment.filter((_point, index) => keep[index]);
}

/**
 * Run after position/elevation filtering. Statistics and the elevation chart keep
 * their full measurement path; the poster and relief share this reduced path.
 * Bounds also retain the full path, so simplifying never moves the map or route.
 */
export function simplifyFrameDisplayTrack(track: FrameTrack): FrameTrack {
    const count = track.segments.reduce((sum, segment) => sum + segment.length, 0);
    if (count > POINT_LIMIT) throw new Error('FRAME_POINT_LIMIT');
    if (!count) return { ...track, displaySegments: track.segments.map(() => []), displayPointCount: 0 };
    const layouts = FRAME_COMPOSITIONS.map((composition) => getFrameLayout(track, 'A4', composition));
    // Every composition uses the same conformal projection. The largest paper
    // scale gives the strictest error bound without repeating work for colours.
    const scale = (layout: FrameLayout) => layout.mapRect.width / (layout.bounds.east - layout.bounds.west);
    const layout = layouts.reduce((largest, next) => scale(next) > scale(largest) ? next : largest);
    const displaySegments = track.segments.map((segment) => simplifySegment(segment, layout));
    return { ...track, displaySegments, displayPointCount: displaySegments.reduce((sum, segment) => sum + segment.length, 0) };
}
