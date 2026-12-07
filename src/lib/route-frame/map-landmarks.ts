import type { VectorTile, VectorTileFeature } from '@mapbox/vector-tile';
import type { FrameLayout, FrameMapLandmarkCategory, FrameTrack } from './types';

export const FRAME_MAP_LANDMARK_CATEGORIES = ['terrain', 'attractions', 'water', 'places', 'transport'] as const satisfies readonly FrameMapLandmarkCategory[];
export const DEFAULT_FRAME_MAP_LANDMARK_CATEGORIES: readonly FrameMapLandmarkCategory[] = ['terrain', 'attractions', 'water', 'places'];

export function getFrameMapLandmarkDefaultColor(darkMap: boolean): string {
    return darkMap ? '#aeb7bd' : '#626e77';
}

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
type Edge = { start: Point; end: Point };

export interface FrameTileLandmark {
    point: Point;
    category: FrameMapLandmarkCategory;
    names: { local: string; zh?: string; en?: string };
    priority: number;
}

export type FrameMapLandmark = FrameTileLandmark;

const LANDMARK_LAYERS = ['mountain_peak', 'place', 'water_name', 'waterway', 'park', 'poi'];
const ATTRACTIONS = new Set([
    'attraction', 'viewpoint', 'park', 'garden', 'nature_reserve', 'national_park', 'museum', 'art_gallery',
    'castle', 'monument', 'memorial', 'ruins', 'zoo', 'theme_park', 'place_of_worship', 'historic',
]);
const TRANSPORT = new Set([
    'airport', 'aerodrome', 'railway', 'station', 'subway', 'bus', 'bus_station', 'bus_stop', 'ferry_terminal',
    'harbor', 'marina', 'parking', 'drinking_water', 'convenience', 'shelter', 'alpine_hut',
]);
const MAJOR_PLACES = new Set(['city', 'town', 'village', 'island']);
const MAJOR_ATTRACTIONS = new Set(['attraction', 'viewpoint', 'museum', 'national_park', 'nature_reserve']);
const LABEL_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';

function classifyLandmark(layer: string, kind: string, subtype: string): { category: FrameMapLandmarkCategory; priority: number } | undefined {
    switch (layer) {
        case 'mountain_peak': return { category: 'terrain', priority: kind === 'peak' ? 3 : 2 };
        case 'place': return { category: 'places', priority: MAJOR_PLACES.has(kind) ? 3 : 1 };
        case 'water_name': return { category: 'water', priority: 2 };
        case 'waterway': return { category: 'water', priority: kind === 'river' ? 2 : 0 };
        case 'park': return { category: 'attractions', priority: 2 };
        case 'poi':
            if (ATTRACTIONS.has(kind) || ATTRACTIONS.has(subtype)) {
                return { category: 'attractions', priority: MAJOR_ATTRACTIONS.has(kind) || MAJOR_ATTRACTIONS.has(subtype) ? 3 : 1 };
            }
            if (TRANSPORT.has(kind) || TRANSPORT.has(subtype)) {
                return { category: 'transport', priority: kind === 'ferry_terminal' || kind === 'railway' ? 2 : 0 };
            }
    }
}

function cleanName(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const name = value.trim().replace(/\s+/g, ' ');
    return name && name.length <= 100 ? name : undefined;
}

