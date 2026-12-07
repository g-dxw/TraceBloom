import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import GpxMetricsComputation from '../models/gpx/gpx-metrics-computation';
import { getFrameJourneyDates } from './journey';
import { frameDistanceMeters, getFrameDisplayDurationSeconds, projectFrameLayout } from './track';
import type {
    FrameDesign,
    FrameInkMode,
    FrameLayout,
    FrameMapStyleMode,
    FrameOverlayBox,
    FrameOverlayElevationPalette,
    FrameOverlayHudPosition,
    FrameOverlayInkMode,
    FrameOverlayMarkerStyle,
    FrameOverlayOptions,
    FrameOverlayPreset,
    FrameOverlayStatId,
    FramePoint,
    FrameRouteColorMode,
    FrameStatId,
    FrameStudioPresetId,
    FrameTextEffect,
    FrameTheme,
    FrameTrack,
    FrameTypographyLayout,
    FrameTypographyStyle,
} from './types';

export const DEFAULT_ROUTE_CUSTOM_COLOR = '#F45B1F';
export const ROUTE_CUSTOM_COLORS = [
    '#F45B1F',
    '#22C55E',
    '#0EA5E9',
    '#FACC15',
    '#EC4899',
    '#A855F7',
    '#EF4444',
    '#FFFFFF',
    '#18181B',
] as const;

export const OVERLAY_MAX_STATS = 6;
export const FRAME_DEFAULT_STATS: readonly FrameStatId[] = ['distance', 'duration', 'pace', 'ascent'];
export const FRAME_STAT_IDS = [
    'distance',
    'duration',
    'pace',
    'ascent',
    'avgSpeed',
    'calories',
    'steps',
    'maxElevation',
    'minElevation',
    'maxSpeed',
] as const satisfies readonly FrameStatId[];
export const OVERLAY_STAT_IDS = [
    'duration',
    'ascent',
    'avgSpeed',
    'pace',
    'calories',
    'steps',
    'maxElevation',
    'minElevation',
    'maxSpeed',
] as const satisfies readonly FrameOverlayStatId[];

export interface ResolvedOverlayOptions {
    preset: FrameOverlayPreset;
    inkMode: FrameInkMode;
    markerStyle: FrameOverlayMarkerStyle;
    elevationPalette: FrameOverlayElevationPalette;
    routeColorMode: FrameRouteColorMode;
    routeColor: string;
    textEffect: FrameTextEffect;
    textEffectStrength: number;
    showEndpoints: boolean;
    showTitle: boolean;
    showElevationLegend: boolean;
    weatherText: string;
    visibleStats: FrameOverlayStatId[];
    routeBox: FrameOverlayBox;
    hudPosition: Required<FrameOverlayHudPosition>;
}

export interface ResolvedPosterAppearance {
    typographyStyle: FrameTypographyStyle;
    typographyLayout: FrameTypographyLayout;
    editorialLayout: 'auto' | 'stacked' | 'split';
    routeColorMode: FrameRouteColorMode;
    routeColor: string;
    inkMode: FrameInkMode;
    textEffect: FrameTextEffect;
    textEffectStrength: number;
    elevationPalette: FrameOverlayElevationPalette;
    markerStyle: FrameOverlayMarkerStyle;
    showEndpoints: boolean;
    geoLocked: boolean;
    overlay: ResolvedOverlayOptions;
}

export interface StudioPresetDefinition {
    id: FrameStudioPresetId;
    typographyStyle: FrameTypographyStyle;
    typographyLayout: FrameTypographyLayout;
    /** When true, switching portrait/landscape ratio keeps adapting stacked vs split automatically. */
    autoEditorialLayout?: boolean;
    theme: FrameTheme;
    showMap: boolean;
    mapStyle: FrameMapStyleMode;
    mapOpacity: number;
    showTerrainOverlay: boolean;
    showContours: boolean;
    routeColorMode: FrameRouteColorMode;
    routeColor: string;
    elevationPalette: FrameOverlayElevationPalette;
    markerStyle: FrameOverlayMarkerStyle;
    showEndpoints: boolean;
    inkMode: FrameInkMode;
    textEffect: FrameTextEffect;
    textEffectStrength: number;
    showTitle: boolean;
    showElevationLegend: boolean;
    photoSaturation: number;
    photoOpacity: number;
    maskOpacity: number;
    routeBox: FrameOverlayBox;
    hudPosition: Required<FrameOverlayHudPosition>;
    prefersPhoto: boolean;
}

export interface OverlayNormalizedRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface OverlayMilestone {
    km: number;
    label: string;
    lat: number;
    lon: number;
    elevation: number | null;
}

export interface OverlayStatItem {
    id: string;
    value: string;
    unit: string;
    label: string;
}

export interface OverlayDifficultyEstimate {
    level: 1 | 2 | 3 | 4 | 5;
    /** Calculated route intensity score (rounded to 2 decimal places). */
    score: number;
    loadKg: number;
    altitudeFactor: number;
    descentM: number;
    avgElevationM: number;
    effortKm: number;
    stars: string;
}

export interface OverlayMetrics {
    distanceText: string;
    distanceUnit: string;
    dateLabel: string;
    weatherText: string;
    minElevationM: number | null;
    maxElevationM: number | null;
    avgSpeedKmh: number | null;
    maxSpeedKmh: number | null;
    estimatedCaloriesKcal: number | null;
    estimatedSteps: number | null;
    difficulty: OverlayDifficultyEstimate;
    stats: OverlayStatItem[];
}

export interface OverlayHudLayoutMetrics {
    x: number;
    y: number;
    width: number;
    height: number;
    unit: number;
    titleY: number;
    heroY: number;
    legendY: number;
    statsTopY: number;
    statsRowGap: number;
    statsRows: number;
    hasTitle: boolean;
    hasLegend: boolean;
    hasStats: boolean;
}

export interface OverlayElevationPaletteDefinition {
    id: FrameOverlayElevationPalette;
    stops: ReadonlyArray<readonly [number, readonly [number, number, number]]>;
    /** Readable low/high accent colours on bright backgrounds (dark ink). */
    darkInkAccents: readonly [string, string];
    /** Readable low/high accent colours on dark backgrounds (light ink). */
    lightInkAccents: readonly [string, string];
}

