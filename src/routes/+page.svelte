<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { MediaQuery } from 'svelte/reactivity';
    import { base } from '$app/paths';
    import { MapPin, SwatchBook, Layers, PanelsTopLeft, Type, Download, ShoppingBag, Medal, LoaderCircle, Link, Info, X, Plus, Crosshair, Trash2, Star, Check, Search, ImageOff, Move, Play, Pause, RotateCcw, Film, Sparkles } from '@lucide/svelte';
    import { get } from 'svelte/store';
    import { _, locale } from 'svelte-i18n';
    import { BitsConfig } from 'bits-ui';
    import { Button } from '$lib/components/ui/button';
    import { Input } from '$lib/components/ui/input';
    import { Label } from '$lib/components/ui/label';
    import { Switch } from '$lib/components/ui/switch';
    import { Slider } from '$lib/components/ui/slider';
    import { Badge } from '$lib/components/ui/badge';
    import { Separator } from '$lib/components/ui/separator';
    import * as Accordion from '$lib/components/ui/accordion';
    import * as ScrollArea from '$lib/components/ui/scroll-area';
    import * as Select from '$lib/components/ui/select';
    import * as ToggleGroup from '$lib/components/ui/toggle-group';
    import * as Tabs from '$lib/components/ui/tabs';
    import * as Sheet from '$lib/components/ui/sheet';
    import * as Dialog from '$lib/components/ui/dialog';
    import FramePreview from '$lib/components/route-frame/frame-preview.svelte';
    import PosterPreview from '$lib/components/route-frame/poster-preview.svelte';
    import CreatorDialogs from '$lib/components/route-frame/creator-dialogs.svelte';
    import SaveImageDialog from '$lib/components/route-frame/save-image-dialog.svelte';
    import SiteSeo from '$lib/components/site-seo.svelte';
    import { createSampleTrack, getFrameDisplayDurationSeconds, getFrameLayout, getPosterLayout } from '$lib/route-frame/track';
    import { readFrameTrackFile } from '$lib/route-frame/track-file';
    import { resolveTrackPhotoRequestUrl } from '$lib/route-frame/track-photos';
    import {
        clearPhotoSelectionState,
        createInitialTrackPhotoSelection,
        DEFAULT_TRACK_PHOTO_PAGE_SIZE,
        getTrackPhotoDisplayLabel,
        getTrackPhotoTooltip,
        loadTrackPhoto,
        resetPhotoSelectionOnTrackChange,
        selectLocalPhotoState,
        selectTrackPhotoState,
        TrackPhotoLoadError,
        type RasterizedPhotoResult,
    } from '$lib/route-frame/photo-loader';
    import { parse2buluTrackLink } from '$lib/route-frame/2bulu-link';
    import { prepareFrameTrack } from '$lib/route-frame/prepare';
    import { simplifyFrameDisplayTrack } from '$lib/route-frame/display';
    import { resolveFrameElevation } from '$lib/route-frame/terrain';
    import { resetFrameTerrainFailures } from '$lib/route-frame/contours';
    import { resetFrameMapFailures } from '$lib/route-frame/map';
    import { DEFAULT_FRAME_MAP_LANDMARK_CATEGORIES, FRAME_MAP_LANDMARK_CATEGORIES, getFrameMapLandmarkDefaultColor } from '$lib/route-frame/map-landmarks';
    import { formatFrameJourneySubtitle, getFrameJourneyAnchor, getFrameJourneyDates, type FrameJourneyLocation } from '$lib/route-frame/journey';
    import { computePhotoCoverRect, createFramePosterImage, downloadFramePoster, renderFramePoster } from '$lib/route-frame/poster';
    import {
        ANIMATION_DURATION_PRESETS,
        DEFAULT_ANIMATION_DURATION_SEC,
        DEFAULT_ANIMATION_HOLD_SEC,
        DEFAULT_ANIMATION_PREVIEW_LONG_EDGE,
        disposeFrameAnimationScene,
        downloadFrameAnimationVideo,
        downloadFrameIosLivePhoto,
        downloadFrameMotionPhoto,
        drawFrameAnimationFrame,
        getAnimationTotalDuration,
        prepareFrameAnimationScene,
        type FrameAnimationScene,
    } from '$lib/route-frame/animation';
    import { getDifficultyStarBadgeMetrics } from '$lib/route-frame/overlay-hud';
    import { downloadFramePosterPsd } from '$lib/route-frame/psd-export';
    import { FRAME_POSTER_PRESETS, FRAME_POSTER_DEFAULT_LONG_EDGE, FRAME_POSTER_MIN_LONG_EDGE, FRAME_POSTER_MAX_LONG_EDGE, getFramePosterDimensions, getFramePosterPixelDimensions } from '$lib/route-frame/canvas';
    import { createOverlayOptions, DEFAULT_ROUTE_CUSTOM_COLOR, estimateOverlayDifficulty, FRAME_DEFAULT_STATS, FRAME_STAT_IDS, getOverlayElevationGradientCss, getOverlayHudDragBounds, getOverlayRouteDragBounds, getOverlayRouteLayout, hasGeographicBackground, normalizeFrameVisibleStats, OVERLAY_ELEVATION_PALETTE_IDS, OVERLAY_MAX_STATS, OVERLAY_PRESETS, OVERLAY_STAT_IDS, resolvePosterAppearance, ROUTE_CUSTOM_COLORS, STUDIO_PRESET_IDS, STUDIO_PRESETS } from '$lib/route-frame/overlay';
    import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
    import { BUILTIN_WAYPOINT_KINDS, buildTrackWaypointCandidates, computeDefaultWaypointOffset, createBuiltinWaypoint, createInitialTrackWaypoints, createWaypointFromTrackWaypoint, createWaypointId, DEFAULT_BUILTIN_WAYPOINT_KINDS, getAllWaypointScreenGeometries, getBuiltinWaypointDefaultName, sampleTrackAtProgress, snapNormalizedPointToTrack, sortWaypointsAlongTrack, WAYPOINT_KIND_COLORS, waypointHasVisibleLabel, type BuiltinWaypointKind, type TrackWaypointCandidate } from '$lib/route-frame/waypoints';
    import { CLASSIC_FRAME_THEMES, REFERENCE_FRAME_THEMES, getFrameTheme } from '$lib/route-frame/themes';
    import { getFrameThemeArtwork, getFrameUiIconMarkup } from '$lib/route-frame/presentation';
    import { localePreferenceCookie } from '$lib/i18n/preference';
    import type { FrameInkMode, FrameOverlayElevationPalette, FrameOverlayMarkerStyle, FrameOverlayOptions, FramePosterRatio, FrameRouteColorMode, FrameStatId, FrameStudioPresetId, FrameTextEffect, FrameTypographyLayout, FrameContourStatus, FrameDesign, FrameFinish, FrameMapLandmarkCategory, FrameMapStyleMode, FrameSatelliteDetails, FrameTerrainFailure, FrameTerrainStatus, FrameTerrainStyle, FrameTheme, FrameTrackPhoto, FrameView, FrameWaypoint } from '$lib/route-frame/types';

    const initialTrack = createSampleTrack();
    let track = $state(initialTrack);
    let trackFileInput = $state<HTMLInputElement | null>(null);
    let photoFileInput = $state<HTMLInputElement | null>(null);
    let openSections = $state(['source', 'presets', 'canvas', 'backdrop', 'route', 'waypoints', 'typography']);
    const isMobile = new MediaQuery('(max-width: 800px)', false);
    type MobileTool = 'source' | 'style' | 'layers' | 'typography' | 'settings';
    let mobileTool = $state<MobileTool>('source');
    let mobileSettingsOpen = $state(false);
    let mobileReturnFocus: HTMLElement | undefined;
    const mobileToolSections: Record<MobileTool, string[]> = {
        source: ['source'],
        style: ['presets', 'route', 'waypoints'],
        layers: ['backdrop'],
        typography: ['typography'],
        settings: ['canvas'],
    };
    const mobileTools = [
        { id: 'source', label: 'route-frame-mobile-source', title: 'route-frame-source', icon: MapPin },
        { id: 'style', label: 'route-frame-mobile-style', title: 'route-frame-section-presets', icon: SwatchBook },
        { id: 'layers', label: 'route-frame-mobile-layers', title: 'route-frame-section-backdrop', icon: Layers },
        { id: 'typography', label: 'route-frame-mobile-typography', title: 'route-frame-section-typography', icon: Type },
        { id: 'settings', label: 'route-frame-mobile-settings', title: 'route-frame-section-canvas', icon: PanelsTopLeft },
    ] as const;
    const mobileSheetTitle = $derived(mobileTools.find((tool) => tool.id === mobileTool)!.title);

    $effect(() => { if (!isMobile.current) mobileSettingsOpen = false; });

    function openMobileTool(tool: MobileTool, button: HTMLElement) {
        mobileTool = tool;
        mobileReturnFocus = button;
        openSections = [...new Set([...openSections, ...mobileToolSections[tool]])];
        mobileSettingsOpen = true;
    }
    let design: FrameDesign = $state({
        title: get(_)('route-frame-sample-title'),
        subtitle: sampleJourneySubtitle(),
        theme: 'midnight', composition: 'classic', finish: 'black', size: 'A4',
        relief: 1, routeWidth: 1.6, showStats: true, showDifficulty: true, difficultyLevel: null, difficultyPosition: null, visibleStats: [...FRAME_DEFAULT_STATS],
        showMap: true, mapStyle: 'vector', mapContrast: 50, mapOpacity: 100, satelliteOpacity: 85,
        showContours: false, contourDensity: 3, showTerrainOverlay: false, terrainStyle: 'hillshade', terrainShading: 3,
        showTerrain3d: false, terrain3dStrength: 3, photoDataUrl: null,
        photoOffsetX: 0, photoOffsetY: 0,
        photoSaturation: 50, photoOpacity: 50, maskOpacity: 100,
    });
    let automaticSubtitle = $state(design.subtitle);
    let subtitleEdited = false;
    let titleEditRevision = 0;
    let subtitleEditRevision = 0;
    let journeyLocations: Partial<Record<'zh' | 'en', FrameJourneyLocation>> = {};
    const journeyLocationCache = new Map<string, FrameJourneyLocation>();
    let locationAbort: AbortController | undefined;
    let locationGeneration = 0;
    type OutputMode = 'poster' | 'frame';
    let outputMode = $state<OutputMode>('poster');
    let showMapLandmarks = $state(false);
    let mapLandmarkCategories = $state<FrameMapLandmarkCategory[]>([...DEFAULT_FRAME_MAP_LANDMARK_CATEGORIES]);
    let mapLandmarkColor = $state<string>();
    let typographyLayout = $state<FrameTypographyLayout>('stacked');
    let typographyLayoutExplicit = $state(false);
    let routeColorMode = $state<FrameRouteColorMode>('theme');
    let routeColor = $state<string>(DEFAULT_ROUTE_CUSTOM_COLOR);
    let inkMode = $state<FrameInkMode>('theme');
    let textEffect = $state<FrameTextEffect>('none');
    let textEffectStrength = $state(60);
    let elevationPalette = $state<FrameOverlayElevationPalette>('outdoor-classic');
    let markerStyle = $state<FrameOverlayMarkerStyle>('none');
    let showEndpoints = $state(false);
    let showWaypoints = $state(true);
    let waypointPickMode = $state(false);
    let trackWaypointPickerOpen = $state(false);
    let trackWaypointSearch = $state('');
    let activePreset = $state<FrameStudioPresetId | null>('midnight-editorial');
    let overlay = $state<FrameOverlayOptions>(createOverlayOptions('scenic-loop'));
    let posterRatio = $state<FramePosterRatio>('2:3');
    const initialLanguage = get(locale) === 'zh' ? 'zh' as const : 'en' as const;
    let waypoints = $state<FrameWaypoint[]>(
        createInitialTrackWaypoints(
            initialTrack,
            getPosterLayout(initialTrack, '2:3', 'classic', true, 'stacked'),
            initialLanguage,
            DEFAULT_BUILTIN_WAYPOINT_KINDS,
        ),
    );
    let posterLongEdge = $state(FRAME_POSTER_DEFAULT_LONG_EDGE);
    const posterResolution = $derived(getFramePosterPixelDimensions(posterRatio, posterLongEdge));
    const minimumResolution = $derived(getFramePosterPixelDimensions(posterRatio, FRAME_POSTER_MIN_LONG_EDGE));
    const maximumResolution = $derived(getFramePosterPixelDimensions(posterRatio, FRAME_POSTER_MAX_LONG_EDGE));
    const effectiveTypographyLayout = $derived.by<FrameTypographyLayout>(() => {
        if (typographyLayout === 'hud') return 'hud';
        if (typographyLayoutExplicit) return typographyLayout;
        const dims = getFramePosterDimensions(posterRatio);
        return dims.width >= dims.height ? 'split' : 'stacked';
    });
    const flatDesign: FrameDesign = $derived(outputMode === 'poster'
        ? {
            ...design,
            visibleStats: design.visibleStats ? [...design.visibleStats] : undefined,
            showMapLandmarks: showMapLandmarks && design.showMap && design.mapStyle !== 'satellite',
            mapLandmarkCategories: [...mapLandmarkCategories],
            mapLandmarkColor,
            posterRatio,
            posterStyle: effectiveTypographyLayout === 'hud' ? 'outdoor-overlay' : 'editorial',
            typographyStyle: effectiveTypographyLayout === 'hud' ? 'hud' : 'editorial',
            typographyLayout: typographyLayoutExplicit || effectiveTypographyLayout === 'hud' ? effectiveTypographyLayout : undefined,
            textEffect,
            textEffectStrength,
            routeColorMode,
            routeColor,
            inkMode,
            elevationPalette,
            markerStyle,
            showEndpoints,
            showWaypoints,
            waypoints: waypoints.map((item) => ({ ...item })),
            showTitle: overlay.showTitle,
            showElevationLegend: overlay.showElevationLegend,
            weatherText: overlay.weatherText,
            routeBox: overlay.routeBox ? { ...overlay.routeBox } : undefined,
            hudPosition: overlay.hudPosition ? { ...overlay.hudPosition } : undefined,
            overlay: {
                ...overlay,
                routeBox: overlay.routeBox ? { ...overlay.routeBox } : undefined,
                hudPosition: overlay.hudPosition ? { ...overlay.hudPosition } : undefined,
            },
        }
        : { ...design, visibleStats: design.visibleStats ? [...design.visibleStats] : undefined, posterStyle: 'editorial', typographyStyle: 'editorial', typographyLayout: undefined, textEffect: 'none', routeColorMode: 'theme', inkMode: 'theme', markerStyle: 'none', showEndpoints: false, showWaypoints: false, waypoints: undefined, overlay: undefined });
    const resolvedAppearance = $derived(resolvePosterAppearance(flatDesign));
    const hudActive = $derived(outputMode === 'poster' && resolvedAppearance.typographyStyle === 'hud');
    const geoLocked = $derived(hasGeographicBackground(design));
    const resolvedOverlay = $derived(resolvedAppearance.overlay);
    const activePosterLayout = $derived.by(() => {
        if (hudActive) {
            const dimensions = getFramePosterDimensions(posterRatio);
            return getOverlayRouteLayout(track, dimensions.width, dimensions.height, resolvedOverlay.routeBox);
        }
        return getPosterLayout(track, posterRatio, design.composition ?? 'classic', design.showStats, resolvedAppearance.editorialLayout);
    });
    const waypointHandles = $derived.by(() => {
        if (outputMode !== 'poster' || !showWaypoints || !waypoints.length) return [];
        const layout = activePosterLayout;
        return getAllWaypointScreenGeometries(waypoints, layout, design.routeWidth).map((geo) => ({
            id: geo.id,
            name: geo.name,
            hasLabel: geo.hasLabel,
            draggableAnchor: geo.draggableAnchor,
            anchorNormX: geo.anchorNormX,
            anchorNormY: geo.anchorNormY,
            labelBounds: geo.labelBounds,
        }));
    });
    const trackHasElevation = $derived(track.minElevation !== null || track.maxElevation !== null);
    const autoDifficulty = $derived(estimateOverlayDifficulty(track));
    const activeDifficultyLevel = $derived<1 | 2 | 3 | 4 | 5>(
        design.difficultyLevel && design.difficultyLevel >= 1 && design.difficultyLevel <= 5
            ? design.difficultyLevel
            : autoDifficulty.level,
    );
    const difficultyLevels = [1, 2, 3, 4, 5] as const;
    const availableStatIds = $derived<readonly FrameStatId[]>(hudActive ? OVERLAY_STAT_IDS : FRAME_STAT_IDS);
    const activeSelectedStats = $derived<readonly FrameStatId[]>(
        hudActive
            ? resolvedOverlay.visibleStats
            : normalizeFrameVisibleStats(design.visibleStats),
    );
    const overlayDragBounds = $derived.by(() => {
        if (!hudActive) return undefined;
        const dimensions = getFramePosterDimensions(posterRatio);
        const hasTitle = resolvedOverlay.showTitle && (design.title.trim() || track.name).length > 0;
        const hasLegend = resolvedOverlay.showElevationLegend && track.minElevation !== null && track.maxElevation !== null;
        return {
            route: getOverlayRouteDragBounds(track, dimensions.width, dimensions.height, resolvedOverlay.routeBox),
            hud: getOverlayHudDragBounds(dimensions.width, dimensions.height, resolvedOverlay, hasTitle, hasLegend, design.showStats),
        };
    });
    let view: FrameView = $state('perspective');
    let preview: FramePreview | undefined = $state();
    let posterPreview: PosterPreview | undefined = $state();
    let sceneReady = $state(false);
    let webglUnavailable = $state(false);
    let fallbackImage = $state('');
    let posterReady = $state(false);
    let posterPreviewError = $state(false);
    let importing = $state(false);
    let trackLink = $state('');
    let sourceMethod = $state('upload');
    let linkFetching = $state(false);
    let linkImporting = $state(false);
    let linkImported = $state(false);
    let linkError = $state('');
    let elevationImporting = $state(false);
    let trackAbort: AbortController | undefined;
    let photoAbort: AbortController | undefined;
    let photoImporting = $state(false);
    let uploadError = $state('');
    let photoError = $state(false);
    let trackPhotoErrorKey = $state('');
    let trackPhotoPickerOpen = $state(false);
    let trackPhotoSearch = $state('');
    let photoPanMode = $state(false);
    let photoDimensions = $state<{ width: number; height: number } | null>(null);
    let photoSelection = $state(createInitialTrackPhotoSelection());
    let loadingTrackPhotoId = $state<string | null>(null);
    let trackThumbStatus = $state<Record<string, 'loaded' | 'error'>>({});
    const trackPhotoDataUrlCache = new Map<string, RasterizedPhotoResult>();
    const trackPhotos = $derived(track.photos ?? []);
    const hasSearchableTrackPhotos = $derived(
        trackPhotos.length > 8 && trackPhotos.some((item) => Boolean(item.title || item.caption)),
    );
    const filteredTrackPhotos = $derived.by(() => {
        const query = trackPhotoSearch.trim().toLowerCase();
        if (!query) return trackPhotos;
        return trackPhotos.filter((item) => {
            const hay = `${item.title ?? ''} ${item.caption ?? ''} #${item.index}`.toLowerCase();
            return hay.includes(query);
        });
    });
    const visibleTrackPhotos = $derived(filteredTrackPhotos.slice(0, photoSelection.visibleCount));
    const activeTrackPhoto = $derived(
        photoSelection.selectedPhotoId
            ? trackPhotos.find((item) => item.id === photoSelection.selectedPhotoId) ?? null
            : null,
    );
    let exportState: 'idle' | 'poster' | 'psd' = $state('idle');
    let animationActive = $state(false);
    let animationPlaying = $state(false);
    let animationPreparing = $state(false);
    let animationDurationSec = $state<number>(DEFAULT_ANIMATION_DURATION_SEC);
    let animationShowPulse = $state(true);
    let animationSyncElevation = $state(true);
    let animationSyncStats = $state(true);
    let animationElapsedSec = $state(0);
    let animationCanvas = $state<HTMLCanvasElement | null>(null);
    let animationExportState = $state<'idle' | 'mp4' | 'motion' | 'ios-live'>('idle');
    let animationExportPercent = $state(0);
    let animationNotice = $state<'mp4-success' | 'webm-success' | 'motion-success' | 'ios-live-success' | 'error' | 'motion-unsupported' | 'ios-live-unsupported' | null>(null);
    let animationScene: FrameAnimationScene | null = null;
    let animationPrepAbort: AbortController | undefined;
    let animationExportAbort: AbortController | undefined;
    let animationPrepGeneration = 0;
    let animationRafId: number | undefined;
    let animationLastFrameMs = 0;
    const animationTotalDuration = $derived(getAnimationTotalDuration({ durationSec: animationDurationSec, holdSec: DEFAULT_ANIMATION_HOLD_SEC }));
    const animationBusy = $derived(animationExportState !== 'idle');
    let purchaseOpen = $state(false);
    let medalOpen = $state(false);
    let aboutOpen = $state(false);
    let exportNotice: 'success' | 'error' | 'psd-success' | 'psd-error' | null = $state(null);
    let saveImage = $state<{ src: string; fileName: string } | null>(null);
    let exportReturnFocus = $state<HTMLElement | undefined>();
    $effect(() => {
        if (exportNotice !== 'success' && exportNotice !== 'psd-success') return;
        const timeout = setTimeout(() => { exportNotice = null; }, 4_000);
        return () => clearTimeout(timeout);
    });
    type MapStatus = 'loading' | 'ready' | 'unavailable' | 'off';
    let mapStatus = $state<MapStatus>('loading');
    let satelliteDetails = $state<FrameSatelliteDetails | undefined>();
    let contourStatus = $state<FrameContourStatus>('off');
    let terrainOverlayStatus = $state<FrameTerrainStatus>('off');
    let terrainStatus = $state<FrameTerrainStatus>('off');
    let contourFailure = $state<FrameTerrainFailure>();
    let terrainOverlayFailure = $state<FrameTerrainFailure>();
    let terrainFailure = $state<FrameTerrainFailure>();
    let contourIntervalM = $state<number | undefined>();
    let mapRevision = $state(0);
    const mapReady = $derived(!design.showMap || (['ready'] as MapStatus[]).includes(mapStatus));
    const contoursReady = $derived(!design.showContours || contourStatus === 'ready' || contourStatus === 'empty');
    const terrainOverlayReady = $derived(!design.showTerrainOverlay || design.terrainShading === 0 || terrainOverlayStatus === 'ready' || terrainOverlayStatus === 'empty');
    const terrainReady = $derived(outputMode !== 'frame' || webglUnavailable || !design.showTerrain3d || terrainStatus === 'ready' || terrainStatus === 'empty');
    const previewReady = $derived(outputMode === 'poster' || webglUnavailable ? posterReady : sceneReady && terrainReady && terrainOverlayReady);
    const previewFailed = $derived((posterPreviewError && (outputMode === 'poster' || webglUnavailable)) || (design.showMap && mapStatus === 'unavailable') || (design.showContours && contourStatus === 'unavailable') || (design.showTerrainOverlay && terrainOverlayStatus === 'unavailable') || (outputMode === 'frame' && !webglUnavailable && terrainStatus === 'unavailable'));
    const previewLoading = $derived(importing || photoImporting || (!previewReady && !previewFailed));
    const previewLoadingLabel = $derived.by(() => {
        if (importing) return linkFetching ? 'route-frame-link-fetching' : elevationImporting ? 'route-frame-importing-elevation' : 'route-frame-importing';
        if (photoImporting) return loadingTrackPhotoId ? 'route-frame-track-photos-loading' : 'route-frame-photo-loading';
        if (outputMode === 'frame' && !webglUnavailable && design.showTerrain3d && terrainStatus === 'loading') return 'route-frame-terrain3d-loading';
        if (design.showMap && mapStatus === 'loading') return design.mapStyle === 'satellite' ? 'route-frame-satellite-loading' : 'route-frame-map-loading';
        if (design.showContours && contourStatus === 'loading') return 'route-frame-contours-loading';
        if (design.showTerrainOverlay && terrainOverlayStatus === 'loading') return 'route-frame-terrain-overlay-loading';
        return 'route-frame-updating';
    });
    const posterExportDisabled = $derived(!posterReady || !mapReady || !contoursReady || !terrainOverlayReady || exportState !== 'idle' || importing || photoImporting);
    let dragActive = $state(false);
    let importGeneration = 0;
    let photoGeneration = 0;
    onDestroy(() => {
        importGeneration++;
        photoGeneration++;
        trackAbort?.abort();
        photoAbort?.abort();
        stopAnimationLoop();
        animationPrepAbort?.abort();
        animationExportAbort?.abort();
        disposeFrameAnimationScene(animationScene);
        animationScene = null;
        cancelJourneyLocation();
    });
    const language = $derived($locale === 'zh' ? 'zh' as const : 'en' as const);
    const displayDuration = $derived(getFrameDisplayDurationSeconds(track));
    const currentTheme = $derived(getFrameTheme(design.theme));
    let themePickerOpen = $state(false);
    const referenceThemeSelected = $derived(REFERENCE_FRAME_THEMES.some((theme) => theme === design.theme));

    function selectTheme(theme: FrameTheme) {
        if (exportState !== 'idle') return;
        design.theme = theme;
        activePreset = null;
        themePickerOpen = false;
    }

    function applyStudioPreset(presetId: FrameStudioPresetId) {
        if (exportState !== 'idle') return;
        const preset = STUDIO_PRESETS[presetId];
        activePreset = presetId;
        typographyLayout = preset.typographyLayout;
        typographyLayoutExplicit = !preset.autoEditorialLayout && preset.typographyLayout !== 'hud';
        design.theme = preset.theme;
        design.showMap = preset.showMap;
        design.mapStyle = preset.mapStyle;
        design.mapOpacity = preset.mapOpacity;
        if (preset.mapStyle === 'satellite') design.satelliteOpacity = preset.mapOpacity;
        design.showTerrainOverlay = preset.showTerrainOverlay;
        design.showContours = preset.showContours;
        routeColorMode = preset.routeColorMode;
        routeColor = preset.routeColor;
        elevationPalette = preset.elevationPalette;
        markerStyle = preset.markerStyle;
        showEndpoints = preset.showEndpoints;
        inkMode = preset.inkMode;
        textEffect = preset.textEffect;
        textEffectStrength = preset.textEffectStrength;
        design.photoSaturation = preset.photoSaturation;
        design.photoOpacity = preset.photoOpacity;
        design.maskOpacity = preset.maskOpacity;
        overlay = {
            ...overlay,
            preset: presetId === 'sky-corner' ? 'sky-corner' : 'scenic-loop',
            showTitle: preset.showTitle,
            showElevationLegend: preset.showElevationLegend,
            routeBox: { ...preset.routeBox },
            hudPosition: { ...preset.hudPosition },
        };
        invalidateBackground();
        invalidateContours();
        invalidateTerrainOverlay();
    }

    function selectTypographyLayout(next: FrameTypographyLayout) {
        if (exportState !== 'idle') return;
        if (next === effectiveTypographyLayout && (next === 'hud' || typographyLayoutExplicit)) return;
        typographyLayout = next;
        typographyLayoutExplicit = next !== 'hud';
        activePreset = null;
        if (next === 'hud' && design.photoDataUrl && inkMode === 'theme') {
            inkMode = 'auto';
        }
        invalidateBackground();
    }

    function setRouteColorMode(mode: FrameRouteColorMode) {
        if (mode === routeColorMode || exportState !== 'idle') return;
        routeColorMode = mode;
        activePreset = null;
    }

    function setCustomRouteColor(color: string) {
        if (exportState !== 'idle') return;
        routeColor = color.toUpperCase();
        routeColorMode = 'custom';
        activePreset = null;
    }

    function setTextEffect(effect: FrameTextEffect) {
        if (effect === textEffect || exportState !== 'idle') return;
        textEffect = effect;
        activePreset = null;
    }

    function changeTextEffectStrength(value: number) {
        if (exportState !== 'idle') return;
        const strength = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 60)));
        if (strength === textEffectStrength) return;
        textEffectStrength = strength;
        activePreset = null;
    }

    function toggleVisibleStat(statId: FrameStatId) {
        if (exportState !== 'idle') return;
        const current = [...(design.visibleStats ?? FRAME_DEFAULT_STATS)];
        if (hudActive) {
            if (statId === 'distance') return;
            const hasDistance = current.includes('distance');
            const subStats = current.filter((id) => id !== 'distance');
            if (subStats.includes(statId)) {
                const nextSub = subStats.filter((id) => id !== statId);
                design.visibleStats = hasDistance ? ['distance', ...nextSub] : nextSub;
            } else if (subStats.length < OVERLAY_MAX_STATS) {
                const nextSub = [...subStats, statId];
                design.visibleStats = hasDistance ? ['distance', ...nextSub] : nextSub;
            }
            return;
        }
        const editorialStats = normalizeFrameVisibleStats(current);
        if (editorialStats.includes(statId)) {
            design.visibleStats = editorialStats.filter((id) => id !== statId);
        } else if (editorialStats.length < OVERLAY_MAX_STATS) {
            design.visibleStats = [...editorialStats, statId];
        }
    }

    function setOverlayMarkerStyle(style: FrameOverlayMarkerStyle) {
        if (exportState !== 'idle') return;
        markerStyle = style;
        activePreset = null;
    }

    function setOverlayInkMode(mode: FrameInkMode) {
        if (exportState !== 'idle') return;
        inkMode = mode;
        activePreset = null;
    }

    function setOverlayElevationPalette(paletteId: FrameOverlayElevationPalette) {
        if (exportState !== 'idle') return;
        elevationPalette = paletteId;
        activePreset = null;
    }

    function moveOverlayHud(deltaX: number, deltaY: number) {
        if (exportState !== 'idle') return;
        const current = resolvedOverlay.hudPosition;
        overlay = {
            ...overlay,
            hudPosition: {
                ...current,
                x: Number(Math.min(0.72, Math.max(0.02, current.x + deltaX)).toFixed(4)),
                y: Number(Math.min(0.82, Math.max(0.02, current.y + deltaY)).toFixed(4)),
            },
        };
    }

    function moveOverlayRoute(deltaX: number, deltaY: number) {
        if (exportState !== 'idle' || geoLocked) return;
        const current = resolvedOverlay.routeBox;
        overlay = {
            ...overlay,
            routeBox: {
                ...current,
                x: Number(Math.min(0.94, Math.max(0.06, current.x + deltaX)).toFixed(4)),
                y: Number(Math.min(0.94, Math.max(0.06, current.y + deltaY)).toFixed(4)),
            },
        };
    }

    function scaleOverlayRoute(nextScale: number) {
        if (exportState !== 'idle' || geoLocked) return;
        const current = resolvedOverlay.routeBox;
        const clamped = Number(Math.min(0.95, Math.max(0.18, nextScale)).toFixed(3));
        if (clamped === current.scale) return;
        overlay = {
            ...overlay,
            routeBox: { ...current, scale: clamped },
        };
    }

    function resetOverlayLayout() {
        if (exportState !== 'idle') return;
        const base = OVERLAY_PRESETS[resolvedOverlay.preset];
        overlay = {
            ...overlay,
            routeBox: { ...base.routeBox },
            hudPosition: { ...base.hudPosition },
        };
        design.difficultyPosition = null;
    }

    const difficultyBadgeMetrics = $derived.by(() => {
        if (outputMode !== 'poster' || !design.showDifficulty) return null;
        return getDifficultyStarBadgeMetrics(track, activePosterLayout, {
            variant: hudActive ? 'overlay' : 'editorial',
            language,
            levelOverride: design.difficultyLevel,
            position: design.difficultyPosition,
        });
    });

    function moveDifficultyBadge(deltaX: number, deltaY: number) {
        if (exportState !== 'idle' || !difficultyBadgeMetrics) return;
        const layout = activePosterLayout;
        const widthRatio = difficultyBadgeMetrics.width / Math.max(1, layout.width);
        const heightRatio = difficultyBadgeMetrics.height / Math.max(1, layout.height);
        const curX = difficultyBadgeMetrics.leftX / Math.max(1, layout.width);
        const curY = difficultyBadgeMetrics.topY / Math.max(1, layout.height);
        const pad = 0.015;
        const nextX = Math.min(Math.max(pad, 1 - pad - widthRatio), Math.max(pad, curX + deltaX));
        const nextY = Math.min(Math.max(pad, 1 - pad - heightRatio), Math.max(pad, curY + deltaY));
        design.difficultyPosition = {
            x: Number(nextX.toFixed(4)),
            y: Number(nextY.toFixed(4)),
        };
    }

    const photoPanMetrics = $derived.by(() => {
        if (!design.photoDataUrl || !photoDimensions) {
            return { capable: false, canPanX: false, canPanY: false, panRatioX: 0, panRatioY: 0 };
        }
        const layout = activePosterLayout;
        const rect = computePhotoCoverRect(
            photoDimensions.width,
            photoDimensions.height,
            layout.width,
            layout.height,
            design.photoOffsetX ?? 0,
            design.photoOffsetY ?? 0,
        );
        const panRatioX = rect.overflowX / Math.max(1, layout.width);
        const panRatioY = rect.overflowY / Math.max(1, layout.height);
        const canPanX = panRatioX > 0.005;
        const canPanY = panRatioY > 0.005;
        return {
            capable: canPanX || canPanY,
            canPanX,
            canPanY,
            panRatioX,
            panRatioY,
        };
    });

    $effect(() => {
        if (!photoPanMetrics.capable || outputMode !== 'poster') photoPanMode = false;
    });

    function panPhotoBackground(nextOffsetX: number, nextOffsetY: number) {
        if (!design.photoDataUrl || exportState !== 'idle') return;
        const clampedX = Number(Math.min(1, Math.max(-1, Number.isFinite(nextOffsetX) ? nextOffsetX : 0)).toFixed(4));
        const clampedY = Number(Math.min(1, Math.max(-1, Number.isFinite(nextOffsetY) ? nextOffsetY : 0)).toFixed(4));
        if (clampedX === (design.photoOffsetX ?? 0) && clampedY === (design.photoOffsetY ?? 0)) return;
        design.photoOffsetX = clampedX;
        design.photoOffsetY = clampedY;
        invalidateBackground();
    }

    function changePhotoOffsetX(percent: number) {
        panPhotoBackground(percent / 100, design.photoOffsetY ?? 0);
    }

    function changePhotoOffsetY(percent: number) {
        panPhotoBackground(design.photoOffsetX ?? 0, percent / 100);
    }

    function resetPhotoOffset() {
        panPhotoBackground(0, 0);
    }

    const trackWaypointCandidates = $derived.by(() => buildTrackWaypointCandidates(track));
    const filteredTrackWaypointCandidates = $derived.by(() => {
        const q = trackWaypointSearch.trim().toLowerCase();
        if (!q) return trackWaypointCandidates;
        return trackWaypointCandidates.filter((item) => item.raw.name.toLowerCase().includes(q));
    });
    const pickedFileWaypointCount = $derived(waypoints.filter((item) => Boolean(item.fileKey)).length);

    function isTrackWaypointSelected(key: string): boolean {
        return waypoints.some((item) => item.fileKey === key);
    }

    function toggleTrackWaypointCandidate(candidate: TrackWaypointCandidate) {
        if (exportState !== 'idle') return;
        if (isTrackWaypointSelected(candidate.key)) {
            waypoints = waypoints.filter((item) => item.fileKey !== candidate.key);
            return;
        }
        const created = createWaypointFromTrackWaypoint(
            track,
            activePosterLayout,
            candidate.raw,
            existingWaypointAnchors(),
            candidate.key,
            candidate.snapped,
        );
        waypoints = sortWaypointsAlongTrack([...waypoints, created]);
        showWaypoints = true;
        waypointPickMode = false;
    }

    function existingWaypointAnchors() {
        const layout = activePosterLayout;
        return getAllWaypointScreenGeometries(waypoints, layout, design.routeWidth).map((geo, index) => ({
            anchorNormX: geo.anchorNormX,
            anchorNormY: geo.anchorNormY,
            labelX: geo.anchorNormX + waypoints[index].labelOffsetX,
            labelY: geo.anchorNormY + waypoints[index].labelOffsetY,
        }));
    }

    function hasBuiltinWaypointKind(kind: BuiltinWaypointKind): boolean {
        return waypoints.some((item) => item.kind === kind);
    }

    function activeBuiltinWaypointKinds(): BuiltinWaypointKind[] {
        return BUILTIN_WAYPOINT_KINDS.filter((kind) => hasBuiltinWaypointKind(kind));
    }

    function toggleBuiltinWaypoint(kind: BuiltinWaypointKind) {
        if (exportState !== 'idle') return;
        if (hasBuiltinWaypointKind(kind)) {
            waypoints = waypoints.filter((item) => item.kind !== kind);
            return;
        }
        const created = createBuiltinWaypoint(track, activePosterLayout, kind, language, existingWaypointAnchors());
        if (!created) return;
        waypoints = sortWaypointsAlongTrack([...waypoints, created]);
        showWaypoints = true;
    }

    function addWaypointAtSmartSpot() {
        if (exportState !== 'idle') return;
        const layout = activePosterLayout;
        const customCount = waypoints.filter((item) => !item.kind || item.kind === 'custom').length;
        const candidates = [0.5, 0.25, 0.75, 0.15, 0.85, 0.35, 0.65, 0.1, 0.9, 0.42, 0.58, 0.2];
        const fallbackProgress = 0.08 + (((customCount + 1) * 0.6180339887) % 1) * 0.84;
        const progress = candidates.find((p) => waypoints.every((item) => Math.abs(item.progress - p) >= 0.07)) ?? fallbackProgress;
        const snapped = sampleTrackAtProgress(track, progress);
        const defaultName = $_('route-frame-waypoints-default-name', { values: { index: customCount + 1 } });
        const projected = layout.project(snapped);
        const anchorNormX = Math.min(0.98, Math.max(0.02, projected.x / Math.max(1, layout.width)));
        const anchorNormY = Math.min(0.98, Math.max(0.02, projected.y / Math.max(1, layout.height)));
        const offset = computeDefaultWaypointOffset(anchorNormX, anchorNormY, existingWaypointAnchors());
        waypoints = sortWaypointsAlongTrack([
            ...waypoints,
            {
                id: createWaypointId(),
                kind: 'custom',
                name: defaultName,
                lat: snapped.lat,
                lon: snapped.lon,
                elevation: snapped.elevation,
                progress: snapped.progress,
                distanceKm: snapped.distanceKm,
                showElevation: true,
                labelOffsetX: offset.labelOffsetX,
                labelOffsetY: offset.labelOffsetY,
                source: 'manual',
            },
        ]);
        showWaypoints = true;
        waypointPickMode = false;
    }

    function addWaypointFromCanvasPick(normX: number, normY: number) {
        if (exportState !== 'idle') {
            waypointPickMode = false;
            return;
        }
        const snapped = snapNormalizedPointToTrack(track, activePosterLayout, normX, normY);
        const anchorNormX = snapped.anchorNormX ?? normX;
        const anchorNormY = snapped.anchorNormY ?? normY;
        const offset = computeDefaultWaypointOffset(anchorNormX, anchorNormY, existingWaypointAnchors());
        const customCount = waypoints.filter((item) => !item.kind || item.kind === 'custom').length;
        const defaultName = $_('route-frame-waypoints-default-name', { values: { index: customCount + 1 } });
        waypoints = sortWaypointsAlongTrack([
            ...waypoints,
            {
                id: createWaypointId(),
                kind: 'custom',
                name: defaultName,
                lat: snapped.lat,
                lon: snapped.lon,
                elevation: snapped.elevation,
                progress: snapped.progress,
                distanceKm: snapped.distanceKm,
                showElevation: true,
                labelOffsetX: offset.labelOffsetX,
                labelOffsetY: offset.labelOffsetY,
                source: 'manual',
            },
        ]);
        showWaypoints = true;
        waypointPickMode = false;
    }

    function snapWaypointAnchorOnCanvas(normX: number, normY: number): { x: number; y: number } {
        const snapped = snapNormalizedPointToTrack(track, activePosterLayout, normX, normY);
        return {
            x: snapped.anchorNormX ?? normX,
            y: snapped.anchorNormY ?? normY,
        };
    }

    function moveWaypointAnchor(id: string, normX: number, normY: number) {
        if (exportState !== 'idle') return;
        const snapped = snapNormalizedPointToTrack(track, activePosterLayout, normX, normY);
        waypoints = sortWaypointsAlongTrack(waypoints.map((item) => item.id === id
            ? {
                ...item,
                lat: snapped.lat,
                lon: snapped.lon,
                elevation: snapped.elevation,
                progress: snapped.progress,
                distanceKm: snapped.distanceKm,
            }
            : item));
    }

    function slideWaypointProgress(id: string, progressPercent: number, commit = false) {
        if (exportState !== 'idle') return;
        const snapped = sampleTrackAtProgress(track, progressPercent / 100);
        const updated = waypoints.map((item) => item.id === id
            ? {
                ...item,
                lat: snapped.lat,
                lon: snapped.lon,
                elevation: snapped.elevation,
                progress: snapped.progress,
                distanceKm: snapped.distanceKm,
            }
            : item);
        waypoints = commit ? sortWaypointsAlongTrack(updated) : updated;
    }

    function moveWaypointLabel(id: string, deltaX: number, deltaY: number) {
        if (exportState !== 'idle') return;
        waypoints = waypoints.map((item) => item.id === id
            ? {
                ...item,
                labelOffsetX: Number(Math.min(0.45, Math.max(-0.45, item.labelOffsetX + deltaX)).toFixed(4)),
                labelOffsetY: Number(Math.min(0.45, Math.max(-0.45, item.labelOffsetY + deltaY)).toFixed(4)),
            }
            : item);
    }

    function updateWaypointName(id: string, name: string) {
        waypoints = waypoints.map((item) => item.id === id ? { ...item, name: name.slice(0, 40) } : item);
    }

    function toggleWaypointElevation(id: string, checked: boolean) {
        waypoints = waypoints.map((item) => item.id === id ? { ...item, showElevation: checked } : item);
    }

    function removeWaypoint(id: string) {
        if (exportState !== 'idle') return;
        waypoints = waypoints.filter((item) => item.id !== id);
    }

    const overlayMarkerOptions: FrameOverlayMarkerStyle[] = ['none', 'circle', 'pin-arrows'];
    const overlayInkOptions: FrameInkMode[] = ['theme', 'auto', 'dark', 'light'];
    const routeColorOptions: FrameRouteColorMode[] = ['theme', 'custom', 'elevation'];
    const typographyLayoutOptions: FrameTypographyLayout[] = ['stacked', 'split', 'hud'];
    const textEffectOptions: FrameTextEffect[] = ['none', 'shadow', 'stroke'];
    const finishes: FrameFinish[] = ['black', 'oak', 'white'];
    const mapStyles = ['vector', 'satellite'] as const;
    const terrainStyles = ['hillshade', 'layered'] as const;
    const satelliteEnabled = true;
    const views: FrameView[] = ['front', 'perspective', 'side'];

    function resetCanvasView() {
        if (outputMode === 'frame' && !webglUnavailable) preview?.resetView();
        else posterPreview?.resetView();
    }
    const errorKeys: Record<string, string> = {
        FRAME_INVALID_XML: 'error-xml', FRAME_INVALID_COORDINATE: 'error-coordinate',
        FRAME_NO_POINTS: 'error-points', FRAME_POINT_LIMIT: 'error-limit',
        FRAME_UNSUPPORTED_FORMAT: 'error-format', FRAME_FILE_LIMIT: 'error-size',
        FRAME_INVALID_ARCHIVE: 'error-archive', FRAME_KML_NOT_FOUND: 'error-archive',
    };

    $effect(() => {
        if (outputMode !== 'poster' && !webglUnavailable) return;
        const currentTrack = track;
        const currentDesign = { ...flatDesign };
        const currentLanguage = language;
        const currentPreviewLongEdge = outputMode === 'poster' ? posterLongEdge : FRAME_POSTER_DEFAULT_LONG_EDGE;
        // The same flat renderer is used by the default mode and the WebGL fallback.
        void mapRevision;
        const controller = new AbortController();
        untrack(() => {
            posterReady = false;
            posterPreviewError = false;
            if (exportNotice === 'error' || exportNotice === 'psd-error') exportNotice = null;
            mapStatus = currentDesign.showMap ? 'loading' : 'off';
            satelliteDetails = undefined;
            contourStatus = currentDesign.showContours ? 'loading' : 'off';
            terrainOverlayStatus = currentDesign.showTerrainOverlay ? 'loading' : 'off';
            contourFailure = undefined;
            terrainOverlayFailure = undefined;
            contourIntervalM = undefined;
            const frameLayout = getFrameLayout(currentTrack, currentDesign.size, currentDesign.composition ?? 'classic');
            void renderFramePoster(currentTrack, currentDesign, {
                outputLongEdge: currentDesign.posterRatio ? currentPreviewLongEdge : undefined,
                pixelRatio: currentPreviewLongEdge / Math.max(frameLayout.width, frameLayout.height),
                language: currentLanguage, signal: controller.signal,
                onMapStatus: (status) => { if (!controller.signal.aborted) mapStatus = status; },
                onSatelliteDetails: (details) => { if (!controller.signal.aborted) satelliteDetails = details; },
                onTerrainOverlayStatus: (status) => { if (!controller.signal.aborted) terrainOverlayStatus = status; },
                onTerrainOverlayFailure: (failure) => { if (!controller.signal.aborted) terrainOverlayFailure = failure; },
                onContourFailure: (failure) => { if (!controller.signal.aborted) contourFailure = failure; },
                onContourStatus: (status, intervalM) => {
                    if (!controller.signal.aborted) { contourStatus = status; contourIntervalM = intervalM; }
                },
            }).then((canvas) => {
                if (!controller.signal.aborted) {
                    fallbackImage = canvas.toDataURL('image/png');
                    posterReady = true;
                }
            }).catch(() => {
                if (!controller.signal.aborted) posterPreviewError = true;
            });
        });
        return () => controller.abort();
    });

    function selectOutputMode(next: OutputMode) {
        if (next === outputMode || exportState !== 'idle') return;
        outputMode = next;
        sceneReady = false;
        posterReady = false;
        exportNotice = null;
        mapStatus = 'loading';
        contourStatus = design.showContours ? 'loading' : 'off';
        terrainOverlayStatus = design.showTerrainOverlay ? 'loading' : 'off';
        contourIntervalM = undefined;
        terrainStatus = next === 'frame' && design.showTerrain3d ? 'loading' : 'off';
    }

    function retryPreview() {
        resetFrameTerrainFailures();
        resetFrameMapFailures();
        sceneReady = false;
        posterReady = false;
        posterPreviewError = false;
        exportNotice = null;
        mapStatus = 'loading';
        contourStatus = design.showContours ? 'loading' : 'off';
        terrainOverlayStatus = design.showTerrainOverlay ? 'loading' : 'off';
        contourIntervalM = undefined;
        terrainStatus = outputMode === 'frame' && design.showTerrain3d ? 'loading' : 'off';
        mapRevision++;
    }

    function retryFailedPreview() {
        if (previewFailed && !importing && !photoImporting && exportState === 'idle') retryPreview();
    }

    function invalidateBackground() {
        sceneReady = false;
        posterReady = false;
        exportNotice = null;
        mapStatus = design.showMap ? 'loading' : 'off';
    }

    function changePosterRatio(value: string) {
        if (exportState !== 'idle' || value === posterRatio || !FRAME_POSTER_PRESETS.some((preset) => preset.ratio === value)) return;
        posterRatio = value as FramePosterRatio;
        invalidateBackground();
    }

    function changePosterResolution(input: HTMLInputElement, edge: 'width' | 'height') {
        if (exportState !== 'idle') return;
        const value = input.valueAsNumber;
        if (!Number.isFinite(value) || value <= 0) {
            input.value = String(posterResolution[edge]);
            return;
        }
        const dimensions = getFramePosterPixelDimensions(posterRatio, value, edge);
        posterLongEdge = Math.max(dimensions.width, dimensions.height);
        input.value = String(dimensions[edge]);
        exportNotice = null;
    }

    function changeMap(enabled: boolean) {
        design.showMap = enabled;
        activePreset = null;
        if (enabled && design.photoDataUrl && (design.photoOpacity ?? 50) >= 95) {
            design.photoOpacity = 55;
        }
        invalidateBackground();
    }

    function changeMapStyle(style: FrameMapStyleMode) {
        if (style === (design.mapStyle ?? 'vector') || exportState !== 'idle') return;
        design.mapStyle = style;
        design.mapOpacity = style === 'satellite' ? (design.satelliteOpacity ?? 85) : 100;
        activePreset = null;
        invalidateBackground();
    }

    function changeMapOpacity(value: number) {
        if (exportState !== 'idle') return;
        const fallback = design.mapStyle === 'satellite' ? 85 : 100;
        const opacity = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : fallback)));
        if (opacity === (design.mapOpacity ?? fallback)) return;
        design.mapOpacity = opacity;
        if (design.mapStyle === 'satellite') design.satelliteOpacity = opacity;
        activePreset = null;
        invalidateBackground();
    }

    function changeMapContrast(value: number) {
        if (exportState !== 'idle') return;
        const contrast = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 50)));
        if (contrast === (design.mapContrast ?? 50)) return;
        design.mapContrast = contrast;
        invalidateBackground();
    }

    function changeMapLandmarks(enabled: boolean) {
        if (exportState !== 'idle' || enabled === showMapLandmarks) return;
        showMapLandmarks = enabled;
        invalidateBackground();
    }

    function toggleMapLandmarkCategory(category: FrameMapLandmarkCategory) {
        if (exportState !== 'idle') return;
        mapLandmarkCategories = mapLandmarkCategories.includes(category)
            ? mapLandmarkCategories.filter((item) => item !== category)
            : [...mapLandmarkCategories, category];
        invalidateBackground();
    }

    function changeMapLandmarkColor(color: string | undefined) {
        if (exportState !== 'idle' || color === mapLandmarkColor) return;
        mapLandmarkColor = color;
        invalidateBackground();
    }

    function changePhotoSaturation(value: number) {
        if (!design.photoDataUrl || exportState !== 'idle') return;
        const saturation = Math.min(120, Math.max(0, Math.round(Number.isFinite(value) ? value : 50)));
        if (saturation === (design.photoSaturation ?? 50)) return;
        design.photoSaturation = saturation;
        invalidateBackground();
    }

    function changePhotoOpacity(value: number) {
        if (!design.photoDataUrl || exportState !== 'idle') return;
        const opacity = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 50)));
        if (opacity === (design.photoOpacity ?? 50)) return;
        design.photoOpacity = opacity;
        invalidateBackground();
    }

    function changeMaskOpacity(value: number) {
        if (exportState !== 'idle') return;
        const opacity = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 100)));
        if (opacity === (design.maskOpacity ?? 100)) return;
        design.maskOpacity = opacity;
        invalidateBackground();
    }

    function changeTerrain3d(enabled: boolean) {
        design.showTerrain3d = enabled;
        invalidateTerrain3d();
    }

    function changeTerrain3dStrength(value: number) {
        const strength = Math.min(5, Math.max(1, Math.round(Number.isFinite(value) ? value : 3)));
        if (strength === (design.terrain3dStrength ?? 3)) return;
        design.terrain3dStrength = strength;
        invalidateTerrain3d();
    }

    function invalidateTerrain3d() {
        sceneReady = false;
        exportNotice = null;
        terrainStatus = design.showTerrain3d ? 'loading' : 'off';
    }

    function changeContours(enabled: boolean) {
        design.showContours = enabled;
        invalidateContours();
    }

    function changeContourDensity(value: number) {
        const density = Math.min(5, Math.max(1, Math.round(value)));
        if (density === design.contourDensity) return;
        design.contourDensity = density;
        invalidateContours();
        if (design.showTerrainOverlay && design.terrainStyle === 'layered') invalidateTerrainOverlay();
    }

    function changeTerrainStyle(style: FrameTerrainStyle) {
        if (exportState !== 'idle' || style === (design.terrainStyle ?? 'hillshade')) return;
        design.terrainStyle = style;
        invalidateTerrainOverlay();
    }

    function changeTerrainShading(value: number) {
        const strength = Math.min(5, Math.max(0, Math.round(Number.isFinite(value) ? value : 3)));
        if (strength === (design.terrainShading ?? 3)) return;
        design.terrainShading = strength;
        invalidateTerrainOverlay();
    }

    function changeTerrainOverlay(enabled: boolean) {
        design.showTerrainOverlay = enabled;
        invalidateTerrainOverlay();
    }

    function invalidateTerrainOverlay() {
        sceneReady = false;
        posterReady = false;
        exportNotice = null;
        terrainOverlayStatus = design.showTerrainOverlay ? 'loading' : 'off';
    }

    function invalidateContours() {
        sceneReady = false;
        posterReady = false;
        exportNotice = null;
        contourStatus = design.showContours ? 'loading' : 'off';
        contourIntervalM = undefined;
    }

    function useSample() {
        importGeneration++;
        trackAbort?.abort();
        cancelJourneyLocation();
        elevationImporting = false;
        importing = false;
        linkFetching = false;
        linkImporting = false;
        linkImported = false;
        linkError = '';
        const activeKinds = activeBuiltinWaypointKinds();
        track = createSampleTrack();
        resetTrackPhotoState();
        design.difficultyLevel = null;
        const sampleLayout = hudActive
            ? (() => {
                const dims = getFramePosterDimensions(posterRatio);
                return getOverlayRouteLayout(track, dims.width, dims.height, resolvedOverlay.routeBox);
            })()
            : getPosterLayout(track, posterRatio, design.composition ?? 'classic', design.showStats, resolvedAppearance.editorialLayout);
        waypoints = createInitialTrackWaypoints(track, sampleLayout, language, activeKinds);
        waypointPickMode = false;
        trackWaypointPickerOpen = false;
        trackWaypointSearch = '';
        journeyLocations = {};
        design.title = $_('route-frame-sample-title');
        automaticSubtitle = sampleJourneySubtitle();
        subtitleEdited = false;
        design.subtitle = automaticSubtitle;
        uploadError = '';
        exportNotice = null;
    }

    function cancelTrackImport() {
        importGeneration++;
        trackAbort?.abort();
        importing = false;
        elevationImporting = false;
        linkFetching = false;
        linkImporting = false;
        linkImported = false;
        linkError = '';
    }

    function importTrackLink(event: SubmitEvent) {
        event.preventDefault();
        if (importing || exportState !== 'idle') return;
        const url = parse2buluTrackLink(trackLink);
        if (!url) {
            linkImported = false;
            linkError = 'route-frame-link-error-invalid_url';
            return;
        }
        void importTrack(url);
    }

    async function importTrack(source?: File | string) {
        if (!source || exportState !== 'idle') return;
        const fromLink = typeof source === 'string';
        const generation = ++importGeneration;
        const initialTitleRevision = titleEditRevision;
        const initialSubtitleRevision = subtitleEditRevision;
        trackAbort?.abort();
        cancelJourneyLocation();
        elevationImporting = false;
        importing = false;
        uploadError = '';
        linkError = '';
        linkImported = false;
        linkFetching = fromLink;
        linkImporting = fromLink;
        importing = true;
        const controller = new AbortController();
        trackAbort = controller;
        const timeout = fromLink ? setTimeout(() => controller.abort(new Error('timeout')), 100_000) : undefined;
        try {
            let file: File;
            if (fromLink) {
                const response = await fetch(`${base}/tools/route-frame/import/2bulu`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url: source }),
                    signal: controller.signal,
                });
                const result = await response.json();
                if (!response.ok) throw new Error(typeof result.code === 'string' ? result.code : 'upstream_error');
                if (typeof result.gpx !== 'string' || typeof result.fileName !== 'string') throw new Error('upstream_error');
                file = new File([result.gpx], result.fileName, { type: 'application/gpx+xml' });
                if (generation !== importGeneration) return;
                linkFetching = false;
            } else {
                file = source;
            }
            const recorded = await readFrameTrackFile(file, controller.signal);
            if (generation !== importGeneration) return;
            elevationImporting = true;
            // Resolve only missing recorded elevations before creating the visual path.
            // Position smoothing must never become the source of activity statistics.
            const measured = await resolveFrameElevation(recorded, { signal: controller.signal });
            const next = simplifyFrameDisplayTrack(prepareFrameTrack(measured));
            if (generation !== importGeneration) return;
            const activeKinds = activeBuiltinWaypointKinds();
            track = next;
            resetTrackPhotoState();
            design.difficultyLevel = null;
            const nextLayout = hudActive
                ? (() => {
                    const dims = getFramePosterDimensions(posterRatio);
                    return getOverlayRouteLayout(next, dims.width, dims.height, resolvedOverlay.routeBox);
                })()
                : getPosterLayout(next, posterRatio, design.composition ?? 'classic', design.showStats, resolvedAppearance.editorialLayout);
            waypoints = createInitialTrackWaypoints(next, nextLayout, language, activeKinds);
            waypointPickMode = false;
            trackWaypointPickerOpen = false;
            trackWaypointSearch = '';
            if (waypoints.length > 0) showWaypoints = true;
            if (titleEditRevision === initialTitleRevision) design.title = next.name;
            journeyLocations = {};
            automaticSubtitle = buildJourneySubtitle();
            if (subtitleEditRevision === initialSubtitleRevision) {
                subtitleEdited = false;
                design.subtitle = automaticSubtitle;
            }
            void resolveJourneyLocation();
            exportNotice = null;
            linkImported = fromLink;
        } catch (error) {
            if (generation === importGeneration) {
                const code = controller.signal.aborted ? 'timeout' : error instanceof Error ? error.message : '';
                if (fromLink) {
                    const known = ['invalid_url', 'challenge_required', 'authentication_required', 'not_found', 'missing_dependency', 'timeout', 'busy', 'too_large'];
                    linkError = errorKeys[code] ? `route-frame-${errorKeys[code]}` : `route-frame-link-error-${known.includes(code) ? code : 'upstream_error'}`;
                } else uploadError = errorKeys[code] ?? 'error-generic';
            }
        } finally {
            if (timeout !== undefined) clearTimeout(timeout);
            if (generation === importGeneration) { importing = false; elevationImporting = false; linkFetching = false; linkImporting = false; }
        }
    }

    function pickTrack(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        void importTrack(input.files?.[0]);
        input.value = '';
    }

    function dropTrack(event: DragEvent) {
        event.preventDefault();
        dragActive = false;
        void importTrack(event.dataTransfer?.files[0]);
    }

    function resetTrackPhotoState() {
        photoGeneration++;
        photoAbort?.abort();
        photoAbort = undefined;
        photoImporting = false;
        loadingTrackPhotoId = null;
        trackPhotoErrorKey = '';
        trackPhotoPickerOpen = false;
        trackPhotoSearch = '';
        trackThumbStatus = {};
        trackPhotoDataUrlCache.clear();
        const { nextState, shouldClearPhotoDataUrl } = resetPhotoSelectionOnTrackChange(photoSelection);
        photoSelection = nextState;
        if (shouldClearPhotoDataUrl) {
            design.photoDataUrl = null;
            design.photoOffsetX = 0;
            design.photoOffsetY = 0;
            photoDimensions = null;
            photoPanMode = false;
            invalidateBackground();
        }
    }

    function markTrackThumbStatus(photoId: string, status: 'loaded' | 'error') {
        if (trackThumbStatus[photoId] === status) return;
        trackThumbStatus = { ...trackThumbStatus, [photoId]: status };
    }

    function showMoreTrackPhotos() {
        if (photoSelection.visibleCount >= filteredTrackPhotos.length) {
            photoSelection = { ...photoSelection, visibleCount: DEFAULT_TRACK_PHOTO_PAGE_SIZE };
        } else {
            photoSelection = { ...photoSelection, visibleCount: Math.min(filteredTrackPhotos.length, photoSelection.visibleCount + DEFAULT_TRACK_PHOTO_PAGE_SIZE) };
        }
    }

    async function selectTrackPhoto(photo: FrameTrackPhoto) {
        if (exportState !== 'idle') return;
        if (photoSelection.selectedPhotoId === photo.id && design.photoDataUrl && loadingTrackPhotoId !== photo.id) {
            removePhoto();
            trackPhotoPickerOpen = false;
            return;
        }
        const generation = ++photoGeneration;
        photoAbort?.abort();
        photoAbort = undefined;
        photoError = false;
        trackPhotoErrorKey = '';

        const cached = trackPhotoDataUrlCache.get(photo.id);
        if (cached) {
            loadingTrackPhotoId = null;
            photoImporting = false;
            design.photoDataUrl = cached.dataUrl;
            design.photoOffsetX = 0;
            design.photoOffsetY = 0;
            photoDimensions = { width: cached.width, height: cached.height };
            photoSelection = selectTrackPhotoState(photoSelection, photo.id);
            if (design.showMap && (design.photoOpacity ?? 50) >= 95) {
                design.photoOpacity = 50;
            }
            invalidateBackground();
            trackPhotoPickerOpen = false;
            return;
        }

        loadingTrackPhotoId = photo.id;
        photoImporting = true;
        const controller = new AbortController();
        photoAbort = controller;
        try {
            const loaded = await loadTrackPhoto(photo, { basePath: base, signal: controller.signal });
            if (generation !== photoGeneration) return;
            if (trackPhotoDataUrlCache.size >= 10) {
                const oldestKey = trackPhotoDataUrlCache.keys().next().value;
                if (oldestKey !== undefined) trackPhotoDataUrlCache.delete(oldestKey);
            }
            trackPhotoDataUrlCache.set(photo.id, loaded);
            markTrackThumbStatus(photo.id, 'loaded');
            design.photoDataUrl = loaded.dataUrl;
            design.photoOffsetX = 0;
            design.photoOffsetY = 0;
            photoDimensions = { width: loaded.width, height: loaded.height };
            photoSelection = selectTrackPhotoState(photoSelection, photo.id);
            if (design.showMap && (design.photoOpacity ?? 50) >= 95) {
                design.photoOpacity = 50;
            }
            invalidateBackground();
            trackPhotoPickerOpen = false;
        } catch (error) {
            if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
            if (generation === photoGeneration) {
                if (error instanceof TrackPhotoLoadError) {
                    trackPhotoErrorKey = `route-frame-track-photo-error-${error.code}`;
                    if (error.code === 'invalid_image' || error.code === 'network') {
                        markTrackThumbStatus(photo.id, 'error');
                    }
                } else {
                    trackPhotoErrorKey = 'route-frame-track-photo-error-network';
                }
            }
        } finally {
            if (generation === photoGeneration) {
                photoImporting = false;
                loadingTrackPhotoId = null;
                photoAbort = undefined;
            }
        }
    }

    async function pickPhoto(event: Event) {
        if (exportState !== 'idle') return;
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        const generation = ++photoGeneration;
        photoAbort?.abort();
        photoAbort = undefined;
        loadingTrackPhotoId = null;
        photoImporting = false;
        photoError = false;
        trackPhotoErrorKey = '';
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 15 * 1024 * 1024) {
            photoError = true;
            return;
        }
        photoImporting = true;
        let bitmap: ImageBitmap | undefined;
        try {
            bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
            const ratio = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
            canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('photo-context');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            if (generation === photoGeneration) {
                design.photoDataUrl = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92);
                design.photoOffsetX = 0;
                design.photoOffsetY = 0;
                photoDimensions = { width: canvas.width, height: canvas.height };
                photoSelection = selectLocalPhotoState(photoSelection);
                if (design.showMap && (design.photoOpacity ?? 50) >= 95) {
                    design.photoOpacity = 50;
                }
                invalidateBackground();
            }
        } catch {
            if (generation === photoGeneration) photoError = true;
        } finally {
            bitmap?.close();
            if (generation === photoGeneration) photoImporting = false;
        }
    }

    function removePhoto() {
        if (exportState !== 'idle') return;
        photoGeneration++;
        photoAbort?.abort();
        photoAbort = undefined;
        loadingTrackPhotoId = null;
        photoImporting = false;
        photoError = false;
        trackPhotoErrorKey = '';
        photoSelection = clearPhotoSelectionState(photoSelection);
        design.photoDataUrl = null;
        design.photoOffsetX = 0;
        design.photoOffsetY = 0;
        photoDimensions = null;
        photoPanMode = false;
        invalidateBackground();
    }

    async function exportImage(event: MouseEvent) {
        if (outputMode !== 'poster' || exportState !== 'idle' || !posterReady || !mapReady || !contoursReady || !terrainOverlayReady || importing || photoImporting) return;
        exportReturnFocus = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
        exportState = 'poster';
        exportNotice = null;
        saveImage = null;
        try {
            await document.fonts.ready;
            if (/MicroMessenger/i.test(navigator.userAgent)) {
                const image = await createFramePosterImage(track, { ...flatDesign }, language, posterLongEdge);
                const src = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('FRAME_EXPORT_FAILED'));
                    reader.onerror = () => reject(new Error('FRAME_EXPORT_FAILED'));
                    reader.onabort = () => reject(new Error('FRAME_EXPORT_FAILED'));
                    reader.readAsDataURL(image.blob);
                });
                saveImage = { src, fileName: image.fileName };
            } else {
                await downloadFramePoster(track, { ...flatDesign }, language, posterLongEdge);
                exportNotice = 'success';
            }
        } catch {
            exportNotice = 'error';
        } finally {
            exportState = 'idle';
        }
    }

    function stopAnimationLoop() {
        if (animationRafId !== undefined) {
            cancelAnimationFrame(animationRafId);
            animationRafId = undefined;
        }
    }

    function paintAnimationCanvas(elapsed = animationElapsedSec) {
        if (!animationCanvas || !animationScene) return;
        if (animationCanvas.width !== animationScene.width || animationCanvas.height !== animationScene.height) {
            animationCanvas.width = animationScene.width;
            animationCanvas.height = animationScene.height;
        }
        const ctx = animationCanvas.getContext('2d');
        if (!ctx) return;
        drawFrameAnimationFrame(ctx, animationScene, elapsed, {
            durationSec: animationDurationSec,
            holdSec: DEFAULT_ANIMATION_HOLD_SEC,
            showHeadPulse: animationShowPulse,
            syncElevation: animationSyncElevation,
            syncStats: animationSyncStats,
        });
    }

    function startAnimationLoop() {
        stopAnimationLoop();
        if (!animationActive || !animationPlaying || !animationScene) return;
        animationLastFrameMs = performance.now();
        const tick = (now: number) => {
            if (!animationActive || !animationPlaying || !animationScene) {
                animationRafId = undefined;
                return;
            }
            const dt = Math.min(0.08, Math.max(0, (now - animationLastFrameMs) / 1000));
            animationLastFrameMs = now;
            const total = getAnimationTotalDuration({ durationSec: animationDurationSec, holdSec: DEFAULT_ANIMATION_HOLD_SEC });
            const next = animationElapsedSec + dt;
            animationElapsedSec = next >= total ? next % total : next;
            paintAnimationCanvas(animationElapsedSec);
            animationRafId = requestAnimationFrame(tick);
        };
        animationRafId = requestAnimationFrame(tick);
    }

    function openAnimationPreview() {
        if (outputMode !== 'poster' || importing || photoImporting || !posterReady) return;
        waypointPickMode = false;
        photoPanMode = false;
        animationNotice = null;
        animationElapsedSec = 0;
        animationPlaying = true;
        animationActive = true;
    }

    function closeAnimationPreview() {
        stopAnimationLoop();
        animationPrepGeneration++;
        animationPrepAbort?.abort();
        animationPrepAbort = undefined;
        animationExportAbort?.abort();
        animationExportAbort = undefined;
        animationExportState = 'idle';
        animationExportPercent = 0;
        animationPlaying = false;
        animationPreparing = false;
        animationActive = false;
        animationNotice = null;
        disposeFrameAnimationScene(animationScene);
        animationScene = null;
    }

    function toggleAnimationPlayPause() {
        if (!animationActive || animationPreparing) return;
        animationPlaying = !animationPlaying;
        if (animationPlaying) startAnimationLoop();
        else stopAnimationLoop();
    }

    function replayAnimation() {
        if (!animationActive || animationPreparing) return;
        animationElapsedSec = 0;
        animationPlaying = true;
        paintAnimationCanvas(0);
        startAnimationLoop();
    }

    function scrubAnimation(nextSeconds: number) {
        if (!animationActive) return;
        const total = animationTotalDuration;
        animationPlaying = false;
        stopAnimationLoop();
        animationElapsedSec = Math.min(total, Math.max(0, nextSeconds));
        paintAnimationCanvas(animationElapsedSec);
    }

    function setAnimationDuration(sec: number) {
        animationDurationSec = sec;
        animationElapsedSec = 0;
        if (animationScene) {
            paintAnimationCanvas(0);
            if (animationPlaying) startAnimationLoop();
        }
    }

    function cancelAnimationExport() {
        animationExportAbort?.abort();
    }

    async function exportAnimation(kind: 'mp4' | 'motion' | 'ios-live') {
        if (outputMode !== 'poster' || animationExportState !== 'idle' || exportState !== 'idle' || !posterReady || !mapReady || !contoursReady || !terrainOverlayReady) return;
        const wasPlaying = animationPlaying;
        animationPlaying = false;
        stopAnimationLoop();
        animationExportState = kind;
        animationExportPercent = 0;
        animationNotice = null;
        const controller = new AbortController();
        animationExportAbort = controller;
        try {
            await document.fonts.ready;
            const config = {
                durationSec: animationDurationSec,
                holdSec: DEFAULT_ANIMATION_HOLD_SEC,
                showHeadPulse: animationShowPulse,
                syncElevation: animationSyncElevation,
                syncStats: animationSyncStats,
            };
            if (kind === 'mp4') {
                const res = await downloadFrameAnimationVideo(track, { ...flatDesign }, config, {
                    language,
                    signal: controller.signal,
                    onProgress: (p) => { animationExportPercent = p.percent; },
                });
                animationNotice = res.extension === 'mp4' ? 'mp4-success' : 'webm-success';
            } else if (kind === 'motion') {
                await downloadFrameMotionPhoto(track, { ...flatDesign }, config, {
                    language,
                    signal: controller.signal,
                    onProgress: (p) => { animationExportPercent = p.percent; },
                });
                animationNotice = 'motion-success';
            } else {
                await downloadFrameIosLivePhoto(track, { ...flatDesign }, config, {
                    language,
                    signal: controller.signal,
                    onProgress: (p) => { animationExportPercent = p.percent; },
                });
                animationNotice = 'ios-live-success';
            }
        } catch (error) {
            if (!(controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError'))) {
                const code = error instanceof Error ? error.message : '';
                animationNotice = code === 'FRAME_MOTION_PHOTO_UNSUPPORTED'
                    ? 'motion-unsupported'
                    : code === 'FRAME_IOS_LIVE_PHOTO_UNSUPPORTED'
                        ? 'ios-live-unsupported'
                        : 'error';
            }
        } finally {
            animationExportState = 'idle';
            animationExportPercent = 0;
            animationExportAbort = undefined;
            if (wasPlaying && animationActive && animationScene) {
                animationPlaying = true;
                startAnimationLoop();
            }
        }
    }

    $effect(() => {
        if (!animationActive) return;
        if (outputMode !== 'poster') {
            closeAnimationPreview();
            return;
        }
        // Track reactive inputs so editing style/photo/waypoints refreshes the animation base live.
        const snapshotTrack = track;
        const snapshotDesign = { ...flatDesign };
        const snapshotLang = language;
        const snapshotSyncEle = animationSyncElevation;
        const snapshotSyncStats = animationSyncStats;
        const snapshotRev = mapRevision;
        void snapshotRev;

        const generation = ++animationPrepGeneration;
        animationPrepAbort?.abort();
        const controller = new AbortController();
        animationPrepAbort = controller;
        animationPreparing = true;
        stopAnimationLoop();

        const timer = setTimeout(async () => {
            try {
                const nextScene = await prepareFrameAnimationScene(snapshotTrack, snapshotDesign, {
                    language: snapshotLang,
                    outputLongEdge: DEFAULT_ANIMATION_PREVIEW_LONG_EDGE,
                    syncElevation: snapshotSyncEle,
                    syncStats: snapshotSyncStats,
                    signal: controller.signal,
                });
                if (generation !== animationPrepGeneration || !animationActive) {
                    disposeFrameAnimationScene(nextScene);
                    return;
                }
                disposeFrameAnimationScene(animationScene);
                animationScene = nextScene;
                animationPreparing = false;
                paintAnimationCanvas(animationElapsedSec);
                if (animationPlaying) startAnimationLoop();
            } catch (error) {
                if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
                if (generation === animationPrepGeneration) {
                    animationPreparing = false;
                }
            }
        }, 80);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    });

    $effect(() => {
        if (!animationActive || !animationCanvas || !animationScene) return;
        // Re-paint immediately when canvas binds or pulse toggle changes while paused.
        void animationShowPulse;
        paintAnimationCanvas(animationElapsedSec);
    });

    $effect(() => {
        if (animationNotice !== 'mp4-success' && animationNotice !== 'webm-success' && animationNotice !== 'motion-success' && animationNotice !== 'ios-live-success') return;
        const delayMs = animationNotice === 'ios-live-success' ? 8_000 : 5_000;
        const timer = setTimeout(() => { animationNotice = null; }, delayMs);
        return () => clearTimeout(timer);
    });

    async function exportPsd() {
        if (outputMode !== 'poster' || exportState !== 'idle' || !posterReady || !mapReady || !contoursReady || !terrainOverlayReady || importing || photoImporting) return;
        exportState = 'psd';
        exportNotice = null;
        try {
            await document.fonts.ready;
            await downloadFramePosterPsd(track, { ...flatDesign }, language, posterLongEdge);
            exportNotice = 'psd-success';
        } catch {
            exportNotice = 'psd-error';
        } finally {
            exportState = 'idle';
        }
    }

    function sampleJourneySubtitle() {
        const translate = get(_);
        return formatFrameJourneySubtitle({
            country: translate('route-frame-sample-country'),
            province: translate('route-frame-sample-province'),
            city: translate('route-frame-sample-city'),
        }, getFrameJourneyDates(track));
    }

    function buildJourneySubtitle() {
        return track.isSample ? sampleJourneySubtitle()
            : formatFrameJourneySubtitle(journeyLocations[language] ?? null, getFrameJourneyDates(track));
    }

    function updateAutomaticSubtitle() {
        automaticSubtitle = buildJourneySubtitle();
        if (!subtitleEdited) design.subtitle = automaticSubtitle;
    }

    function cancelJourneyLocation() {
        locationGeneration++;
        locationAbort?.abort();
        locationAbort = undefined;
    }

    async function resolveJourneyLocation() {
        cancelJourneyLocation();
        if (track.isSample) return;
        const anchor = getFrameJourneyAnchor(track);
        if (!anchor) return;
        const currentLanguage = language;
        const params = new URLSearchParams({ lat: anchor.lat.toFixed(3), lon: anchor.lon.toFixed(3), language: currentLanguage });
        const key = params.toString();
        const cached = journeyLocationCache.get(key);
        if (cached) {
            journeyLocations[currentLanguage] = cached;
            updateAutomaticSubtitle();
            return;
        }
        const generation = locationGeneration;
        const controller = new AbortController();
        locationAbort = controller;
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
            // Resolve one coarse point; the local file and full recording stay on the device.
            const response = await fetch(`${base}/tools/route-frame/location?${params}`, { signal: controller.signal, credentials: 'omit' });
            if (!response.ok) return;
            const body: unknown = await response.json();
            if (controller.signal.aborted || generation !== locationGeneration || !body || typeof body !== 'object' || Array.isArray(body)) return;
            const location: FrameJourneyLocation = {};
            for (const field of ['country', 'province', 'city'] as const) {
                const value = (body as Record<string, unknown>)[field];
                if (typeof value === 'string' && value.trim()) location[field] = value.trim().slice(0, 120);
            }
            if (journeyLocationCache.size >= 64) journeyLocationCache.delete(journeyLocationCache.keys().next().value!);
            journeyLocationCache.set(key, location);
            journeyLocations[currentLanguage] = location;
            updateAutomaticSubtitle();
        } catch {
            // Unknown location leaves the known date and editable subtitle usable.
        } finally {
            clearTimeout(timeout);
            if (locationAbort === controller) locationAbort = undefined;
        }
    }

    async function changeLanguage() {
        const sampleTitle = $_('route-frame-sample-title');
        const subtitleIsAutomatic = !subtitleEdited;
        cancelJourneyLocation();
        const previousLanguage = language;
        const next = language === 'zh' ? 'en' : 'zh';
        await locale.set(next);
        document.cookie = localePreferenceCookie(next, location.protocol === 'https:');
        if (track.isSample && design.title === sampleTitle) design.title = $_('route-frame-sample-title');
        waypoints = waypoints.map((item) => {
            if (item.kind === 'peak' || item.kind === 'low') {
                const previousAuto = getBuiltinWaypointDefaultName(item.kind, previousLanguage);
                if (item.name === previousAuto) {
                    return { ...item, name: getBuiltinWaypointDefaultName(item.kind, next) };
                }
            }
            return item;
        });
        updateAutomaticSubtitle();
        if (subtitleIsAutomatic && !track.isSample) void resolveJourneyLocation();
    }

    function duration(seconds: number | null) {
        if (seconds === null) return $_('route-frame-unknown');
        const rounded = Math.round(seconds);
        return `${Math.floor(rounded / 3600)}:${String(Math.floor(rounded / 60) % 60).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
    }
</script>

<svelte:window ononline={retryFailedPreview} />

<SiteSeo />

{#snippet icon(name: string, size = 18)}
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {@html getFrameUiIconMarkup(name)}
    </svg>
{/snippet}

{#snippet themeArtwork(theme: FrameTheme)}
    {@const look = getFrameTheme(theme)}
    <span class="theme-preview" style:background={look.palette.paper}>
        {@html getFrameThemeArtwork(theme)}
        {#if design.theme === theme}<span class="theme-check" aria-hidden="true">{@render icon('check', 11)}</span>{/if}
    </span>
    <span class="theme-colors" aria-hidden="true">{#each look.swatchColors ?? [look.map.background, look.palette.ink, look.map.water, look.palette.route] as color}<span style:background={color}></span>{/each}</span>
{/snippet}


{#snippet outputModeControls()}
                <ToggleGroup.Root type="single" bind:value={() => outputMode, (value) => { if (value === 'poster' || value === 'frame') selectOutputMode(value); }} class="output-modes" aria-label={$_('route-frame-output-mode')}>
                    <ToggleGroup.Item value="poster" data-testid="mode-poster" disabled={exportState !== 'idle'}>{@render icon('image', 16)}{$_(isMobile.current ? 'route-frame-mobile-poster' : 'route-frame-mode-poster')}</ToggleGroup.Item>
                    <ToggleGroup.Item value="frame" data-testid="mode-frame" disabled={exportState !== 'idle'}>{@render icon('box', 16)}{$_(isMobile.current ? 'route-frame-mobile-frame' : 'route-frame-mode-frame')}</ToggleGroup.Item>
                </ToggleGroup.Root>
{/snippet}

{#snippet medalFrameButton()}
    <Button variant="outline" class="export-button medal-frame-button" data-testid="medal-frame" aria-haspopup="dialog" aria-expanded={medalOpen} onclick={() => medalOpen = true}>
        <Medal size={18} aria-hidden="true" />{$_('route-frame-medal-title')}
    </Button>
{/snippet}

{#snippet previewStatus()}
    <div class="output-status">
        <p class:map-warning={mapStatus === 'unavailable'} aria-live="polite">{!design.showMap && design.photoDataUrl ? $_(photoSelection.photoSource === 'track' ? 'route-frame-track-photo-background' : 'route-frame-photo-background') : $_(`route-frame-${design.mapStyle === 'satellite' && design.showMap ? 'satellite' : 'map'}-${mapStatus}`)}{#if mapStatus === 'unavailable' && design.showMap}<Button variant="link" size="sm" data-testid="retry-map" onclick={retryPreview}>{$_('route-frame-map-retry')}</Button>{/if}</p>
        {#if outputMode === 'frame' && webglUnavailable}<p class="fallback-note" role="status">{$_('route-frame-webgl-fallback')}</p>{/if}
    </div>
{/snippet}

{#snippet editorControls()}
            <ScrollArea.Root class="editor-scroll" type="auto">
                <div class="editor-content">
                    <Accordion.Root type="multiple" bind:value={openSections} class="editor-sections">
                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('source')}
                        <Accordion.Item value="source" class="editor-section source-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">01</span>{$_('route-frame-source')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                <Tabs.Root bind:value={sourceMethod} class="source-tabs">
                                    <Tabs.List class="source-tabs-list" aria-label={$_('route-frame-source-method')}>
                                        <Tabs.Trigger value="upload" data-testid="source-tab-upload" disabled={importing}>{@render icon('upload', 15)}{$_('route-frame-source-upload')}</Tabs.Trigger>
                                        <Tabs.Trigger value="link" data-testid="source-tab-link" disabled={importing}><Link size={15} aria-hidden="true" />{$_('route-frame-link-label')}</Tabs.Trigger>
                                    </Tabs.List>
                                    <Tabs.Content value="upload" class="source-tab-content">
                                        <Input bind:ref={trackFileInput} id="track-upload" type="file" accept=".gpx,.tcx,.kml,.kmz" class="hidden" data-testid="track-file" aria-label={$_('route-frame-upload')} onchange={pickTrack} disabled={importing} />
                                        <Button variant="outline" class={`dropzone ${dragActive ? 'drag-active' : ''}`} onclick={() => trackFileInput?.click()} ondragover={(event) => { event.preventDefault(); dragActive = true; }} ondragleave={() => dragActive = false} ondrop={dropTrack} disabled={importing} aria-busy={importing}>
                                            <span class="upload-icon">{#if importing}<LoaderCircle size={21} class="loading-spinner" aria-hidden="true" />{:else}{@render icon('upload', 21)}{/if}</span>
                                            <strong>{importing ? $_(elevationImporting ? 'route-frame-importing-elevation' : 'route-frame-importing') : $_('route-frame-upload-hint')}</strong>
                                            <small>{$_('route-frame-file-note')}</small>
                                        </Button>
                                        {#if uploadError}<p class="error-note" role="alert" data-testid="upload-error">{$_(`route-frame-${uploadError}`)}</p>{/if}
                                    </Tabs.Content>
                                    <Tabs.Content value="link" class="source-tab-content">
                                        <form class="track-link-form" onsubmit={importTrackLink} aria-busy={linkImporting}>
                                            <Label for="track-link"><Link size={14} aria-hidden="true" />{$_('route-frame-link-label')}</Label>
                                            <Input id="track-link" data-testid="track-link" type="text" bind:value={trackLink} placeholder={$_('route-frame-link-placeholder')} autocomplete="off" spellcheck={false} maxlength={8192} disabled={importing || exportState !== 'idle'} aria-invalid={!!linkError} aria-describedby={linkError ? 'track-link-help track-link-error' : 'track-link-help'} oninput={() => { linkError = ''; linkImported = false; }} />
                                            <p class="microcopy" id="track-link-help">{$_('route-frame-link-help')}</p>
                                            <div class="track-link-actions">
                                                <Button type="submit" class="track-link-submit" data-testid="import-track-link" disabled={importing || !trackLink.trim() || exportState !== 'idle'}>
                                                    {#if linkImporting}<LoaderCircle size={16} class="loading-spinner" aria-hidden="true" />{/if}
                                                    {$_(linkFetching ? 'route-frame-link-fetching' : linkImporting ? elevationImporting ? 'route-frame-importing-elevation' : 'route-frame-importing' : 'route-frame-link-import')}
                                                </Button>
                                                {#if linkImporting}<Button type="button" variant="outline" data-testid="cancel-track-link" onclick={cancelTrackImport}>{$_('route-frame-link-cancel')}</Button>{/if}
                                            </div>
                                            {#if linkError}<p class="error-note" id="track-link-error" role="alert" data-testid="track-link-error">{$_(linkError)}</p>{/if}
                                            <p class="track-link-status" role="status" data-testid="track-link-status">{linkFetching ? $_('route-frame-link-wait') : linkImported ? $_('route-frame-link-success') : ''}</p>
                                        </form>
                                    </Tabs.Content>
                                </Tabs.Root>
                                <div class="track-summary" data-testid="track-summary">
                                    <div class="track-name">{@render icon('mountain', 16)}<strong>{track.isSample ? $_('route-frame-sample-name') : track.name}</strong></div>
                                    <div class="track-meta"><span class="point-count">{$_('route-frame-points', { values: { count: (track.rawPointCount ?? track.pointCount).toLocaleString(language) } })}</span><Button variant="link" size="sm" class="sample-button" data-testid="sample-track" onclick={useSample}>{$_('route-frame-sample')}</Button></div>
                                    <dl><div><dt>{$_('route-frame-distance')}</dt><dd>{track.distanceKm.toFixed(2)} <span>km</span></dd></div><div><dt>{$_('route-frame-ascent')}</dt><dd>{track.ascentM === null ? '—' : Math.round(track.ascentM).toLocaleString(language)} <span>m</span></dd></div><div><dt>{$_('route-frame-duration')}</dt><dd class:unknown={displayDuration === null}>{duration(displayDuration)}</dd></div></dl>
                                </div>
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('presets')}
                        <Accordion.Item value="presets" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">02</span>{$_('route-frame-section-presets')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                {#if outputMode === 'poster'}
                                    <div class="section-meta-row">
                                        <Label>{$_('route-frame-studio-presets')}</Label>
                                        <Badge variant="secondary" data-testid="active-preset-badge">{activePreset ? $_(`route-frame-preset-${activePreset}`) : $_('route-frame-preset-custom')}</Badge>
                                    </div>
                                    <div class="studio-presets" role="group" aria-label={$_('route-frame-studio-presets')}>
                                        {#each STUDIO_PRESET_IDS as presetId}
                                            {@const preset = STUDIO_PRESETS[presetId]}
                                            <Button
                                                variant={activePreset === presetId ? 'secondary' : 'outline'}
                                                class={`studio-preset-pill ${activePreset === presetId ? 'chosen' : ''}`}
                                                data-testid={`studio-preset-${presetId}`}
                                                aria-pressed={activePreset === presetId}
                                                onclick={() => applyStudioPreset(presetId)}
                                                disabled={exportState !== 'idle'}
                                            >
                                                <span
                                                    class="studio-preset-dot"
                                                    style:background={preset.routeColorMode === 'elevation' ? getOverlayElevationGradientCss(preset.elevationPalette) : preset.routeColorMode === 'custom' ? preset.routeColor : getFrameTheme(preset.theme).palette.route}
                                                    aria-hidden="true"
                                                ></span>
                                                <span>{$_(`route-frame-preset-${presetId}`)}</span>
                                            </Button>
                                        {/each}
                                    </div>
                                {:else}
                                    <p class="microcopy overlay-frame-note">{$_('route-frame-overlay-poster-only')}</p>
                                {/if}
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('canvas')}
                        <Accordion.Item value="canvas" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">03</span>{$_('route-frame-section-canvas')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                {#if outputMode === 'poster'}
                                    <div class="field-group">
                                        <Label id="poster-ratio-label">{$_('route-frame-poster-ratio')}</Label>
                                        <ToggleGroup.Root type="single" spacing={2} bind:value={() => posterRatio, changePosterRatio} class="ratio-presets" aria-label={$_('route-frame-poster-ratio')} disabled={exportState !== 'idle'}>
                                            {#each FRAME_POSTER_PRESETS as preset}
                                                {@const resolution = getFramePosterPixelDimensions(preset.ratio, posterLongEdge)}
                                                <ToggleGroup.Item value={preset.ratio} class="ratio-preset" data-testid={`poster-ratio-${preset.ratio.replace(':', 'x')}`}>
                                                    <span class="ratio-preview" aria-hidden="true"><span style:aspect-ratio={`${preset.width} / ${preset.height}`} style:width={`${Math.min(1, preset.width / preset.height) * 30}px`} style:height={`${Math.min(1, preset.height / preset.width) * 30}px`}></span></span>
                                                    <strong>{preset.ratio}</strong>
                                                    <small>{resolution.width} × {resolution.height}</small>
                                                </ToggleGroup.Item>
                                            {/each}
                                        </ToggleGroup.Root>
                                        <div class="resolution-fields">
                                            <div class="resolution-field"><Label for="poster-width">{$_('route-frame-poster-width')}</Label><Input id="poster-width" data-testid="poster-width" type="number" inputmode="numeric" min={minimumResolution.width} max={maximumResolution.width} step={1} value={posterResolution.width} onchange={(event) => changePosterResolution(event.currentTarget, 'width')} disabled={exportState !== 'idle'} /></div>
                                            <span class="resolution-times" aria-hidden="true">×</span>
                                            <div class="resolution-field"><Label for="poster-height">{$_('route-frame-poster-height')}</Label><Input id="poster-height" data-testid="poster-height" type="number" inputmode="numeric" min={minimumResolution.height} max={maximumResolution.height} step={1} value={posterResolution.height} onchange={(event) => changePosterResolution(event.currentTarget, 'height')} disabled={exportState !== 'idle'} /></div>
                                        </div>
                                        <p class="canvas-resolution" data-testid="poster-resolution">{posterResolution.width} × {posterResolution.height} px</p>
                                    </div>
                                {:else}
                                    <div class="field-group"><Label for="frame-size">{$_('route-frame-size')}</Label>
                                        <Select.Root type="single" value={design.size} onValueChange={(value) => { if (value === 'A4' || value === 'A3') design.size = value; }}>
                                            <Select.Trigger id="frame-size" class="size-select" aria-label={$_('route-frame-size')}>{$_(`route-frame-size-${design.size.toLowerCase()}`)}</Select.Trigger>
                                            <Select.Content><Select.Item value="A4" label={$_('route-frame-size-a4')}>{$_('route-frame-size-a4')}</Select.Item><Select.Item value="A3" label={$_('route-frame-size-a3')}>{$_('route-frame-size-a3')}</Select.Item></Select.Content>
                                        </Select.Root>
                                    </div>
                                    <Separator class="control-separator" />
                                    <Label>{$_('route-frame-frame')}</Label>
                                    <div class="finish-options" role="group" aria-label={$_('route-frame-frame')}>{#each finishes as finish}<Button variant={design.finish === finish ? 'secondary' : 'outline'} class="finish-button" aria-pressed={design.finish === finish} onclick={() => design.finish = finish}><span class={`finish-swatch ${finish}`}></span>{$_(`route-frame-finish-${finish}`)}</Button>{/each}</div>
                                {/if}
                                <Separator class="control-separator" />
                                <div class="canvas-view-controls">
                                    <div class="range-label"><Label>{$_('route-frame-canvas-view')}</Label><Button variant="ghost" size="sm" data-testid="reset-canvas-view" onclick={resetCanvasView}>{@render icon('reset', 15)}{$_('route-frame-fit')}</Button></div>
                                    {#if outputMode === 'frame'}
                                        <ToggleGroup.Root type="single" class="view-presets" bind:value={() => view, (value) => { if (value === 'front' || value === 'perspective' || value === 'side') view = value; }} aria-label={$_('route-frame-preview')}>
                                            {#each views as option}<ToggleGroup.Item value={option} data-testid={`view-${option}`} disabled={webglUnavailable}>{$_(`route-frame-${option}`)}</ToggleGroup.Item>{/each}
                                        </ToggleGroup.Root>
                                    {/if}
                                    <p class="microcopy">{$_(`route-frame-${outputMode === 'frame' && !webglUnavailable ? 'frame' : 'canvas'}-view-help${isMobile.current ? '-touch' : ''}`)}</p>
                                </div>
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('backdrop')}
                        <Accordion.Item value="backdrop" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">04</span>{$_('route-frame-section-backdrop')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                <div class="toggle-row"><Label for="map-toggle">{$_('route-frame-map')}</Label><Switch id="map-toggle" data-testid="map-toggle" checked={design.showMap} onCheckedChange={changeMap} disabled={exportState !== 'idle'} /></div>
                                {#if design.showMap && satelliteEnabled}
                                    <div class="map-style-options" role="group" aria-label={$_('route-frame-map-style')}>
                                        {#each mapStyles as style}
                                            <Button variant={(design.mapStyle ?? 'vector') === style ? 'secondary' : 'outline'} class="map-style-button" data-testid={`map-style-${style}`} aria-pressed={(design.mapStyle ?? 'vector') === style} onclick={() => changeMapStyle(style)} disabled={exportState !== 'idle'}>{$_(`route-frame-map-style-${style}`)}</Button>
                                        {/each}
                                    </div>
                                {/if}
                                {#if design.showMap && design.mapStyle === 'satellite'}
                                    <div class="satellite-controls sub-controls">
                                        <div class="range-label"><Label for="satellite-opacity">{$_('route-frame-map-opacity')}</Label><output for="satellite-opacity">{design.mapOpacity ?? design.satelliteOpacity ?? 85}%</output></div>
                                        <Slider type="single" min={0} max={100} step={5} value={design.mapOpacity ?? design.satelliteOpacity ?? 85} onValueChange={changeMapOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "satellite-opacity", 'data-testid': "satellite-opacity", 'aria-label': $_('route-frame-map-opacity'), 'aria-valuetext': $_('route-frame-map-opacity-value', { values: { value: design.mapOpacity ?? design.satelliteOpacity ?? 85 } }) }} />
                                        <div class="range-captions"><span>{$_('route-frame-satellite-subtle')}</span><span>{$_('route-frame-satellite-natural')}</span></div>
                                        <p class="microcopy">{$_('route-frame-satellite-note')}</p>
                                        {#if mapStatus === 'ready' && satelliteDetails}
                                            <p class="microcopy" data-testid="satellite-source" role="status">{$_(`route-frame-satellite-source-${satelliteDetails.provider}`)}</p>
                                        {/if}
                                    </div>
                                {:else}
                                    {#if design.showMap}
                                        <div class="map-contrast-controls sub-controls">
                                            <div class="range-label"><Label for="map-opacity">{$_('route-frame-map-opacity')}</Label><output for="map-opacity">{design.mapOpacity ?? 100}%</output></div>
                                            <Slider type="single" min={0} max={100} step={5} value={design.mapOpacity ?? 100} onValueChange={changeMapOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "map-opacity", 'data-testid': "map-opacity", 'aria-label': $_('route-frame-map-opacity'), 'aria-valuetext': $_('route-frame-map-opacity-value', { values: { value: design.mapOpacity ?? 100 } }) }} />
                                            <div class="range-label"><Label for="map-contrast">{$_('route-frame-map-contrast')}</Label><output for="map-contrast">{design.mapContrast ?? 50}%</output></div>
                                            <Slider type="single" min={0} max={100} step={5} value={design.mapContrast ?? 50} onValueChange={changeMapContrast} disabled={exportState !== 'idle'} thumbProps={{ 'id': "map-contrast", 'data-testid': "map-contrast", 'aria-label': $_('route-frame-map-contrast'), 'aria-valuetext': $_('route-frame-map-contrast-value', { values: { value: design.mapContrast ?? 50 } }) }} />
                                            <div class="range-captions"><span>{$_('route-frame-map-soft')}</span><span>{$_('route-frame-map-vivid')}</span></div>
                                        </div>
                                        {#if outputMode === 'poster'}
                                            <div class="toggle-row">
                                                <Label for="map-landmarks-toggle">{$_('route-frame-map-landmarks')}</Label>
                                                <Switch id="map-landmarks-toggle" class="map-landmarks-switch" data-testid="map-landmarks-toggle" checked={showMapLandmarks} onCheckedChange={changeMapLandmarks} disabled={exportState !== 'idle'} />
                                            </div>
                                            {#if showMapLandmarks}
                                                <div class="map-landmark-categories" role="group" aria-label={$_('route-frame-map-landmark-categories')}>
                                                    {#each FRAME_MAP_LANDMARK_CATEGORIES as category (category)}
                                                        {@const selected = mapLandmarkCategories.includes(category)}
                                                        <Button
                                                            variant="outline"
                                                            class="map-landmark-category"
                                                            data-testid={`map-landmark-category-${category}`}
                                                            aria-pressed={selected}
                                                            onclick={() => toggleMapLandmarkCategory(category)}
                                                            disabled={exportState !== 'idle'}
                                                        >
                                                            {#if selected}<Check size={14} aria-hidden="true" />{/if}
                                                            {$_(`route-frame-map-landmark-category-${category}`)}
                                                        </Button>
                                                    {/each}
                                                </div>
                                                <div class="map-landmark-color-row">
                                                    <Label for="map-landmark-color">{$_('route-frame-map-landmark-color')}</Label>
                                                    <Input
                                                        id="map-landmark-color"
                                                        type="color"
                                                        class="map-landmark-color-input"
                                                        data-testid="map-landmark-color"
                                                        value={mapLandmarkColor ?? getFrameMapLandmarkDefaultColor(currentTheme.isDark)}
                                                        onchange={(event) => changeMapLandmarkColor(event.currentTarget.value)}
                                                        disabled={exportState !== 'idle'}
                                                    />
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        class="map-landmark-color-reset"
                                                        data-testid="map-landmark-color-reset"
                                                        aria-label={$_('route-frame-map-landmark-color-reset-label')}
                                                        onclick={() => changeMapLandmarkColor(undefined)}
                                                        disabled={mapLandmarkColor === undefined || exportState !== 'idle'}
                                                    >{$_('route-frame-map-landmark-color-reset')}</Button>
                                                </div>
                                            {/if}
                                        {/if}
                                    {/if}
                                    <p class="current-theme" data-testid="current-theme" role="status"><span>{$_('route-frame-map-palette-section')}</span><Badge variant="secondary">{$_(`route-frame-theme-${design.theme}`)}</Badge></p>
                                    <Dialog.Root bind:open={() => themePickerOpen, (open) => { if (!open || exportState === 'idle') themePickerOpen = open; }}>
                                        <div class="theme-options" role="group" aria-label={$_('route-frame-map-palette-section')}>
                                            {#each CLASSIC_FRAME_THEMES as theme}
                                                <Button variant="outline" class={`theme-option ${design.theme === theme ? 'chosen' : ''}`} data-testid={`theme-${theme}`} aria-pressed={design.theme === theme} onclick={() => selectTheme(theme)} disabled={exportState !== 'idle'}>
                                                    {@render themeArtwork(theme)}
                                                    <span class="theme-name">{$_(`route-frame-theme-${theme}`)}</span>
                                                </Button>
                                            {/each}
                                            <Dialog.Trigger disabled={exportState !== 'idle'}>
                                                {#snippet child({ props })}
                                                    <Button {...props} variant="outline" class={`theme-option theme-other ${referenceThemeSelected ? 'chosen' : ''}`} data-testid="theme-other" aria-pressed={referenceThemeSelected}>
                                                        {#if referenceThemeSelected}
                                                            {@render themeArtwork(design.theme)}
                                                        {:else}
                                                            <span class="theme-preview theme-other-preview" aria-hidden="true"><SwatchBook size={24} /></span>
                                                            <span class="theme-colors" aria-hidden="true">{#each REFERENCE_FRAME_THEMES.slice(0, 4) as theme}<span style:background={getFrameTheme(theme).palette.paper}></span>{/each}</span>
                                                        {/if}
                                                        <span class="theme-name">{$_('route-frame-theme-other')}</span>
                                                    </Button>
                                                {/snippet}
                                            </Dialog.Trigger>
                                        </div>
                                        <Dialog.Content class="theme-picker" data-testid="theme-picker" aria-describedby={undefined}>
                                            <div class="theme-picker-header">
                                                <Dialog.Title>{$_('route-frame-theme-collection-map')}</Dialog.Title>
                                                <Dialog.Close>
                                                    {#snippet child({ props })}
                                                        <Button {...props} variant="ghost" size="icon" class="theme-picker-close" data-testid="theme-picker-close" aria-label={$_('route-frame-theme-picker-close')}><X size={20} aria-hidden="true" /></Button>
                                                    {/snippet}
                                                </Dialog.Close>
                                            </div>
                                            <div class="theme-picker-body">
                                                <div class="theme-options theme-picker-options" role="group" aria-label={$_('route-frame-theme-collection-map')}>
                                                    {#each REFERENCE_FRAME_THEMES as theme}
                                                        <Button variant="outline" class={`theme-option ${design.theme === theme ? 'chosen' : ''}`} data-testid={`theme-${theme}`} aria-pressed={design.theme === theme} onclick={() => selectTheme(theme)} disabled={exportState !== 'idle'}>
                                                            {@render themeArtwork(theme)}
                                                            <span class="theme-name">{$_(`route-frame-theme-${theme}`)}</span>
                                                        </Button>
                                                    {/each}
                                                </div>
                                            </div>
                                        </Dialog.Content>
                                    </Dialog.Root>
                                {/if}
                                <Separator class="control-separator" />
                                <p class="subsection-heading">{$_('route-frame-backdrop-photo-title')}</p>
                                <div class="photo-controls">
                                    <Button variant="outline" class="photo-button" data-testid="photo-upload-button" onclick={() => photoFileInput?.click()} disabled={photoImporting || exportState !== 'idle'} aria-busy={photoImporting && !loadingTrackPhotoId}>{#if photoImporting && !loadingTrackPhotoId}<LoaderCircle size={17} class="loading-spinner" aria-hidden="true" />{:else}{@render icon('image', 17)}{/if}{photoImporting && !loadingTrackPhotoId ? $_('route-frame-photo-loading') : design.photoDataUrl ? $_('route-frame-photo-replace') : $_('route-frame-photo-add')}</Button>
                                    {#if design.photoDataUrl}<Button variant="outline" size="icon" data-testid="remove-photo" onclick={removePhoto} aria-label={$_('route-frame-photo-remove')} disabled={exportState !== 'idle'}>{@render icon('close', 16)}</Button>{/if}
                                </div>
                                {#if trackPhotos.length > 0}
                                    <Dialog.Root bind:open={() => trackPhotoPickerOpen, (open) => { if (!open || exportState === 'idle') { trackPhotoPickerOpen = open; if (!open) trackPhotoErrorKey = ''; } }}>
                                        <Dialog.Trigger disabled={exportState !== 'idle'}>
                                            {#snippet child({ props })}
                                                <Button {...props} variant="outline" size="sm" class="track-photo-trigger-btn" data-testid="track-photo-picker-open">
                                                    <span class="track-photo-trigger-label">
                                                        {#if activeTrackPhoto && design.photoDataUrl}
                                                            <img src={design.photoDataUrl} alt="" class="track-photo-trigger-thumb" aria-hidden="true" />
                                                        {:else}
                                                            {@render icon('image', 15)}
                                                        {/if}
                                                        <span>{$_('route-frame-track-photos-picker-open', { values: { count: trackPhotos.length } })}</span>
                                                    </span>
                                                    {#if activeTrackPhoto}
                                                        <Badge variant="secondary" class="track-photo-trigger-badge" data-testid="track-photo-active">
                                                            {getTrackPhotoDisplayLabel(activeTrackPhoto, $_('route-frame-track-photos-fallback-label'))}
                                                        </Badge>
                                                    {/if}
                                                </Button>
                                            {/snippet}
                                        </Dialog.Trigger>
                                        <Dialog.Content class="track-photo-dialog" data-testid="track-photo-picker" aria-describedby={undefined}>
                                            <div class="theme-picker-header">
                                                <div class="track-photo-dialog-heading">
                                                    <Dialog.Title>{$_('route-frame-track-photos-title', { values: { count: trackPhotos.length } })}</Dialog.Title>
                                                    {#if activeTrackPhoto}
                                                        <Badge variant="secondary">{$_('route-frame-track-photos-active', { values: { label: getTrackPhotoDisplayLabel(activeTrackPhoto, $_('route-frame-track-photos-fallback-label')) } })}</Badge>
                                                    {/if}
                                                </div>
                                                <Dialog.Close>
                                                    {#snippet child({ props })}
                                                        <Button {...props} variant="ghost" size="icon" class="theme-picker-close" data-testid="track-photo-picker-close" aria-label={$_('route-frame-track-photos-picker-close')}><X size={20} aria-hidden="true" /></Button>
                                                    {/snippet}
                                                </Dialog.Close>
                                            </div>
                                            <div class="track-photo-dialog-toolbar">
                                                {#if hasSearchableTrackPhotos}
                                                    <div class="track-wpt-search-wrap">
                                                        <Search size={15} class="track-wpt-search-icon" aria-hidden="true" />
                                                        <Input
                                                            type="search"
                                                            class="track-wpt-search-input"
                                                            data-testid="track-photo-picker-search"
                                                            value={trackPhotoSearch}
                                                            oninput={(event) => {
                                                                trackPhotoSearch = event.currentTarget.value;
                                                                photoSelection = { ...photoSelection, visibleCount: DEFAULT_TRACK_PHOTO_PAGE_SIZE };
                                                            }}
                                                            placeholder={$_('route-frame-track-photos-picker-search')}
                                                            aria-label={$_('route-frame-track-photos-picker-search')}
                                                        />
                                                        {#if trackPhotoSearch}
                                                            <Button variant="ghost" size="icon" class="track-wpt-search-clear" onclick={() => { trackPhotoSearch = ''; }} aria-label={$_('route-frame-track-photos-picker-close')}><X size={14} aria-hidden="true" /></Button>
                                                        {/if}
                                                    </div>
                                                {/if}
                                                <p class="microcopy track-photo-dialog-hint">{$_('route-frame-track-photos-hint')}</p>
                                                {#if trackPhotoErrorKey}
                                                    <p class="error-note track-photo-dialog-error" data-testid="track-photo-error" role="alert">{$_(trackPhotoErrorKey)}</p>
                                                {/if}
                                            </div>
                                            <div class="track-photo-dialog-body">
                                                {#if visibleTrackPhotos.length === 0}
                                                    <p class="track-wpt-picker-empty">{$_('route-frame-track-photos-picker-empty')}</p>
                                                {:else}
                                                    <div class="track-photo-grid" role="group" aria-label={$_('route-frame-track-photos-title', { values: { count: trackPhotos.length } })}>
                                                        {#each visibleTrackPhotos as photo (photo.id)}
                                                            {@const selected = photoSelection.selectedPhotoId === photo.id && Boolean(design.photoDataUrl)}
                                                            {@const isLoading = loadingTrackPhotoId === photo.id}
                                                            {@const thumbState = trackThumbStatus[photo.id]}
                                                            {@const isFailed = thumbState === 'error'}
                                                            {@const label = getTrackPhotoDisplayLabel(photo, $_('route-frame-track-photos-fallback-label'))}
                                                            {@const tooltip = getTrackPhotoTooltip(photo, $_('route-frame-track-photos-fallback-label'))}
                                                            {@const thumbUrl = resolveTrackPhotoRequestUrl(photo.url, base).url}
                                                            <button
                                                                type="button"
                                                                class="track-photo-card"
                                                                class:chosen={selected}
                                                                class:loading={isLoading}
                                                                class:failed={isFailed}
                                                                data-testid={`track-photo-option-${photo.index}`}
                                                                data-photo-id={photo.id}
                                                                aria-pressed={selected}
                                                                aria-busy={isLoading}
                                                                title={tooltip}
                                                                onclick={() => selectTrackPhoto(photo)}
                                                                disabled={exportState !== 'idle'}
                                                            >
                                                                <span class="track-photo-thumb" class:pending={!thumbState}>
                                                                    {#if isFailed}
                                                                        <span class="track-photo-fallback" aria-hidden="true">
                                                                            <ImageOff size={18} />
                                                                            <span>{$_('route-frame-track-photos-load-failed')}</span>
                                                                        </span>
                                                                    {:else}
                                                                        <img
                                                                            src={thumbUrl}
                                                                            alt={label}
                                                                            loading="lazy"
                                                                            decoding="async"
                                                                            referrerpolicy="no-referrer"
                                                                            onload={() => markTrackThumbStatus(photo.id, 'loaded')}
                                                                            onerror={() => markTrackThumbStatus(photo.id, 'error')}
                                                                        />
                                                                    {/if}
                                                                    {#if isLoading}
                                                                        <span class="track-photo-overlay" aria-hidden="true">
                                                                            <LoaderCircle size={20} class="loading-spinner" />
                                                                        </span>
                                                                    {:else if selected}
                                                                        <span class="track-photo-badge" aria-hidden="true">
                                                                            <Check size={12} />
                                                                        </span>
                                                                    {/if}
                                                                </span>
                                                                <span class="track-photo-label">{label}</span>
                                                            </button>
                                                        {/each}
                                                    </div>
                                                    {#if filteredTrackPhotos.length > DEFAULT_TRACK_PHOTO_PAGE_SIZE}
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            class="track-photo-more"
                                                            data-testid="track-photo-show-more"
                                                            onclick={showMoreTrackPhotos}
                                                            disabled={exportState !== 'idle'}
                                                        >
                                                            {photoSelection.visibleCount < filteredTrackPhotos.length
                                                                ? $_('route-frame-track-photos-show-more', { values: { count: filteredTrackPhotos.length - photoSelection.visibleCount } })
                                                                : $_('route-frame-track-photos-show-less')}
                                                        </Button>
                                                    {/if}
                                                {/if}
                                            </div>
                                            <div class="track-photo-dialog-footer">
                                                {#if activeTrackPhoto}
                                                    <Button variant="outline" size="sm" data-testid="track-photo-clear" onclick={() => { removePhoto(); trackPhotoPickerOpen = false; }} disabled={exportState !== 'idle'}>
                                                        {$_('route-frame-track-photos-clear')}
                                                    </Button>
                                                {/if}
                                                <Button variant="default" size="sm" onclick={() => { trackPhotoPickerOpen = false; }}>
                                                    {$_('route-frame-track-photos-picker-done')}
                                                </Button>
                                            </div>
                                        </Dialog.Content>
                                    </Dialog.Root>
                                {/if}
                                {#if design.photoDataUrl}
                                    <div class="photo-adjustments sub-controls">
                                        <div class="range-label"><Label for="photo-opacity">{$_('route-frame-photo-opacity')}</Label><output for="photo-opacity">{design.photoOpacity ?? 50}%</output></div>
                                        <Slider type="single" min={0} max={100} step={5} value={design.photoOpacity ?? 50} onValueChange={changePhotoOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "photo-opacity", 'data-testid': "photo-opacity", 'aria-label': $_('route-frame-photo-opacity'), 'aria-valuetext': $_('route-frame-photo-opacity-value', { values: { value: design.photoOpacity ?? 50 } }) }} />
                                        <div class="range-label"><Label for="photo-saturation">{$_('route-frame-photo-saturation')}</Label><output for="photo-saturation">{design.photoSaturation ?? 50}%</output></div>
                                        <Slider type="single" min={0} max={120} step={5} value={design.photoSaturation ?? 50} onValueChange={changePhotoSaturation} disabled={exportState !== 'idle'} thumbProps={{ 'id': "photo-saturation", 'data-testid': "photo-saturation", 'aria-label': $_('route-frame-photo-saturation'), 'aria-valuetext': $_('route-frame-photo-saturation-value', { values: { value: design.photoSaturation ?? 50 } }) }} />
                                        {#if photoPanMetrics.capable}
                                            {#if outputMode === 'poster'}
                                                <div class="photo-pan-actions">
                                                    <Button
                                                        variant={photoPanMode ? 'secondary' : 'outline'}
                                                        size="sm"
                                                        class={`photo-pan-btn ${photoPanMode ? 'chosen' : ''}`}
                                                        data-testid="photo-pan-toggle"
                                                        aria-pressed={photoPanMode}
                                                        onclick={() => { photoPanMode = !photoPanMode; if (photoPanMode) waypointPickMode = false; }}
                                                        disabled={exportState !== 'idle'}
                                                    >
                                                        <Move size={14} aria-hidden="true" />
                                                        {$_(photoPanMode ? 'route-frame-photo-pan-cancel' : 'route-frame-photo-pan-toggle')}
                                                    </Button>
                                                    {#if Math.abs(design.photoOffsetX ?? 0) > 0.001 || Math.abs(design.photoOffsetY ?? 0) > 0.001}
                                                        <Button variant="ghost" size="sm" class="photo-pan-reset" data-testid="photo-pan-reset" onclick={resetPhotoOffset} disabled={exportState !== 'idle'}>
                                                            {$_('route-frame-photo-pan-reset')}
                                                        </Button>
                                                    {/if}
                                                </div>
                                            {/if}
                                            {#if photoPanMetrics.canPanX}
                                                {@const offsetXPercent = Math.round((design.photoOffsetX ?? 0) * 100)}
                                                <div class="range-label"><Label for="photo-offset-x">{$_('route-frame-photo-position-x')}</Label><output for="photo-offset-x">{offsetXPercent > 0 ? `+${offsetXPercent}` : offsetXPercent}%</output></div>
                                                <Slider type="single" min={-100} max={100} step={2} value={offsetXPercent} onValueChange={changePhotoOffsetX} disabled={exportState !== 'idle'} thumbProps={{ 'id': 'photo-offset-x', 'data-testid': 'photo-offset-x', 'aria-label': $_('route-frame-photo-position-x'), 'aria-valuetext': $_('route-frame-photo-position-x-value', { values: { value: offsetXPercent } }) }} />
                                            {/if}
                                            {#if photoPanMetrics.canPanY}
                                                {@const offsetYPercent = Math.round((design.photoOffsetY ?? 0) * 100)}
                                                <div class="range-label"><Label for="photo-offset-y">{$_('route-frame-photo-position-y')}</Label><output for="photo-offset-y">{offsetYPercent > 0 ? `+${offsetYPercent}` : offsetYPercent}%</output></div>
                                                <Slider type="single" min={-100} max={100} step={2} value={offsetYPercent} onValueChange={changePhotoOffsetY} disabled={exportState !== 'idle'} thumbProps={{ 'id': 'photo-offset-y', 'data-testid': 'photo-offset-y', 'aria-label': $_('route-frame-photo-position-y'), 'aria-valuetext': $_('route-frame-photo-position-y-value', { values: { value: offsetYPercent } }) }} />
                                            {/if}
                                            {#if outputMode === 'poster'}
                                                <p class="microcopy">{$_('route-frame-photo-pan-hint')}</p>
                                            {/if}
                                        {/if}
                                    </div>
                                {/if}
                                <p class="microcopy">{$_('route-frame-backdrop-blend-note')}</p>{#if photoError}<p class="error-note" role="alert">{$_('route-frame-error-photo')}</p>{/if}
                                <Separator class="control-separator" />
                                <p class="subsection-heading">{$_('route-frame-backdrop-terrain-title')}</p>
                                <div class="toggle-row"><Label for="terrain-overlay-toggle">{$_('route-frame-terrain-overlay')}</Label><Switch id="terrain-overlay-toggle" data-testid="terrain-overlay-toggle" checked={design.showTerrainOverlay ?? false} onCheckedChange={changeTerrainOverlay} disabled={exportState !== 'idle'} /></div>
                                {#if design.showTerrainOverlay}
                                    <div class="terrain-overlay-controls sub-controls">
                                        <div class="map-style-options" role="group" aria-label={$_('route-frame-terrain-style')}>
                                            {#each terrainStyles as style}
                                                <Button variant={(design.terrainStyle ?? 'hillshade') === style ? 'secondary' : 'outline'} class="map-style-button" data-testid={`terrain-style-${style}`} aria-pressed={(design.terrainStyle ?? 'hillshade') === style} onclick={() => changeTerrainStyle(style)} disabled={exportState !== 'idle'}>{$_(`route-frame-terrain-style-${style}`)}</Button>
                                            {/each}
                                        </div>
                                        {#if design.terrainStyle === 'layered'}
                                            <div class="range-label"><Label for="terrain-layer-density">{$_('route-frame-terrain-layer-density')}</Label><output for="terrain-layer-density">{design.contourDensity ?? 3} / 5</output></div>
                                            <Slider type="single" min={1} max={5} step={1} value={design.contourDensity ?? 3} onValueChange={changeContourDensity} disabled={exportState !== 'idle'} thumbProps={{ 'id': 'terrain-layer-density', 'data-testid': 'terrain-layer-density', 'aria-label': $_('route-frame-terrain-layer-density'), 'aria-valuetext': $_('route-frame-terrain-layer-density-value', { values: { value: design.contourDensity ?? 3 } }) }} />
                                            <div class="range-captions"><span>{$_('route-frame-contour-sparse')}</span><span>{$_('route-frame-contour-dense')}</span></div>
                                        {/if}
                                        <div class="range-label"><Label for="terrain-shading">{$_('route-frame-terrain-shading')}</Label><output for="terrain-shading">{#if (design.terrainShading ?? 3) === 0}{$_('route-frame-terrain-shading-off')}{:else}{design.terrainShading ?? 3} / 5{/if}</output></div>
                                        <Slider type="single" min={0} max={5} step={1} value={design.terrainShading ?? 3} onValueChange={changeTerrainShading} disabled={exportState !== 'idle'} thumbProps={{ 'id': "terrain-shading", 'data-testid': "terrain-shading", 'aria-label': $_('route-frame-terrain-shading'), 'aria-valuetext': (design.terrainShading ?? 3) === 0 ? $_('route-frame-terrain-shading-off-value') : $_('route-frame-terrain-shading-value', { values: { value: design.terrainShading ?? 3 } }) }} />
                                        <div class="range-captions"><span>{$_('route-frame-terrain-shading-off')}</span><span>{$_('route-frame-terrain-shading-strong')}</span></div>
                                        <p class="microcopy">{$_(design.terrainStyle === 'layered' ? 'route-frame-terrain-layered-note' : 'route-frame-terrain-overlay-note')}</p>
                                        <p class="contour-status" class:contour-warning={terrainOverlayStatus === 'unavailable'} data-testid="terrain-overlay-status" data-state={terrainOverlayStatus} data-error={terrainOverlayStatus === 'unavailable' ? terrainOverlayFailure : undefined} role="status" aria-live="polite"><span>{$_(`route-frame-terrain-overlay-${terrainOverlayStatus}`)}{#if terrainOverlayStatus === 'unavailable' && terrainOverlayFailure} · {$_(`route-frame-terrain-error-${terrainOverlayFailure}`)}{/if}</span>{#if terrainOverlayStatus === 'unavailable'}<Button variant="link" size="sm" data-testid="retry-terrain-overlay" onclick={retryPreview}>{$_('route-frame-terrain-overlay-retry')}</Button>{/if}</p>
                                        {#if outputMode === 'frame' && design.showTerrain3d && !webglUnavailable}<p class="microcopy">{$_('route-frame-terrain3d-lighting')}</p>{/if}
                                    </div>
                                {/if}
                                <div class="toggle-row"><Label for="contour-toggle">{$_('route-frame-contours')}</Label><Switch id="contour-toggle" data-testid="contour-toggle" checked={design.showContours ?? false} onCheckedChange={changeContours} disabled={exportState !== 'idle'} /></div>
                                {#if design.showContours}
                                    <div class="contour-controls sub-controls">
                                        <div class="range-label"><Label for="contour-density">{$_('route-frame-contour-density')}</Label><output for="contour-density">{design.contourDensity ?? 3} / 5</output></div>
                                        <Slider type="single" min={1} max={5} step={1} value={design.contourDensity ?? 3} onValueChange={changeContourDensity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "contour-density", 'data-testid': "contour-density", 'aria-label': $_('route-frame-contour-density'), 'aria-valuetext': $_('route-frame-contour-density-value', { values: { value: design.contourDensity ?? 3 } }) }} />
                                        <div class="range-captions"><span>{$_('route-frame-contour-sparse')}</span><span>{$_('route-frame-contour-dense')}</span></div>
                                        <p class="contour-status" class:contour-warning={contourStatus === 'unavailable'} data-testid="contour-status" data-state={contourStatus} data-error={contourStatus === 'unavailable' ? contourFailure : undefined} role="status" aria-live="polite"><span>{$_(`route-frame-contours-${contourStatus}`)}{#if contourStatus === 'unavailable' && contourFailure} · {$_(`route-frame-terrain-error-${contourFailure}`)}{/if}{#if contourStatus === 'ready' && contourIntervalM !== undefined} · {$_('route-frame-contour-interval', { values: { interval: contourIntervalM } })}{/if}</span>{#if contourStatus === 'unavailable'}<Button variant="link" size="sm" data-testid="retry-contours" onclick={retryPreview}>{$_('route-frame-contour-retry')}</Button>{/if}</p>
                                    </div>
                                {/if}
                                {#if outputMode === 'frame' && !webglUnavailable}
                                    <div class="toggle-row"><Label for="terrain3d-toggle">{$_('route-frame-terrain3d')}</Label><Switch id="terrain3d-toggle" data-testid="terrain3d-toggle" checked={design.showTerrain3d ?? false} onCheckedChange={changeTerrain3d} disabled={exportState !== 'idle'} /></div>
                                    {#if design.showTerrain3d}
                                        <div class="contour-controls sub-controls">
                                            <div class="range-label"><Label for="terrain3d-strength">{$_('route-frame-terrain3d-strength')}</Label><output for="terrain3d-strength">{design.terrain3dStrength ?? 3} / 5</output></div>
                                            <Slider type="single" min={1} max={5} step={1} value={design.terrain3dStrength ?? 3} onValueChange={changeTerrain3dStrength} disabled={exportState !== 'idle'} thumbProps={{ 'id': "terrain3d-strength", 'data-testid': "terrain3d-strength", 'aria-label': $_('route-frame-terrain3d-strength'), 'aria-valuetext': $_('route-frame-terrain3d-strength-value', { values: { value: design.terrain3dStrength ?? 3 } }) }} />
                                            <div class="range-captions"><span>{$_('route-frame-subtle')}</span><span>{$_('route-frame-bold')}</span></div>
                                            <p class="microcopy">{$_('route-frame-terrain3d-note')}</p>
                                            <p class="contour-status" class:contour-warning={terrainStatus === 'unavailable'} data-testid="terrain3d-status" data-state={terrainStatus} data-error={terrainStatus === 'unavailable' ? terrainFailure : undefined} role="status" aria-live="polite"><span>{$_(`route-frame-terrain3d-${terrainStatus}`)}{#if terrainStatus === 'unavailable' && terrainFailure} · {$_(`route-frame-terrain-error-${terrainFailure}`)}{/if}</span>{#if terrainStatus === 'unavailable'}<Button variant="link" size="sm" data-testid="retry-terrain3d" onclick={retryPreview}>{$_('route-frame-contour-retry')}</Button>{/if}</p>
                                        </div>
                                    {/if}
                                {/if}
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('route')}
                        <Accordion.Item value="route" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">05</span>{$_('route-frame-section-route')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                {#if outputMode === 'poster'}
                                    <Label>{$_('route-frame-route-color-mode')}</Label>
                                    <div class="map-style-options" role="group" aria-label={$_('route-frame-route-color-mode')}>
                                        {#each routeColorOptions as mode}
                                            <Button variant={routeColorMode === mode ? 'secondary' : 'outline'} class="map-style-button" data-testid={`route-color-${mode}`} aria-pressed={routeColorMode === mode} onclick={() => setRouteColorMode(mode)} disabled={exportState !== 'idle'}>{$_(`route-frame-route-color-${mode}`)}</Button>
                                        {/each}
                                    </div>
                                    {#if routeColorMode === 'custom'}
                                        <div class="route-color-swatches" role="group" aria-label={$_('route-frame-route-custom-color')}>
                                            {#each ROUTE_CUSTOM_COLORS as swatch}
                                                <button
                                                    type="button"
                                                    class={`route-color-swatch ${routeColor.toUpperCase() === swatch ? 'chosen' : ''}`}
                                                    style:background={swatch}
                                                    data-testid={`route-swatch-${swatch.slice(1).toLowerCase()}`}
                                                    aria-label={swatch}
                                                    aria-pressed={routeColor.toUpperCase() === swatch}
                                                    onclick={() => setCustomRouteColor(swatch)}
                                                    disabled={exportState !== 'idle'}
                                                ></button>
                                            {/each}
                                            <label class="route-color-picker" title={$_('route-frame-route-custom-picker')}>
                                                <input
                                                    type="color"
                                                    data-testid="route-color-picker"
                                                    aria-label={$_('route-frame-route-custom-picker')}
                                                    value={routeColor}
                                                    oninput={(event) => setCustomRouteColor(event.currentTarget.value)}
                                                    disabled={exportState !== 'idle'}
                                                />
                                                <span>+</span>
                                            </label>
                                        </div>
                                    {:else if routeColorMode === 'elevation'}
                                        <div class="overlay-palette-grid" role="group" aria-label={$_('route-frame-overlay-palette')}>
                                            {#each OVERLAY_ELEVATION_PALETTE_IDS as paletteId}
                                                <Button
                                                    variant="outline"
                                                    class={`overlay-palette-card ${elevationPalette === paletteId ? 'chosen' : ''}`}
                                                    data-testid={`overlay-palette-${paletteId}`}
                                                    aria-pressed={elevationPalette === paletteId}
                                                    onclick={() => setOverlayElevationPalette(paletteId)}
                                                    disabled={exportState !== 'idle'}
                                                >
                                                    <span class="overlay-palette-bar" style:background={getOverlayElevationGradientCss(paletteId)} aria-hidden="true"></span>
                                                    <span class="overlay-palette-name">{$_(`route-frame-overlay-palette-${paletteId}`)}</span>
                                                </Button>
                                            {/each}
                                        </div>
                                        {#if hudActive}
                                            <div class="toggle-row"><Label for="overlay-legend-toggle">{$_('route-frame-overlay-show-legend')}</Label><Switch id="overlay-legend-toggle" data-testid="overlay-legend-toggle" checked={overlay.showElevationLegend ?? true} onCheckedChange={(checked) => { overlay = { ...overlay, showElevationLegend: checked }; activePreset = null; }} disabled={exportState !== 'idle'} /></div>
                                        {/if}
                                    {/if}
                                    <Separator class="control-separator" />
                                {/if}
                                <div class="range-label"><Label for="route-width">{$_('route-frame-width')}</Label><output for="route-width">{design.routeWidth.toFixed(1)} mm</output></div>
                                <Slider type="single" min={0.8} max={3} step={0.1} value={design.routeWidth} onValueChange={(value) => design.routeWidth = value} thumbProps={{ 'id': "route-width", 'aria-label': $_('route-frame-width') }} />
                                {#if hudActive && !geoLocked}
                                    <div class="range-label"><Label for="overlay-route-scale">{$_('route-frame-overlay-route-scale')}</Label><output for="overlay-route-scale">{Math.round(resolvedOverlay.routeBox.scale * 100)}%</output></div>
                                    <Slider type="single" min={18} max={95} step={1} value={Math.round(resolvedOverlay.routeBox.scale * 100)} onValueChange={(value) => scaleOverlayRoute(value / 100)} disabled={exportState !== 'idle'} thumbProps={{ 'id': 'overlay-route-scale', 'data-testid': 'overlay-route-scale', 'aria-label': $_('route-frame-overlay-route-scale') }} />
                                {/if}
                                {#if outputMode === 'frame'}
                                    <div class="range-label"><Label for="relief">{$_('route-frame-relief')}</Label><output for="relief">{design.relief.toFixed(1)}×</output></div>
                                    <Slider type="single" min={0.5} max={2} step={0.1} value={design.relief} onValueChange={(value) => design.relief = value} thumbProps={{ 'id': "relief", 'aria-label': $_('route-frame-relief') }} />
                                    <div class="range-captions"><span>{$_('route-frame-subtle')}</span><span>{$_('route-frame-bold')}</span></div>
                                {/if}
                                {#if outputMode === 'poster'}
                                    <Separator class="control-separator" />
                                    <Label>{$_('route-frame-overlay-markers')}</Label>
                                    <div class="map-style-options" role="group" aria-label={$_('route-frame-overlay-markers')}>
                                        {#each overlayMarkerOptions as style}
                                            <Button variant={markerStyle === style ? 'secondary' : 'outline'} class="map-style-button" data-testid={`overlay-marker-${style}`} aria-pressed={markerStyle === style} onclick={() => setOverlayMarkerStyle(style)} disabled={exportState !== 'idle'}>{$_(`route-frame-overlay-marker-${style}`)}</Button>
                                        {/each}
                                    </div>
                                {/if}
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('waypoints')}
                        <Accordion.Item value="waypoints" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">06</span>{$_('route-frame-section-waypoints')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                {#if outputMode === 'poster'}
                                    <div class="toggle-row"><Label for="waypoints-toggle">{$_('route-frame-waypoints-show')}</Label><Switch id="waypoints-toggle" data-testid="waypoints-toggle" checked={showWaypoints} onCheckedChange={(checked) => { showWaypoints = checked; if (!checked) waypointPickMode = false; }} disabled={exportState !== 'idle'} /></div>
                                    <Label class="overlay-sub-label">{$_('route-frame-waypoints-quick-label')}</Label>
                                    <div class="waypoint-quick-grid" role="group" aria-label={$_('route-frame-waypoints-quick-label')}>
                                        {#each BUILTIN_WAYPOINT_KINDS as kind}
                                            {@const active = hasBuiltinWaypointKind(kind)}
                                            {@const needsEle = (kind === 'peak' || kind === 'low') && !trackHasElevation}
                                            <Button
                                                variant={active ? 'secondary' : 'outline'}
                                                size="sm"
                                                class={`waypoint-quick-chip ${active ? 'chosen' : ''}`}
                                                data-testid={`waypoint-quick-${kind}`}
                                                aria-pressed={active}
                                                onclick={() => toggleBuiltinWaypoint(kind)}
                                                disabled={exportState !== 'idle' || needsEle}
                                            >
                                                <span class="waypoint-kind-dot" style:background={WAYPOINT_KIND_COLORS[kind]} aria-hidden="true"></span>
                                                <span>{$_(`route-frame-waypoints-kind-${kind}`)}</span>
                                            </Button>
                                        {/each}
                                    </div>
                                    <div class="waypoint-actions">
                                        <Button variant="outline" size="sm" class="waypoint-action-btn" data-testid="waypoint-add" onclick={addWaypointAtSmartSpot} disabled={exportState !== 'idle'}>
                                            <Plus size={15} aria-hidden="true" />{$_('route-frame-waypoints-add-custom')}
                                        </Button>
                                        <Button variant={waypointPickMode ? 'secondary' : 'outline'} size="sm" class={`waypoint-action-btn ${waypointPickMode ? 'chosen' : ''}`} data-testid="waypoint-pick-toggle" aria-pressed={waypointPickMode} onclick={() => { waypointPickMode = !waypointPickMode; if (waypointPickMode) { showWaypoints = true; photoPanMode = false; } }} disabled={exportState !== 'idle'}>
                                            <Crosshair size={15} aria-hidden="true" />{$_(waypointPickMode ? 'route-frame-waypoints-pick-cancel' : 'route-frame-waypoints-pick')}
                                        </Button>
                                    </div>
                                    {#if trackWaypointCandidates.length > 0}
                                        <Dialog.Root bind:open={() => trackWaypointPickerOpen, (open) => { if (!open || exportState === 'idle') trackWaypointPickerOpen = open; }}>
                                            <Dialog.Trigger disabled={exportState !== 'idle'}>
                                                {#snippet child({ props })}
                                                    <Button {...props} variant="outline" size="sm" class="waypoint-file-picker-btn" data-testid="waypoint-file-picker-open">
                                                        <span class="waypoint-file-picker-btn-label">
                                                            <MapPin size={15} aria-hidden="true" />
                                                            <span>{$_('route-frame-waypoints-from-track', { values: { count: trackWaypointCandidates.length } })}</span>
                                                        </span>
                                                        {#if pickedFileWaypointCount > 0}
                                                            <Badge variant="secondary" class="waypoint-file-picker-badge">{$_('route-frame-waypoints-from-track-selected', { values: { count: pickedFileWaypointCount } })}</Badge>
                                                        {/if}
                                                    </Button>
                                                {/snippet}
                                            </Dialog.Trigger>
                                            <Dialog.Content class="track-wpt-picker" data-testid="waypoint-file-picker-dialog" aria-describedby={undefined}>
                                                <div class="theme-picker-header">
                                                    <div class="track-wpt-picker-heading">
                                                        <Dialog.Title>{$_('route-frame-waypoints-picker-title')}</Dialog.Title>
                                                        <Badge variant="secondary">{$_('route-frame-waypoints-picker-count', { values: { count: waypoints.length } })}</Badge>
                                                    </div>
                                                    <Dialog.Close>
                                                        {#snippet child({ props })}
                                                            <Button {...props} variant="ghost" size="icon" class="theme-picker-close" aria-label={$_('route-frame-theme-picker-close')}><X size={20} aria-hidden="true" /></Button>
                                                        {/snippet}
                                                    </Dialog.Close>
                                                </div>
                                                <div class="track-wpt-picker-toolbar">
                                                    <div class="track-wpt-search-wrap">
                                                        <Search size={15} class="track-wpt-search-icon" aria-hidden="true" />
                                                        <Input
                                                            class="track-wpt-search-input"
                                                            data-testid="waypoint-file-search"
                                                            placeholder={$_('route-frame-waypoints-picker-search')}
                                                            bind:value={trackWaypointSearch}
                                                        />
                                                        {#if trackWaypointSearch}
                                                            <Button variant="ghost" size="icon" class="track-wpt-search-clear" onclick={() => { trackWaypointSearch = ''; }} aria-label="Clear">
                                                                <X size={14} aria-hidden="true" />
                                                            </Button>
                                                        {/if}
                                                    </div>
                                                    <p class="microcopy track-wpt-picker-hint">{$_('route-frame-waypoints-picker-hint')}</p>
                                                </div>
                                                <div class="track-wpt-picker-body" data-testid="waypoint-file-list">
                                                    {#if filteredTrackWaypointCandidates.length === 0}
                                                        <p class="track-wpt-picker-empty">{$_('route-frame-waypoints-picker-empty')}</p>
                                                    {:else}
                                                        <div class="track-wpt-option-list">
                                                            {#each filteredTrackWaypointCandidates as candidate, cIdx (candidate.key)}
                                                                {@const selected = isTrackWaypointSelected(candidate.key)}
                                                                <button
                                                                    type="button"
                                                                    class={`track-wpt-option ${selected ? 'chosen' : ''}`}
                                                                    data-testid={`waypoint-file-option-${cIdx}`}
                                                                    aria-pressed={selected}
                                                                    disabled={exportState !== 'idle'}
                                                                    onclick={() => toggleTrackWaypointCandidate(candidate)}
                                                                >
                                                                    <span class={`track-wpt-check ${selected ? 'checked' : ''}`} aria-hidden="true">
                                                                        {#if selected}<Check size={12} strokeWidth={3} />{/if}
                                                                    </span>
                                                                    <span class="track-wpt-option-main">
                                                                        <span class="track-wpt-option-name">{candidate.raw.name}</span>
                                                                        <span class="track-wpt-option-meta">
                                                                            {candidate.distanceKm.toFixed(1)} km{#if candidate.elevation !== null} · {Math.round(candidate.elevation)} m{/if}
                                                                        </span>
                                                                    </span>
                                                                </button>
                                                            {/each}
                                                        </div>
                                                    {/if}
                                                </div>
                                                <div class="track-wpt-picker-footer">
                                                    <Button variant="default" size="sm" onclick={() => { trackWaypointPickerOpen = false; }}>
                                                        {$_('route-frame-waypoints-picker-done')}
                                                    </Button>
                                                </div>
                                            </Dialog.Content>
                                        </Dialog.Root>
                                    {/if}
                                    {#if waypointPickMode}
                                        <p class="microcopy waypoint-pick-banner" role="status">{$_('route-frame-waypoints-pick-hint')}</p>
                                    {/if}
                                    {#if waypoints.length > 0}
                                        <div class="waypoint-list" data-testid="waypoint-list">
                                            {#each waypoints as item, index (item.id)}
                                                {@const kind = item.kind ?? 'custom'}
                                                {@const isEndpoint = kind === 'start' || kind === 'end'}
                                                {@const badgeColor = kind === 'custom' ? (routeColorMode === 'custom' ? routeColor : currentTheme.palette.route) : WAYPOINT_KIND_COLORS[kind]}
                                                <div class="waypoint-card" data-testid={`waypoint-item-${index}`} data-waypoint-kind={kind}>
                                                    <div class="waypoint-card-top">
                                                        <span class="waypoint-kind-pill" title={$_(`route-frame-waypoints-kind-${kind}`)}>
                                                            <span class="waypoint-kind-dot" style:background={badgeColor} aria-hidden="true"></span>
                                                            {#if kind !== 'custom'}<span>{$_(`route-frame-waypoints-kind-${kind}`)}</span>{/if}
                                                        </span>
                                                        <Input
                                                            class="waypoint-name-input"
                                                            data-testid={`waypoint-name-${index}`}
                                                            maxlength={40}
                                                            placeholder={$_(isEndpoint ? 'route-frame-waypoints-endpoint-placeholder' : 'route-frame-waypoints-name-placeholder')}
                                                            value={item.name}
                                                            oninput={(event) => updateWaypointName(item.id, event.currentTarget.value)}
                                                            disabled={exportState !== 'idle'}
                                                        />
                                                        <Button variant="ghost" size="icon" class="waypoint-delete-btn" data-testid={`waypoint-remove-${index}`} aria-label={$_('route-frame-waypoints-remove')} onclick={() => removeWaypoint(item.id)} disabled={exportState !== 'idle'}>
                                                            <Trash2 size={15} aria-hidden="true" />
                                                        </Button>
                                                    </div>
                                                    <div class="waypoint-card-meta">
                                                        <span class="waypoint-meta-text">
                                                            {(item.distanceKm ?? 0).toFixed(2)} km{#if item.elevation !== null} · {Math.round(item.elevation)} m{/if}
                                                        </span>
                                                        {#if item.elevation !== null && waypointHasVisibleLabel(item)}
                                                            <label class="waypoint-ele-toggle">
                                                                <input type="checkbox" checked={item.showElevation !== false} onchange={(event) => toggleWaypointElevation(item.id, event.currentTarget.checked)} disabled={exportState !== 'idle'} />
                                                                <span>{$_('route-frame-waypoints-show-ele')}</span>
                                                            </label>
                                                        {/if}
                                                    </div>
                                                    {#if kind === 'custom'}
                                                        <div class="waypoint-slider-row">
                                                            <span class="waypoint-slider-label">{$_('route-frame-waypoints-position')}</span>
                                                            <Slider
                                                                type="single"
                                                                min={0}
                                                                max={100}
                                                                step={1}
                                                                value={Math.round(item.progress * 100)}
                                                                onValueChange={(value) => slideWaypointProgress(item.id, value)}
                                                                onValueCommit={(value) => slideWaypointProgress(item.id, value, true)}
                                                                disabled={exportState !== 'idle'}
                                                                thumbProps={{ 'data-testid': `waypoint-progress-${index}`, 'aria-label': $_('route-frame-waypoints-position') }}
                                                            />
                                                            <output>{Math.round(item.progress * 100)}%</output>
                                                        </div>
                                                    {/if}
                                                </div>
                                            {/each}
                                        </div>
                                    {/if}
                                    <p class="microcopy">{$_('route-frame-waypoints-drag-hint')}</p>
                                {:else}
                                    <p class="microcopy overlay-frame-note">{$_('route-frame-overlay-poster-only')}</p>
                                {/if}
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('typography')}
                        <Accordion.Item value="typography" class="editor-section">
                            <Accordion.Trigger level={2} class="section-trigger"><span class="section-title"><span class="step">07</span>{$_('route-frame-section-typography')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                {#if outputMode === 'poster'}
                                    <Label>{$_('route-frame-typography-layout')}</Label>
                                    <ToggleGroup.Root type="single" bind:value={() => effectiveTypographyLayout, (value) => { if (value === 'stacked' || value === 'split' || value === 'hud') selectTypographyLayout(value); }} class="style-mode-toggle" aria-label={$_('route-frame-typography-layout')} disabled={exportState !== 'idle'}>
                                        {#each typographyLayoutOptions as layoutOption}
                                            <ToggleGroup.Item value={layoutOption} data-testid={`layout-${layoutOption}`}>{$_(`route-frame-layout-${layoutOption}`)}</ToggleGroup.Item>
                                        {/each}
                                    </ToggleGroup.Root>
                                    {#if hudActive}
                                        <div class="hud-extra-controls" data-testid="overlay-controls">
                                            <div class="toggle-row"><Label for="overlay-title-toggle">{$_('route-frame-overlay-show-title')}</Label><Switch id="overlay-title-toggle" data-testid="overlay-title-toggle" checked={resolvedOverlay.showTitle} onCheckedChange={(checked) => { overlay = { ...overlay, showTitle: checked }; activePreset = null; }} disabled={exportState !== 'idle'} /></div>
                                            <div class="copy-fields overlay-manual-inputs">
                                                <Label for="overlay-weather">{$_('route-frame-overlay-weather')}</Label>
                                                <Input id="overlay-weather" data-testid="overlay-weather" maxlength={32} placeholder={$_('route-frame-overlay-weather-placeholder')} value={overlay.weatherText ?? ''} oninput={(event) => { overlay = { ...overlay, weatherText: event.currentTarget.value }; }} disabled={exportState !== 'idle'} />
                                            </div>
                                            <div class="overlay-reset-row">
                                                <Button variant="ghost" size="sm" data-testid="overlay-reset-layout" onclick={resetOverlayLayout} disabled={exportState !== 'idle'}>{@render icon('reset', 14)}{$_('route-frame-overlay-reset-layout')}</Button>
                                            </div>
                                            <p class="microcopy">{$_(geoLocked ? 'route-frame-overlay-geo-locked-hint' : 'route-frame-overlay-drag-hint')}</p>
                                        </div>
                                    {/if}
                                    <Separator class="control-separator" />
                                {/if}
                                <p class="subsection-heading">{$_('route-frame-typography-content')}</p>
                                <div class="copy-fields">
                                    <Label for="frame-title">{$_('route-frame-title')}</Label><Input id="frame-title" data-testid="frame-title" maxlength={80} bind:value={design.title} oninput={() => titleEditRevision++} />
                                    <Label for="frame-subtitle">{$_('route-frame-subtitle')}</Label><Input id="frame-subtitle" data-testid="frame-subtitle" maxlength={120} bind:value={design.subtitle} oninput={() => { subtitleEdited = true; subtitleEditRevision++; }} />
                                </div>
                                <div class="toggle-row"><Label for="difficulty-toggle">{$_('route-frame-show-difficulty')}</Label><Switch id="difficulty-toggle" data-testid="difficulty-toggle" checked={design.showDifficulty ?? false} onCheckedChange={(checked) => { design.showDifficulty = checked; }} disabled={exportState !== 'idle'} /></div>
                                {#if design.showDifficulty}
                                    <div class="difficulty-picker sub-controls" data-testid="difficulty-picker">
                                        <div class="difficulty-stars-row">
                                            <div class="difficulty-stars" role="group" aria-label={$_('route-frame-difficulty-stars-label')}>
                                                {#each difficultyLevels as level}
                                                    {@const filled = level <= activeDifficultyLevel}
                                                    <button
                                                        type="button"
                                                        class={`difficulty-star-btn ${filled ? 'filled' : ''}`}
                                                        data-testid={`difficulty-star-${level}`}
                                                        aria-label={$_('route-frame-difficulty-star-n', { values: { stars: level } })}
                                                        aria-pressed={design.difficultyLevel === level}
                                                        onclick={() => { design.difficultyLevel = level; }}
                                                        disabled={exportState !== 'idle'}
                                                    >
                                                        <Star size={16} fill={filled ? 'currentColor' : 'none'} strokeWidth={1.8} aria-hidden="true" />
                                                    </button>
                                                {/each}
                                            </div>
                                            <div class="difficulty-meta-actions">
                                                <Badge variant="secondary" data-testid="difficulty-level-badge">{getFrameTypographyLabels(language).difficultyLevels[activeDifficultyLevel - 1]}</Badge>
                                                {#if design.difficultyLevel}
                                                    <Button variant="ghost" size="sm" class="difficulty-auto-btn" data-testid="difficulty-auto-reset" onclick={() => { design.difficultyLevel = null; }} disabled={exportState !== 'idle'}>{$_('route-frame-difficulty-auto')}</Button>
                                                {/if}
                                                {#if design.difficultyPosition}
                                                    <Button variant="ghost" size="sm" class="difficulty-auto-btn" data-testid="difficulty-pos-reset" onclick={() => { design.difficultyPosition = null; }} disabled={exportState !== 'idle'}>{$_('route-frame-difficulty-reset-pos')}</Button>
                                                {/if}
                                            </div>
                                        </div>
                                        <p class="microcopy">{$_('route-frame-difficulty-score-hint', { values: { score: autoDifficulty.score.toFixed(2) } })}</p>
                                    </div>
                                {/if}
                                <div class="toggle-row"><Label for="stats-toggle">{$_('route-frame-stats')}</Label><Switch id="stats-toggle" bind:checked={design.showStats} /></div>
                                {#if design.showStats}
                                    <div class="sub-controls shared-stats-picker">
                                        <div class="range-label overlay-stats-header"><Label>{$_('route-frame-overlay-stats-picker')}</Label><output>{activeSelectedStats.length} / {OVERLAY_MAX_STATS}</output></div>
                                        <div class="overlay-stats-chips" role="group" aria-label={$_('route-frame-overlay-stats-picker')}>
                                            {#each availableStatIds as statId}
                                                {@const selected = activeSelectedStats.includes(statId)}
                                                <Button
                                                    variant={selected ? 'secondary' : 'outline'}
                                                    class={`overlay-stat-chip ${selected ? 'chosen' : ''}`}
                                                    data-testid={`overlay-stat-${statId}`}
                                                    aria-pressed={selected}
                                                    onclick={() => toggleVisibleStat(statId)}
                                                    disabled={exportState !== 'idle' || (!selected && activeSelectedStats.length >= OVERLAY_MAX_STATS)}
                                                >{$_(`route-frame-overlay-stat-${statId}`)}</Button>
                                            {/each}
                                        </div>
                                        <p class="microcopy overlay-manual-note">{$_('route-frame-overlay-stats-note')}</p>
                                    </div>
                                {/if}
                                <Separator class="control-separator" />
                                <p class="subsection-heading">{$_('route-frame-typography-readability')}</p>
                                {#if outputMode === 'poster'}
                                    <Label>{$_('route-frame-overlay-ink')}</Label>
                                    <div class="map-style-options ink-mode-options" role="group" aria-label={$_('route-frame-overlay-ink')}>
                                        {#each overlayInkOptions as mode}
                                            <Button variant={inkMode === mode ? 'secondary' : 'outline'} class="map-style-button" data-testid={`overlay-ink-${mode}`} aria-pressed={inkMode === mode} onclick={() => setOverlayInkMode(mode)} disabled={exportState !== 'idle'}>{$_(`route-frame-overlay-ink-${mode}`)}</Button>
                                        {/each}
                                    </div>
                                {/if}
                                <div class="mask-controls sub-controls">
                                    <div class="range-label"><Label for="mask-opacity">{$_('route-frame-mask-opacity')}</Label><output for="mask-opacity">{design.maskOpacity ?? 100}%</output></div>
                                    <Slider type="single" min={0} max={100} step={5} value={design.maskOpacity ?? 100} onValueChange={changeMaskOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "mask-opacity", 'data-testid': "mask-opacity", 'aria-label': $_('route-frame-mask-opacity'), 'aria-valuetext': $_('route-frame-mask-opacity-value', { values: { value: design.maskOpacity ?? 100 } }) }} />
                                </div>
                                {#if outputMode === 'poster'}
                                    <Label class="overlay-sub-label">{$_('route-frame-text-effect')}</Label>
                                    <div class="map-style-options" role="group" aria-label={$_('route-frame-text-effect')}>
                                        {#each textEffectOptions as effectOption}
                                            <Button variant={textEffect === effectOption ? 'secondary' : 'outline'} class="map-style-button" data-testid={`text-effect-${effectOption}`} aria-pressed={textEffect === effectOption} onclick={() => setTextEffect(effectOption)} disabled={exportState !== 'idle'}>{$_(`route-frame-text-effect-${effectOption}`)}</Button>
                                        {/each}
                                    </div>
                                    {#if textEffect !== 'none'}
                                        <div class="sub-controls">
                                            <div class="range-label"><Label for="text-effect-strength">{$_('route-frame-text-effect-strength')}</Label><output for="text-effect-strength">{textEffectStrength}%</output></div>
                                            <Slider type="single" min={0} max={100} step={5} value={textEffectStrength} onValueChange={changeTextEffectStrength} disabled={exportState !== 'idle'} thumbProps={{ 'id': "text-effect-strength", 'data-testid': "text-effect-strength", 'aria-label': $_('route-frame-text-effect-strength'), 'aria-valuetext': $_('route-frame-text-effect-strength-value', { values: { value: textEffectStrength } }) }} />
                                        </div>
                                    {/if}
                                {/if}
                            </Accordion.Content>
                        </Accordion.Item>
                        {/if}
                    </Accordion.Root>
                    <section class="tool-guide" aria-labelledby="route-frame-guide-title">
                        <h2 id="route-frame-guide-title">{$_('route-frame-guide-heading')}</h2>
                        <p>{$_('route-frame-guide-intro')}</p>
                        {#each ['formats', 'export', 'privacy'] as topic}
                            <details>
                                <summary>{$_(`route-frame-guide-${topic}-question`)}</summary>
                                <p>{$_(`route-frame-guide-${topic}-answer`)}</p>
                            </details>
                        {/each}
                    </section>
                </div>
            </ScrollArea.Root>
{/snippet}

<BitsConfig defaultPortalTo="#route-frame-portals">
<main class="studio route-frame-ui" data-testid="route-frame-studio" data-output-mode={outputMode} data-poster-style={hudActive ? 'outdoor-overlay' : 'editorial'} data-typography-style={resolvedAppearance.typographyStyle} data-typography-layout={resolvedAppearance.typographyLayout} data-text-effect={resolvedAppearance.textEffect} data-route-color-mode={resolvedAppearance.routeColorMode} data-poster-ratio={posterRatio} data-ready={previewReady ? 'true' : 'false'} data-webgl={webglUnavailable ? 'unavailable' : 'available'} data-map-style={design.mapStyle ?? 'vector'} data-map-status={mapStatus} data-map-provider={mapStatus === 'ready' && design.showMap && design.mapStyle === 'satellite' ? satelliteDetails?.provider : undefined} data-contour-status={contourStatus} data-terrain-overlay-status={terrainOverlayStatus} data-terrain3d-status={terrainStatus} data-theme={design.theme}>
    <h1 class="sr-only">{$_('route-frame-heading')}</h1>
    <div class="workspace">
        {#if !isMobile.current}
        <aside class="editor" aria-label={$_('route-frame-editor')}>
            <header class="editor-header">
                <div class="brand-row">
                    <a class="wordmark" href="/" aria-label={$_('route-frame-back')} data-sveltekit-reload>
                        <span class="brand-mark">{@render icon('mountain', 23)}</span>
                        <span><strong>TraceBloom</strong><small>{$_('route-frame-name')}</small></span>
                    </a>
                    <div class="header-actions">
                        <Button variant="ghost" size="sm" class="language" onclick={changeLanguage} aria-label={$_('route-frame-language')}>{@render icon('globe', 16)}{language === 'zh' ? 'EN' : '中文'}</Button>
                        <Button variant="ghost" size="icon" class="about-author" data-testid="about-author" aria-label={$_('route-frame-about-author')} title={$_('route-frame-about-author')} aria-haspopup="dialog" aria-expanded={aboutOpen} onclick={() => aboutOpen = true}><Info size={18} strokeWidth={1.7} aria-hidden="true" /></Button>
                    </div>
                </div>
                {@render outputModeControls()}
            </header>

            {@render editorControls()}

            <footer class="export-area">
                {@render previewStatus()}
                <div class="export-buttons">
                    {#if outputMode === 'poster'}
                        <Button class="export-button" data-testid="export-poster" onclick={exportImage} disabled={posterExportDisabled} aria-busy={exportState === 'poster'}>{#if exportState === 'poster'}<LoaderCircle size={18} class="loading-spinner" aria-hidden="true" />{:else}{@render icon('download', 18)}{/if}{exportState === 'poster' ? $_('route-frame-exporting') : $_('route-frame-export-poster')}</Button>
                        <Button variant="outline" class="export-button export-psd-button" data-testid="export-psd" onclick={exportPsd} disabled={posterExportDisabled} aria-busy={exportState === 'psd'}>{#if exportState === 'psd'}<LoaderCircle size={17} class="loading-spinner" aria-hidden="true" />{:else}<Layers size={17} aria-hidden="true" />{/if}{exportState === 'psd' ? $_('route-frame-exporting-psd') : $_('route-frame-export-psd')}</Button>
                    {:else}
                        <Button class="export-button" data-testid="purchase-frame" aria-haspopup="dialog" aria-expanded={purchaseOpen} onclick={() => purchaseOpen = true}><ShoppingBag size={18} aria-hidden="true" />{$_('route-frame-purchase-frame')}</Button>
                        {@render medalFrameButton()}
                    {/if}
                </div>
                {#if exportNotice}<p class="export-message" class:error={exportNotice === 'error' || exportNotice === 'psd-error'} role="status" data-testid="export-notice">{$_(`route-frame-export-${exportNotice}`)}</p>{/if}
            </footer>
        </aside>
        {/if}

        <section class="preview-column" aria-label={$_(outputMode === 'poster' ? 'route-frame-poster-preview' : 'route-frame-preview')}>
            <p class="sr-only" role="status" aria-atomic="true">{previewLoading ? $_(previewLoadingLabel) : previewFailed ? $_('route-frame-preview-error') : $_('route-frame-ready')}</p>
            <section class="preview-shell" class:dark-preview={currentTheme.isDark} aria-label={$_(outputMode === 'poster' ? 'route-frame-poster-preview' : 'route-frame-preview')}>
                {#if isMobile.current}
                    <div class="mobile-mode-switch" data-testid="mobile-mode-switch">{@render outputModeControls()}</div>
                    <div class="mobile-header-actions">
                        <Button variant="ghost" size="sm" class="mobile-language" data-testid="mobile-language" onclick={changeLanguage} aria-label={$_('route-frame-language')}>{language === 'zh' ? 'EN' : '中文'}</Button>
                        <Button variant="ghost" size="icon" class="mobile-about" data-testid="about-author" aria-label={$_('route-frame-about-author')} title={$_('route-frame-about-author')} aria-haspopup="dialog" aria-expanded={aboutOpen} onclick={() => aboutOpen = true}><Info size={18} strokeWidth={1.7} aria-hidden="true" /></Button>
                    </div>
                {/if}
                <div class="scene-wrap" data-testid="preview-canvas" aria-busy={previewLoading}>
                    {#if outputMode === 'frame' && !webglUnavailable}
                        {#key mapRevision}<FramePreview bind:this={preview} {track} {design} {view} {language} onready={(ready) => sceneReady = ready} onerror={() => { webglUnavailable = true; sceneReady = false; terrainStatus = 'off'; }} onmapstatus={(status) => { mapStatus = status; if (status !== 'ready') satelliteDetails = undefined; }} onsatellitedetails={(details) => satelliteDetails = details} oncontourstatus={(status, intervalM) => { contourStatus = status; contourIntervalM = intervalM; if (status !== 'unavailable') contourFailure = undefined; }} onterrainstatus={(status) => { terrainStatus = status; if (status !== 'unavailable') terrainFailure = undefined; }} onterrainoverlaystatus={(status) => { terrainOverlayStatus = status; if (status !== 'unavailable') terrainOverlayFailure = undefined; }} oncontourfailure={(failure) => contourFailure = failure} onterrainfailure={(failure) => terrainFailure = failure} onterrainoverlayfailure={(failure) => terrainOverlayFailure = failure} />{/key}
                    {:else}
                        <PosterPreview
                            bind:this={posterPreview}
                            bind:animationCanvas
                            {animationActive}
                            src={fallbackImage}
                            alt={$_('route-frame-poster-alt')}
                            updating={previewLoading}
                            {language}
                            hudDragActive={hudActive}
                            routeDragActive={hudActive && !geoLocked}
                            difficultyDragActive={Boolean(design.showDifficulty && difficultyBadgeMetrics)}
                            hudBounds={overlayDragBounds?.hud}
                            routeBounds={overlayDragBounds?.route}
                            difficultyBounds={difficultyBadgeMetrics?.bounds}
                            routeScale={resolvedOverlay.routeBox.scale}
                            photoPanCapable={photoPanMetrics.capable}
                            {photoPanMode}
                            photoPanRatioX={photoPanMetrics.panRatioX}
                            photoPanRatioY={photoPanMetrics.panRatioY}
                            photoOffsetX={design.photoOffsetX ?? 0}
                            photoOffsetY={design.photoOffsetY ?? 0}
                            {waypointHandles}
                            {waypointPickMode}
                            snapWaypointAnchor={snapWaypointAnchorOnCanvas}
                            onHudMove={moveOverlayHud}
                            onRouteMove={moveOverlayRoute}
                            onRouteScale={scaleOverlayRoute}
                            onDifficultyMove={moveDifficultyBadge}
                            onPhotoPan={panPhotoBackground}
                            onWaypointLabelMove={moveWaypointLabel}
                            onWaypointAnchorMove={moveWaypointAnchor}
                            onWaypointPick={addWaypointFromCanvasPick}
                        />
                        {#if posterPreviewError}<div class="preview-error" role="alert"><p>{$_('route-frame-preview-error')}</p><Button variant="outline" onclick={retryPreview}>{$_('route-frame-preview-retry')}</Button></div>{/if}
                    {/if}
                    {#if outputMode === 'poster' && !animationActive && posterReady && !previewFailed}
                        <Button
                            variant="secondary"
                            size="sm"
                            class="animation-fab"
                            data-testid="animation-toggle"
                            onclick={openAnimationPreview}
                            disabled={importing || photoImporting || exportState !== 'idle'}
                        >
                            <Play size={14} fill="currentColor" aria-hidden="true" />
                            {$_('route-frame-animation-open')}
                        </Button>
                    {/if}
                    {#if outputMode === 'poster' && animationActive}
                        <div class="animation-bar" data-testid="animation-bar" role="region" aria-label={$_('route-frame-animation-open')}>
                            <div class="animation-bar-top">
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    class="animation-icon-btn"
                                    data-testid="animation-play-pause"
                                    onclick={toggleAnimationPlayPause}
                                    disabled={animationPreparing || animationBusy}
                                    aria-label={$_(animationPlaying ? 'route-frame-animation-pause' : 'route-frame-animation-play')}
                                >
                                    {#if animationPlaying}<Pause size={16} aria-hidden="true" />{:else}<Play size={16} fill="currentColor" aria-hidden="true" />{/if}
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    class="animation-icon-btn"
                                    data-testid="animation-replay"
                                    onclick={replayAnimation}
                                    disabled={animationPreparing || animationBusy}
                                    aria-label={$_('route-frame-animation-replay')}
                                >
                                    <RotateCcw size={15} aria-hidden="true" />
                                </Button>
                                <input
                                    type="range"
                                    class="animation-scrubber"
                                    data-testid="animation-scrubber"
                                    min={0}
                                    max={animationTotalDuration}
                                    step={0.02}
                                    value={animationElapsedSec}
                                    aria-label={$_('route-frame-animation-scrub')}
                                    oninput={(event) => scrubAnimation(Number(event.currentTarget.value))}
                                    disabled={animationPreparing || animationBusy}
                                />
                                <span class="animation-time" data-testid="animation-time">
                                    {animationElapsedSec.toFixed(1)}s / {animationTotalDuration.toFixed(1)}s
                                </span>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    class="animation-icon-btn"
                                    data-testid="animation-close"
                                    onclick={closeAnimationPreview}
                                    aria-label={$_('route-frame-animation-close')}
                                >
                                    <X size={16} aria-hidden="true" />
                                </Button>
                            </div>
                            <div class="animation-bar-bottom">
                                <div class="animation-options">
                                    <div class="animation-durations" role="group" aria-label={$_('route-frame-animation-duration')}>
                                        {#each ANIMATION_DURATION_PRESETS as sec}
                                            <button
                                                type="button"
                                                class="animation-chip"
                                                class:chosen={animationDurationSec === sec}
                                                data-testid={`animation-duration-${sec}`}
                                                aria-pressed={animationDurationSec === sec}
                                                onclick={() => setAnimationDuration(sec)}
                                                disabled={animationBusy}
                                            >{sec}s</button>
                                        {/each}
                                    </div>
                                    <button
                                        type="button"
                                        class="animation-chip"
                                        class:chosen={animationShowPulse}
                                        data-testid="animation-pulse-toggle"
                                        aria-pressed={animationShowPulse}
                                        onclick={() => { animationShowPulse = !animationShowPulse; }}
                                        disabled={animationBusy}
                                    >{$_('route-frame-animation-pulse')}</button>
                                    {#if !hudActive && design.showStats}
                                        <button
                                            type="button"
                                            class="animation-chip"
                                            class:chosen={animationSyncElevation}
                                            data-testid="animation-elevation-toggle"
                                            aria-pressed={animationSyncElevation}
                                            onclick={() => { animationSyncElevation = !animationSyncElevation; }}
                                            disabled={animationBusy}
                                        >{$_('route-frame-animation-elevation')}</button>
                                    {/if}
                                    {#if hudActive || design.showStats}
                                        <button
                                            type="button"
                                            class="animation-chip"
                                            class:chosen={animationSyncStats}
                                            data-testid="animation-stats-toggle"
                                            aria-pressed={animationSyncStats}
                                            onclick={() => { animationSyncStats = !animationSyncStats; }}
                                            disabled={animationBusy}
                                        >{$_('route-frame-animation-stats')}</button>
                                    {/if}
                                </div>
                                <div class="animation-exports">
                                    {#if animationBusy}
                                        <span class="animation-progress-text" data-testid="animation-export-progress" role="status">
                                            <LoaderCircle size={14} class="loading-spinner" aria-hidden="true" />
                                            {$_('route-frame-animation-exporting', { values: { percent: animationExportPercent } })}
                                        </span>
                                        <Button variant="outline" size="sm" class="animation-action-btn" data-testid="animation-export-cancel" onclick={cancelAnimationExport}>
                                            {$_('route-frame-animation-cancel')}
                                        </Button>
                                    {:else}
                                        <Button
                                            size="sm"
                                            class="animation-action-btn"
                                            data-testid="export-animation-mp4"
                                            onclick={() => exportAnimation('mp4')}
                                            disabled={animationPreparing || posterExportDisabled}
                                        >
                                            <Film size={14} aria-hidden="true" />
                                            {$_('route-frame-animation-export-mp4')}
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            class="animation-action-btn"
                                            data-testid="export-motion-photo"
                                            onclick={() => exportAnimation('motion')}
                                            disabled={animationPreparing || posterExportDisabled}
                                        >
                                            <Sparkles size={14} aria-hidden="true" />
                                            {$_('route-frame-animation-export-motion')}
                                        </Button>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            class="animation-action-btn"
                                            data-testid="export-ios-live-photo"
                                            onclick={() => exportAnimation('ios-live')}
                                            disabled={animationPreparing || posterExportDisabled}
                                        >
                                            <Sparkles size={14} aria-hidden="true" />
                                            {$_('route-frame-animation-export-ios-live')}
                                        </Button>
                                    {/if}
                                </div>
                            </div>
                            {#if animationPreparing}
                                <p class="animation-status" role="status">{$_('route-frame-animation-preparing')}</p>
                            {:else if animationNotice}
                                <p class="animation-status" class:error={animationNotice === 'error' || animationNotice === 'motion-unsupported' || animationNotice === 'ios-live-unsupported'} data-testid="animation-notice" role="status">{$_(`route-frame-animation-${animationNotice}`)}</p>
                            {/if}
                        </div>
                    {/if}
                    {#if previewLoading}
                        <div class="preview-loading" data-testid="preview-loading" aria-hidden="true">
                            <div class="preview-loading-content">
                                <LoaderCircle size={28} strokeWidth={1.8} class="loading-spinner" />
                                <span>{$_(previewLoadingLabel)}</span>
                            </div>
                        </div>
                    {/if}
                </div>
            </section>
            {#if isMobile.current && ((mapStatus === 'unavailable' && design.showMap) || (outputMode === 'frame' && webglUnavailable))}<aside class="canvas-notice">{@render previewStatus()}</aside>{/if}
        </section>
    </div>
    {#if isMobile.current}
        <nav class="mobile-dock" data-testid="mobile-tools" aria-label={$_('route-frame-editor')}>
            {#if outputMode === 'frame'}{@render medalFrameButton()}{/if}
            <div class="mobile-tool-pill">
                {#each mobileTools as tool}
                    <Button variant="ghost" size="icon" class="mobile-tool" data-testid={`mobile-tool-${tool.id}`} aria-label={$_(tool.label)} aria-haspopup="dialog" aria-expanded={mobileSettingsOpen && mobileTool === tool.id} aria-controls="mobile-settings-sheet" onclick={(event) => openMobileTool(tool.id, event.currentTarget)}>
                        <tool.icon size={22} strokeWidth={1.7} aria-hidden="true" /><span class="sr-only">{$_(tool.label)}</span>
                    </Button>
                {/each}
            </div>
            {#if outputMode === 'poster'}
                <Button size="icon" class="mobile-download" data-testid="mobile-download" aria-label={exportState !== 'idle' ? $_('route-frame-exporting') : $_('route-frame-export-poster')} aria-busy={exportState !== 'idle'} disabled={posterExportDisabled} onclick={exportImage}>
                    {#if exportState !== 'idle'}<LoaderCircle size={25} class="loading-spinner" aria-hidden="true" />{:else}<Download size={25} strokeWidth={2.2} aria-hidden="true" />{/if}
                </Button>
            {:else}
                <Button size="icon" class="mobile-download" data-testid="purchase-frame" aria-label={$_('route-frame-purchase-frame')} aria-haspopup="dialog" aria-expanded={purchaseOpen} onclick={() => purchaseOpen = true}><ShoppingBag size={25} strokeWidth={2.2} aria-hidden="true" /></Button>
            {/if}
        </nav>
        {#if exportNotice}<p class="mobile-export-message" class:error={exportNotice === 'error' || exportNotice === 'psd-error'} role="status" data-testid="export-notice">{$_(`route-frame-export-${exportNotice}`)}</p>{/if}
        <Sheet.Root bind:open={mobileSettingsOpen}>
            <Sheet.Content side="bottom" id="mobile-settings-sheet" data-testid="mobile-settings-sheet" class="mobile-settings-sheet" showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={(event) => { event.preventDefault(); if (mobileReturnFocus?.isConnected) mobileReturnFocus.focus(); }}>
                <Sheet.Header class="mobile-sheet-header">
                    <Sheet.Title>{$_(mobileSheetTitle)}</Sheet.Title>
                    <div class="mobile-sheet-actions">
                        <Button variant="ghost" size="icon" data-testid="mobile-settings-close" aria-label={$_('route-frame-mobile-close')} onclick={() => mobileSettingsOpen = false}><X size={20} aria-hidden="true" /></Button>
                    </div>
                </Sheet.Header>
                {@render editorControls()}
            </Sheet.Content>
        </Sheet.Root>
    {/if}
    <Input bind:ref={photoFileInput} type="file" class="hidden" accept="image/jpeg,image/png,image/webp" data-testid="photo-file" aria-label={$_('route-frame-photo-add')} onchange={pickPhoto} disabled={photoImporting || exportState !== 'idle'} />
    <CreatorDialogs bind:purchaseOpen bind:medalOpen bind:aboutOpen />
    <SaveImageDialog bind:image={saveImage} returnFocus={exportReturnFocus} />
    <div id="route-frame-portals"></div>
</main>
</BitsConfig>

<style>
    .studio { width: 100%; min-height: 100dvh; height: 100dvh; overflow: clip; color: var(--ui-foreground); background: #f6f5f3; font-family: 'IBMPlexSans', 'PingFang SC', 'Microsoft YaHei', sans-serif; line-height: 1.5; }
    .studio :global(.workspace) { display: grid; grid-template-columns: 380px minmax(0, 1fr); height: 100%; min-height: 0; }
    .studio :global(.editor) { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-height: 0; min-width: 0; background: white; border-right: 1px solid var(--ui-border); }
    .studio :global(.editor-header) { padding: 22px 24px 17px; border-bottom: 1px solid #f1eeec; }
    .studio :global(.brand-row) { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .studio :global(.wordmark) { display: flex; align-items: center; gap: 11px; min-width: 0; color: var(--ui-foreground); text-decoration: none; }
    .studio :global(.brand-mark) { display: grid; place-items: center; flex-shrink: 0; width: 40px; height: 40px; border-radius: 11px; color: var(--ui-primary-foreground); background: var(--ui-primary); box-shadow: 0 3px 8px var(--ui-primary-tint); }
    .studio :global(.wordmark strong) { display: block; font-size: 19px; font-weight: 650; letter-spacing: -.65px; line-height: 1.1; }
    .studio :global(.wordmark small) { display: block; margin-top: 4px; color: #78716c; font-size: 11px; letter-spacing: 1.2px; }
    .studio :global(.language) { gap: 6px; color: #78716c; padding-inline: 8px; }
    .studio :global(.header-actions) { display: flex; align-items: center; flex-shrink: 0; gap: 2px; }
    .studio :global(.header-actions button) { min-height: 44px; }
    .studio :global(.about-author) { width: 44px; min-width: 44px; padding: 0; color: #78716c; }
    .studio :global(.editor-scroll) { height: 100%; min-height: 0; }
    .studio :global(.editor-content) { padding: 4px 24px 22px; }
    .studio :global(.tool-guide) { margin-top: 22px; color: #57534e; font-size: 13px; line-height: 1.8; }
    .studio :global(.tool-guide h2) { margin: 0 0 8px; color: var(--ui-foreground); font-size: 14px; font-weight: 600; }
    .studio :global(.tool-guide p) { margin: 0 0 12px; }
    .studio :global(.tool-guide details) { border-top: 1px solid var(--ui-border); }
    .studio :global(.tool-guide summary) { min-height: 44px; padding-block: 10px; cursor: pointer; font-weight: 500; }
    .studio :global(.tool-guide summary:focus-visible) { outline: 2px solid var(--ui-primary); outline-offset: 2px; border-radius: 3px; }
    .studio :global(.editor-section) { border-bottom: 1px solid var(--ui-border); }
    .studio :global(.section-trigger) { padding-block: 18px; color: #3f3f46; font-size: 14px; font-weight: 600; text-decoration: none; gap: 10px; }
    .studio :global(.section-trigger:hover) { text-decoration: none; color: var(--ui-primary-text); }
    .studio :global(.section-title) { display: flex; align-items: center; gap: 10px; }
    .studio :global(.step) { display: grid; place-items: center; width: 24px; height: 24px; color: #78716c; background: var(--ui-primary-soft); font-size: 10px; font-weight: 500; border-radius: 6px; font-variant-numeric: tabular-nums; }
    .studio :global(.section-content) { padding-bottom: 22px; overflow: visible; }
    .studio :global(.source-tabs) { gap: 12px; }
    .studio :global(.source-tabs-list) { width: 100%; height: auto; min-height: 46px; padding: 3px; }
    .studio :global(.source-tabs-list [role="tab"]) { min-height: 44px; height: auto; padding: 8px; font-size: 12px; }
    .studio :global(.source-tabs-list [role="tab"][data-state="active"]) { color: var(--ui-primary-text); }
    .studio :global(.source-tab-content) { min-width: 0; }
    .studio :global(.track-link-form) { display: grid; gap: 8px; min-width: 0; }
    .studio :global(.track-link-form label) { display: flex; align-items: center; gap: 7px; color: var(--ui-foreground); font-size: 13px; }
    .studio :global(.track-link-form input) { min-width: 0; height: 44px; font-size: 14px; }
    .studio :global(.track-link-form .microcopy) { margin: 0; color: #78716c; font-size: 12px; }
    .studio :global(.track-link-actions) { display: flex; gap: 8px; }
    .studio :global(.track-link-actions button) { min-height: 44px; height: auto; white-space: normal; }
    .studio :global(.track-link-submit) { flex: 1; }
    .studio :global(.track-link-status) { margin: 0; color: var(--ui-primary-text); font-size: 12px; }
    .studio :global(.track-link-status:empty) { display: none; }
    .studio :global(.dropzone) { display: grid; grid-template-columns: 35px minmax(0, 1fr); align-content: center; gap: 4px 12px; width: 100%; height: auto; min-height: 96px; padding: 16px 14px; border: 1px dashed #e9cbbe; background: #fffaf7; white-space: normal; text-align: left; box-shadow: none; }
    .studio :global(.dropzone:hover), .studio :global(.dropzone.drag-active) { background: var(--ui-primary-soft); border-color: var(--ui-primary); }
    .studio :global(.upload-icon) { display: grid; grid-row: 1 / 3; place-items: center; width: 35px; height: 35px; background: white; border: 1px solid var(--ui-border); border-radius: 9px; color: var(--ui-primary-text); }
    .studio :global(.dropzone strong) { font-size: 13px; font-weight: 500; color: var(--ui-primary-text); }
    .studio :global(.dropzone small) { font-size: 11px; font-weight: 400; color: #a8a29e; }
    .studio :global(.track-summary) { margin-top: 12px; padding: 12px; background: #faf9f8; border: 1px solid var(--ui-border); border-radius: 9px; }
    .studio :global(.track-name) { display: flex; align-items: center; gap: 7px; color: #57534e; }
    .studio :global(.track-name strong) { min-width: 0; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
    .studio :global(.track-name svg) { flex-shrink: 0; }
    .studio :global(.track-meta) { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 2px; }
    .studio :global(.point-count) { color: #a8a29e; font-size: 11px; }
    .studio :global(.sample-button) { height: auto; min-height: 28px; padding: 0; font-size: 11px; color: var(--ui-primary-text); }
    .studio :global(.track-summary dl) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 12px 0 0; padding-top: 12px; border-top: 1px solid var(--ui-border); gap: 8px; }
    .studio :global(.track-summary dt) { font-size: 10px; color: #a8a29e; margin: 0 0 4px; }
    .studio :global(.track-summary dd) { margin: 0; font-size: 16px; line-height: 1.3; font-weight: 600; letter-spacing: -.4px; color: #44403c; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .studio :global(.track-summary dd span) { font-size: 10px; font-weight: 400; color: #78716c; letter-spacing: 0; }
    .studio :global(.track-summary dd.unknown) { font-size: 13px; font-weight: 400; }
    .studio :global(.current-theme) { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 14px 0 12px; color: #78716c; font-size: 12px; }
    .studio :global(.section-meta-row) { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .studio :global(.subsection-heading) { margin: 0 0 10px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; color: #78716c; text-transform: uppercase; }
    .studio :global(.route-color-swatches) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
    .studio :global(.route-color-swatch) { width: 26px; height: 26px; padding: 0; border-radius: 50%; border: 1.5px solid rgba(24, 24, 27, 0.18); cursor: pointer; transition: transform 0.12s ease, box-shadow 0.12s ease; }
    .studio :global(.route-color-swatch:hover) { transform: scale(1.08); }
    .studio :global(.route-color-swatch.chosen) { box-shadow: 0 0 0 2px white, 0 0 0 4px var(--ui-primary); }
    .studio :global(.route-color-picker) { position: relative; display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; border: 1.5px dashed #a8a29e; color: #57534e; font-size: 14px; font-weight: 600; cursor: pointer; overflow: hidden; }
    .studio :global(.route-color-picker input) { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
    .studio :global(.waypoint-quick-grid) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 6px; }
    .studio :global(.waypoint-quick-chip) { justify-content: flex-start; gap: 7px; height: auto; min-height: 34px; padding: 6px 10px; font-size: 12px; font-weight: 500; border-radius: 7px; box-shadow: none; }
    .studio :global(.waypoint-quick-chip.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.waypoint-kind-dot) { width: 9px; height: 9px; flex-shrink: 0; border-radius: 50%; border: 1.5px solid white; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.14); }
    .studio :global(.waypoint-kind-pill) { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; font-size: 11px; font-weight: 600; color: #57534e; white-space: nowrap; }
    .studio :global(.waypoint-actions) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
    .studio :global(.waypoint-action-btn) { gap: 6px; height: auto; min-height: 36px; font-size: 12px; }
    .studio :global(.waypoint-action-btn.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.waypoint-file-picker-btn) { width: 100%; justify-content: space-between; gap: 8px; height: auto; min-height: 36px; margin-top: 8px; padding: 6px 10px; font-size: 12px; }
    .studio :global(.waypoint-file-picker-btn-label) { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .studio :global(.waypoint-file-picker-badge) { flex-shrink: 0; font-size: 11px; }
    .studio :global(.track-wpt-picker) { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 0; width: min(520px, calc(100vw - 32px)); max-width: none; max-height: min(680px, calc(100dvh - 32px)); padding: 0; overflow: hidden; border-radius: 18px; background: white; }
    .studio :global(.track-wpt-picker-heading) { display: flex; align-items: center; gap: 10px; min-width: 0; flex-wrap: wrap; }
    .studio :global(.track-wpt-picker-toolbar) { padding: 12px 18px 10px; border-bottom: 1px solid var(--ui-border); background: #faf9f8; }
    .studio :global(.track-wpt-search-wrap) { position: relative; display: flex; align-items: center; }
    .studio :global(.track-wpt-search-icon) { position: absolute; left: 10px; color: #a8a29e; pointer-events: none; }
    .studio :global(.track-wpt-search-input) { padding-left: 32px; padding-right: 32px; background: white; font-size: 13px; }
    .studio :global(.track-wpt-search-clear) { position: absolute; right: 4px; width: 28px; height: 28px; color: #78716c; }
    .studio :global(.track-wpt-picker-hint) { margin: 6px 0 0; }
    .studio :global(.track-wpt-picker-body) { min-height: 160px; overflow-y: auto; overscroll-behavior: contain; padding: 10px 18px 14px; }
    .studio :global(.track-wpt-picker-empty) { margin: 28px 0; text-align: center; font-size: 13px; color: #78716c; }
    .studio :global(.track-wpt-option-list) { display: grid; gap: 6px; }
    .studio :global(.track-wpt-option) { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 11px; border: 1px solid var(--ui-border); border-radius: 9px; background: white; text-align: left; cursor: pointer; transition: border-color 0.12s ease, background-color 0.12s ease; }
    .studio :global(.track-wpt-option:hover:not(:disabled)) { border-color: var(--ui-primary); background: var(--ui-primary-soft); }
    .studio :global(.track-wpt-option.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.track-wpt-option:disabled) { opacity: 0.48; cursor: not-allowed; }
    .studio :global(.track-wpt-check) { display: grid; place-items: center; width: 18px; height: 18px; flex-shrink: 0; border: 1.5px solid #c7c2bc; border-radius: 5px; background: white; color: white; }
    .studio :global(.track-wpt-check.checked) { border-color: var(--ui-primary); background: var(--ui-primary); }
    .studio :global(.track-wpt-option-main) { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex: 1; min-width: 0; }
    .studio :global(.track-wpt-option-name) { font-size: 13px; font-weight: 500; color: #292524; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .studio :global(.track-wpt-option-meta) { flex-shrink: 0; font-size: 11px; color: #78716c; font-variant-numeric: tabular-nums; }
    .studio :global(.track-wpt-picker-footer) { display: flex; justify-content: flex-end; padding: 10px 18px; border-top: 1px solid var(--ui-border); background: white; }
    .studio :global(.waypoint-pick-banner) { padding: 8px 10px; border-radius: 7px; background: var(--ui-primary-soft); color: var(--ui-primary-text); border: 1px solid var(--ui-primary-tint); }
    .studio :global(.waypoint-list) { display: grid; gap: 8px; margin-top: 10px; }
    .studio :global(.waypoint-card) { display: grid; gap: 7px; padding: 9px 10px; border: 1px solid var(--ui-border); border-radius: 9px; background: #faf9f8; }
    .studio :global(.waypoint-card-top) { display: flex; align-items: center; gap: 6px; }
    .studio :global(.waypoint-name-input) { flex: 1; min-width: 0; height: 34px; font-size: 13px; background: white; }
    .studio :global(.waypoint-delete-btn) { width: 32px; height: 32px; flex-shrink: 0; color: #78716c; }
    .studio :global(.waypoint-delete-btn:hover) { color: #b45a40; }
    .studio :global(.waypoint-card-meta) { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: #78716c; font-variant-numeric: tabular-nums; }
    .studio :global(.waypoint-ele-toggle) { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; color: #57534e; }
    .studio :global(.waypoint-ele-toggle input) { accent-color: var(--ui-primary); }
    .studio :global(.waypoint-slider-row) { display: grid; grid-template-columns: auto minmax(0, 1fr) 34px; align-items: center; gap: 8px; }
    .studio :global(.waypoint-slider-label) { font-size: 11px; color: #78716c; white-space: nowrap; }
    .studio :global(.waypoint-slider-row output) { text-align: right; font-size: 11px; color: var(--ui-primary-text); font-variant-numeric: tabular-nums; }
    .studio :global(.difficulty-picker) { margin-bottom: 6px; padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px; background: #faf9f8; }
    .studio :global(.difficulty-stars-row) { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .studio :global(.difficulty-stars) { display: inline-flex; align-items: center; gap: 2px; }
    .studio :global(.difficulty-star-btn) { display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: #c7c2bc; cursor: pointer; transition: color 0.12s ease, transform 0.12s ease, background-color 0.12s ease; }
    .studio :global(.difficulty-star-btn:hover) { background: var(--ui-primary-soft); color: var(--ui-primary); transform: scale(1.08); }
    .studio :global(.difficulty-star-btn.filled) { color: #f59e0b; }
    .studio :global(.difficulty-meta-actions) { display: inline-flex; align-items: center; gap: 6px; }
    .studio :global(.difficulty-auto-btn) { height: 24px; padding: 0 7px; font-size: 11px; color: #78716c; }
    .studio :global(.studio-presets) { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .studio :global(.studio-preset-pill) { gap: 6px; height: auto; min-height: 32px; padding: 5px 10px; font-size: 12px; font-weight: 500; border-radius: 999px; box-shadow: none; }
    .studio :global(.studio-preset-pill.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.studio-preset-dot) { width: 11px; height: 11px; flex-shrink: 0; border-radius: 50%; border: 1px solid rgba(0, 0, 0, 0.14); }
    .studio :global(.style-mode-toggle) { width: 100%; margin: 8px 0 6px; }
    .studio :global(.style-mode-toggle > *) { flex: 1; }
    .studio :global(.ink-mode-options) { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .studio :global(.hud-extra-controls) { display: grid; gap: 6px; margin-top: 8px; }
    .studio :global(.overlay-frame-note) { margin: 0 0 12px; }
    .studio :global(.overlay-panel) { display: grid; gap: 6px; }
    .studio :global(.overlay-presets) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 6px; }
    .studio :global(.overlay-preset-card) { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; width: 100%; height: auto; padding: 10px; text-align: left; white-space: normal; border-radius: 8px; box-shadow: none; }
    .studio :global(.overlay-preset-card.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.overlay-preset-card strong) { font-size: 13px; font-weight: 600; line-height: 1.3; }
    .studio :global(.overlay-preset-card small) { font-size: 11px; font-weight: 400; color: #78716c; line-height: 1.35; }
    .studio :global(.overlay-photo-cta) { margin-top: 2px; }
    .studio :global(.overlay-palette-grid) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin: 6px 0 4px; }
    .studio :global(.overlay-palette-card) { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: 100%; height: auto; padding: 8px 9px 7px; background: white; border: 1px solid var(--ui-border); border-radius: 8px; box-shadow: none; }
    .studio :global(.overlay-palette-card:hover) { background: var(--ui-primary-soft); border-color: var(--ui-primary); }
    .studio :global(.overlay-palette-card.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.overlay-palette-bar) { display: block; width: 100%; height: 9px; border-radius: 999px; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08); }
    .studio :global(.overlay-palette-name) { font-size: 11px; font-weight: 500; line-height: 1.2; text-align: center; color: #44403c; }
    .studio :global(.overlay-palette-card.chosen .overlay-palette-name) { color: var(--ui-primary-text); font-weight: 600; }
    .studio :global(.overlay-sub-label) { margin-top: 10px; }
    .studio :global(.overlay-reset-row) { display: flex; justify-content: flex-end; margin-top: 4px; }
    .studio :global(.overlay-reset-row button) { gap: 5px; color: #78716c; }
    .studio :global(.overlay-manual-note) { margin: 6px 0 10px; }
    .studio :global(.overlay-stats-header) { margin-top: 2px; }
    .studio :global(.overlay-stats-chips) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 4px; }
    .studio :global(.overlay-stat-chip) { min-width: 0; height: auto; min-height: 34px; padding: 6px 8px; font-size: 12px; font-weight: 500; border-radius: 7px; box-shadow: none; }
    .studio :global(.overlay-stat-chip.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.overlay-manual-inputs) { gap: 8px; }
    .studio :global(.theme-options) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; padding: 2px 4px 4px 1px; }
    .studio :global(.theme-option) { position: relative; display: flex; flex-direction: column; align-items: stretch; justify-content: start; gap: 0; width: 100%; height: auto; padding: 4px; overflow: hidden; white-space: normal; background: white; border: 1px solid var(--ui-border); border-radius: 7px; box-shadow: none; }
    .studio :global(.theme-option:hover) { background: var(--ui-primary-soft); border-color: var(--ui-primary); }
    .studio :global(.theme-option.chosen) { border-color: var(--ui-primary); box-shadow: 0 0 0 1px var(--ui-primary); background: var(--ui-primary-soft); }
    .studio :global(.theme-preview) { position: relative; display: block; overflow: hidden; width: 100%; height: 48px; border-radius: 3px; }
    .studio :global(.theme-preview svg) { width: 100%; height: 100%; }
    .studio :global(.theme-check) { position: absolute; right: 4px; bottom: 4px; display: grid; place-items: center; width: 17px; height: 17px; color: var(--ui-primary-foreground); background: var(--ui-primary); border-radius: 50%; }
    .studio :global(.theme-colors) { display: flex; gap: 3px; padding: 6px 3px 0; }
    .studio :global(.theme-colors span) { height: 4px; flex: 1; border-radius: 2px; }
    .studio :global(.theme-name) { display: block; padding: 5px 1px 3px; font-size: 10px; font-weight: 400; line-height: 1.4; text-align: center; color: #57534e; overflow-wrap: anywhere; }
    .studio :global(.theme-other-preview) { display: grid; place-items: center; color: var(--ui-primary); background: var(--ui-primary-soft); }
    .studio :global(.theme-other-preview svg) { width: 24px; height: 24px; }
    .studio :global(.theme-picker) { grid-template-rows: auto minmax(0, 1fr); gap: 0; width: min(720px, calc(100vw - 32px)); max-width: none; max-height: calc(100dvh - 32px); padding: 0; overflow: hidden; border-radius: 18px; background: white; }
    .studio :global(.theme-picker-header) { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 14px 12px 22px; border-bottom: 1px solid var(--ui-border); }
    .studio :global(.theme-picker-header [data-slot='dialog-title']) { margin: 0; }
    .studio :global(.theme-picker-close) { width: 44px; height: 44px; flex-shrink: 0; }
    .studio :global(.theme-picker-body) { min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 18px 22px 22px; }
    .studio :global(.theme-picker-options) { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .studio :global(.theme-picker .theme-preview) { height: 64px; }
    .studio :global(.theme-picker .theme-name) { font-size: 12px; }
    .studio :global(.copy-fields) { display: grid; gap: 9px; }
    .studio :global(.copy-fields input + label) { margin-top: 7px; }
    .studio :global(.toggle-row) { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 44px; padding-block: 5px; }
    .studio :global(.copy-fields + .toggle-row) { margin-top: 14px; }
    .studio :global(.toggle-row label) { flex: 1; cursor: pointer; line-height: 1.5; }
    .studio :global(.map-landmarks-switch) { min-width: 44px; min-height: 44px; justify-content: flex-end; }
    .studio :global(.map-landmark-categories) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 8px; }
    .studio :global(.map-landmark-category) { min-height: 44px; height: auto; padding: 7px 6px; font-size: 12px; line-height: 1.3; white-space: normal; text-align: center; }
    .studio :global(.map-landmark-category[aria-pressed='true']) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); }
    .studio :global(.map-landmark-color-row) { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .studio :global(.map-landmark-color-row label) { flex: 1; line-height: 1.4; }
    .studio :global(.map-landmark-color-input) { width: 44px; height: 44px; flex-shrink: 0; padding: 5px; cursor: pointer; }
    .studio :global(.map-landmark-color-reset) { min-height: 44px; height: auto; }
    .studio :global(.map-style-options), .studio :global(.finish-options) { display: flex; gap: 8px; margin: 8px 0 4px; }
    .studio :global(.map-style-button), .studio :global(.finish-button) { min-width: 0; flex: 1; height: auto; min-height: 36px; padding-inline: 8px; font-size: 12px; white-space: normal; }
    .studio :global(.finish-options) { margin-top: 12px; }
    .studio :global(.finish-swatch) { width: 13px; height: 13px; flex-shrink: 0; border-radius: 50%; border: 1px solid #0000000f; }
    .studio :global(.finish-swatch.black) { background: #25211f; }
    .studio :global(.finish-swatch.oak) { background: #c99d65; }
    .studio :global(.finish-swatch.white) { background: #eee9dc; }
    .studio :global(.sub-controls) { padding: 4px 0 0; }
    .studio :global(.control-separator) { margin-block: 14px; }
    .studio :global(.range-label) { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin: 17px 0 6px; }
    .studio :global(.range-label output) { color: var(--ui-primary-text); font-size: 12px; font-variant-numeric: tabular-nums; }
    .studio :global(.range-captions) { display: flex; justify-content: space-between; gap: 10px; margin-top: 3px; color: #a8a29e; font-size: 11px; }
    .studio :global(.field-group) { display: grid; gap: 10px; }
    .studio :global(.ratio-presets) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); width: 100%; gap: 8px; padding: 0; border-radius: 0; background: transparent; }
    .studio :global(.ratio-preset) { display: flex; flex-direction: column; gap: 5px; min-width: 0; min-height: 100px; height: auto; padding: 12px 4px 10px; border: 1px solid var(--ui-border); border-radius: 9px; background: white; color: #78716c; box-shadow: none; }
    .studio :global(.ratio-preset:hover) { background: var(--ui-primary-soft); border-color: var(--ui-primary); }
    .studio :global(.ratio-preset[data-state='on']) { color: var(--ui-primary-text); background: var(--ui-primary-soft); border-color: var(--ui-primary); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.ratio-preview) { display: grid; place-items: center; width: 36px; height: 32px; }
    .studio :global(.ratio-preview > span) { display: block; border: 1.4px solid currentColor; border-radius: 2px; background: linear-gradient(145deg, transparent 55%, var(--ui-primary-tint) 55%); }
    .studio :global(.ratio-preset strong) { font-size: 13px; font-weight: 600; line-height: 1.35; }
    .studio :global(.ratio-preset small) { color: #78716c; font-size: 11px; line-height: 1.35; font-weight: 400; white-space: nowrap; }
    .studio :global(.resolution-fields) { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: end; gap: 10px; margin-top: 16px; }
    .studio :global(.resolution-field) { display: grid; gap: 7px; min-width: 0; }
    .studio :global(.resolution-field label) { font-size: 12px; color: #57534e; }
    .studio :global(.resolution-field input) { font-variant-numeric: tabular-nums; }
    .studio :global(.resolution-times) { align-self: end; display: grid; place-items: center; min-height: 36px; color: #a8a29e; }
    .studio :global(.canvas-resolution) { margin: 2px 0 0; text-align: right; color: #78716c; font-size: 12px; font-variant-numeric: tabular-nums; }
    .studio :global(.size-select) { width: 100%; }
    .studio :global(.contour-status) { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px; margin: 10px 0 0; color: #78716c; font-size: 12px; line-height: 1.6; }
    .studio :global(.contour-status.contour-warning), .studio :global(.map-warning) { color: #a16e39; }
    .studio :global(.contour-status button) { height: auto; padding: 0; font-size: inherit; }
    .studio :global(.photo-controls) { display: flex; align-items: center; gap: 8px; }
    .studio :global(.photo-button) { flex: 1; }
    .studio :global(.photo-pan-actions) { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .studio :global(.photo-pan-btn) { flex: 1; gap: 6px; height: 34px; font-size: 12px; }
    .studio :global(.photo-pan-btn.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); box-shadow: 0 0 0 1px var(--ui-primary); }
    .studio :global(.photo-pan-reset) { height: 34px; padding: 0 8px; font-size: 12px; color: #78716c; }
    .studio :global(.track-photo-trigger-btn) { width: 100%; justify-content: space-between; gap: 8px; height: auto; min-height: 38px; margin-top: 8px; padding: 6px 10px; font-size: 12px; }
    .studio :global(.track-photo-trigger-label) { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
    .studio :global(.track-photo-trigger-thumb) { width: 20px; height: 20px; border-radius: 4px; object-fit: cover; flex-shrink: 0; border: 1px solid rgba(24, 24, 27, 0.14); }
    .studio :global(.track-photo-trigger-badge) { max-width: 112px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex-shrink: 0; font-size: 11px; }
    .studio :global(.track-photo-dialog) { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 0; width: min(760px, calc(100vw - 32px)); max-width: none; max-height: min(740px, calc(100dvh - 32px)); padding: 0; overflow: hidden; border-radius: 18px; background: white; }
    .studio :global(.track-photo-dialog-heading) { display: flex; align-items: center; gap: 10px; min-width: 0; flex-wrap: wrap; }
    .studio :global(.track-photo-dialog-toolbar) { padding: 12px 20px 10px; border-bottom: 1px solid var(--ui-border); background: #faf9f8; }
    .studio :global(.track-photo-dialog-hint) { margin: 6px 0 0; }
    .studio :global(.track-photo-dialog-toolbar > .track-photo-dialog-hint:first-child) { margin-top: 0; }
    .studio :global(.track-photo-dialog-error) { margin: 6px 0 0; }
    .studio :global(.track-photo-dialog-body) { min-height: 220px; overflow-y: auto; overscroll-behavior: contain; padding: 16px 20px 18px; }
    .studio :global(.track-photo-grid) { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .studio :global(.track-photo-card) { display: flex; flex-direction: column; padding: 0; border: 1.5px solid var(--ui-border); border-radius: 9px; background: white; overflow: hidden; cursor: pointer; text-align: left; transition: border-color 0.14s ease, box-shadow 0.14s ease, transform 0.12s ease; }
    .studio :global(.track-photo-card:hover:not(:disabled)) { border-color: var(--ui-primary); transform: translateY(-1px); box-shadow: 0 4px 12px rgba(28, 25, 23, 0.08); }
    .studio :global(.track-photo-card.chosen) { border-color: var(--ui-primary); box-shadow: 0 0 0 1.5px var(--ui-primary); }
    .studio :global(.track-photo-card.failed) { opacity: 0.72; }
    .studio :global(.track-photo-card:disabled) { cursor: not-allowed; opacity: 0.6; }
    .studio :global(.track-photo-thumb) { position: relative; display: block; width: 100%; aspect-ratio: 4 / 3; background: #e7e5e4; overflow: hidden; }
    .studio :global(.track-photo-thumb.pending) { background: linear-gradient(90deg, #e7e5e4 25%, #f5f5f4 50%, #e7e5e4 75%); background-size: 200% 100%; animation: track-photo-shimmer 1.4s ease-in-out infinite; }
    .studio :global(.track-photo-thumb img) { display: block; width: 100%; height: 100%; object-fit: cover; }
    .studio :global(.track-photo-fallback) { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; width: 100%; height: 100%; padding: 6px; color: #78716c; font-size: 11px; text-align: center; }
    .studio :global(.track-photo-overlay) { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(24, 24, 27, 0.45); color: white; }
    .studio :global(.track-photo-badge) { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 999px; background: var(--ui-primary); color: white; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28); }
    .studio :global(.track-photo-label) { display: block; padding: 6px 8px; font-size: 11px; line-height: 1.3; color: #44403c; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .studio :global(.track-photo-card.chosen .track-photo-label) { color: var(--ui-primary-text); font-weight: 600; background: var(--ui-primary-soft); }
    .studio :global(.track-photo-more) { width: 100%; margin-top: 14px; height: 34px; font-size: 12px; color: #57534e; }
    .studio :global(.track-photo-dialog-footer) { display: flex; justify-content: flex-end; align-items: center; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--ui-border); background: white; }
    @keyframes track-photo-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
    .studio :global(.microcopy) { color: #a8a29e; font-size: 11px; line-height: 1.75; margin: 8px 0 0; }
    .studio :global(.error-note) { color: #b35e43; font-size: 12px; margin: 9px 0 0; }
    .studio :global(.export-area) { padding: 18px 24px 16px; border-top: 1px solid var(--ui-border); background: #fffffffa; z-index: 10; }
    .studio :global(.export-buttons) { display: flex; flex-direction: column; gap: 8px; }
    .studio :global(.export-button) { width: 100%; height: auto; min-height: 48px; gap: 10px; font-size: 14px; font-weight: 500; border-radius: 9px; box-shadow: 0 4px 10px var(--ui-primary-shadow); }
    .studio :global(.export-psd-button) { min-height: 40px; font-size: 13px; box-shadow: none; }
    .studio :global(.medal-frame-button) { min-height: 44px; border-color: var(--ui-primary-disabled); color: var(--ui-primary-text); box-shadow: none; }
    .studio :global(.medal-frame-button:hover) { background: var(--ui-primary-soft); }
    .studio :global(.contour-status button), .studio :global(.preview-error button) { color: var(--ui-primary-text); }
    .studio :global(.export-message) { margin: 8px 0 0; text-align: center; font-size: 12px; color: #577545; }
    .studio :global(.export-message.error) { color: #b45a40; }
    .studio :global(.preview-column) { position: relative; display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; }
    .studio :global(.output-modes) { flex-shrink: 0; }
    .studio :global([data-slot='toggle-group']) { min-height: 40px; padding: 4px; gap: 2px; border-radius: 8px; background: #ece9e7; }
    .studio :global([data-slot='toggle-group-item']) { gap: 7px; height: auto; min-height: 32px; padding: 6px 14px; font-size: 12px; white-space: normal; border-radius: 5px; color: #78716c; }
    .studio :global([data-slot='toggle-group-item'][data-state='on']) { background: white; color: var(--ui-primary-text); box-shadow: 0 1px 3px #29252412; }
    .studio :global(.preview-shell) { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; overflow: hidden; background: #eeece9; }
    .studio :global(.scene-wrap) { position: relative; flex: 1; min-height: 0; }
    .studio :global(.preview-loading) { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; padding: 24px; pointer-events: none; }
    .studio :global(.preview-loading-content) { display: flex; flex-direction: column; align-items: center; gap: 12px; max-width: 100%; padding: 20px 24px; border: 1px solid var(--ui-border); border-radius: 12px; background: var(--ui-background); color: var(--ui-foreground); box-shadow: 0 8px 32px #29252414; text-align: center; font-size: 13px; line-height: 1.6; }
    .studio :global(.preview-loading-content svg) { color: var(--ui-primary-text); }
    .studio :global(.animation-fab) { position: absolute; top: 18px; right: 18px; z-index: 6; gap: 6px; height: 34px; padding: 0 13px; border-radius: 999px; background: rgba(255, 255, 255, 0.92); color: #292524; border: 1px solid rgba(41, 37, 36, 0.12); box-shadow: 0 4px 14px rgba(28, 25, 23, 0.12); backdrop-filter: blur(8px); font-size: 12px; font-weight: 600; }
    .studio :global(.animation-fab:hover:not(:disabled)) { background: white; color: var(--ui-primary-text); border-color: var(--ui-primary); }
    .studio :global(.animation-bar) { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 8; width: min(780px, calc(100% - 28px)); padding: 10px 14px; border-radius: 14px; background: rgba(255, 255, 255, 0.94); border: 1px solid rgba(41, 37, 36, 0.12); box-shadow: 0 10px 30px rgba(28, 25, 23, 0.18); backdrop-filter: blur(12px); display: grid; gap: 8px; }
    .studio :global(.animation-bar-top) { display: flex; align-items: center; gap: 6px; }
    .studio :global(.animation-icon-btn) { width: 30px; height: 30px; flex-shrink: 0; color: #292524; }
    .studio :global(.animation-scrubber) { flex: 1; min-width: 80px; accent-color: var(--ui-primary); cursor: pointer; }
    .studio :global(.animation-time) { flex-shrink: 0; font-size: 11px; color: #57534e; font-variant-numeric: tabular-nums; min-width: 68px; text-align: right; }
    .studio :global(.animation-bar-bottom) { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .studio :global(.animation-options) { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .studio :global(.animation-durations) { display: inline-flex; align-items: center; gap: 4px; }
    .studio :global(.animation-chip) { height: 26px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--ui-border); background: white; color: #57534e; font-size: 11px; font-weight: 500; cursor: pointer; transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease; }
    .studio :global(.animation-chip:hover:not(:disabled)) { border-color: var(--ui-primary); color: var(--ui-primary-text); }
    .studio :global(.animation-chip.chosen) { border-color: var(--ui-primary); background: var(--ui-primary-soft); color: var(--ui-primary-text); font-weight: 600; }
    .studio :global(.animation-chip:disabled) { opacity: 0.5; cursor: not-allowed; }
    .studio :global(.animation-exports) { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .studio :global(.animation-action-btn) { height: 30px; padding: 0 11px; gap: 5px; font-size: 12px; border-radius: 8px; }
    .studio :global(.animation-progress-text) { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-primary-text); font-weight: 500; font-variant-numeric: tabular-nums; }
    .studio :global(.animation-status) { margin: 0; font-size: 11px; color: #577545; text-align: center; }
    .studio :global(.animation-status.error) { color: #b45a40; }
    .studio :global(.loading-spinner) { flex-shrink: 0; animation: loading-spin 0.85s linear infinite; }
    @keyframes loading-spin { to { transform: rotate(360deg); } }
    .studio :global(.preview-error) { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; color: #986b3a; }
    .studio :global(.dark-preview:has(.frame-preview)) { background: #241d17; border-color: #3a3027; }
    .studio :global(.editor-header .output-modes) { width: 100%; margin-top: 20px; }
    .studio :global(.editor-header .output-modes > *) { flex: 1; }
    .studio :global(.canvas-view-controls .range-label) { margin-top: 0; }
    .studio :global(.canvas-view-controls button) { gap: 6px; }
    .studio :global(.view-presets) { width: 100%; }
    .studio :global(.view-presets > *) { flex: 1; padding-inline: 8px; }
    .studio :global(.output-status) { margin-bottom: 10px; color: #78716c; font-size: 11px; line-height: 1.6; }
    .studio :global(.output-status p) { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; margin: 0; }
    .studio :global(.output-status button) { height: auto; padding: 0 3px; font-size: inherit; }
    .studio :global(.fallback-note) { color: #a1794f; font-size: 12px; }
    @media (min-width: 1600px) { .studio :global(.workspace) { grid-template-columns: 400px minmax(0, 1fr); } }
    @media (max-width: 1100px) and (min-width: 801px) { .studio :global(.workspace) { grid-template-columns: 340px minmax(0, 1fr); } .studio :global(.editor-header), .studio :global(.editor-content), .studio :global(.export-area) { padding-inline: 20px; } }
    .studio :global(.mobile-dock) { display: none; }
    @media (max-width: 800px) {
        .studio { height: 100dvh; min-height: 100dvh; overflow: clip; background: #f7f5f3; }
        .studio :global(.workspace) { display: block; height: 100%; }
        .studio :global(.editor) { display: none; }
        .studio :global(.preview-column) { height: 100%; }
        .studio :global(.preview-shell) { height: 100%; min-height: 0; margin: 0; border: 0; border-radius: 0; background: radial-gradient(ellipse at 65% 25%, #fffcfa 0%, #f4eee9 70%, #eae4df 100%); }
        .studio :global(.scene-wrap) { width: 100%; height: 100%; }
        .studio :global(.mobile-mode-switch) { position: absolute; top: calc(16px + env(safe-area-inset-top)); left: 16px; z-index: 3; }
        .studio :global(.mobile-mode-switch .output-modes) { position: relative; isolation: isolate; min-height: 44px; padding: 0 4px; border: 0; border-radius: 999px; background: transparent; }
        .studio :global(.mobile-mode-switch .output-modes::before) { content: ''; position: absolute; inset: 4px 0; z-index: -1; border: 1px solid #ffffffd9; border-radius: inherit; background: #fffffff0; box-shadow: 0 4px 18px #2937470a; backdrop-filter: blur(18px); }
        .studio :global(.mobile-mode-switch [data-slot='toggle-group-item']) { position: relative; isolation: isolate; min-width: 62px; min-height: 44px; padding: 0 10px; border-radius: 999px; background: transparent; box-shadow: none; font-size: 12px; }
        .studio :global(.mobile-mode-switch [data-slot='toggle-group-item']::before) { content: ''; position: absolute; inset: 8px 0; z-index: -1; border-radius: inherit; }
        .studio :global(.mobile-mode-switch [data-slot='toggle-group-item'][data-state='on']::before) { background: var(--ui-primary-soft); box-shadow: 0 1px 3px var(--ui-primary-tint); }
        .studio :global(.mobile-header-actions) { position: absolute; isolation: isolate; top: calc(16px + env(safe-area-inset-top)); right: 16px; z-index: 3; display: flex; align-items: center; border-radius: 999px; }
        .studio :global(.mobile-header-actions::before) { content: ''; position: absolute; inset: 4px 0; z-index: -1; border: 1px solid #ffffffd9; border-radius: inherit; background: #fffffff0; box-shadow: 0 4px 18px #2937470a; backdrop-filter: blur(18px); }
        .studio :global(.mobile-language), .studio :global(.mobile-about) { min-width: 44px; min-height: 44px; padding: 0 10px; border: 0; border-radius: 999px; color: #57534e; background: transparent; font-size: 12px; }
        .studio :global(.mobile-about) { width: 44px; padding: 0; }
        .studio :global(.preview-shell:not(.dark-preview):has(.frame-preview)) { background: #dfd9cd; }
        .studio :global(.scene-wrap:has(.frame-preview)) { margin-block: calc(68px + env(safe-area-inset-top)) calc(144px + env(safe-area-inset-bottom)); }
        .studio :global(.frame-preview) { min-height: 0; mask-image: linear-gradient(transparent, black 1.5%, black 98.5%, transparent); }
        .studio[data-output-mode='frame'] :global(.poster-viewport) { padding-bottom: calc(144px + env(safe-area-inset-bottom)); }
        .studio :global(.canvas-notice) { position: absolute; inset: calc(76px + env(safe-area-inset-top)) 16px auto; z-index: 3; padding: 10px 14px; border-radius: 12px; background: #fffffff0; box-shadow: 0 4px 18px #1725360a; }
        .studio :global(.canvas-notice .output-status) { margin: 0; font-size: 12px; }
        .studio :global(.canvas-notice .output-status p) { justify-content: flex-start; }
        .studio :global(.canvas-notice button) { min-height: 44px; }
        .studio :global(.mobile-dock) { position: fixed; inset: auto auto calc(18px + env(safe-area-inset-bottom)) 50%; z-index: 30; display: flex; align-items: center; gap: 12px; width: min(calc(100% - 32px), 480px); transform: translateX(-50%); }
        .studio :global(.mobile-dock .medal-frame-button) { position: absolute; bottom: calc(100% + 12px); left: 50%; transform: translateX(-50%); width: max-content; max-width: 100%; gap: 7px; padding-inline: 18px; border-radius: 999px; font-size: 13px; box-shadow: 0 4px 18px #29374712; }
        .studio :global(.mobile-tool-pill) { display: flex; align-items: center; flex: 1; min-width: 0; height: 60px; padding: 4px 8px; border: 1px solid #ffffffd9; border-radius: 999px; background: #fffffff0; box-shadow: 0 12px 32px #29374712; backdrop-filter: blur(18px); }
        .studio :global(.mobile-tool) { flex: 1; width: auto; min-width: 44px; height: 48px; padding: 0; border-radius: 999px; color: #78716c; }
        .studio :global(.mobile-tool:hover), .studio :global(.mobile-tool[aria-expanded='true']) { color: var(--ui-primary-text); background: var(--ui-primary-soft); }
        .studio :global(.mobile-tool:focus-visible) { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
        .studio :global(.mobile-download) { flex: 0 0 60px; width: 60px; height: 60px; min-height: 60px; padding: 0; border-radius: 50%; color: var(--ui-primary-foreground); background: var(--ui-primary); box-shadow: 0 10px 28px var(--ui-primary-shadow); }
        .studio :global(.mobile-download:hover) { background: var(--ui-primary-hover); }
        .studio :global(.mobile-download:disabled) { background: var(--ui-primary-disabled); opacity: .7; }
        .studio :global(.mobile-export-message) { position: fixed; inset: auto 24px calc(94px + env(safe-area-inset-bottom)); z-index: 30; width: fit-content; max-width: calc(100% - 48px); margin: 0 auto; padding: 9px 15px; border-radius: 999px; background: #fffffff2; color: #36563e; box-shadow: 0 6px 24px var(--ui-primary-shadow); font-size: 13px; }
        .studio :global(.mobile-export-message.error) { color: #a84b44; }
        .studio :global([data-slot='sheet-overlay']) { background: #1c26336b; backdrop-filter: blur(2px); }
        .studio :global(.mobile-settings-sheet) { display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 0; width: 100%; height: min(78dvh, 760px); max-height: calc(100dvh - 16px - env(safe-area-inset-top)); padding: 0 0 max(14px, env(safe-area-inset-bottom)); overflow: hidden; border: 0; border-radius: 28px 28px 0 0; background: white; box-shadow: 0 -12px 48px #1824331a; }
        .studio :global(.mobile-sheet-header) { display: flex; align-items: center; justify-content: space-between; flex-direction: row; gap: 12px; padding: 18px 16px 14px 24px; border-bottom: 1px solid #eef1f4; }
        .studio :global(.mobile-sheet-header [data-slot='sheet-title']) { color: #292524; font-size: 18px; font-weight: 600; }
        .studio :global(.mobile-sheet-actions) { display: flex; align-items: center; gap: 2px; }
        .studio :global(.mobile-sheet-actions button) { min-width: 44px; min-height: 44px; }
        .studio :global(.mobile-sheet-actions .language) { color: #78716c; }
        .studio :global(.mobile-settings-sheet .editor-scroll) { height: 100%; min-height: 0; }
        .studio :global(.mobile-settings-sheet .editor-content) { padding: 22px 24px 18px; }
        .studio :global(.mobile-settings-sheet .section-trigger) { display: none; }
        .studio :global(.mobile-settings-sheet .step) { display: none; }
        .studio :global(.mobile-settings-sheet .editor-section + .editor-section) { padding-top: 18px; }
        .studio :global(.mobile-settings-sheet .editor-section:last-child) { border-bottom: 0; }
        .studio :global(.mobile-settings-sheet .section-content) { padding-bottom: 20px; }
        .studio :global(.mobile-settings-sheet .theme-preview) { height: 62px; }
        .studio :global(.mobile-settings-sheet .theme-name) { font-size: 12px; }
        .studio :global(.theme-picker-header) { padding-left: 18px; }
        .studio :global(.theme-picker-body) { padding: 14px 16px 18px; }
        .studio :global(.theme-picker-options) { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
        .studio :global(.theme-picker .theme-preview) { height: 56px; }
        .studio :global(.track-photo-dialog-toolbar) { padding: 10px 14px 8px; }
        .studio :global(.track-photo-dialog-body) { padding: 12px 14px 14px; }
        .studio :global(.track-photo-grid) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
        .studio :global(.track-photo-dialog-footer) { padding: 10px 14px; }
        .studio :global(.mobile-settings-sheet .track-summary dt) { font-size: 12px; }
        .studio :global(.mobile-settings-sheet .track-summary dd) { font-size: 18px; }
        .studio :global(.mobile-settings-sheet .track-name strong) { font-size: 14px; }
        .studio :global(.mobile-settings-sheet .track-meta) { min-height: 44px; }
        .studio :global(.mobile-settings-sheet .sample-button) { min-height: 44px; font-size: 12px; }
        .studio :global(.mobile-settings-sheet .point-count) { font-size: 12px; }
        .studio :global(.mobile-settings-sheet .map-style-button), .studio :global(.mobile-settings-sheet .finish-button) { min-height: 44px; font-size: 13px; }
        .studio :global(.mobile-settings-sheet [data-slot='toggle-group-item']) { min-height: 44px; padding: 8px 14px; font-size: 13px; }
        .studio :global(.animation-fab) { top: calc(62px + env(safe-area-inset-top)); right: 12px; }
        .studio :global(.animation-bar) { bottom: calc(88px + env(safe-area-inset-bottom)); padding: 9px 11px; }
        .studio :global(.mobile-settings-sheet .ratio-preset) { min-height: 102px; padding: 12px 4px 10px; gap: 5px; }
        .studio :global(.mobile-settings-sheet .ratio-preset small) { font-size: 12px; }
        .studio :global(.mobile-settings-sheet .toggle-row) { min-height: 52px; }
        .studio :global(.mobile-settings-sheet .dropzone strong) { font-size: 14px; }
        .studio :global(.mobile-settings-sheet .dropzone small), .studio :global(.mobile-settings-sheet .microcopy), .studio :global(.mobile-settings-sheet .range-captions) { font-size: 12px; }
    }
    @media (max-width: 360px) {
        .studio :global(.mobile-dock) { width: calc(100% - 24px); gap: 10px; }
        .studio :global(.mobile-tool-pill) { padding-inline: 4px; }
        .studio :global(.mobile-download) { flex-basis: 56px; width: 56px; height: 56px; min-height: 56px; }
        .studio :global(.mobile-tool) { min-width: 44px; }
        .studio :global(.mobile-settings-sheet .editor-content) { padding-inline: 20px; }
        .studio :global(.mobile-settings-sheet .theme-preview) { height: 48px; }
    }
    @media (prefers-reduced-motion: reduce) { .studio :global(*) { transition-duration: 0s !important; animation-duration: 0s !important; } .studio :global(.loading-spinner) { animation: none; } }
</style>
