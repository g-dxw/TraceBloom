import type { FramePosterLayoutMetadata } from './canvas';
import type { FrameImageryProviderId } from './imagery-providers';

export type ClassicFrameTheme = 'midnight' | 'alpine' | 'ember' | 'noir' | 'blueprint' | 'atlas' | 'forest' | 'terracotta';
export type ReferenceFrameTheme = 'nordic-frost' | 'desert-rose' | 'cyberpunk-neon' | 'sulfur-slate' | 'vintage-nautical' | 'lavender-mist' | 'carbon-fiber' | 'mediterranean-summer' | 'royal-velvet' | 'forest-moss' | 'cotton-candy' | 'brutalist-concrete' | 'solarized-dark' | 'matcha-latte' | 'red-alert' | 'gilded-noir' | 'ocean-abyss' | 'sakura-branch' | 'terra-clay' | 'glitch-purple';
export type FrameTheme = ClassicFrameTheme | ReferenceFrameTheme;
export type FrameComposition = 'classic' | 'summit' | 'ridge';
export type FrameFinish = 'black' | 'oak' | 'white';
export type FrameSize = 'A4' | 'A3';
export type FramePosterRatio = '3:4' | '4:3' | '16:9' | '9:16' | '1:1' | '2:3' | '3:2' | '4:5' | '5:4';
export type FrameView = 'perspective' | 'front' | 'side';
export type FrameMapStyleMode = 'vector' | 'satellite';
export type FrameContourStatus = 'off' | 'loading' | 'ready' | 'empty' | 'unavailable';
export type FrameTerrainStatus = 'off' | 'loading' | 'ready' | 'empty' | 'unavailable';
export type FrameTerrainFailure = 'timeout' | 'network' | 'rate-limit' | 'source' | 'decode' | 'unsupported' | 'coverage' | 'complexity';
export type FrameTerrainStyle = 'hillshade' | 'layered';

export interface FrameSatelliteDetails {
    provider: FrameImageryProviderId;
    zoom: number;
}

export interface FramePoint {
    lat: number;
    lon: number;
    elevation: number | null;
    time: number | null;
}

export interface FrameTrack {
    name: string;
    segments: FramePoint[][];
    /** Original recording points retained independently of the visual path. */
    measurementSegments?: FramePoint[][];
    /** Reduced, already smoothed route used only for drawing and relief geometry. */
    displaySegments?: FramePoint[][];
    displayPointCount?: number;
    distanceKm: number;
    distanceSource?: 'file' | 'coordinates';
    ascentM: number | null;
    /** File activity timer first; otherwise estimated from the original timed recording. */
    durationSeconds: number | null;
    durationSource?: 'file' | 'calculated';
    /** File activity bounds in UTC milliseconds, without inventing point timestamps. */
    recordingTimes?: { start: number; end: number };
    /** Known calendar dates for prepared records without individual timestamps. */
    journeyDates?: { start: string; end: string };
    minElevation: number | null;
    maxElevation: number | null;
    pointCount: number;
    isSample: boolean;
    /** Original input size before presentation resampling. */
    rawPointCount?: number;
    elapsedSeconds?: number | null;
    samplingStepM?: number;
    elevationSource?: 'file' | 'terrain' | 'mixed' | 'none';
}

export interface FrameDesign {
    title: string;
    subtitle: string;
    theme: FrameTheme;
    /** Composition is independent of colour; omitted designs use classic. */
    composition?: FrameComposition;
    finish: FrameFinish;
    size: FrameSize;
    /** Independent flat-poster format; omitted designs retain physical A4/A3 layout. */
    posterRatio?: FramePosterRatio;
    relief: number;
    routeWidth: number;
    showStats: boolean;
    showMap: boolean;
    /** Natural satellite imagery or the themed vector map; omitted designs use vector. */
    mapStyle?: FrameMapStyleMode;
    /** Themed vector-map contrast from 0 to 100; 50 preserves the original colours. */
    mapContrast?: number;
    /** Satellite opacity over the theme paper, from 0 to 100; defaults to 85. */
    satelliteOpacity?: number;
    /** Optional terrain contours are independent of the map or photo background. */
    showContours?: boolean;
    /** 1 = sparse, 5 = dense; omitted designs use 3. */
    contourDensity?: number;
    /** Independent DEM terrain, composited before contours and the route. */
    showTerrainOverlay?: boolean;
    /** Smooth illumination or contour-height paper layers; omitted designs use hillshade. */
    terrainStyle?: FrameTerrainStyle;
    /** DEM terrain strength: 0 = off, 5 = strongest. */
    terrainShading?: number;
    /** Real terrain mesh in frame mode only; flat posters ignore this option. */
    showTerrain3d?: boolean;
    /** Artistic terrain relief from 1 to 5; omitted designs use 3. */
    terrain3dStrength?: number;
    photoDataUrl: string | null;
    /** Photo colour saturation: 0 = grayscale, 100 = original, up to 120; defaults to 50. */
    photoSaturation?: number;
    /** Photo opacity over the theme paper, from 0 to 100; defaults to 50. */
    photoOpacity?: number;
    /** Text-background gradient opacity from 0 to 100; 100 preserves the existing appearance. */
    maskOpacity?: number;
}

/** Shared Web Mercator projection keeps the map, poster, and mesh aligned. */
export interface FrameLayout {
    width: number;
    height: number;
    mapRect: { x: number; y: number; width: number; height: number };
    project: (point: Pick<FramePoint, 'lat' | 'lon'>) => { x: number; y: number };
    bounds: { west: number; south: number; east: number; north: number };
    /** Adaptive typography regions used only by a ratio-based flat poster. */
    poster?: FramePosterLayoutMetadata;
}

export interface FramePalette {
    paper: string;
    ink: string;
    muted: string;
    route: string;
    grid: string;
    mapOpacity: number;
    accent: string;
    elevation: string;
    photoMuted: string;
}

/** Semantic map colours and stroke widths, expressed in A4 poster millimetres. */
export interface FrameMapStyle {
    background: string;
    land: Record<string, string>;
    water: string;
    waterway: [string, number];
    building: string;
    rail: [string, number];
    road: Record<string, [string, number]>;
}

export interface FramePosterOptions {
    includeRoute?: boolean;
    /** Omit text, charts and credits when a frame prints them on its front glass. */
    includeTypography?: boolean;
    pixelRatio?: number;
    /** Requested long-edge pixels for a ratio poster export; physical frames ignore it. */
    outputLongEdge?: number;
    signal?: AbortSignal;
    language?: 'zh' | 'en';
    onMapStatus?: (status: 'loading' | 'ready' | 'unavailable' | 'off') => void;
    onSatelliteDetails?: (details: FrameSatelliteDetails) => void;
    onContourStatus?: (status: FrameContourStatus, intervalM?: number) => void;
    onTerrainOverlayStatus?: (status: FrameTerrainStatus) => void;
    onContourFailure?: (failure: FrameTerrainFailure) => void;
    onTerrainOverlayFailure?: (failure: FrameTerrainFailure) => void;
    /** Credits for a real terrain surface prepared separately by the frame renderer. */
    terrainAttribution?: string;
    onAttribution?: (attribution: string) => void;
}
