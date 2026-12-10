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
export type FrameMapLandmarkCategory = 'terrain' | 'attractions' | 'water' | 'places' | 'transport';
export type FrameContourStatus = 'off' | 'loading' | 'ready' | 'empty' | 'unavailable';
export type FrameTerrainStatus = 'off' | 'loading' | 'ready' | 'empty' | 'unavailable';
export type FrameTerrainFailure = 'timeout' | 'network' | 'rate-limit' | 'source' | 'decode' | 'unsupported' | 'coverage' | 'complexity';
export type FrameTerrainStyle = 'hillshade' | 'layered';
export type FramePosterStyle = 'editorial' | 'outdoor-overlay';
export type FrameTypographyStyle = 'editorial' | 'hud';
export type FrameTypographyLayout = 'stacked' | 'split' | 'hud';
export type FrameTextEffect = 'none' | 'shadow' | 'stroke';
export type FrameRouteColorMode = 'theme' | 'custom' | 'elevation';
export type FrameOverlayPreset = 'scenic-loop' | 'sky-corner';
export type FrameOverlayInkMode = 'auto' | 'dark' | 'light';
export type FrameInkMode = 'theme' | FrameOverlayInkMode;
export type FrameOverlayMarkerStyle = 'circle' | 'pin-arrows' | 'none';
export type FrameStudioPresetId =
    | 'midnight-editorial'
    | 'alpine-editorial'
    | 'split-atlas'
    | 'blueprint-elevation'
    | 'scenic-loop'
    | 'sky-corner'
    | 'satellite-aerial';
export type FrameOverlayElevationPalette =
    | 'outdoor-classic'
    | 'alpine-glacier'
    | 'sunset-ember'
    | 'earth-topo'
    | 'neon-pulse'
    | 'amber-gold';
export type FrameStatId =
    | 'distance'
    | 'duration'
    | 'ascent'
    | 'avgSpeed'
    | 'pace'
    | 'calories'
    | 'steps'
    | 'maxElevation'
    | 'minElevation'
    | 'maxSpeed';
export type FrameOverlayStatId = Exclude<FrameStatId, 'distance'>;

export interface FrameOverlayBox {
    /** Normalized center X (0..1) within the poster width. */
    x: number;
    /** Normalized center Y (0..1) within the poster height. */
    y: number;
    /** Normalized scale (0.18..0.95) relative to the shorter poster edge. */
    scale: number;
}

export interface FrameOverlayHudPosition {
    /** Normalized left X (0..0.78) within the poster width. */
    x: number;
    /** Normalized top Y (0..0.85) within the poster height. */
    y: number;
    /** Optional HUD typography scale (0.65..1.45), defaults to 1. */
    scale?: number;
}

export interface FrameDifficultyPosition {
    /** Normalized top-left X (0..1) within the poster width. */
    x: number;
    /** Normalized top-left Y (0..1) within the poster height. */
    y: number;
}

export interface FrameOverlayOptions {
    preset?: FrameOverlayPreset;
    inkMode?: FrameInkMode;
    /** Circular point markers, teardrop kilometer pins + direction arrows, or none. */
    markerStyle?: FrameOverlayMarkerStyle;
    /** Elevation colour ramp shared by the route polyline and HUD legend bar. */
    elevationPalette?: FrameOverlayElevationPalette;
    /** Show start and end badges on the route; defaults to true. */
    showEndpoints?: boolean;
    /** Show the route title above the hero distance; defaults depend on preset. */
    showTitle?: boolean;
    /** Show the elevation colour-scale bar; defaults to true. */
    showElevationLegend?: boolean;
    /** Optional manual weather label, e.g. "晴 15°C". */
    weatherText?: string;
    /** Ordered subset of auto-computed statistics to display (up to 6). */
    visibleStats?: FrameStatId[];
    /** Normalized route placement and scale on the poster. */
    routeBox?: FrameOverlayBox;
    /** Normalized top-left HUD placement on the poster. */
    hudPosition?: FrameOverlayHudPosition;
}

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

export interface FrameTrackWaypoint {
    name: string;
    lat: number;
    lon: number;
    elevation: number | null;
}

export type FrameTrackPhotoSource =
    | 'gpx-wpt'
    | 'gpx-trkpt'
    | 'gpx-rtept'
    | 'gpx-metadata'
    | 'kml-placemark'
    | 'kmz-embedded';

export interface FrameTrackPhoto {
    /** Stable deduplicated identifier for UI selection state. */
    id: string;
    /** Normalized image URL (https://..., http://..., or data:image/... for embedded KMZ photos). */
    url: string;
    /** Optional human-readable waypoint/placemark name. */
    title?: string;
    /** Optional cleaned note or description text (stripped of HTML and raw URLs). */
    caption?: string;
    /** Optional capture timestamp in UTC milliseconds. */
    time?: number | null;
    /** Optional geographic coordinates from the source waypoint/placemark. */
    lat?: number;
    lon?: number;
    elevation?: number | null;
    /** 1-based discovery order index within the imported track. */
    index: number;
    /** Origin element where this photo reference was found. */
    source: FrameTrackPhotoSource;
}

export type FrameWaypointKind = 'start' | 'end' | 'peak' | 'low' | 'custom';

export interface FrameWaypoint {
    id: string;
    /** Semantic role: built-in start/end/peak/low or custom track point. */
    kind?: FrameWaypointKind;
    /** Display name of the waypoint, e.g. "日光岩" or "Summit". Empty on start/end renders only the colour circle badge. */
    name: string;
    /** Geographic anchor snapped onto the route. */
    lat: number;
    lon: number;
    elevation: number | null;
    /** Normalized position along the track (0..1). */
    progress: number;
    /** Distance along the track in km at this anchor point. */
    distanceKm?: number;
    /** Show elevation alongside the name when available; defaults to true. */
    showElevation?: boolean;
    /** Label callout offset relative to anchor point, normalized to poster dimensions. */
    labelOffsetX: number;
    labelOffsetY: number;
    source?: 'file' | 'manual' | 'builtin';
    /** Stable key linking a file-picked waypoint back to its entry in track.waypoints. */
    fileKey?: string;
}

