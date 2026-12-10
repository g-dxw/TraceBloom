import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import { frameDistanceMeters } from './track';
import type { OverlayNormalizedRect } from './overlay';
import type { FrameDesign, FrameLayout, FramePalette, FramePoint, FrameTrack, FrameTrackWaypoint, FrameWaypoint, FrameWaypointKind } from './types';

export const BUILTIN_WAYPOINT_KINDS = ['start', 'end', 'peak', 'low'] as const satisfies readonly Exclude<FrameWaypointKind, 'custom'>[];
export type BuiltinWaypointKind = (typeof BUILTIN_WAYPOINT_KINDS)[number];
export const DEFAULT_BUILTIN_WAYPOINT_KINDS: readonly BuiltinWaypointKind[] = ['start', 'end', 'peak'];

export const WAYPOINT_KIND_COLORS: Record<BuiltinWaypointKind, string> = {
    start: '#37C63D',
    end: '#E53531',
    peak: '#F59E0B',
    low: '#0EA5E9',
};

const WAYPOINT_FONT = '"PingFang SC", "Helvetica Neue", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';

export interface SnappedTrackPoint {
    lat: number;
    lon: number;
    elevation: number | null;
    progress: number;
    distanceKm: number;
    anchorX?: number;
    anchorY?: number;
    anchorNormX?: number;
    anchorNormY?: number;
    distancePx?: number;
}

export interface WaypointScreenGeometry {
    id: string;
    kind: FrameWaypointKind;
    name: string;
    hasLabel: boolean;
    draggableAnchor: boolean;
    elevationText: string;
    anchorX: number;
    anchorY: number;
    anchorNormX: number;
    anchorNormY: number;
    pillX: number;
    pillY: number;
    pillWidth: number;
    pillHeight: number;
    labelCenterX: number;
    labelCenterY: number;
    connectorEndX: number;
    connectorEndY: number;
    labelBounds: OverlayNormalizedRect;
}