export const OVERLAY_ELEVATION_PALETTES: Record<FrameOverlayElevationPalette, OverlayElevationPaletteDefinition> = {
    'outdoor-classic': {
        id: 'outdoor-classic',
        stops: [
            [0, [0, 255, 0]],
            [0.35, [224, 245, 0]],
            [0.68, [255, 132, 0]],
            [1, [255, 0, 0]],
        ],
        darkInkAccents: ['#00B300', '#E60000'],
        lightInkAccents: ['#00FF00', '#FF3B30'],
    },
    'alpine-glacier': {
        id: 'alpine-glacier',
        stops: [
            [0, [29, 155, 240]],
            [0.35, [44, 224, 200]],
            [0.7, [255, 224, 102]],
            [1, [255, 90, 95]],
        ],
        darkInkAccents: ['#0F7AC7', '#DF3E44'],
        lightInkAccents: ['#67C4FF', '#FF8589'],
    },
    'sunset-ember': {
        id: 'sunset-ember',
        stops: [
            [0, [76, 42, 155]],
            [0.36, [199, 56, 130]],
            [0.72, [246, 123, 51]],
            [1, [253, 224, 71]],
        ],
        darkInkAccents: ['#5931B3', '#C98A00'],
        lightInkAccents: ['#B497FF', '#FDE047'],
    },
    'earth-topo': {
        id: 'earth-topo',
        stops: [
            [0, [45, 106, 79]],
            [0.36, [140, 179, 105]],
            [0.7, [224, 159, 62]],
            [1, [158, 42, 43]],
        ],
        darkInkAccents: ['#255B43', '#9E2A2B'],
        lightInkAccents: ['#74C69D', '#E87A7C'],
    },
    'neon-pulse': {
        id: 'neon-pulse',
        stops: [
            [0, [0, 240, 255]],
            [0.34, [77, 124, 255]],
            [0.68, [184, 77, 255]],
            [1, [255, 46, 136]],
        ],
        darkInkAccents: ['#008FA3', '#D41E6F'],
        lightInkAccents: ['#4CF6FF', '#FF70AE'],
    },
    'amber-gold': {
        id: 'amber-gold',
        stops: [
            [0, [255, 243, 176]],
            [0.35, [249, 199, 79]],
            [0.7, [243, 114, 44]],
            [1, [181, 23, 34]],
        ],
        darkInkAccents: ['#B58208', '#B51722'],
        lightInkAccents: ['#FFF3B0', '#FF6B74'],
    },
};

export const OVERLAY_ELEVATION_PALETTE_IDS = [
    'outdoor-classic',
    'alpine-glacier',
    'sunset-ember',
    'earth-topo',
    'neon-pulse',
    'amber-gold',
] as const satisfies readonly FrameOverlayElevationPalette[];

export const ELEVATION_COLOR_STOPS = OVERLAY_ELEVATION_PALETTES['outdoor-classic'].stops;

export function getOverlayElevationPalette(id?: FrameOverlayElevationPalette): OverlayElevationPaletteDefinition {
    return id && id in OVERLAY_ELEVATION_PALETTES ? OVERLAY_ELEVATION_PALETTES[id] : OVERLAY_ELEVATION_PALETTES['outdoor-classic'];
}