export interface FrameTrack {
    name: string;
    segments: FramePoint[][];
    /** Original recording points retained independently of the visual path. */
    measurementSegments?: FramePoint[][];
    /** Reduced, already smoothed route used only for drawing and relief geometry. */
    displaySegments?: FramePoint[][];
    displayPointCount?: number;
    /** Optional named waypoints imported from GPX <wpt> or KML <Point> placemarks. */
    waypoints?: FrameTrackWaypoint[];
    /** Optional photo references extracted from GPX/KML/KMZ waypoints, markers or descriptions. */
    photos?: FrameTrackPhoto[];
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
    /** Show the top-right star-rated route difficulty badge; omitted designs keep it off. */
    showDifficulty?: boolean;
    /** Optional manual difficulty star override (1..5); omitted/null uses the auto-calculated intensity tier. */
    difficultyLevel?: 1 | 2 | 3 | 4 | 5 | null;
    /** Optional normalized top-left placement of the difficulty badge; omitted/null uses the default top-right corner. */
    difficultyPosition?: FrameDifficultyPosition | null;
    /** Shared selectable statistics displayed in both editorial and outdoor-overlay modes. */
    visibleStats?: FrameStatId[];
    showMap: boolean;
    /** Natural satellite imagery or the themed vector map; omitted designs use vector. */
    mapStyle?: FrameMapStyleMode;
    /** Independently selectable names on the flat vector map. */
    showMapLandmarks?: boolean;
    mapLandmarkCategories?: FrameMapLandmarkCategory[];
    /** Custom hex fill for map names. Omitted designs use the map theme. */
    mapLandmarkColor?: string;
    /** Themed vector-map contrast from 0 to 100; 50 preserves the original colours. */
    mapContrast?: number;
    /** Unified map layer opacity (vector or satellite) from 0 to 100. */
    mapOpacity?: number;
    /** Legacy satellite opacity over the theme paper, from 0 to 100; defaults to 85. */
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
    /** Photo horizontal crop offset when wider than canvas (-1 = right edge, 0 = center, 1 = left edge). */
    photoOffsetX?: number;
    /** Photo vertical crop offset when taller than canvas (-1 = bottom edge, 0 = center, 1 = top edge). */
    photoOffsetY?: number;
    /** Photo colour saturation: 0 = grayscale, 100 = original, up to 120; defaults to 50. */
    photoSaturation?: number;
    /** Photo opacity over the theme paper, from 0 to 100; defaults to 50. */
    photoOpacity?: number;
    /** Text-background gradient opacity from 0 to 100; 100 preserves the existing appearance. */
    maskOpacity?: number;
    /** Flat poster template style; legacy shorthand mapped to typographyStyle/routeColorMode. */
    posterStyle?: FramePosterStyle;
    /** Independent flat-poster typography layout ('editorial' or 'hud'). */
    typographyStyle?: FrameTypographyStyle;
    /** Explicit flat-poster layout structure ('stacked', 'split', or 'hud'); omitted keeps auto-editorial/legacy behavior. */
    typographyLayout?: FrameTypographyLayout;
    /** Text legibility effect ('none', 'shadow', or 'stroke'). */
    textEffect?: FrameTextEffect;
    /** Text shadow/stroke strength from 0 to 100. */
    textEffectStrength?: number;
    /** Route line colouring mode ('theme' solid, 'custom' solid, or 'elevation' gradient). */
    routeColorMode?: FrameRouteColorMode;
    /** Custom solid route hex colour used when routeColorMode === 'custom'. */
    routeColor?: string;
    /** Text ink mode ('theme', 'auto', 'dark', or 'light'). */
    inkMode?: FrameInkMode;
    /** Elevation gradient ramp used when routeColorMode === 'elevation'. */
    elevationPalette?: FrameOverlayElevationPalette;
    /** Route milestone marker style ('none', 'circle', or 'pin-arrows'). */
    markerStyle?: FrameOverlayMarkerStyle;
    /** Show start/end route badges ('起'/'终' or 'S'/'E'). */
    showEndpoints?: boolean;
    /** Show track-anchored waypoint callouts; defaults to true when waypoints are present. */
    showWaypoints?: boolean;
    /** Ordered track-anchored waypoint annotations with draggable label offsets. */
    waypoints?: FrameWaypoint[];
    /** Show route title in HUD typography mode; defaults to true. */
    showTitle?: boolean;
    /** Show elevation colour-scale legend bar in HUD mode when routeColorMode === 'elevation'. */
    showElevationLegend?: boolean;
    /** Optional manual weather text shown in HUD mode, e.g. "晴 15°C". */
    weatherText?: string;
    /** Free route placement in HUD mode when no geographic background is active. */
    routeBox?: FrameOverlayBox;
    /** Free HUD placement in HUD typography mode. */
    hudPosition?: FrameOverlayHudPosition;
    /** Legacy configuration bag for the outdoor photo-overlay flat poster style. */
    overlay?: FrameOverlayOptions;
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
    /** Omit only the elevation curve fill/stroke (for animated elevation sync). Defaults to true. */
    includeElevationCurve?: boolean;
    /** Omit dynamic stats numbers in typography/HUD (for live-counting animation). Defaults to true. */
    includeStats?: boolean;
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