function clamp(value: number, min: number, max: number): number {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function getTrackSegments(track: FrameTrack): FramePoint[][] {
    return (track.displaySegments ?? track.segments).filter((segment) => segment.length >= 2);
}

interface CumulativeTrackData {
    edges: Array<{
        a: FramePoint;
        b: FramePoint;
        startM: number;
        lengthM: number;
    }>;
    totalM: number;
}

function buildCumulativeTrack(track: FrameTrack): CumulativeTrackData {
    const edges: CumulativeTrackData['edges'] = [];
    let totalM = 0;
    for (const segment of getTrackSegments(track)) {
        for (let i = 1; i < segment.length; i++) {
            const a = segment[i - 1];
            const b = segment[i];
            const lengthM = frameDistanceMeters(a, b);
            edges.push({ a, b, startM: totalM, lengthM });
            totalM += lengthM;
        }
    }
    return { edges, totalM };
}

function interpolateElevation(a: number | null, b: number | null, t: number): number | null {
    if (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) {
        return a + (b - a) * t;
    }
    return a ?? b ?? null;
}

/** Sample an exact point strictly on the route polyline at normalized progress (0..1). */
export function sampleTrackAtProgress(track: FrameTrack, progress: number): SnappedTrackPoint {
    const clampedProgress = clamp(progress, 0, 1);
    const { edges, totalM } = buildCumulativeTrack(track);
    if (!edges.length) {
        const first = track.segments.flat()[0] ?? { lat: 0, lon: 0, elevation: null, time: null };
        return { lat: first.lat, lon: first.lon, elevation: first.elevation, progress: 0, distanceKm: 0 };
    }
    const targetM = clampedProgress * totalM;
    const distanceScale = totalM > 0 && Number.isFinite(track.distanceKm) && track.distanceKm > 0
        ? (track.distanceKm * 1000) / totalM
        : 1;
    for (const edge of edges) {
        if (targetM <= edge.startM + edge.lengthM || edge === edges[edges.length - 1]) {
            const t = edge.lengthM > 0 ? clamp((targetM - edge.startM) / edge.lengthM, 0, 1) : 0;
            const distanceM = (edge.startM + edge.lengthM * t) * distanceScale;
            return {
                lat: edge.a.lat + (edge.b.lat - edge.a.lat) * t,
                lon: edge.a.lon + (edge.b.lon - edge.a.lon) * t,
                elevation: interpolateElevation(edge.a.elevation, edge.b.elevation, t),
                progress: totalM > 0 ? clamp((edge.startM + edge.lengthM * t) / totalM, 0, 1) : 0,
                distanceKm: distanceM / 1000,
            };
        }
    }
    const last = edges[edges.length - 1];
    return {
        lat: last.b.lat,
        lon: last.b.lon,
        elevation: last.b.elevation,
        progress: 1,
        distanceKm: track.distanceKm,
    };
}

/** Find the highest elevation point along the track, if elevation data exists. */
export function findTrackPeakPoint(track: FrameTrack): SnappedTrackPoint | null {
    const { edges, totalM } = buildCumulativeTrack(track);
    if (!edges.length) return null;
    let bestElevation = -Infinity;
    let bestM = 0;
    let bestPoint: FramePoint | null = null;
    for (const edge of edges) {
        if (edge.a.elevation !== null && Number.isFinite(edge.a.elevation) && edge.a.elevation > bestElevation) {
            bestElevation = edge.a.elevation;
            bestM = edge.startM;
            bestPoint = edge.a;
        }
        if (edge.b.elevation !== null && Number.isFinite(edge.b.elevation) && edge.b.elevation > bestElevation) {
            bestElevation = edge.b.elevation;
            bestM = edge.startM + edge.lengthM;
            bestPoint = edge.b;
        }
    }
    if (!bestPoint) return null;
    const progress = totalM > 0 ? clamp(bestM / totalM, 0, 1) : 0.5;
    const distanceScale = totalM > 0 && track.distanceKm > 0 ? (track.distanceKm * 1000) / totalM : 1;
    return {
        lat: bestPoint.lat,
        lon: bestPoint.lon,
        elevation: bestPoint.elevation,
        progress,
        distanceKm: (bestM * distanceScale) / 1000,
    };
}

/** Find the lowest elevation point along the track, if elevation data exists. */
export function findTrackLowPoint(track: FrameTrack): SnappedTrackPoint | null {
    const { edges, totalM } = buildCumulativeTrack(track);
    if (!edges.length) return null;
    let bestElevation = Infinity;
    let bestM = 0;
    let bestPoint: FramePoint | null = null;
    for (const edge of edges) {
        if (edge.a.elevation !== null && Number.isFinite(edge.a.elevation) && edge.a.elevation < bestElevation) {
            bestElevation = edge.a.elevation;
            bestM = edge.startM;
            bestPoint = edge.a;
        }
        if (edge.b.elevation !== null && Number.isFinite(edge.b.elevation) && edge.b.elevation < bestElevation) {
            bestElevation = edge.b.elevation;
            bestM = edge.startM + edge.lengthM;
            bestPoint = edge.b;
        }
    }
    if (!bestPoint) return null;
    const progress = totalM > 0 ? clamp(bestM / totalM, 0, 1) : 0.5;
    const distanceScale = totalM > 0 && track.distanceKm > 0 ? (track.distanceKm * 1000) / totalM : 1;
    return {
        lat: bestPoint.lat,
        lon: bestPoint.lon,
        elevation: bestPoint.elevation,
        progress,
        distanceKm: (bestM * distanceScale) / 1000,
    };
}

/** Resolve the exact track anchor point for a built-in waypoint kind. */
export function sampleBuiltinWaypointPoint(track: FrameTrack, kind: BuiltinWaypointKind): SnappedTrackPoint | null {
    if (kind === 'start') return sampleTrackAtProgress(track, 0);
    if (kind === 'end') return sampleTrackAtProgress(track, 1);
    if (kind === 'peak') return findTrackPeakPoint(track);
    return findTrackLowPoint(track);
}

/** Default automatic display name for each built-in waypoint kind. */
export function getBuiltinWaypointDefaultName(kind: BuiltinWaypointKind, language: 'zh' | 'en' = 'zh'): string {
    // Start and end default to clean green/red circular badges without a callout box until named.
    if (kind === 'start' || kind === 'end') return '';
    if (kind === 'peak') return language === 'zh' ? '最高点' : 'Summit';
    return language === 'zh' ? '最低点' : 'Lowest';
}

export function isBuiltinWaypoint(waypoint: Pick<FrameWaypoint, 'kind'>): boolean {
    return waypoint.kind === 'start' || waypoint.kind === 'end' || waypoint.kind === 'peak' || waypoint.kind === 'low';
}

export function waypointHasVisibleLabel(waypoint: Pick<FrameWaypoint, 'kind' | 'name'>): boolean {
    const kind = waypoint.kind ?? 'custom';
    if (kind === 'start' || kind === 'end') return waypoint.name.trim().length > 0;
    return true;
}

/** Snap any normalized poster coordinate (0..1, 0..1) orthogonally onto the closest point on the route. */
export function snapNormalizedPointToTrack(
    track: FrameTrack,
    layout: FrameLayout,
    normX: number,
    normY: number,
): SnappedTrackPoint {
    const px = clamp(normX, 0, 1) * layout.width;
    const py = clamp(normY, 0, 1) * layout.height;
    const { edges, totalM } = buildCumulativeTrack(track);
    if (!edges.length) {
        return sampleTrackAtProgress(track, 0.5);
    }
    let bestDistSq = Infinity;
    let bestEdge = edges[0];
    let bestT = 0;
    let bestAnchorX = px;
    let bestAnchorY = py;

    for (const edge of edges) {
        const pa = layout.project(edge.a);
        const pb = layout.project(edge.b);
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq > 1e-9 ? clamp(((px - pa.x) * dx + (py - pa.y) * dy) / lenSq, 0, 1) : 0;
        const cx = pa.x + dx * t;
        const cy = pa.y + dy * t;
        const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestEdge = edge;
            bestT = t;
            bestAnchorX = cx;
            bestAnchorY = cy;
        }
    }

    const distanceScale = totalM > 0 && track.distanceKm > 0 ? (track.distanceKm * 1000) / totalM : 1;
    const matchedM = bestEdge.startM + bestEdge.lengthM * bestT;
    return {
        lat: bestEdge.a.lat + (bestEdge.b.lat - bestEdge.a.lat) * bestT,
        lon: bestEdge.a.lon + (bestEdge.b.lon - bestEdge.a.lon) * bestT,
        elevation: interpolateElevation(bestEdge.a.elevation, bestEdge.b.elevation, bestT),
        progress: totalM > 0 ? clamp(matchedM / totalM, 0, 1) : 0,
        distanceKm: (matchedM * distanceScale) / 1000,
        anchorX: bestAnchorX,
        anchorY: bestAnchorY,
        anchorNormX: clamp(bestAnchorX / Math.max(1, layout.width), 0, 1),
        anchorNormY: clamp(bestAnchorY / Math.max(1, layout.height), 0, 1),
        distancePx: Math.sqrt(bestDistSq),
    };
}