export function getOverlayElevationGradientCss(id?: FrameOverlayElevationPalette): string {
    const palette = getOverlayElevationPalette(id);
    const stops = palette.stops.map(([offset, [r, g, b]]) => `rgb(${r},${g},${b}) ${Math.round(offset * 100)}%`);
    return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export const OVERLAY_PRESETS: Record<FrameOverlayPreset, Omit<ResolvedOverlayOptions, 'weatherText'>> = {
    'scenic-loop': {
        preset: 'scenic-loop',
        inkMode: 'auto',
        markerStyle: 'circle',
        elevationPalette: 'outdoor-classic',
        routeColorMode: 'elevation',
        routeColor: DEFAULT_ROUTE_CUSTOM_COLOR,
        textEffect: 'stroke',
        textEffectStrength: 55,
        showEndpoints: true,
        showTitle: true,
        showElevationLegend: true,
        visibleStats: ['duration', 'ascent', 'avgSpeed', 'pace', 'calories', 'steps'],
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
    },
    'sky-corner': {
        preset: 'sky-corner',
        inkMode: 'auto',
        markerStyle: 'pin-arrows',
        elevationPalette: 'outdoor-classic',
        routeColorMode: 'elevation',
        routeColor: DEFAULT_ROUTE_CUSTOM_COLOR,
        textEffect: 'stroke',
        textEffectStrength: 55,
        showEndpoints: true,
        showTitle: false,
        showElevationLegend: true,
        visibleStats: ['duration', 'ascent', 'avgSpeed', 'pace', 'maxElevation', 'calories'],
        routeBox: { x: 0.74, y: 0.33, scale: 0.44 },
        hudPosition: { x: 0.045, y: 0.055, scale: 0.96 },
    },
};

/** One-click studio presets that configure typography, map theme, and route style together. */
export const STUDIO_PRESETS: Record<FrameStudioPresetId, StudioPresetDefinition> = {
    'midnight-editorial': {
        id: 'midnight-editorial',
        typographyStyle: 'editorial',
        typographyLayout: 'stacked',
        autoEditorialLayout: true,
        theme: 'midnight',
        showMap: true,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: false,
        showContours: false,
        routeColorMode: 'theme',
        routeColor: '#F45B1F',
        elevationPalette: 'outdoor-classic',
        markerStyle: 'none',
        showEndpoints: false,
        inkMode: 'theme',
        textEffect: 'none',
        textEffectStrength: 60,
        showTitle: true,
        showElevationLegend: true,
        photoSaturation: 50,
        photoOpacity: 50,
        maskOpacity: 100,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: false,
    },
    'alpine-editorial': {
        id: 'alpine-editorial',
        typographyStyle: 'editorial',
        typographyLayout: 'stacked',
        autoEditorialLayout: true,
        theme: 'alpine',
        showMap: true,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: false,
        showContours: false,
        routeColorMode: 'theme',
        routeColor: '#F45B1F',
        elevationPalette: 'earth-topo',
        markerStyle: 'none',
        showEndpoints: false,
        inkMode: 'theme',
        textEffect: 'none',
        textEffectStrength: 60,
        showTitle: true,
        showElevationLegend: true,
        photoSaturation: 50,
        photoOpacity: 50,
        maskOpacity: 100,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: false,
    },
    'split-atlas': {
        id: 'split-atlas',
        typographyStyle: 'editorial',
        typographyLayout: 'split',
        autoEditorialLayout: false,
        theme: 'atlas',
        showMap: true,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: true,
        showContours: false,
        routeColorMode: 'theme',
        routeColor: '#F28F73',
        elevationPalette: 'amber-gold',
        markerStyle: 'none',
        showEndpoints: false,
        inkMode: 'theme',
        textEffect: 'none',
        textEffectStrength: 60,
        showTitle: true,
        showElevationLegend: true,
        photoSaturation: 50,
        photoOpacity: 50,
        maskOpacity: 90,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: false,
    },
    'blueprint-elevation': {
        id: 'blueprint-elevation',
        typographyStyle: 'editorial',
        typographyLayout: 'stacked',
        autoEditorialLayout: true,
        theme: 'blueprint',
        showMap: true,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: false,
        showContours: true,
        routeColorMode: 'elevation',
        routeColor: '#F8CC58',
        elevationPalette: 'alpine-glacier',
        markerStyle: 'circle',
        showEndpoints: true,
        inkMode: 'theme',
        textEffect: 'none',
        textEffectStrength: 60,
        showTitle: true,
        showElevationLegend: true,
        photoSaturation: 50,
        photoOpacity: 50,
        maskOpacity: 95,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: false,
    },
    'scenic-loop': {
        id: 'scenic-loop',
        typographyStyle: 'hud',
        typographyLayout: 'hud',
        theme: 'alpine',
        showMap: false,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: false,
        showContours: false,
        routeColorMode: 'elevation',
        routeColor: '#F45B1F',
        elevationPalette: 'outdoor-classic',
        markerStyle: 'circle',
        showEndpoints: true,
        inkMode: 'auto',
        textEffect: 'shadow',
        textEffectStrength: 65,
        showTitle: true,
        showElevationLegend: true,
        photoSaturation: 100,
        photoOpacity: 100,
        maskOpacity: 45,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: true,
    },
    'sky-corner': {
        id: 'sky-corner',
        typographyStyle: 'hud',
        typographyLayout: 'hud',
        theme: 'alpine',
        showMap: false,
        mapStyle: 'vector',
        mapOpacity: 100,
        showTerrainOverlay: false,
        showContours: false,
        routeColorMode: 'elevation',
        routeColor: '#F45B1F',
        elevationPalette: 'outdoor-classic',
        markerStyle: 'pin-arrows',
        showEndpoints: true,
        inkMode: 'auto',
        textEffect: 'shadow',
        textEffectStrength: 65,
        showTitle: false,
        showElevationLegend: true,
        photoSaturation: 100,
        photoOpacity: 100,
        maskOpacity: 45,
        routeBox: { x: 0.74, y: 0.33, scale: 0.44 },
        hudPosition: { x: 0.045, y: 0.055, scale: 0.96 },
        prefersPhoto: true,
    },
    'satellite-aerial': {
        id: 'satellite-aerial',
        typographyStyle: 'hud',
        typographyLayout: 'hud',
        theme: 'midnight',
        showMap: true,
        mapStyle: 'satellite',
        mapOpacity: 85,
        showTerrainOverlay: false,
        showContours: false,
        routeColorMode: 'custom',
        routeColor: '#FACC15',
        elevationPalette: 'amber-gold',
        markerStyle: 'none',
        showEndpoints: true,
        inkMode: 'light',
        textEffect: 'stroke',
        textEffectStrength: 70,
        showTitle: true,
        showElevationLegend: false,
        photoSaturation: 100,
        photoOpacity: 50,
        maskOpacity: 50,
        routeBox: { x: 0.54, y: 0.63, scale: 0.72 },
        hudPosition: { x: 0.055, y: 0.045, scale: 1 },
        prefersPhoto: false,
    },
};

export const STUDIO_PRESET_IDS = [
    'midnight-editorial',
    'alpine-editorial',
    'split-atlas',
    'blueprint-elevation',
    'scenic-loop',
    'sky-corner',
    'satellite-aerial',
] as const satisfies readonly FrameStudioPresetId[];

export const HUD_GEO_LOCKED_ROUTE_BOX: FrameOverlayBox = { x: 0.5, y: 0.56, scale: 0.72 };

function clamp(value: number, min: number, max: number, fallback: number): number {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function normalizeHexColor(value: string | undefined, fallback = DEFAULT_ROUTE_CUSTOM_COLOR): string {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim())
        ? value.trim().toUpperCase()
        : fallback;
}

/** True when geographically projected layers (map, terrain, contours) are active and must stay aligned with the route. */
export function hasGeographicBackground(
    design: Pick<FrameDesign, 'showMap' | 'photoDataUrl' | 'showTerrainOverlay' | 'terrainShading' | 'showContours'>,
): boolean {
    const mapVisible = Boolean(design.showMap);
    const terrainVisible = Boolean(design.showTerrainOverlay) && (design.terrainShading ?? 3) > 0;
    const contoursVisible = Boolean(design.showContours);
    return mapVisible || terrainVisible || contoursVisible;
}

export function isOutdoorOverlayDesign(design: Pick<FrameDesign, 'posterStyle' | 'typographyStyle' | 'typographyLayout' | 'posterRatio'>): boolean {
    if (!design.posterRatio) return false;
    if (design.typographyLayout !== undefined) return design.typographyLayout === 'hud';
    return design.typographyStyle === 'hud' || (design.typographyStyle === undefined && design.posterStyle === 'outdoor-overlay');
}

export function resolvePosterAppearance(design: FrameDesign): ResolvedPosterAppearance {
    const isFlatPoster = Boolean(design.posterRatio);
    const legacyOverlay = isFlatPoster && design.posterStyle === 'outdoor-overlay';
    const explicitLayout = isFlatPoster && (design.typographyLayout === 'stacked' || design.typographyLayout === 'split' || design.typographyLayout === 'hud')
        ? design.typographyLayout
        : undefined;
    const typographyStyle: FrameTypographyStyle = isFlatPoster
        ? (explicitLayout
            ? (explicitLayout === 'hud' ? 'hud' : 'editorial')
            : (design.typographyStyle ?? (legacyOverlay ? 'hud' : 'editorial')))
        : 'editorial';
    const editorialLayout: 'auto' | 'stacked' | 'split' = explicitLayout === 'stacked' || explicitLayout === 'split'
        ? explicitLayout
        : 'auto';
    const typographyLayout: FrameTypographyLayout = explicitLayout
        ?? (typographyStyle === 'hud' ? 'hud' : 'stacked');
    const rawRouteColorMode = design.routeColorMode;
    const routeColorMode: FrameRouteColorMode = isFlatPoster
        ? (rawRouteColorMode === 'theme' || rawRouteColorMode === 'custom' || rawRouteColorMode === 'elevation'
            ? rawRouteColorMode
            : (legacyOverlay ? 'elevation' : 'theme'))
        : 'theme';
    const routeColor = normalizeHexColor(design.routeColor, DEFAULT_ROUTE_CUSTOM_COLOR);
    const rawInk = design.inkMode ?? design.overlay?.inkMode;
    const inkMode: FrameInkMode = rawInk === 'theme' || rawInk === 'auto' || rawInk === 'dark' || rawInk === 'light'
        ? rawInk
        : (typographyStyle === 'hud' ? 'auto' : 'theme');
    const textEffect: FrameTextEffect = isFlatPoster
        ? (design.textEffect === 'none' || design.textEffect === 'shadow' || design.textEffect === 'stroke'
            ? design.textEffect
            : (typographyStyle === 'hud' ? 'stroke' : 'none'))
        : 'none';
    const textEffectStrength = Math.round(clamp(
        design.textEffectStrength ?? (typographyStyle === 'hud' ? 55 : 60),
        0,
        100,
        typographyStyle === 'hud' ? 55 : 60,
    ));
    const rawPalette = design.elevationPalette ?? design.overlay?.elevationPalette;
    const elevationPalette: FrameOverlayElevationPalette = rawPalette && rawPalette in OVERLAY_ELEVATION_PALETTES
        ? rawPalette
        : 'outdoor-classic';
    const preset: FrameOverlayPreset = design.overlay?.preset === 'sky-corner' ? 'sky-corner' : 'scenic-loop';
    const presetBase = OVERLAY_PRESETS[preset];
    const rawMarker = design.markerStyle ?? design.overlay?.markerStyle;
    const markerStyle: FrameOverlayMarkerStyle = isFlatPoster
        ? (rawMarker === 'circle' || rawMarker === 'pin-arrows' || rawMarker === 'none'
            ? rawMarker
            : (legacyOverlay ? presetBase.markerStyle : 'none'))
        : 'none';
    const showEndpoints = isFlatPoster
        ? (design.showEndpoints ?? design.overlay?.showEndpoints ?? legacyOverlay)
        : false;
    const geoLocked = hasGeographicBackground(design);
    const mergedOverlay = resolveOverlayOptions({
        ...design.overlay,
        preset,
        inkMode: inkMode === 'theme' ? undefined : inkMode,
        markerStyle,
        elevationPalette,
        showEndpoints,
        showTitle: design.showTitle ?? design.overlay?.showTitle,
        showElevationLegend: design.showElevationLegend ?? design.overlay?.showElevationLegend,
        weatherText: design.weatherText ?? design.overlay?.weatherText,
        routeBox: design.routeBox ?? design.overlay?.routeBox,
        hudPosition: design.hudPosition ?? design.overlay?.hudPosition,
    }, design.visibleStats);
    const overlay: ResolvedOverlayOptions = {
        ...mergedOverlay,
        inkMode,
        routeColorMode,
        routeColor,
        textEffect,
        textEffectStrength,
        markerStyle,
        elevationPalette,
        showEndpoints,
        showElevationLegend: mergedOverlay.showElevationLegend && routeColorMode === 'elevation',
        routeBox: geoLocked && typographyStyle === 'hud' ? { ...HUD_GEO_LOCKED_ROUTE_BOX } : mergedOverlay.routeBox,
    };
    return {
        typographyStyle,
        typographyLayout,
        editorialLayout,
        routeColorMode,
        routeColor,
        inkMode,
        textEffect,
        textEffectStrength,
        elevationPalette,
        markerStyle,
        showEndpoints,
        geoLocked,
        overlay,
    };
}

export function createOverlayOptions(preset: FrameOverlayPreset = 'scenic-loop'): FrameOverlayOptions {
    const base = OVERLAY_PRESETS[preset];
    return {
        preset: base.preset,
        inkMode: base.inkMode,
        markerStyle: base.markerStyle,
        elevationPalette: base.elevationPalette,
        showEndpoints: base.showEndpoints,
        showTitle: base.showTitle,
        showElevationLegend: base.showElevationLegend,
        weatherText: '',
        visibleStats: [...base.visibleStats],
        routeBox: { ...base.routeBox },
        hudPosition: { ...base.hudPosition },
    };
}

function normalizeVisibleStats(input: readonly FrameStatId[] | undefined, fallback: FrameOverlayStatId[]): FrameOverlayStatId[] {
    if (!Array.isArray(input)) return [...fallback];
    const valid = new Set<string>(OVERLAY_STAT_IDS);
    const result: FrameOverlayStatId[] = [];
    for (const id of input) {
        if (valid.has(id) && !result.includes(id as FrameOverlayStatId)) {
            result.push(id as FrameOverlayStatId);
            if (result.length >= OVERLAY_MAX_STATS) break;
        }
    }
    return result;
}

export function normalizeFrameVisibleStats(input: readonly FrameStatId[] | undefined, fallback: readonly FrameStatId[] = FRAME_DEFAULT_STATS): FrameStatId[] {
    if (!Array.isArray(input)) return [...fallback];
    const valid = new Set<string>(FRAME_STAT_IDS);
    const result: FrameStatId[] = [];
    for (const id of input) {
        if (valid.has(id) && !result.includes(id)) {
            result.push(id);
            if (result.length >= OVERLAY_MAX_STATS) break;
        }
    }
    return result;
}

export function resolveOverlayOptions(overlay?: FrameOverlayOptions, sharedVisibleStats?: readonly FrameStatId[]): ResolvedOverlayOptions {
    const preset: FrameOverlayPreset = overlay?.preset === 'sky-corner' ? 'sky-corner' : 'scenic-loop';
    const base = OVERLAY_PRESETS[preset];
    const inkMode: FrameInkMode = overlay?.inkMode === 'theme' || overlay?.inkMode === 'dark' || overlay?.inkMode === 'light' || overlay?.inkMode === 'auto'
        ? overlay.inkMode : base.inkMode;
    const markerStyle: FrameOverlayMarkerStyle = overlay?.markerStyle === 'circle' || overlay?.markerStyle === 'pin-arrows' || overlay?.markerStyle === 'none'
        ? overlay.markerStyle : base.markerStyle;
    const elevationPalette: FrameOverlayElevationPalette = overlay?.elevationPalette && overlay.elevationPalette in OVERLAY_ELEVATION_PALETTES
        ? overlay.elevationPalette : base.elevationPalette;
    const routeBox: FrameOverlayBox = {
        x: clamp(overlay?.routeBox?.x ?? base.routeBox.x, 0.06, 0.94, base.routeBox.x),
        y: clamp(overlay?.routeBox?.y ?? base.routeBox.y, 0.06, 0.94, base.routeBox.y),
        scale: clamp(overlay?.routeBox?.scale ?? base.routeBox.scale, 0.18, 0.95, base.routeBox.scale),
    };
    const hudPosition: Required<FrameOverlayHudPosition> = {
        x: clamp(overlay?.hudPosition?.x ?? base.hudPosition.x, 0.02, 0.72, base.hudPosition.x),
        y: clamp(overlay?.hudPosition?.y ?? base.hudPosition.y, 0.02, 0.82, base.hudPosition.y),
        scale: clamp(overlay?.hudPosition?.scale ?? base.hudPosition.scale, 0.65, 1.45, base.hudPosition.scale),
    };
    return {
        preset,
        inkMode,
        markerStyle,
        elevationPalette,
        routeColorMode: 'elevation',
        routeColor: DEFAULT_ROUTE_CUSTOM_COLOR,
        textEffect: base.textEffect,
        textEffectStrength: base.textEffectStrength,
        showEndpoints: overlay?.showEndpoints ?? base.showEndpoints,
        showTitle: overlay?.showTitle ?? base.showTitle,
        showElevationLegend: overlay?.showElevationLegend ?? base.showElevationLegend,
        weatherText: (overlay?.weatherText ?? '').trim().slice(0, 32),
        visibleStats: normalizeVisibleStats(sharedVisibleStats ?? overlay?.visibleStats, base.visibleStats),
        routeBox,
        hudPosition,
    };
}

/** Smooth elevation ramp shared by the route polyline and HUD legend bar. */
export function elevationColorAt(normalized: number, paletteId: FrameOverlayElevationPalette = 'outdoor-classic'): string {
    const stops = getOverlayElevationPalette(paletteId).stops;
    const t = Math.min(1, Math.max(0, Number.isFinite(normalized) ? normalized : 0.5));
    for (let index = 1; index < stops.length; index++) {
        const [t0, c0] = stops[index - 1];
        const [t1, c1] = stops[index];
        if (t <= t1 || index === stops.length - 1) {
            const amount = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
            const r = Math.round(c0[0] + (c1[0] - c0[0]) * amount);
            const g = Math.round(c0[1] + (c1[1] - c0[1]) * amount);
            const b = Math.round(c0[2] + (c1[2] - c0[2]) * amount);
            return `rgb(${r},${g},${b})`;
        }
    }
    const [r, g, b] = stops[0][1];
    return `rgb(${r},${g},${b})`;
}

function formatDuration(seconds: number): string {
    const rounded = Math.max(0, Math.round(seconds));
    return `${Math.floor(rounded / 3600)}:${String(Math.floor(rounded / 60) % 60).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}

function formatPace(secondsPerKm: number): string {
    const rounded = Math.max(0, Math.round(secondsPerKm));
    return `${Math.floor(rounded / 60)}'${String(rounded % 60).padStart(2, '0')}"`;
}

export type DifficultyEstimateInput = Pick<FrameTrack, 'distanceKm' | 'ascentM'> & Partial<Pick<FrameTrack, 'segments' | 'measurementSegments' | 'minElevation' | 'maxElevation'>> & {
    descentM?: number | null;
    avgElevationM?: number | null;
};

function resolveElevationMetricsForDifficulty(track: DifficultyEstimateInput): { descentM: number; avgElevationM: number } {
    const segments = track.measurementSegments ?? track.segments;
    let computedDescent: number | null = null;
    let elevationSum = 0;
    let elevationCount = 0;

    if (segments?.length) {
        let totalLoss = 0;
        let elevationPairs = 0;
        let completeElevation = true;
        for (const segment of segments) {
            const metrics = new GpxMetricsComputation(5, 5);
            for (let i = 0; i < segment.length; i += 1) {
                const current = segment[i];
                metrics.addAndFilter({ $: { lat: current.lat, lon: current.lon }, ele: current.elevation });
                if (current.elevation !== null && Number.isFinite(current.elevation)) {
                    elevationSum += current.elevation;
                    elevationCount += 1;
                } else {
                    completeElevation = false;
                }
                if (i > 0) elevationPairs += 1;
            }
            totalLoss += metrics.totalElevationLossSmoothed;
        }
        if (elevationPairs > 0 && completeElevation) computedDescent = totalLoss;
    }

    const fallbackAscent = track.ascentM !== null && Number.isFinite(track.ascentM) && track.ascentM > 0 ? track.ascentM : 0;
    const descentM = track.descentM !== undefined && track.descentM !== null && Number.isFinite(track.descentM) && track.descentM >= 0
        ? track.descentM
        : (computedDescent ?? fallbackAscent);

    let avgElevationM = 0;
    if (track.avgElevationM !== undefined && track.avgElevationM !== null && Number.isFinite(track.avgElevationM)) {
        avgElevationM = track.avgElevationM;
    } else if (elevationCount > 0) {
        avgElevationM = elevationSum / elevationCount;
    } else if (
        track.minElevation !== undefined && track.minElevation !== null && Number.isFinite(track.minElevation)
        && track.maxElevation !== undefined && track.maxElevation !== null && Number.isFinite(track.maxElevation)
    ) {
        avgElevationM = (track.minElevation + track.maxElevation) / 2;
    }

    return { descentM, avgElevationM };
}

/**
 * Trail intensity score formula:
 * - 负重 = 4 + (里程/10)*0.5 + (爬升/1000)*0.5
 * - 海拔强度系数 = 1 + 平均海拔/5500
 * - 路线强度 = (里程/10 + 爬升/1000 + 下降/1000) * (负重/10) * 海拔强度系数
 * Tiers: 休闲强度 (<=1.5), 初级强度 (<=3.0), 中级强度 (<=5.0), 大强度 (<=8.0), 超大强度 (>8.0).
 */
export function estimateOverlayDifficulty(track: DifficultyEstimateInput): OverlayDifficultyEstimate {
    const distanceKm = Number.isFinite(track.distanceKm) && track.distanceKm > 0 ? track.distanceKm : 0;
    const ascentM = track.ascentM !== null && Number.isFinite(track.ascentM) && track.ascentM > 0 ? track.ascentM : 0;
    const { descentM, avgElevationM } = resolveElevationMetricsForDifficulty(track);

    const loadKg = 4 + (distanceKm / 10) * 0.5 + (ascentM / 1000) * 0.5;
    const altitudeFactor = 1 + Math.max(0, avgElevationM) / 5500;
    const rawScore = (distanceKm / 10 + ascentM / 1000 + descentM / 1000) * (loadKg / 10) * altitudeFactor;
    const score = Number((Number.isFinite(rawScore) && rawScore > 0 ? rawScore : 0).toFixed(2));
    const effortKm = distanceKm + ascentM / 100;

    const level: 1 | 2 | 3 | 4 | 5 = score <= 1.5
        ? 1
        : score <= 3.0
            ? 2
            : score <= 5.0
                ? 3
                : score <= 8.0
                    ? 4
                    : 5;

    return {
        level,
        score,
        loadKg: Number(loadKg.toFixed(2)),
        altitudeFactor: Number(altitudeFactor.toFixed(4)),
        descentM: Math.round(descentM),
        avgElevationM: Math.round(avgElevationM),
        effortKm,
        stars: '★'.repeat(level),
    };
}

/** ACSM hiking metabolic equation (65 kg reference adult, 1.18 trail factor) with distance+climb fallback. */
export function estimateOverlayCaloriesKcal(
    track: Pick<FrameTrack, 'distanceKm' | 'ascentM' | 'durationSeconds' | 'elapsedSeconds'>,
    weightKg = 65,
): number | null {
    const distanceKm = Number.isFinite(track.distanceKm) && track.distanceKm > 0 ? track.distanceKm : 0;
    if (distanceKm <= 0) return null;
    const ascentM = track.ascentM !== null && Number.isFinite(track.ascentM) && track.ascentM > 0 ? track.ascentM : 0;
    const terrainFactor = 1.18;
    const durationSeconds = getFrameDisplayDurationSeconds(track);
    if (durationSeconds !== null && durationSeconds > 0) {
        const durationMin = durationSeconds / 60;
        const distanceM = distanceKm * 1000;
        const speedMPerMin = distanceM / durationMin;
        const grade = ascentM / Math.max(1, distanceM);
        const vo2 = 3.5 + 0.1 * speedMPerMin + 1.8 * speedMPerMin * grade;
        const kcal = ((vo2 * weightKg) / 200) * durationMin * terrainFactor;
        return Number.isFinite(kcal) && kcal > 0 ? Math.round(kcal) : null;
    }
    const fallbackKcal = weightKg * (0.9 * distanceKm + 0.0085 * ascentM) * terrainFactor;
    return Number.isFinite(fallbackKcal) && fallbackKcal > 0 ? Math.round(fallbackKcal) : null;
}

/** Grade-adjusted stride length estimate for trail hiking steps. */
export function estimateOverlaySteps(track: Pick<FrameTrack, 'distanceKm' | 'ascentM'>): number | null {
    const distanceM = Number.isFinite(track.distanceKm) && track.distanceKm > 0 ? track.distanceKm * 1000 : 0;
    if (distanceM <= 0) return null;
    const ascentM = track.ascentM !== null && Number.isFinite(track.ascentM) && track.ascentM > 0 ? track.ascentM : 0;
    const grade = ascentM / Math.max(1, distanceM);
    const strideM = Math.max(0.48, 0.7 - 2.2 * grade);
    return Math.round(distanceM / strideM);
}

/** Smoothed peak speed over a >=10 s moving window to avoid single-point GPS spikes. */
export function computeOverlayMaxSpeedKmh(track: FrameTrack): number | null {
    const segments = track.measurementSegments ?? track.segments;
    let bestSpeedKmh = 0;
    let found = false;
    const minWindowSeconds = 10;
    const minWindowMeters = 15;
    const maxPlausibleSpeedKmh = 120;

    for (const segment of segments) {
        if (segment.length < 2) continue;
        const cumulativeM = [0];
        let validTimes = true;
        for (let i = 0; i < segment.length; i++) {
            const time = segment[i].time;
            if (time === null || !Number.isFinite(time)) { validTimes = false; break; }
            if (i > 0) {
                if (time < segment[i - 1].time!) { validTimes = false; break; }
                cumulativeM.push(cumulativeM[i - 1] + frameDistanceMeters(segment[i - 1], segment[i]));
            }
        }
        if (!validTimes) continue;
        let left = 0;
        for (let right = 1; right < segment.length; right++) {
            const dt = (segment[right].time! - segment[left].time!) / 1000;
            if (dt < minWindowSeconds) continue;
            while (left + 1 < right && (segment[right].time! - segment[left + 1].time!) / 1000 >= minWindowSeconds) {
                left += 1;
            }
            const windowSeconds = (segment[right].time! - segment[left].time!) / 1000;
            const windowMeters = cumulativeM[right] - cumulativeM[left];
            if (windowSeconds < minWindowSeconds || windowMeters < minWindowMeters) continue;
            const speedKmh = (windowMeters / 1000) / (windowSeconds / 3600);
            if (Number.isFinite(speedKmh) && speedKmh <= maxPlausibleSpeedKmh) {
                bestSpeedKmh = Math.max(bestSpeedKmh, speedKmh);
                found = true;
            }
        }
    }
    return found && bestSpeedKmh > 0 ? bestSpeedKmh : null;
}

function getStartTimestampMs(track: FrameTrack): number | null {
    let first = Infinity;
    for (const segment of track.measurementSegments ?? track.segments) {
        for (const point of segment) {
            if (point.time !== null && Number.isFinite(point.time) && Number.isFinite(new Date(point.time).getTime())) {
                first = Math.min(first, point.time);
            }
        }
    }
    if (first !== Infinity) return first;
    const start = track.recordingTimes?.start;
    return start !== undefined && Number.isSafeInteger(start) && Number.isFinite(new Date(start).getTime()) ? start : null;
}

function formatOverlayDateLabel(track: FrameTrack, includeTime: boolean): string {
    const startMs = getStartTimestampMs(track);
    if (startMs !== null) {
        try {
            const formatter = new Intl.DateTimeFormat('en', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                ...(includeTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}),
            });
            const parts = formatter.formatToParts(startMs);
            const field = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
            const dateText = `${field('year').padStart(4, '0')}.${field('month')}.${field('day')}`;
            if (includeTime) {
                const hour = field('hour');
                const minute = field('minute');
                if (hour && minute) return `${dateText} ${hour}:${minute}`;
            }
            return dateText;
        } catch {
            // Fall through to calendar date helper.
        }
    }
    const dates = getFrameJourneyDates(track);
    if (!dates) return '';
    return dates.start.replace(/-/g, '.');
}

