import { base } from '$app/paths';
import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { getFrameTheme } from './themes';
import { applyFrameMapContrast } from './map-contrast';
import { decodeFrameTileLandmarks, type FrameMapLandmark, type FrameTileLandmark } from './map-landmarks';
import { fetchFrameTerrainResource } from './terrain-request';
import type { FrameLayout, FrameMapStyle, FrameTheme } from './types';

export const FRAME_MAP_ATTRIBUTION = '© OpenMapTiles · © OpenStreetMap contributors (ODbL)';
const TILE_JSON_URL = 'https://tiles.openfreemap.org/planet';
const MAX_TILES = 36;
const MAX_CACHED_TILES = 48;
const MAX_CACHED_POINTS = 500_000;
const BUNDLED = { zoom: 14, minX: 13564, maxX: 13566, minY: 7043, maxY: 7045 };

export type FrameMapKind = 'land' | 'water' | 'waterway' | 'building' | 'road' | 'rail';
type MapProperties = Record<string, string | number | boolean>;
type MapPoint = { x: number; y: number };
export interface FrameMapFeature {
    kind: FrameMapKind;
    className: string;
    polygon: boolean;
    paths: MapPoint[][];
    bounds: { left: number; top: number; right: number; bottom: number };
}

export interface FrameMapTile {
    z: number;
    /** Continuous X keeps tracks crossing the date line aligned. */
    x: number;
    y: number;
    wrappedX: number;
}

export interface FrameMapPlan {
    zoom: number;
    tiles: FrameMapTile[];
    world: { left: number; top: number; right: number; bottom: number; width: number; height: number };
    source: 'openfreemap' | 'bundled';
}

export interface FrameVectorMapResult {
    status: 'ready' | 'unavailable';
    featureCount: number;
    featureCounts: Record<FrameMapKind, number>;
    attribution: string;
    source: 'openfreemap' | 'bundled';
    zoom: number;
    tiles: number;
    landmarks?: FrameMapLandmark[];
}

export function getFrameMapStyle(theme: FrameTheme, mapContrast?: number): FrameMapStyle {
    return applyFrameMapContrast(getFrameTheme(theme).map, mapContrast);
}

const roadClasses: Record<string, string> = {
    motorway: 'major', trunk: 'major', primary: 'primary', secondary: 'secondary',
    tertiary: 'tertiary', minor: 'minor', service: 'service', track: 'path', path: 'path', raceway: 'raceway',
};
const urbanClasses = new Set(['residential', 'commercial', 'industrial', 'retail', 'railway', 'military', 'garages']);
const greenClasses = new Set(['cemetery', 'pitch', 'playground', 'stadium', 'grass', 'wetland', 'park', 'nature_reserve', 'golf_course']);
const waterwayClasses = new Set(['river', 'stream', 'canal', 'ditch', 'drain']);

/** Classifies the lines and polygons used by the OpenMapTiles base map. */
export function classifyFrameMapFeature(
    layer: string,
    properties: MapProperties,
    geometryType: number,
): { kind: FrameMapKind; className: string } | null {
    const className = String(properties.class ?? '');
    if (geometryType === 2) {
        if (layer === 'transportation') {
            if (className === 'rail' || className === 'transit') return { kind: 'rail', className: 'rail' };
            if (Object.prototype.hasOwnProperty.call(roadClasses, className)) return { kind: 'road', className: roadClasses[className] };
        }
        if (layer === 'waterway' && waterwayClasses.has(className)) return { kind: 'waterway', className };
        return null;
    }
    if (geometryType !== 3) return null;
    if (layer === 'building') return { kind: 'building', className: 'building' };
    if (layer === 'water') return { kind: 'water', className: 'water' };
    if (layer === 'park') return { kind: 'land', className: 'green' };
    if (layer === 'landuse') {
        if (urbanClasses.has(className)) return { kind: 'land', className: 'urban' };
        if (greenClasses.has(className)) return { kind: 'land', className: 'green' };
    }
    if (layer === 'landcover') {
        if (className === 'wood') return { kind: 'land', className: 'wood' };
        if (className === 'farmland') return { kind: 'land', className: 'farm' };
        if (greenClasses.has(className)) return { kind: 'land', className: 'green' };
    }
    return null;
}

function readFrameMapTile(data: ArrayBuffer | Uint8Array): VectorTile {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (!bytes.byteLength) throw new Error('Empty map tile');
    const tile = new VectorTile(new PbfReader(bytes));
    if (!Object.keys(tile.layers).length) throw new Error('Map tile has no vector layers');
    return tile;
}