export interface TrackWaypointCandidate {
    key: string;
    raw: FrameTrackWaypoint;
    snapped: SnappedTrackPoint;
    progress: number;
    distanceKm: number;
    elevation: number | null;
}

/** Snap a geographic coordinate onto a prebuilt cumulative track structure. */
function snapGeoPointWithCumulative(
    track: FrameTrack,
    cumulative: CumulativeTrackData,
    lat: number,
    lon: number,
): SnappedTrackPoint {
    const { edges, totalM } = cumulative;
    if (!edges.length) return sampleTrackAtProgress(track, 0.5);
    const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    let bestDistSq = Infinity;
    let bestEdge = edges[0];
    let bestT = 0;

    for (const edge of edges) {
        const ax = edge.a.lon * cosLat;
        const ay = edge.a.lat;
        const bx = edge.b.lon * cosLat;
        const by = edge.b.lat;
        const px = lon * cosLat;
        const py = lat;
        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq > 1e-12 ? clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1) : 0;
        const cx = ax + dx * t;
        const cy = ay + dy * t;
        const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
        if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestEdge = edge;
            bestT = t;
        }
    }

    const distanceScale = totalM > 0 && track.distanceKm > 0 ? (track.distanceKm * 1000) / totalM : 1;
    const matchedM = bestEdge.startM + bestEdge.lengthM * bestT;
    return {
        lat: bestEdge.a.lat + (bestEdge.b.lat - bestEdge.a.lat) * bestT,
        lon: bestEdge.a.lon + (bestEdge.b.lon - bestEdge.a.lon) * bestT,
        elevation: interpolateElevation(bestEdge.a.elevation, bestEdge.b.elevation, bestT),
        progress: totalM > 0 ? clamp(matchedM / totalM, 0, 1) : 0,
        distanceKm: (matchedM * distanceScale) / 1000,
    };
}

/** Snap a geographic coordinate (e.g., from GPX <wpt> or KML <Point>) onto the closest track point. */
export function snapGeoPointToTrack(track: FrameTrack, lat: number, lon: number): SnappedTrackPoint {
    return snapGeoPointWithCumulative(track, buildCumulativeTrack(track), lat, lon);
}

/** Stable identifier for an embedded track waypoint candidate. */
export function getTrackWaypointKey(raw: Pick<FrameTrackWaypoint, 'name' | 'lat' | 'lon'>, index: number): string {
    return `${index}:${raw.lat.toFixed(5)},${raw.lon.toFixed(5)}:${raw.name}`;
}

/** Snap and sort all embedded GPX/KML waypoints along the route for on-demand user selection. */
export function buildTrackWaypointCandidates(track: FrameTrack): TrackWaypointCandidate[] {
    if (!track.waypoints?.length) return [];
    const cumulative = buildCumulativeTrack(track);
    return track.waypoints
        .map((raw, index) => {
            const snapped = snapGeoPointWithCumulative(track, cumulative, raw.lat, raw.lon);
            return {
                key: getTrackWaypointKey(raw, index),
                raw,
                snapped,
                progress: snapped.progress,
                distanceKm: snapped.distanceKm,
                elevation: raw.elevation ?? snapped.elevation,
            };
        })
        .sort((a, b) => a.progress - b.progress);
}