/** Shared metric catalog used by both classic editorial posters and outdoor photo overlays. */
export function buildFrameStatCatalog(
    track: FrameTrack,
    language: 'zh' | 'en' = 'zh',
    variant: 'editorial' | 'overlay' = 'editorial',
): {
    catalog: Record<FrameStatId, OverlayStatItem>;
    avgSpeedKmh: number | null;
    maxSpeedKmh: number | null;
    estimatedCaloriesKcal: number | null;
    estimatedSteps: number | null;
    difficulty: OverlayDifficultyEstimate;
} {
    const labels = getFrameTypographyLabels(language);
    const durationSeconds = getFrameDisplayDurationSeconds(track);
    const avgSpeedKmh = durationSeconds !== null && durationSeconds > 0 && track.distanceKm > 0
        ? track.distanceKm / (durationSeconds / 3600) : null;
    const paceSeconds = durationSeconds !== null && durationSeconds > 0 && track.distanceKm > 0
        ? Math.round(durationSeconds / track.distanceKm) : null;
    const maxSpeedKmh = computeOverlayMaxSpeedKmh(track);
    const estimatedCaloriesKcal = estimateOverlayCaloriesKcal(track);
    const estimatedSteps = estimateOverlaySteps(track);
    const difficulty = estimateOverlayDifficulty(track);
    const paceText = paceSeconds === null
        ? '—'
        : variant === 'overlay'
            ? formatPace(paceSeconds)
            : `${Math.floor(paceSeconds / 60)}:${String(paceSeconds % 60).padStart(2, '0')}`;
    const ascentText = track.ascentM === null
        ? '—'
        : variant === 'overlay'
            ? `+${Math.round(track.ascentM)}`
            : String(Math.round(track.ascentM));

    const catalog: Record<FrameStatId, OverlayStatItem> = {
        distance: { id: 'distance', value: track.distanceKm.toFixed(2), unit: labels.distanceUnit, label: labels.distance },
        duration: { id: 'duration', value: durationSeconds === null ? '—' : formatDuration(durationSeconds), unit: '', label: labels.duration },
        ascent: { id: 'ascent', value: ascentText, unit: track.ascentM === null ? '' : labels.elevationUnit, label: labels.ascent },
        avgSpeed: { id: 'avgSpeed', value: avgSpeedKmh === null ? '—' : avgSpeedKmh.toFixed(2), unit: avgSpeedKmh === null ? '' : labels.speedUnit, label: labels.avgSpeed },
        pace: { id: 'pace', value: paceText, unit: paceSeconds === null ? '' : labels.paceUnit, label: variant === 'overlay' ? labels.overlayPace : labels.pace },
        calories: { id: 'calories', value: estimatedCaloriesKcal === null ? '—' : estimatedCaloriesKcal.toLocaleString('en-US'), unit: estimatedCaloriesKcal === null ? '' : labels.caloriesUnit, label: labels.calories },
        steps: { id: 'steps', value: estimatedSteps === null ? '—' : estimatedSteps.toLocaleString('en-US'), unit: estimatedSteps === null ? '' : labels.stepsUnit, label: labels.steps },
        maxElevation: { id: 'maxElevation', value: track.maxElevation === null ? '—' : String(Math.round(track.maxElevation)), unit: track.maxElevation === null ? '' : labels.elevationUnit, label: labels.maxElevation },
        minElevation: { id: 'minElevation', value: track.minElevation === null ? '—' : String(Math.round(track.minElevation)), unit: track.minElevation === null ? '' : labels.elevationUnit, label: labels.minElevation },
        maxSpeed: { id: 'maxSpeed', value: maxSpeedKmh === null ? '—' : maxSpeedKmh.toFixed(1), unit: maxSpeedKmh === null ? '' : labels.speedUnit, label: labels.maxSpeed },
    };

    return { catalog, avgSpeedKmh, maxSpeedKmh, estimatedCaloriesKcal, estimatedSteps, difficulty };
}