export function decodeFrameMapTile(data: ArrayBuffer | Uint8Array): FrameMapFeature[] {
    return decodeFrameMapFeatures(readFrameMapTile(data));
}

/** Retains all polygon rings so lakes, courtyards, and islands keep their holes. */
function decodeFrameMapFeatures(tile: VectorTile): FrameMapFeature[] {
    const features: FrameMapFeature[] = [];
    for (const [layerName, layer] of Object.entries(tile.layers)) {
        for (let index = 0; index < layer.length; index++) {
            const feature = layer.feature(index);
            const classification = classifyFrameMapFeature(layerName, feature.properties, feature.type);
            if (!classification) continue;
            const rawPaths = feature.loadGeometry();
            // Tiles often merge hundreds of buildings into a single multipolygon.
            // Keep each exterior with its holes for accurate culling and counts.
            const geometries = feature.type === 3 ? classifyRings(rawPaths) : rawPaths.map((path) => [path]);
            for (const geometry of geometries) {
                const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
                const paths = geometry.map((ring) => ring.map((point) => {
                    const x = point.x / layer.extent;
                    const y = point.y / layer.extent;
                    bounds.left = Math.min(bounds.left, x);
                    bounds.top = Math.min(bounds.top, y);
                    bounds.right = Math.max(bounds.right, x);
                    bounds.bottom = Math.max(bounds.bottom, y);
                    return { x, y };
                })).filter((path) => path.length >= (feature.type === 3 ? 3 : 2));
                if (paths.length) features.push({ ...classification, polygon: feature.type === 3, paths, bounds });
            }
        }
    }
    return features;
}

export function frameMapWorldPoint(lat: number, lon: number): MapPoint {
    // Clamp numerical singularities only. Viewports extending beyond Mercator's
    // tile world keep their true projected margins; requested tile Y is clamped separately.
    const latitude = Math.max(-89.999999, Math.min(89.999999, lat)) * Math.PI / 180;
    return { x: (lon + 180) / 360, y: (1 - Math.log(Math.tan(latitude) + 1 / Math.cos(latitude)) / Math.PI) / 2 };
}

export function getFrameMapPlan(layout: FrameLayout): FrameMapPlan {
    const { west, south, east, north } = layout.bounds;
    if (![west, south, east, north].every(Number.isFinite)) throw new Error('Invalid map bounds');
    const continuousEast = east < west ? east + 360 : east;
    const topLeft = frameMapWorldPoint(north, west);
    const bottomRight = frameMapWorldPoint(south, continuousEast);
    const world = {
        left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y,
        width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y,
    };
    if (!(world.width > 0 && world.width <= 1.000001 && world.height > 0)) throw new Error('Invalid map extent');
    for (let zoom = 14; zoom >= 0; zoom--) {
        const count = 2 ** zoom;
        const minX = Math.floor(world.left * count);
        const maxX = Math.ceil(world.right * count) - 1;
        const minY = Math.max(0, Math.floor(world.top * count));
        const maxY = Math.min(count - 1, Math.ceil(world.bottom * count) - 1);
        if ((maxX - minX + 1) * Math.max(0, maxY - minY + 1) > MAX_TILES) continue;
        const tiles: FrameMapTile[] = [];
        for (let x = minX; x <= maxX; x++) {
            for (let y = minY; y <= maxY; y++) {
                tiles.push({ z: zoom, x, y, wrappedX: ((x % count) + count) % count });
            }
        }
        const bundled = zoom === BUNDLED.zoom && tiles.length > 0 && tiles.every((tile) => (
            tile.wrappedX >= BUNDLED.minX && tile.wrappedX <= BUNDLED.maxX && tile.y >= BUNDLED.minY && tile.y <= BUNDLED.maxY
        ));
        return { zoom, tiles, world, source: bundled ? 'bundled' : 'openfreemap' };
    }
    throw new Error('Unable to plan map tiles');
}

export function projectFrameMapPoint(point: MapPoint, tile: FrameMapTile, plan: FrameMapPlan, layout: FrameLayout): MapPoint {
    const count = 2 ** tile.z;
    return {
        x: layout.mapRect.x + (((tile.x + point.x) / count - plan.world.left) / plan.world.width) * layout.mapRect.width,
        y: layout.mapRect.y + (((tile.y + point.y) / count - plan.world.top) / plan.world.height) * layout.mapRect.height,
    };
}

function aborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Map rendering aborted', 'AbortError');
}

async function fetchMapResource(url: string, signal?: AbortSignal, cache?: RequestCache): Promise<Response> {
    return fetchFrameTerrainResource(url, { signal, cache, timeoutMs: 25_000 });
}

let templateCache: { value: string; expiresAt: number } | null = null;
let templateRevision = 0;
let reloadTemplate = false;

/** Refresh versioned source URLs on retry while keeping successfully decoded tiles. */
export function resetFrameMapFailures(): void {
    templateCache = null;
    templateRevision++;
    reloadTemplate = true;
}

async function getTileTemplate(signal?: AbortSignal): Promise<string> {
    if (templateCache && templateCache.expiresAt > Date.now()) return templateCache.value;
    const revision = templateRevision;
    const response = await fetchMapResource(TILE_JSON_URL, signal, reloadTemplate ? 'reload' : undefined);
    const tileJSON = await response.json();
    const template = tileJSON.tiles?.[0];
    if (typeof template !== 'string' || !template.startsWith('https://tiles.openfreemap.org/') || !['{z}', '{x}', '{y}'].every((token) => template.includes(token))) {
        throw new Error('Invalid OpenFreeMap tile metadata');
    }
    aborted(signal);
    if (revision === templateRevision) {
        templateCache = { value: template, expiresAt: Date.now() + 60 * 60 * 1000 };
        reloadTemplate = false;
    }
    return template;
}

interface DecodedFrameMapTile {
    features: FrameMapFeature[];
    landmarks: FrameTileLandmark[];
    points: number;
}

const tileCache = new Map<string, DecodedFrameMapTile>();
let cachedPointCount = 0;
async function loadMapTile(tile: FrameMapTile, source: FrameMapPlan['source'], template: string, signal?: AbortSignal): Promise<DecodedFrameMapTile> {
    const url = source === 'bundled'
        ? `${base}/route-frame/maps/gulangyu/${tile.z}-${tile.wrappedX}-${tile.y}.pbf`
        : template.replace('{z}', String(tile.z)).replace('{x}', String(tile.wrappedX)).replace('{y}', String(tile.y));
    const cached = tileCache.get(url);
    if (cached) {
        tileCache.delete(url);
        tileCache.set(url, cached);
        return cached;
    }
    const response = await fetchMapResource(url, signal);
    const vectorTile = readFrameMapTile(await response.arrayBuffer());
    const features = decodeFrameMapFeatures(vectorTile);
    const landmarks = decodeFrameTileLandmarks(vectorTile);
    aborted(signal);
    const points = features.reduce((sum, feature) => sum + feature.paths.reduce((count, path) => count + path.length, 0), landmarks.length);
    const decoded = { features, landmarks, points };
    if (points <= MAX_CACHED_POINTS) {
        const previous = tileCache.get(url);
        if (previous) cachedPointCount -= previous.points;
        tileCache.delete(url);
        tileCache.set(url, decoded);
        cachedPointCount += points;
        while (tileCache.size && (tileCache.size > MAX_CACHED_TILES || cachedPointCount > MAX_CACHED_POINTS)) {
            const oldest = tileCache.keys().next().value!;
            cachedPointCount -= tileCache.get(oldest)!.points;
            tileCache.delete(oldest);
        }
    }
    return decoded;
}

const layerOrder = [
    'land:farm', 'land:green', 'land:wood', 'land:urban', 'land:parking',
    'water:water', 'waterway:river', 'waterway:stream', 'waterway:canal', 'waterway:ditch', 'waterway:drain',
    'building:building', 'road:path', 'road:service', 'road:minor', 'road:tertiary', 'road:secondary', 'road:primary', 'road:major', 'road:raceway', 'rail:rail',
];