/** Pick an outward, non-overlapping default label offset in normalized poster coordinates. */
export function computeDefaultWaypointOffset(
    anchorNormX: number,
    anchorNormY: number,
    existing: ReadonlyArray<{ anchorNormX: number; anchorNormY: number; labelX: number; labelY: number }>,
): { labelOffsetX: number; labelOffsetY: number } {
    const outX = anchorNormX - 0.5;
    const outY = anchorNormY - 0.5;
    const baseAngle = Math.hypot(outX, outY) > 0.04 ? Math.atan2(outY, outX) : -Math.PI / 4;
    const radiusX = 0.11;
    const radiusY = 0.075;
    const candidateAngles = [
        baseAngle,
        baseAngle - Math.PI / 4,
        baseAngle + Math.PI / 4,
        baseAngle - Math.PI / 2,
        baseAngle + Math.PI / 2,
        baseAngle - (Math.PI * 3) / 4,
        baseAngle + (Math.PI * 3) / 4,
        baseAngle + Math.PI,
    ];

    let best = { labelOffsetX: 0.09, labelOffsetY: -0.06 };
    let bestScore = -Infinity;
    for (const angle of candidateAngles) {
        const ox = Math.cos(angle) * radiusX;
        const oy = Math.sin(angle) * radiusY;
        const lx = anchorNormX + ox;
        const ly = anchorNormY + oy;
        const edgePenalty = (lx < 0.12 || lx > 0.88 ? -2 : 0) + (ly < 0.12 || ly > 0.84 ? -2 : 0);
        let minDist = 1;
        for (const item of existing) {
            minDist = Math.min(minDist, Math.hypot((lx - item.labelX) * 1.1, (ly - item.labelY) * 1.6));
        }
        const score = minDist + edgePenalty;
        if (score > bestScore) {
            bestScore = score;
            best = {
                labelOffsetX: Number(clamp(ox, -0.42, 0.42).toFixed(4)),
                labelOffsetY: Number(clamp(oy, -0.42, 0.42).toFixed(4)),
            };
        }
    }
    return best;
}

let waypointSeq = 1;

export function createWaypointId(prefix = 'wpt'): string {
    return `${prefix}-${Date.now().toString(36)}-${(waypointSeq++).toString(36)}`;
}

/** Create a single built-in waypoint (start, end, peak, or low) snapped to the track. */
export function createBuiltinWaypoint(
    track: FrameTrack,
    layout: FrameLayout,
    kind: BuiltinWaypointKind,
    language: 'zh' | 'en' = 'zh',
    existing: ReadonlyArray<{ anchorNormX: number; anchorNormY: number; labelX: number; labelY: number }> = [],
): FrameWaypoint | null {
    const snapped = sampleBuiltinWaypointPoint(track, kind);
    if (!snapped) return null;
    const projected = layout.project(snapped);
    const anchorNormX = clamp(projected.x / Math.max(1, layout.width), 0.02, 0.98);
    const anchorNormY = clamp(projected.y / Math.max(1, layout.height), 0.02, 0.98);
    const offset = computeDefaultWaypointOffset(anchorNormX, anchorNormY, existing);
    return {
        id: `builtin-${kind}`,
        kind,
        name: getBuiltinWaypointDefaultName(kind, language),
        lat: snapped.lat,
        lon: snapped.lon,
        elevation: snapped.elevation,
        progress: snapped.progress,
        distanceKm: snapped.distanceKm,
        showElevation: kind === 'peak' || kind === 'low',
        labelOffsetX: offset.labelOffsetX,
        labelOffsetY: offset.labelOffsetY,
        source: 'builtin',
    };
}

function waypointTrackOrderKey(waypoint: Pick<FrameWaypoint, 'kind' | 'progress'>): number {
    if (waypoint.kind === 'start') return -1;
    if (waypoint.kind === 'end') return 2;
    return Number.isFinite(waypoint.progress) ? waypoint.progress : 0;
}

/** Sort waypoints strictly along the route from start to finish (preserving order on ties). */
export function sortWaypointsAlongTrack(waypoints: readonly FrameWaypoint[]): FrameWaypoint[] {
    return waypoints
        .map((item, index) => ({ item, index }))
        .sort((a, b) => {
            const diff = waypointTrackOrderKey(a.item) - waypointTrackOrderKey(b.item);
            if (Math.abs(diff) > 1e-9) return diff;
            return a.index - b.index;
        })
        .map((entry) => entry.item);
}