export function computeOverlayMetrics(
    track: FrameTrack,
    options: ResolvedOverlayOptions,
    language: 'zh' | 'en' = 'zh',
): OverlayMetrics {
    const labels = getFrameTypographyLabels(language);
    const { catalog, avgSpeedKmh, maxSpeedKmh, estimatedCaloriesKcal, estimatedSteps, difficulty } = buildFrameStatCatalog(track, language, 'overlay');
    const stats = options.visibleStats.slice(0, OVERLAY_MAX_STATS).map((id) => catalog[id]);

    return {
        distanceText: track.distanceKm.toFixed(2),
        distanceUnit: labels.distanceUnit,
        dateLabel: formatOverlayDateLabel(track, !options.weatherText),
        weatherText: options.weatherText,
        minElevationM: track.minElevation,
        maxElevationM: track.maxElevation,
        avgSpeedKmh,
        maxSpeedKmh,
        estimatedCaloriesKcal,
        estimatedSteps,
        difficulty,
        stats,
    };
}

/** Sample kilometer milestone coordinates along the track; auto-steps on long journeys. */
export function extractOverlayMilestones(track: FrameTrack): OverlayMilestone[] {
    const segments = track.segments.filter((segment) => segment.length >= 2);
    if (!segments.length || !Number.isFinite(track.distanceKm) || track.distanceKm < 1.15) return [];

    let rawDistanceM = 0;
    for (const segment of segments) {
        for (let i = 1; i < segment.length; i++) {
            rawDistanceM += frameDistanceMeters(segment[i - 1], segment[i]);
        }
    }
    if (rawDistanceM < 100) return [];

    const totalKm = Math.max(track.distanceKm, rawDistanceM / 1000);
    const stepKm = totalKm > 150 ? 10 : totalKm > 60 ? 5 : totalKm > 25 ? 2 : 1;
    const distanceScale = (track.distanceKm * 1000) / rawDistanceM;
    // Skip final milestone if it sits too close to the finish badge.
    const maxMilestoneM = track.distanceKm * 1000 - Math.max(180, stepKm * 1000 * 0.18);
    const milestones: OverlayMilestone[] = [];
    let nextTargetM = stepKm * 1000;
    let travelledM = 0;

    for (const segment of segments) {
        for (let i = 1; i < segment.length; i++) {
            const a: FramePoint = segment[i - 1];
            const b: FramePoint = segment[i];
            const edgeM = frameDistanceMeters(a, b) * distanceScale;
            if (edgeM <= 0) continue;
            while (nextTargetM <= travelledM + edgeM && nextTargetM <= maxMilestoneM) {
                const t = Math.min(1, Math.max(0, (nextTargetM - travelledM) / edgeM));
                const km = Math.round(nextTargetM / 1000);
                const elevation = a.elevation !== null && b.elevation !== null
                    ? a.elevation + (b.elevation - a.elevation) * t
                    : a.elevation ?? b.elevation;
                milestones.push({
                    km,
                    label: String(km),
                    lat: a.lat + (b.lat - a.lat) * t,
                    lon: a.lon + (b.lon - a.lon) * t,
                    elevation,
                });
                nextTargetM += stepKm * 1000;
            }
            travelledM += edgeM;
        }
    }
    return milestones;
}