function distanceSquared(a: Point, b: Point): number {
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/** Linear names use a point halfway along the longest continuous stretch in the tile. */
function midpointOfLongestPath(paths: Point[][]): Point | undefined {
    let longestLength = 0;
    let longestPath: Point[] = [];
    for (const path of paths) {
        const length = path.slice(1).reduce((sum, point, index) => sum + Math.sqrt(distanceSquared(point, path[index])), 0);
        if (length <= longestLength) continue;
        longestLength = length;
        longestPath = path;
    }

    let remaining = longestLength / 2;
    for (let index = 1; index < longestPath.length; index++) {
        const from = longestPath[index - 1], to = longestPath[index];
        const length = Math.sqrt(distanceSquared(from, to));
        if (length > 0 && remaining <= length) {
            const t = remaining / length;
            return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        }
        remaining -= length;
    }
}

function getLandmarkAnchors(feature: VectorTileFeature): Point[] {
    if (feature.type === 1) return feature.loadGeometry().flat();
    if (feature.type !== 2) return [];
    const midpoint = midpointOfLongestPath(feature.loadGeometry());
    return midpoint ? [midpoint] : [];
}

/** Read names from the same raw tile used for the map. Park polygons have a separate point label. */
export function decodeFrameTileLandmarks(tile: VectorTile): FrameTileLandmark[] {
    const landmarks: FrameTileLandmark[] = [];
    for (const layerName of LANDMARK_LAYERS) {
        const layer = tile.layers[layerName];
        if (!layer?.extent) continue;
        for (let index = 0; index < layer.length; index++) {
            try {
                const feature = layer.feature(index);
                const props = feature.properties;
                const classification = classifyLandmark(layerName, String(props.class ?? ''), String(props.subclass ?? ''));
                if (!classification) continue;
                const zh = cleanName(props['name:zh-Hans']) ?? cleanName(props['name:zh']);
                const en = cleanName(props['name:en']) ?? cleanName(props.name_en);
                const local = cleanName(props.name) ?? zh ?? en;
                if (!local) continue;
                const rank = typeof props.rank === 'number' && Number.isFinite(props.rank) ? props.rank : 10;
                const priority = classification.priority + 0.5 / Math.max(1, rank);
                for (const anchor of getLandmarkAnchors(feature)) {
                    const point = { x: anchor.x / layer.extent, y: anchor.y / layer.extent };
                    // Tiles can repeat buffered features. Their own tiles will supply those labels.
                    if (point.x < 0 || point.x >= 1 || point.y < 0 || point.y >= 1) continue;
                    landmarks.push({ point, category: classification.category, names: { local, zh, en }, priority });
                }
            } catch {
                // A broken annotation should not affect the underlying map.
            }
        }
    }
    return landmarks;
}

function pointToEdgeDistanceSquared(point: Point, { start, end }: Edge): number {
    const dx = end.x - start.x, dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return distanceSquared(point, start);
    const fraction = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
    return distanceSquared(point, { x: start.x + dx * fraction, y: start.y + dy * fraction });
}

function touchesEdge(rect: Rect, { start, end }: Edge, padding: number): boolean {
    const left = rect.x - padding, right = rect.x + rect.width + padding;
    const top = rect.y - padding, bottom = rect.y + rect.height + padding;
    const dx = end.x - start.x, dy = end.y - start.y;
    if (Math.max(start.x, end.x) < left || Math.min(start.x, end.x) > right
        || Math.max(start.y, end.y) < top || Math.min(start.y, end.y) > bottom) return false;
    const firstX = dx === 0 ? -Infinity : (left - start.x) / dx;
    const lastX = dx === 0 ? Infinity : (right - start.x) / dx;
    const firstY = dy === 0 ? -Infinity : (top - start.y) / dy;
    const lastY = dy === 0 ? Infinity : (bottom - start.y) / dy;
    const enter = Math.max(0, Math.min(firstX, lastX), Math.min(firstY, lastY));
    const leave = Math.min(1, Math.max(firstX, lastX), Math.max(firstY, lastY));
    return enter <= leave;
}

function overlaps(a: Rect, b: Rect): boolean {
    return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function fitsIn(inner: Rect, outer: Rect): boolean {
    return inner.x >= outer.x && inner.y >= outer.y
        && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

interface LandmarkDrawOptions {
    layout: FrameLayout;
    routeLayout?: FrameLayout;
    track: FrameTrack;
    routeWidth: number;
    includeRoute?: boolean;
    categories: readonly FrameMapLandmarkCategory[];
    language?: 'zh' | 'en';
    ink: string;
    halo: string;
    reserved?: readonly Rect[];
}

export function drawFrameMapLandmarks(context: CanvasRenderingContext2D, landmarks: readonly FrameMapLandmark[], options: LandmarkDrawOptions): number {
    if (!landmarks.length || !options.categories.length) return 0;
    const { layout, track, routeLayout = layout, language = 'zh' } = options;
    const scale = Math.min(layout.width, layout.height) / 210;
    const fontSize = 4.2 * scale;
    const padding = 1.4 * scale;
    const gap = 2.5 * scale;
    const mapRect = layout.mapRect;
    const edges: Edge[] = [];
    for (const segment of track.displaySegments ?? track.segments) {
        if (segment.length < 2) continue;
        let start = routeLayout.project(segment[0]);
        for (let index = 1; index < segment.length; index++) {
            const end = routeLayout.project(segment[index]);
            edges.push({ start, end });
            start = end;
        }
    }
    // A bounded sample is sufficient for prioritization. Collision checks use every visible edge.
    const step = Math.max(1, Math.ceil(edges.length / 128));
    const sampledEdges = edges.filter((_, index) => index % step === 0);
    const routePadding = Math.min(3, Math.max(0.8, options.routeWidth)) / 2 + padding;
    const bandHeight = 12 * scale;
    const routeBands = Array.from({ length: Math.ceil(mapRect.height / bandHeight) }, () => [] as Edge[]);
    const bandAt = (y: number) => Math.max(0, Math.min(routeBands.length - 1, Math.floor((y - mapRect.y) / bandHeight)));
    if (options.includeRoute !== false) {
        for (const edge of edges) {
            const first = bandAt(Math.min(edge.start.y, edge.end.y) - routePadding);
            const last = bandAt(Math.max(edge.start.y, edge.end.y) + routePadding);
            for (let band = first; band <= last; band++) routeBands[band].push(edge);
        }
    }
    const collidesWithRoute = (rect: Rect) => {
        const first = bandAt(rect.y);
        const last = bandAt(rect.y + rect.height);
        for (let band = first; band <= last; band++) {
            if (routeBands[band].some((edge) => touchesEdge(rect, edge, routePadding))) return true;
        }
        return false;
    };
    const candidates = landmarks.filter(({ category }) => options.categories.includes(category)).map((landmark) => {
        const distance = Math.sqrt(sampledEdges.reduce((nearest, edge) =>
            Math.min(nearest, pointToEdgeDistanceSquared(landmark.point, edge)), Infinity));
        return { ...landmark, score: landmark.priority - (Number.isFinite(distance) ? distance / (24 * scale) : 0) };
    }).sort((a, b) => b.score - a.score);
    const shown: Array<{ point: Point; names: string[] }> = [];
    const occupied = [...(options.reserved ?? [])];
    const labelLimit = 12;
    const categoryLimit = options.categories.length > 1 ? 6 : labelLimit;
    const categoryCount = new Map<FrameMapLandmarkCategory, number>();

    context.save();
    try {
        context.font = `600 ${fontSize}px ${LABEL_FONT}`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.strokeStyle = options.halo;
        context.fillStyle = options.ink;
        context.lineWidth = 1.05 * scale;
        context.lineJoin = 'round';

        for (const { point, names, category } of candidates) {
            if (shown.length === labelLimit) break;
            const currentCount = categoryCount.get(category) ?? 0;
            if (currentCount >= categoryLimit) continue;
            const name = names[language] ?? names.local;
            const aliases = [names.local, name].map((value) => value.normalize('NFKC').toLowerCase());
            if (shown.some((label) => distanceSquared(label.point, point) <= (18 * scale) ** 2
                && aliases.some((alias) => label.names.includes(alias)))) continue;

            const width = context.measureText(name).width + padding * 2;
            if (!Number.isFinite(width) || width > mapRect.width * 0.36) continue;
            const height = fontSize + padding * 2;
            const positions = [
                { x: point.x + gap, y: point.y - height / 2, width, height },
                { x: point.x - gap - width, y: point.y - height / 2, width, height },
                { x: point.x - width / 2, y: point.y - gap - height, width, height },
                { x: point.x - width / 2, y: point.y + gap, width, height },
            ];
            const label = positions.find((rect) => fitsIn(rect, mapRect)
                && !occupied.some((item) => overlaps(rect, item)) && !collidesWithRoute(rect));
            if (!label) continue;

            const x = label.x + width / 2, y = label.y + height / 2;
            context.strokeText(name, x, y);
            context.fillText(name, x, y);
            occupied.push(label);
            shown.push({ point, names: aliases });
            categoryCount.set(category, currentCount + 1);
        }
    } finally {
        context.restore();
    }

    return shown.length;
}