/** Build the default built-in waypoints (start + end + peak by default), sorted along the route. Embedded file waypoints stay opt-in via the picker. */
export function createInitialTrackWaypoints(
    track: FrameTrack,
    layout: FrameLayout,
    language: 'zh' | 'en' = 'zh',
    builtinKinds: readonly BuiltinWaypointKind[] = DEFAULT_BUILTIN_WAYPOINT_KINDS,
): FrameWaypoint[] {
    const results: FrameWaypoint[] = [];
    const occupied: Array<{ anchorNormX: number; anchorNormY: number; labelX: number; labelY: number }> = [];
    for (const kind of builtinKinds) {
        const wpt = createBuiltinWaypoint(track, layout, kind, language, occupied);
        if (!wpt) continue;
        const projected = layout.project(wpt);
        const anchorNormX = clamp(projected.x / Math.max(1, layout.width), 0.02, 0.98);
        const anchorNormY = clamp(projected.y / Math.max(1, layout.height), 0.02, 0.98);
        occupied.push({
            anchorNormX,
            anchorNormY,
            labelX: anchorNormX + wpt.labelOffsetX,
            labelY: anchorNormY + wpt.labelOffsetY,
        });
        results.push(wpt);
    }
    return sortWaypointsAlongTrack(results);
}

/** Build a single snapped waypoint from an embedded GPX/KML waypoint candidate. */
export function createWaypointFromTrackWaypoint(
    track: FrameTrack,
    layout: FrameLayout,
    raw: FrameTrackWaypoint,
    existing: ReadonlyArray<{ anchorNormX: number; anchorNormY: number; labelX: number; labelY: number }> = [],
    fileKey?: string,
    preSnapped?: SnappedTrackPoint,
): FrameWaypoint {
    const snapped = preSnapped ?? snapGeoPointToTrack(track, raw.lat, raw.lon);
    const projected = layout.project(snapped);
    const anchorNormX = clamp(projected.x / Math.max(1, layout.width), 0.02, 0.98);
    const anchorNormY = clamp(projected.y / Math.max(1, layout.height), 0.02, 0.98);
    const offset = computeDefaultWaypointOffset(anchorNormX, anchorNormY, existing);
    return {
        id: createWaypointId(),
        kind: 'custom',
        name: raw.name,
        lat: snapped.lat,
        lon: snapped.lon,
        elevation: raw.elevation ?? snapped.elevation,
        progress: snapped.progress,
        distanceKm: snapped.distanceKm,
        showElevation: true,
        labelOffsetX: offset.labelOffsetX,
        labelOffsetY: offset.labelOffsetY,
        source: 'file',
        fileKey,
    };
}

/** Build snapped custom waypoints from any GPX/KML waypoints embedded in the imported track. */
export function createWaypointsFromTrack(
    track: FrameTrack,
    layout: FrameLayout,
    initialOccupied: Array<{ anchorNormX: number; anchorNormY: number; labelX: number; labelY: number }> = [],
    limit = Infinity,
): FrameWaypoint[] {
    if (!track.waypoints?.length || limit <= 0) return [];
    const results: FrameWaypoint[] = [];
    const occupied = [...initialOccupied];
    const cumulative = buildCumulativeTrack(track);
    for (let index = 0; index < Math.min(limit, track.waypoints.length); index++) {
        const raw = track.waypoints[index];
        const snapped = snapGeoPointWithCumulative(track, cumulative, raw.lat, raw.lon);
        const wpt = createWaypointFromTrackWaypoint(track, layout, raw, occupied, getTrackWaypointKey(raw, index), snapped);
        const projected = layout.project(snapped);
        const anchorNormX = clamp(projected.x / Math.max(1, layout.width), 0.02, 0.98);
        const anchorNormY = clamp(projected.y / Math.max(1, layout.height), 0.02, 0.98);
        occupied.push({
            anchorNormX,
            anchorNormY,
            labelX: anchorNormX + wpt.labelOffsetX,
            labelY: anchorNormY + wpt.labelOffsetY,
        });
        results.push(wpt);
    }
    return sortWaypointsAlongTrack(results);
}

function estimateTextWidth(text: string, fontSize: number, context?: CanvasRenderingContext2D): number {
    if (context) return context.measureText(text).width;
    let width = 0;
    for (const ch of text) {
        width += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? fontSize * 0.96 : fontSize * 0.58;
    }
    return width;
}

function clampLabelToPoster(
    centerX: number,
    centerY: number,
    pillWidth: number,
    pillHeight: number,
    layout: FrameLayout,
    pad: number,
): { x: number; y: number } {
    const halfW = pillWidth / 2;
    const halfH = pillHeight / 2;
    const minX = pad + halfW;
    const maxX = Math.max(minX, layout.width - pad - halfW);
    const minY = pad + halfH;
    const maxY = Math.max(minY, layout.height - pad - halfH);
    return {
        x: clamp(centerX, minX, maxX),
        y: clamp(centerY, minY, maxY),
    };
}