/** Loads the complete viewport, then paints real vector geometry atomically. */
export async function drawFrameVectorMap(
    ctx: CanvasRenderingContext2D,
    layout: FrameLayout,
    theme: FrameTheme,
    options: {
        signal?: AbortSignal;
        mapContrast?: number;
        includeLandmarks?: boolean;
        onStatus?: (status: 'loading' | 'ready' | 'unavailable') => void;
    } = {},
): Promise<FrameVectorMapResult> {
    const featureCounts: FrameVectorMapResult['featureCounts'] = { land: 0, water: 0, waterway: 0, building: 0, road: 0, rail: 0 };
    let plan: FrameMapPlan | undefined;
    options.onStatus?.('loading');
    try {
        aborted(options.signal);
        plan = getFrameMapPlan(layout);
        if (!plan.tiles.length) throw new Error('Map viewport is outside the supported tile world');
        const template = plan.source === 'bundled' ? '' : await getTileTemplate(options.signal);
        const loaded: DecodedFrameMapTile[] = new Array(plan.tiles.length);
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(6, plan.tiles.length) }, async () => {
            while (next < plan!.tiles.length) {
                const index = next++;
                const tile = plan!.tiles[index];
                loaded[index] = await loadMapTile(tile, plan!.source, template, options.signal);
            }
        }));
        aborted(options.signal);
        const groups = new Map<string, Array<{ tile: FrameMapTile; feature: FrameMapFeature }>>();
        const landmarks: FrameMapLandmark[] | undefined = options.includeLandmarks ? [] : undefined;
        const { x, y, width, height } = layout.mapRect;
        for (const [index, decoded] of loaded.entries()) {
            const tile = plan.tiles[index];
            const { features, landmarks: tileLandmarks } = decoded;
            if (landmarks) {
                for (const landmark of tileLandmarks) {
                    const point = projectFrameMapPoint(landmark.point, tile, plan, layout);
                    if (point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height) {
                        landmarks.push({ ...landmark, point });
                    }
                }
            }
            for (const feature of features) {
                const topLeft = projectFrameMapPoint({ x: feature.bounds.left, y: feature.bounds.top }, tile, plan, layout);
                const bottomRight = projectFrameMapPoint({ x: feature.bounds.right, y: feature.bounds.bottom }, tile, plan, layout);
                if (bottomRight.x < x || bottomRight.y < y || topLeft.x > x + width || topLeft.y > y + height) continue;
                const key = `${feature.kind}:${feature.className}`;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key)!.push({ tile, feature });
                featureCounts[feature.kind]++;
            }
        }
        const featureCount = Object.values(featureCounts).reduce((sum, count) => sum + count, 0);
        if (!featureCount) throw new Error('No drawable map features');
        const style = getFrameMapStyle(theme, options.mapContrast);
        const scale = layout.width / 210;
        ctx.save();
        try {
            ctx.beginPath();
            ctx.rect(x, y, width, height);
            ctx.clip();
            ctx.fillStyle = style.background;
            ctx.fillRect(x, y, width, height);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            for (const key of layerOrder) {
                const entries = groups.get(key);
                if (!entries) continue;
                const [kind, className] = key.split(':');
                const polygon = entries[0].feature.polygon;
                const stroke = kind === 'road' ? style.road[className] : kind === 'rail' ? style.rail : style.waterway;
                if (polygon) ctx.fillStyle = kind === 'land' ? style.land[className] : kind === 'water' ? style.water : style.building;
                else {
                    ctx.strokeStyle = stroke[0];
                    ctx.lineWidth = stroke[1] * scale;
                    ctx.setLineDash(className === 'path' ? [0.5 * scale, 0.4 * scale] : kind === 'rail' ? [1.2 * scale, 0.6 * scale] : []);
                }
                for (const { tile, feature } of entries) {
                    ctx.beginPath();
                    for (const path of feature.paths) {
                        const start = projectFrameMapPoint(path[0], tile, plan, layout);
                        ctx.moveTo(start.x, start.y);
                        for (let index = 1; index < path.length; index++) {
                            const point = projectFrameMapPoint(path[index], tile, plan, layout);
                            ctx.lineTo(point.x, point.y);
                        }
                        if (polygon) ctx.closePath();
                    }
                    if (polygon) ctx.fill('evenodd');
                    else ctx.stroke();
                }
            }
        } finally {
            ctx.restore();
        }
        options.onStatus?.('ready');
        return {
            status: 'ready', featureCount, featureCounts, attribution: FRAME_MAP_ATTRIBUTION,
            source: plan.source, zoom: plan.zoom, tiles: plan.tiles.length, ...(landmarks ? { landmarks } : {}),
        };
    } catch (error) {
        aborted(options.signal);
        options.onStatus?.('unavailable');
        return { status: 'unavailable', featureCount: 0, featureCounts: { land: 0, water: 0, waterway: 0, building: 0, road: 0, rail: 0 }, attribution: FRAME_MAP_ATTRIBUTION, source: plan?.source ?? 'openfreemap', zoom: plan?.zoom ?? 0, tiles: plan?.tiles.length ?? 0 };
    }
}