/** Build a Mercator projection layout placing the route inside the user's overlay box. */
export function getOverlayRouteLayout(
    track: FrameTrack,
    width: number,
    height: number,
    routeBox: FrameOverlayBox,
): FrameLayout {
    const shortEdge = Math.min(width, height);
    const boxSize = Math.max(shortEdge * 0.18, shortEdge * routeBox.scale);
    const cx = routeBox.x * width;
    const cy = routeBox.y * height;
    const mapRect = {
        x: cx - boxSize / 2,
        y: cy - boxSize / 2,
        width: boxSize,
        height: boxSize,
    };
    return projectFrameLayout(track, { width, height, mapRect });
}

/** Normalized 0..1 bounding box around the rendered route for interactive drag handles. */
export function getOverlayRouteDragBounds(
    track: FrameTrack,
    width: number,
    height: number,
    routeBox: FrameOverlayBox,
): OverlayNormalizedRect {
    const layout = getOverlayRouteLayout(track, width, height, routeBox);
    const segments = track.displaySegments ?? track.segments;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const segment of segments) {
        for (const point of segment) {
            const p = layout.project(point);
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
        }
    }
    if (!Number.isFinite(minX)) {
        return { x: Math.max(0, routeBox.x - 0.15), y: Math.max(0, routeBox.y - 0.15), width: 0.3, height: 0.3 };
    }
    const pad = Math.min(width, height) * 0.045;
    const left = Math.max(0, (minX - pad) / width);
    const top = Math.max(0, (minY - pad) / height);
    const right = Math.min(1, (maxX + pad) / width);
    const bottom = Math.min(1, (maxY + pad) / height);
    return {
        x: left,
        y: top,
        width: Math.max(0.12, right - left),
        height: Math.max(0.12, bottom - top),
    };
}