/** Separate overlapping start/end badges cleanly on loop tracks. */
function resolveAnchorPositions(
    waypoints: readonly FrameWaypoint[],
    layout: FrameLayout,
    routeWidth = 1.6,
): Map<string, { x: number; y: number }> {
    const scale = Math.min(layout.width, layout.height) / 210;
    const positions = new Map<string, { x: number; y: number }>();
    let startWpt: FrameWaypoint | undefined;
    let endWpt: FrameWaypoint | undefined;
    for (const item of waypoints) {
        const p = layout.project({ lat: item.lat, lon: item.lon });
        positions.set(item.id, { x: p.x, y: p.y });
        if (item.kind === 'start') startWpt = item;
        if (item.kind === 'end') endWpt = item;
    }
    if (startWpt && endWpt) {
        const s = positions.get(startWpt.id)!;
        const e = positions.get(endWpt.id)!;
        const badgeRadius = Math.max(2.9 * scale, Math.min(3, Math.max(0.8, routeWidth)) * 1.9);
        const gap = Math.hypot(e.x - s.x, e.y - s.y);
        if (gap < badgeRadius * 2.15) {
            const offset = badgeRadius * 0.92;
            positions.set(endWpt.id, { x: e.x - offset * 0.72, y: e.y - offset * 0.72 });
            positions.set(startWpt.id, { x: s.x + offset * 0.72, y: s.y + offset * 0.55 });
        }
    }
    return positions;
}

/** Compute shared geometry for both Canvas drawing and interactive drag handles. */
export function getWaypointScreenGeometry(
    waypoint: FrameWaypoint,
    layout: FrameLayout,
    context?: CanvasRenderingContext2D,
    anchorOverride?: { x: number; y: number },
): WaypointScreenGeometry {
    const scale = Math.min(layout.width, layout.height) / 210;
    const kind: FrameWaypointKind = waypoint.kind ?? 'custom';
    const projected = anchorOverride ?? layout.project({ lat: waypoint.lat, lon: waypoint.lon });
    const anchorX = projected.x;
    const anchorY = projected.y;
    const anchorNormX = clamp(anchorX / Math.max(1, layout.width), 0, 1);
    const anchorNormY = clamp(anchorY / Math.max(1, layout.height), 0, 1);

    const hasLabel = waypointHasVisibleLabel(waypoint);
    const name = waypoint.name.trim() || (kind === 'peak' ? '最高点' : kind === 'low' ? '最低点' : '点位');
    const showEle = hasLabel && waypoint.showElevation !== false && waypoint.elevation !== null && Number.isFinite(waypoint.elevation);
    const elevationText = showEle ? `${Math.round(waypoint.elevation!)}M` : '';

    const titleSize = 4.3 * scale;
    const subSize = 3.2 * scale;
    const padX = 3.2 * scale;
    const padY = 2.0 * scale;
    const gap = elevationText ? 2.1 * scale : 0;

    if (context) context.font = `700 ${titleSize}px ${WAYPOINT_FONT}`;
    const titleWidth = estimateTextWidth(name, titleSize, context);
    if (context && elevationText) context.font = `600 ${subSize}px ${WAYPOINT_FONT}`;
    const subWidth = elevationText ? estimateTextWidth(elevationText, subSize, context) : 0;

    const pillWidth = Math.min(layout.width * 0.44, Math.max(14 * scale, padX * 2 + titleWidth + gap + subWidth));
    const pillHeight = Math.max(7.8 * scale, titleSize + padY * 2);

    const rawCenterX = anchorX + clamp(waypoint.labelOffsetX, -0.45, 0.45) * layout.width;
    const rawCenterY = anchorY + clamp(waypoint.labelOffsetY, -0.45, 0.45) * layout.height;
    const clampedCenter = clampLabelToPoster(rawCenterX, rawCenterY, pillWidth, pillHeight, layout, 3.5 * scale);

    const pillX = clampedCenter.x - pillWidth / 2;
    const pillY = clampedCenter.y - pillHeight / 2;

    const connectorEndX = clamp(anchorX, pillX, pillX + pillWidth);
    const connectorEndY = clamp(anchorY, pillY, pillY + pillHeight);

    const hitPadX = 1.6 * scale;
    const hitPadY = 1.4 * scale;
    const left = clamp((pillX - hitPadX) / Math.max(1, layout.width), 0, 1);
    const top = clamp((pillY - hitPadY) / Math.max(1, layout.height), 0, 1);
    const right = clamp((pillX + pillWidth + hitPadX) / Math.max(1, layout.width), left, 1);
    const bottom = clamp((pillY + pillHeight + hitPadY) / Math.max(1, layout.height), top, 1);

    return {
        id: waypoint.id,
        kind,
        name,
        hasLabel,
        draggableAnchor: kind === 'custom',
        elevationText,
        anchorX,
        anchorY,
        anchorNormX,
        anchorNormY,
        pillX,
        pillY,
        pillWidth,
        pillHeight,
        labelCenterX: clampedCenter.x,
        labelCenterY: clampedCenter.y,
        connectorEndX,
        connectorEndY,
        labelBounds: {
            x: left,
            y: top,
            width: Math.max(0.06, right - left),
            height: Math.max(0.03, bottom - top),
        },
    };
}

/** Batch geometry helper so start/end loop separation stays consistent between canvas and handles. */
export function getAllWaypointScreenGeometries(
    waypoints: readonly FrameWaypoint[],
    layout: FrameLayout,
    routeWidth = 1.6,
    context?: CanvasRenderingContext2D,
): WaypointScreenGeometry[] {
    const anchors = resolveAnchorPositions(waypoints, layout, routeWidth);
    return waypoints.map((item) => getWaypointScreenGeometry(item, layout, context, anchors.get(item.id)));
}

function hexLuminance(hex: string): number {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return 0.5;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function drawEndpointBadge(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    label: string,
    fillColor: string,
    radius: number,
    scale: number,
): void {
    context.save();
    context.beginPath();
    context.arc(x, y + 0.35 * scale, radius + 0.35 * scale, 0, Math.PI * 2);
    context.fillStyle = 'rgba(0, 0, 0, 0.26)';
    context.fill();

    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = fillColor;
    context.fill();
    context.lineWidth = Math.max(0.5 * scale, radius * 0.16);
    context.strokeStyle = '#FFFFFF';
    context.stroke();

    const fontSize = label.length >= 2 ? radius * 1.05 : radius * 1.18;
    context.font = `700 ${fontSize}px ${WAYPOINT_FONT}`;
    context.fillStyle = '#FFFFFF';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, x, y + fontSize * 0.04);
    context.restore();
}

export interface WaypointRevealState {
    alpha: number;
    scale: number;
    lineProgress: number;
}