/** Shared geometry for both HUD Canvas rendering and interactive drag bounds. */
export function getOverlayHudLayoutMetrics(
    width: number,
    height: number,
    options: ResolvedOverlayOptions,
    hasTitle: boolean,
    hasElevationLegend: boolean,
    showStats: boolean,
): OverlayHudLayoutMetrics {
    const baseScale = Math.min(width, height) / 210;
    const unit = baseScale * options.hudPosition.scale;
    const blockWidth = Math.min(width * 0.88, 108 * unit);
    const x = Math.min(Math.max(4 * baseScale, options.hudPosition.x * width), Math.max(4 * baseScale, width - blockWidth - 4 * baseScale));
    const y = Math.min(Math.max(4 * baseScale, options.hudPosition.y * height), Math.max(4 * baseScale, height - 30 * unit));

    let cursorY = y;
    const titleY = cursorY + 10.5 * unit;
    if (hasTitle) cursorY += 15 * unit;

    const heroY = cursorY + 20 * unit;
    cursorY += 24.5 * unit;

    const legendY = cursorY + 5.2 * unit;
    if (hasElevationLegend) cursorY += 11.5 * unit;

    const statsTopY = cursorY + 2.5 * unit;
    const statsRowGap = 15.5 * unit;
    const visibleCount = showStats ? options.visibleStats.length : 0;
    const statsRows = visibleCount > 0 ? Math.ceil(visibleCount / 3) : 0;
    if (statsRows > 0) cursorY = statsTopY + statsRowGap * statsRows + 1.5 * unit;

    return {
        x,
        y,
        width: blockWidth,
        height: Math.max(22 * unit, cursorY - y),
        unit,
        titleY,
        heroY,
        legendY,
        statsTopY,
        statsRowGap,
        statsRows,
        hasTitle,
        hasLegend: hasElevationLegend,
        hasStats: statsRows > 0,
    };
}

export function getOverlayHudDragBounds(
    width: number,
    height: number,
    options: ResolvedOverlayOptions,
    hasTitle: boolean,
    hasElevationLegend: boolean,
    showStats: boolean,
): OverlayNormalizedRect {
    const metrics = getOverlayHudLayoutMetrics(width, height, options, hasTitle, hasElevationLegend, showStats);
    const padX = Math.min(width, height) * 0.015;
    const padY = Math.min(width, height) * 0.012;
    const left = Math.max(0, (metrics.x - padX) / width);
    const top = Math.max(0, (metrics.y - padY) / height);
    const right = Math.min(1, (metrics.x + metrics.width + padX) / width);
    const bottom = Math.min(1, (metrics.y + metrics.height + padY) / height);
    return {
        x: left,
        y: top,
        width: Math.max(0.18, right - left),
        height: Math.max(0.1, bottom - top),
    };
}