/** Render track-anchored waypoint markers (green start, red end, peak/low/custom dots), leader lines, and callout badges. */
export function drawRouteWaypoints(
    context: CanvasRenderingContext2D,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    options: {
        accentColor?: string;
        isLightInk?: boolean;
        language?: 'zh' | 'en';
        /** When specified, resolves anchor positions for all waypoints but renders only this one. */
        onlyWaypointId?: string;
        /** Optional per-waypoint animation state; returning null hides the waypoint until reached. */
        waypointReveal?: (waypointId: string) => WaypointRevealState | null;
    } = {},
): void {
    if (design.showWaypoints === false || !design.waypoints?.length) return;

    const scale = Math.min(layout.width, layout.height) / 210;
    const labels = getFrameTypographyLabels(options.language ?? 'zh');
    const darkSurface = options.isLightInk ?? (hexLuminance(palette.paper) < 0.45);
    const defaultAccent = options.accentColor ?? palette.route;
    const pillBg = darkSurface ? 'rgba(18, 22, 28, 0.86)' : 'rgba(255, 255, 255, 0.92)';
    const pillBorder = darkSurface ? 'rgba(255, 255, 255, 0.24)' : 'rgba(24, 28, 34, 0.16)';
    const titleColor = darkSurface ? '#FFFFFF' : '#181C22';
    const eleColor = darkSurface ? 'rgba(255, 255, 255, 0.74)' : 'rgba(24, 28, 34, 0.64)';
    const lineColor = darkSurface ? 'rgba(255, 255, 255, 0.88)' : 'rgba(24, 28, 34, 0.72)';
    const lineCasing = darkSurface ? 'rgba(10, 14, 20, 0.55)' : 'rgba(255, 255, 255, 0.85)';

    const baseRouteW = Math.min(3, Math.max(0.8, design.routeWidth));
    const endpointRadius = Math.max(2.9 * scale, baseRouteW * 1.85);
    const geometries = getAllWaypointScreenGeometries(design.waypoints, layout, design.routeWidth, context);

    context.save();
    context.beginPath();
    context.rect(0, 0, layout.width, layout.height);
    context.clip();
    context.lineCap = 'round';
    context.lineJoin = 'round';

    for (const geo of geometries) {
        if (options.onlyWaypointId && geo.id !== options.onlyWaypointId) continue;
        const reveal = options.waypointReveal ? options.waypointReveal(geo.id) : undefined;
        if (reveal === null) continue;
        const revealAlpha = reveal ? clamp(reveal.alpha, 0, 1) : 1;
        const revealScale = reveal ? Math.max(0.05, reveal.scale) : 1;
        const revealLine = reveal ? clamp(reveal.lineProgress, 0, 1) : 1;
        if (revealAlpha <= 0.005) continue;

        const dotColor = geo.kind === 'custom' ? defaultAccent : WAYPOINT_KIND_COLORS[geo.kind];

        context.save();
        if (revealAlpha < 1) context.globalAlpha *= revealAlpha;

        // 1. Leader line (only when this waypoint displays a callout label)
        if (geo.hasLabel && revealLine > 0.01) {
            const lineLen = Math.hypot(geo.connectorEndX - geo.anchorX, geo.connectorEndY - geo.anchorY);
            if (lineLen > 1.2 * scale) {
                const endX = geo.anchorX + (geo.connectorEndX - geo.anchorX) * revealLine;
                const endY = geo.anchorY + (geo.connectorEndY - geo.anchorY) * revealLine;
                context.save();
                context.beginPath();
                context.moveTo(geo.anchorX, geo.anchorY);
                context.lineTo(endX, endY);
                context.strokeStyle = lineCasing;
                context.lineWidth = 0.95 * scale;
                context.stroke();
                context.strokeStyle = lineColor;
                context.lineWidth = 0.42 * scale;
                context.stroke();
                context.restore();
            }
        }

        // 2. Anchor marker right on the track point
        context.save();
        if (Math.abs(revealScale - 1) > 0.001) {
            context.translate(geo.anchorX, geo.anchorY);
            context.scale(revealScale, revealScale);
            context.translate(-geo.anchorX, -geo.anchorY);
        }
        if (geo.kind === 'start' || geo.kind === 'end') {
            drawEndpointBadge(
                context,
                geo.anchorX,
                geo.anchorY,
                geo.kind === 'start' ? labels.startBadge : labels.endBadge,
                dotColor,
                endpointRadius,
                scale,
            );
        } else {
            const outerRadius = (geo.kind === 'peak' || geo.kind === 'low' ? 2.3 : 2.0) * scale;
            const innerRadius = (geo.kind === 'peak' || geo.kind === 'low' ? 1.35 : 1.15) * scale;
            context.save();
            context.beginPath();
            context.arc(geo.anchorX, geo.anchorY + 0.28 * scale, outerRadius + 0.35 * scale, 0, Math.PI * 2);
            context.fillStyle = 'rgba(0, 0, 0, 0.28)';
            context.fill();

            context.beginPath();
            context.arc(geo.anchorX, geo.anchorY, outerRadius, 0, Math.PI * 2);
            context.fillStyle = '#FFFFFF';
            context.fill();

            context.beginPath();
            context.arc(geo.anchorX, geo.anchorY, innerRadius, 0, Math.PI * 2);
            context.fillStyle = dotColor;
            context.fill();
            context.restore();
        }
        context.restore();

        if (!geo.hasLabel) {
            context.restore();
            continue;
        }

        // 3. Callout label pill
        context.save();
        if (Math.abs(revealScale - 1) > 0.001) {
            context.translate(geo.labelCenterX, geo.labelCenterY);
            context.scale(revealScale, revealScale);
            context.translate(-geo.labelCenterX, -geo.labelCenterY);
        }
        const radius = geo.pillHeight / 2;
        context.save();
        context.shadowColor = 'rgba(0, 0, 0, 0.20)';
        context.shadowBlur = 2.2 * scale;
        context.shadowOffsetX = 0;
        context.shadowOffsetY = 0.65 * scale;
        context.beginPath();
        if (typeof context.roundRect === 'function') {
            context.roundRect(geo.pillX, geo.pillY, geo.pillWidth, geo.pillHeight, radius);
        } else {
            context.rect(geo.pillX, geo.pillY, geo.pillWidth, geo.pillHeight);
        }
        context.fillStyle = pillBg;
        context.fill();
        context.restore();

        context.save();
        context.beginPath();
        if (typeof context.roundRect === 'function') {
            context.roundRect(geo.pillX, geo.pillY, geo.pillWidth, geo.pillHeight, radius);
        } else {
            context.rect(geo.pillX, geo.pillY, geo.pillWidth, geo.pillHeight);
        }
        context.strokeStyle = pillBorder;
        context.lineWidth = 0.35 * scale;
        context.stroke();

        // Text inside pill
        const titleSize = 4.3 * scale;
        const subSize = 3.2 * scale;
        const padX = 3.2 * scale;
        const textCenterY = geo.pillY + geo.pillHeight / 2 + 0.12 * scale;
        context.textBaseline = 'middle';
        context.textAlign = 'left';

        let subWidth = 0;
        if (geo.elevationText) {
            context.font = `600 ${subSize}px ${WAYPOINT_FONT}`;
            subWidth = context.measureText(geo.elevationText).width;
        }
        const gap = geo.elevationText ? 2.1 * scale : 0;
        const maxTitleWidth = Math.max(6 * scale, geo.pillWidth - padX * 2 - gap - subWidth);

        context.font = `700 ${titleSize}px ${WAYPOINT_FONT}`;
        let displayTitle = geo.name;
        while (context.measureText(displayTitle).width > maxTitleWidth && displayTitle.length > 1) {
            displayTitle = displayTitle.slice(0, -2) + '…';
        }
        context.fillStyle = titleColor;
        context.fillText(displayTitle, geo.pillX + padX, textCenterY);
        const renderedTitleWidth = context.measureText(displayTitle).width;

        if (geo.elevationText) {
            context.font = `600 ${subSize}px ${WAYPOINT_FONT}`;
            context.fillStyle = eleColor;
            context.fillText(geo.elevationText, geo.pillX + padX + renderedTitleWidth + gap, textCenterY + 0.1 * scale);
        }
        context.restore();
        context.restore();
        context.restore();
    }

    context.restore();
}
