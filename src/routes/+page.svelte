<script lang="ts">
    import { onDestroy, untrack } from 'svelte';
    import { MediaQuery } from 'svelte/reactivity';
    import { base } from '$app/paths';
    import { MapPin, SwatchBook, Layers, PanelsTopLeft, Download, ShoppingBag, LoaderCircle, Link, Info, X } from '@lucide/svelte';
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
    import { createSampleTrack, getFrameDisplayDurationSeconds, getFrameLayout } from '$lib/route-frame/track';
    import { readFrameTrackFile } from '$lib/route-frame/track-file';
    import { parse2buluTrackLink } from '$lib/route-frame/2bulu-link';
    import { prepareFrameTrack } from '$lib/route-frame/prepare';
    import { simplifyFrameDisplayTrack } from '$lib/route-frame/display';
    import { resolveFrameElevation } from '$lib/route-frame/terrain';
    import { resetFrameTerrainFailures } from '$lib/route-frame/contours';
    import { resetFrameMapFailures } from '$lib/route-frame/map';
    import { formatFrameJourneySubtitle, getFrameJourneyAnchor, getFrameJourneyDates, type FrameJourneyLocation } from '$lib/route-frame/journey';
    import { createFramePosterImage, downloadFramePoster, renderFramePoster } from '$lib/route-frame/poster';
    import { FRAME_POSTER_PRESETS, FRAME_POSTER_DEFAULT_LONG_EDGE, FRAME_POSTER_MIN_LONG_EDGE, FRAME_POSTER_MAX_LONG_EDGE, getFramePosterPixelDimensions } from '$lib/route-frame/canvas';
    import { CLASSIC_FRAME_THEMES, REFERENCE_FRAME_THEMES, getFrameTheme } from '$lib/route-frame/themes';
    import { localePreferenceCookie } from '$lib/i18n/preference';
    import type { FramePosterRatio, FrameContourStatus, FrameDesign, FrameFinish, FrameMapStyleMode, FrameSatelliteDetails, FrameTerrainFailure, FrameTerrainStatus, FrameTerrainStyle, FrameTheme, FrameView } from '$lib/route-frame/types';

    const siteShare = {
        title: '最美轨迹 · TraceBloom',
        description: '把徒步、骑行和旅行轨迹，变成值得收藏的地图海报。',
        url: 'https://trace-bloom.cqaiclub.online/',
        image: 'https://trace-bloom.cqaiclub.online/share/tracebloom-v1.png',
        imageAlt: '最美轨迹 TraceBloom 橙色山峰标志',
    };

    let track = $state(createSampleTrack());
    let trackFileInput = $state<HTMLInputElement | null>(null);
    let photoFileInput = $state<HTMLInputElement | null>(null);
    let openSections = $state(['source', 'style', 'layers', 'canvas']);
    const isMobile = new MediaQuery('(max-width: 800px)', false);
    type MobileTool = 'source' | 'style' | 'layers' | 'settings';
    let mobileTool = $state<MobileTool>('source');
    let mobileSettingsOpen = $state(false);
    let mobileReturnFocus: HTMLElement | undefined;
    const mobileToolSections: Record<MobileTool, string[]> = {
        source: ['source'], style: ['style'], layers: ['layers'], settings: ['canvas'],
    };
    const mobileTools = [
        { id: 'source', label: 'route-frame-mobile-source', title: 'route-frame-source', icon: MapPin },
        { id: 'style', label: 'route-frame-mobile-style', title: 'route-frame-style', icon: SwatchBook },
        { id: 'layers', label: 'route-frame-mobile-layers', title: 'route-frame-layers', icon: Layers },
        { id: 'settings', label: 'route-frame-mobile-settings', title: 'route-frame-mobile-settings-title', icon: PanelsTopLeft },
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
        relief: 1, routeWidth: 1.6, showStats: true,
        showMap: true, mapStyle: 'vector', mapContrast: 50, satelliteOpacity: 85,
        showContours: false, contourDensity: 3, showTerrainOverlay: false, terrainStyle: 'hillshade', terrainShading: 3,
        showTerrain3d: false, terrain3dStrength: 3, photoDataUrl: null,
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
    let posterRatio = $state<FramePosterRatio>('2:3');
    let posterLongEdge = $state(FRAME_POSTER_DEFAULT_LONG_EDGE);
    const posterResolution = $derived(getFramePosterPixelDimensions(posterRatio, posterLongEdge));
    const minimumResolution = $derived(getFramePosterPixelDimensions(posterRatio, FRAME_POSTER_MIN_LONG_EDGE));
    const maximumResolution = $derived(getFramePosterPixelDimensions(posterRatio, FRAME_POSTER_MAX_LONG_EDGE));
    const flatDesign: FrameDesign = $derived(outputMode === 'poster' ? { ...design, posterRatio } : { ...design });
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
    let photoImporting = $state(false);
    let uploadError = $state('');
    let photoError = $state(false);
    let exportState: 'idle' | 'poster' = $state('idle');
    let purchaseOpen = $state(false);
    let aboutOpen = $state(false);
    let exportNotice: 'success' | 'error' | null = $state(null);
    let saveImage = $state<{ src: string; fileName: string } | null>(null);
    let exportReturnFocus = $state<HTMLElement | undefined>();
    $effect(() => {
        if (exportNotice !== 'success') return;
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
    const mapReady = $derived(!design.showMap || !!design.photoDataUrl || (['ready'] as MapStatus[]).includes(mapStatus));
    const contoursReady = $derived(!design.showContours || contourStatus === 'ready' || contourStatus === 'empty');
    const terrainOverlayReady = $derived(!design.showTerrainOverlay || design.terrainShading === 0 || terrainOverlayStatus === 'ready' || terrainOverlayStatus === 'empty');
    const terrainReady = $derived(outputMode !== 'frame' || webglUnavailable || !design.showTerrain3d || terrainStatus === 'ready' || terrainStatus === 'empty');
    const previewReady = $derived(outputMode === 'poster' || webglUnavailable ? posterReady : sceneReady && terrainReady && terrainOverlayReady);
    const previewFailed = $derived((posterPreviewError && (outputMode === 'poster' || webglUnavailable)) || (design.showMap && !design.photoDataUrl && mapStatus === 'unavailable') || (design.showContours && contourStatus === 'unavailable') || (design.showTerrainOverlay && terrainOverlayStatus === 'unavailable') || (outputMode === 'frame' && !webglUnavailable && terrainStatus === 'unavailable'));
    const previewLoading = $derived(importing || photoImporting || (!previewReady && !previewFailed));
    const previewLoadingLabel = $derived.by(() => {
        if (importing) return linkFetching ? 'route-frame-link-fetching' : elevationImporting ? 'route-frame-importing-elevation' : 'route-frame-importing';
        if (photoImporting) return 'route-frame-photo-loading';
        if (outputMode === 'frame' && !webglUnavailable && design.showTerrain3d && terrainStatus === 'loading') return 'route-frame-terrain3d-loading';
        if (design.showMap && !design.photoDataUrl && mapStatus === 'loading') return design.mapStyle === 'satellite' ? 'route-frame-satellite-loading' : 'route-frame-map-loading';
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
        themePickerOpen = false;
    }
    const finishes: FrameFinish[] = ['black', 'oak', 'white'];
    const mapStyles = ['vector', 'satellite'] as const;
    const terrainStyles = ['hillshade', 'layered'] as const;
    const satelliteEnabled = false;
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
            if (exportNotice === 'error') exportNotice = null;
            mapStatus = currentDesign.showMap && !currentDesign.photoDataUrl ? 'loading' : 'off';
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
        mapStatus = design.showMap && !design.photoDataUrl ? 'loading' : 'off';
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
        invalidateBackground();
    }

    function changeMapStyle(style: FrameMapStyleMode) {
        if (style === (design.mapStyle ?? 'vector') || design.photoDataUrl || exportState !== 'idle') return;
        design.mapStyle = style;
        invalidateBackground();
    }

    function changeSatelliteOpacity(value: number) {
        const opacity = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 85)));
        if (opacity === (design.satelliteOpacity ?? 85)) return;
        design.satelliteOpacity = opacity;
        invalidateBackground();
    }

    function changeMapContrast(value: number) {
        if (design.photoDataUrl || exportState !== 'idle') return;
        const contrast = Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 50)));
        if (contrast === (design.mapContrast ?? 50)) return;
        design.mapContrast = contrast;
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
        track = createSampleTrack();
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
            track = next;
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

    async function pickPhoto(event: Event) {
        if (exportState !== 'idle') return;
        const input = event.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        const generation = ++photoGeneration;
        photoImporting = false;
        photoError = false;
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
        photoImporting = false;
        photoError = false;
        design.photoDataUrl = null;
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
        const next = language === 'zh' ? 'en' : 'zh';
        await locale.set(next);
        document.cookie = localePreferenceCookie(next, location.protocol === 'https:');
        if (track.isSample && design.title === sampleTitle) design.title = $_('route-frame-sample-title');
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

<svelte:head>
    <title>{$_('route-frame-page-title')}</title>
    <meta name="description" content={$_('route-frame-description')} />
    <meta name="theme-color" content="#f5f3ed" />
    <link rel="canonical" href={siteShare.url} />
    <link rel="image_src" href={siteShare.image} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content={siteShare.title} />
    <meta property="og:title" content={siteShare.title} />
    <meta property="og:description" content={siteShare.description} />
    <meta property="og:locale" content="zh_CN" />
    <meta property="og:url" content={siteShare.url} />
    <meta property="og:image" content={siteShare.image} />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="512" />
    <meta property="og:image:height" content="512" />
    <meta property="og:image:alt" content={siteShare.imageAlt} />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content={siteShare.title} />
    <meta name="twitter:description" content={siteShare.description} />
    <meta name="twitter:image" content={siteShare.image} />
    <meta name="twitter:image:alt" content={siteShare.imageAlt} />
</svelte:head>

{#snippet icon(name: string, size = 18)}
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {#if name === 'mountain'}<path d="m2 19 7-13 5 8 3-5 5 10H2Z"/><path d="m6.8 10.1 2.1 1.6 2.1-1.5"/>
        {:else if name === 'upload'}<path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5"/>
        {:else if name === 'download'}<path d="M12 3v13m-4-4 4 4 4-4M4 16v5h16v-5"/>
        {:else if name === 'image'}<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>
        {:else if name === 'arrow'}<path d="m14 6-6 6 6 6"/>
        {:else if name === 'reset'}<path d="M3 11a9 9 0 1 1 2.6 7M3 4v7h7"/>
        {:else if name === 'globe'}<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/>
        {:else if name === 'box'}<path d="m12 3 9 5v9l-9 5-9-5V8l9-5Zm0 0v10m9-5-9 5-9-5m9 5v9"/>
        {:else if name === 'check'}<path d="m5 12 4 4L19 6"/>
        {:else if name === 'close'}<path d="m6 6 12 12M18 6 6 18"/>
        {/if}
    </svg>
{/snippet}

{#snippet themeArtwork(theme: FrameTheme)}
    {@const look = getFrameTheme(theme)}
    <span class="theme-preview" style:background={look.palette.paper}>
        <svg viewBox="0 0 120 72" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <rect width="120" height="72" fill={look.map.background}/>
            <path d="M0 0h42l-5 16-13 7 7 17L0 48Z" fill={look.map.land.green}/>
            <path d="m100 0-12 17 10 14-8 16 13 25h17V0Z" fill={look.map.water}/>
            <g fill={look.map.building}><path d="M43 11h12v7H43zM61 10h17v9H61zM42 27h9v12h-9zM57 28h17v9H57zM20 48h12v10H20zM39 48h14v12H39zM62 47h17v8H62zM61 60h21v7H61z"/></g>
            <path d="M13 0v72M36 0v72M58 0v72M82 0v72M0 22h94M0 43h94M0 62h103" stroke={look.map.road.minor[0]} stroke-width="1"/>
            <path d="M0 9h90M48 0v72M0 53h97" stroke={look.map.road.tertiary[0]} stroke-width="1.6"/>
            <path d="m0 70 23-35 32-10L82 0" stroke={look.map.road.major[0]} stroke-width="2"/>
            <path d="m30 47 7-16 14-5 10-13 13 9 5 17-14 10-13-5-8 13-14-10Z" stroke={look.palette.route} stroke-width="2.6" stroke-linejoin="round"/>
        </svg>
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

{#snippet previewStatus()}
    <div class="output-status">
        <p class:map-warning={mapStatus === 'unavailable'} aria-live="polite">{design.photoDataUrl ? $_('route-frame-photo-background') : $_(`route-frame-${design.mapStyle === 'satellite' && design.showMap ? 'satellite' : 'map'}-${mapStatus}`)}{#if mapStatus === 'unavailable' && design.showMap && !design.photoDataUrl}<Button variant="link" size="sm" data-testid="retry-map" onclick={retryPreview}>{$_('route-frame-map-retry')}</Button>{/if}</p>
        {#if outputMode === 'frame' && webglUnavailable}<p class="fallback-note" role="status">{$_('route-frame-webgl-fallback')}</p>{/if}
    </div>
{/snippet}

{#snippet editorControls()}
            <ScrollArea.Root class="editor-scroll" type="auto">
                <div class="editor-content">
                    <Accordion.Root type="multiple" bind:value={openSections} class="editor-sections">
                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('source')}
<Accordion.Item value="source" class="editor-section source-section">
                            <Accordion.Trigger class="section-trigger"><span class="section-title"><span class="step">01</span>{$_('route-frame-source')}</span></Accordion.Trigger>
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
                                <Separator class="control-separator" />
                                <div class="copy-fields">
                                    <Label for="frame-title">{$_('route-frame-title')}</Label><Input id="frame-title" data-testid="frame-title" maxlength={80} bind:value={design.title} oninput={() => titleEditRevision++} />
                                    <Label for="frame-subtitle">{$_('route-frame-subtitle')}</Label><Input id="frame-subtitle" data-testid="frame-subtitle" maxlength={120} bind:value={design.subtitle} oninput={() => { subtitleEdited = true; subtitleEditRevision++; }} />
                                </div>
                                <div class="toggle-row"><Label for="stats-toggle">{$_('route-frame-stats')}</Label><Switch id="stats-toggle" bind:checked={design.showStats} /></div>
                            </Accordion.Content>
                        </Accordion.Item>
{/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('style')}
<Accordion.Item value="style" class="editor-section">
                            <Accordion.Trigger class="section-trigger"><span class="section-title"><span class="step">02</span>{$_('route-frame-style')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                <p class="current-theme" data-testid="current-theme" role="status"><span>{$_('route-frame-theme-current')}</span><Badge variant="secondary">{$_(`route-frame-theme-${design.theme}`)}</Badge></p>
                                <Dialog.Root bind:open={() => themePickerOpen, (open) => { if (!open || exportState === 'idle') themePickerOpen = open; }}>
                                    <div class="theme-options" role="group" aria-label={$_('route-frame-style')}>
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
                            </Accordion.Content>
                        </Accordion.Item>
{/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('layers')}
<Accordion.Item value="layers" class="editor-section">
                            <Accordion.Trigger class="section-trigger"><span class="section-title"><span class="step">03</span>{$_('route-frame-layers')}</span></Accordion.Trigger>
                            <Accordion.Content class="section-content">
                                <div class="toggle-row"><Label for="map-toggle">{$_('route-frame-map')}</Label><Switch id="map-toggle" data-testid="map-toggle" checked={design.showMap} onCheckedChange={changeMap} disabled={!!design.photoDataUrl || exportState !== 'idle'} /></div>
                                {#if design.showMap}
                                    {#if satelliteEnabled}
                                    <div class="map-style-options" role="group" aria-label={$_('route-frame-map-style')}>
                                        {#each mapStyles as style}<Button variant={(design.mapStyle ?? 'vector') === style ? 'secondary' : 'outline'} class="map-style-button" data-testid={`map-style-${style}`} aria-pressed={(design.mapStyle ?? 'vector') === style} onclick={() => changeMapStyle(style)} disabled={!!design.photoDataUrl || exportState !== 'idle'}>{$_(`route-frame-map-style-${style}`)}</Button>{/each}
                                    </div>
                                    {/if}
                                    {#if satelliteEnabled && design.mapStyle === 'satellite'}
                                        <div class="satellite-controls sub-controls">
                                            <div class="range-label"><Label for="satellite-opacity">{$_('route-frame-satellite-opacity')}</Label><output for="satellite-opacity">{design.satelliteOpacity ?? 85}%</output></div>
                                            <Slider type="single" min={0} max={100} step={5} value={design.satelliteOpacity ?? 85} onValueChange={changeSatelliteOpacity} disabled={!!design.photoDataUrl || exportState !== 'idle'} thumbProps={{ 'id': "satellite-opacity", 'data-testid': "satellite-opacity", 'aria-label': $_('route-frame-satellite-opacity'), 'aria-valuetext': $_('route-frame-satellite-opacity-value', { values: { value: design.satelliteOpacity ?? 85 } }) }} />
                                            <div class="range-captions"><span>{$_('route-frame-satellite-subtle')}</span><span>{$_('route-frame-satellite-natural')}</span></div>
                                            <p class="microcopy">{$_(design.photoDataUrl ? 'route-frame-satellite-photo-note' : 'route-frame-satellite-note')}</p>
                                            {#if mapStatus === 'ready' && satelliteDetails && !design.photoDataUrl}
                                                <p class="microcopy" data-testid="satellite-source" role="status">{$_(`route-frame-satellite-source-${satelliteDetails.provider}`)}</p>
                                            {/if}
                                        </div>
                                    {:else}
                                        <div class="map-contrast-controls sub-controls">
                                            <div class="range-label"><Label for="map-contrast">{$_('route-frame-map-contrast')}</Label><output for="map-contrast">{design.mapContrast ?? 50}%</output></div>
                                            <Slider type="single" min={0} max={100} step={5} value={design.mapContrast ?? 50} onValueChange={changeMapContrast} disabled={!!design.photoDataUrl || exportState !== 'idle'} thumbProps={{ 'id': "map-contrast", 'data-testid': "map-contrast", 'aria-label': $_('route-frame-map-contrast'), 'aria-valuetext': $_('route-frame-map-contrast-value', { values: { value: design.mapContrast ?? 50 } }) }} />
                                            <div class="range-captions"><span>{$_('route-frame-map-soft')}</span><span>{$_('route-frame-map-vivid')}</span></div>
                                        </div>
                                    {/if}
                                {/if}
                                <Separator class="control-separator" />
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
                                <Separator class="control-separator" />
                                <div class="toggle-row"><Label for="contour-toggle">{$_('route-frame-contours')}</Label><Switch id="contour-toggle" data-testid="contour-toggle" checked={design.showContours ?? false} onCheckedChange={changeContours} disabled={exportState !== 'idle'} /></div>
                                {#if design.showContours}
                                    <div class="contour-controls sub-controls">
                                        <div class="range-label"><Label for="contour-density">{$_('route-frame-contour-density')}</Label><output for="contour-density">{design.contourDensity ?? 3} / 5</output></div>
                                        <Slider type="single" min={1} max={5} step={1} value={design.contourDensity ?? 3} onValueChange={changeContourDensity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "contour-density", 'data-testid': "contour-density", 'aria-label': $_('route-frame-contour-density'), 'aria-valuetext': $_('route-frame-contour-density-value', { values: { value: design.contourDensity ?? 3 } }) }} />
                                        <div class="range-captions"><span>{$_('route-frame-contour-sparse')}</span><span>{$_('route-frame-contour-dense')}</span></div>
                                        <p class="contour-status" class:contour-warning={contourStatus === 'unavailable'} data-testid="contour-status" data-state={contourStatus} data-error={contourStatus === 'unavailable' ? contourFailure : undefined} role="status" aria-live="polite"><span>{$_(`route-frame-contours-${contourStatus}`)}{#if contourStatus === 'unavailable' && contourFailure} · {$_(`route-frame-terrain-error-${contourFailure}`)}{/if}{#if contourStatus === 'ready' && contourIntervalM !== undefined} · {$_('route-frame-contour-interval', { values: { interval: contourIntervalM } })}{/if}</span>{#if contourStatus === 'unavailable'}<Button variant="link" size="sm" data-testid="retry-contours" onclick={retryPreview}>{$_('route-frame-contour-retry')}</Button>{/if}</p>
                                    </div>
                                {/if}
                                <Separator class="control-separator" />
                                <div class="photo-controls">
                                    <Input bind:ref={photoFileInput} type="file" class="hidden" accept="image/jpeg,image/png,image/webp" data-testid="photo-file" aria-label={$_('route-frame-photo-add')} onchange={pickPhoto} disabled={photoImporting || exportState !== 'idle'} />
                                    <Button variant="outline" class="photo-button" onclick={() => photoFileInput?.click()} disabled={photoImporting || exportState !== 'idle'} aria-busy={photoImporting}>{#if photoImporting}<LoaderCircle size={17} class="loading-spinner" aria-hidden="true" />{:else}{@render icon('image', 17)}{/if}{photoImporting ? $_('route-frame-photo-loading') : design.photoDataUrl ? $_('route-frame-photo-replace') : $_('route-frame-photo-add')}</Button>
                                    {#if design.photoDataUrl}<Button variant="outline" size="icon" data-testid="remove-photo" onclick={removePhoto} aria-label={$_('route-frame-photo-remove')} disabled={exportState !== 'idle'}>{@render icon('close', 16)}</Button>{/if}
                                </div>
                                {#if design.photoDataUrl}
                                    <div class="photo-adjustments sub-controls">
                                        <div class="range-label"><Label for="photo-saturation">{$_('route-frame-photo-saturation')}</Label><output for="photo-saturation">{design.photoSaturation ?? 50}%</output></div>
                                        <Slider type="single" min={0} max={120} step={5} value={design.photoSaturation ?? 50} onValueChange={changePhotoSaturation} disabled={exportState !== 'idle'} thumbProps={{ 'id': "photo-saturation", 'data-testid': "photo-saturation", 'aria-label': $_('route-frame-photo-saturation'), 'aria-valuetext': $_('route-frame-photo-saturation-value', { values: { value: design.photoSaturation ?? 50 } }) }} />
                                        <div class="range-label"><Label for="photo-opacity">{$_('route-frame-photo-opacity')}</Label><output for="photo-opacity">{design.photoOpacity ?? 50}%</output></div>
                                        <Slider type="single" min={0} max={100} step={5} value={design.photoOpacity ?? 50} onValueChange={changePhotoOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "photo-opacity", 'data-testid': "photo-opacity", 'aria-label': $_('route-frame-photo-opacity'), 'aria-valuetext': $_('route-frame-photo-opacity-value', { values: { value: design.photoOpacity ?? 50 } }) }} />
                                    </div>
                                {/if}
                                <p class="microcopy">{$_('route-frame-photo-note')}</p>{#if photoError}<p class="error-note" role="alert">{$_('route-frame-error-photo')}</p>{/if}
                                <Separator class="control-separator" />
                                <div class="mask-controls sub-controls">
                                    <div class="range-label"><Label for="mask-opacity">{$_('route-frame-mask-opacity')}</Label><output for="mask-opacity">{design.maskOpacity ?? 100}%</output></div>
                                    <Slider type="single" min={0} max={100} step={5} value={design.maskOpacity ?? 100} onValueChange={changeMaskOpacity} disabled={exportState !== 'idle'} thumbProps={{ 'id': "mask-opacity", 'data-testid': "mask-opacity", 'aria-label': $_('route-frame-mask-opacity'), 'aria-valuetext': $_('route-frame-mask-opacity-value', { values: { value: design.maskOpacity ?? 100 } }) }} />
                                </div>
                            </Accordion.Content>
                        </Accordion.Item>
{/if}

                        {#if !isMobile.current || mobileToolSections[mobileTool].includes('canvas')}
<Accordion.Item value="canvas" class="editor-section">
                            <Accordion.Trigger class="section-trigger"><span class="section-title"><span class="step">04</span>{$_('route-frame-canvas-settings')}</span></Accordion.Trigger>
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
                                {/if}
                                <div class="range-label"><Label for="route-width">{$_('route-frame-width')}</Label><output for="route-width">{design.routeWidth.toFixed(1)} mm</output></div>
                                <Slider type="single" min={0.8} max={3} step={0.1} value={design.routeWidth} onValueChange={(value) => design.routeWidth = value} thumbProps={{ 'id': "route-width", 'aria-label': $_('route-frame-width') }} />
                                {#if outputMode === 'frame'}
                                    <Separator class="control-separator" />
                                    <Label>{$_('route-frame-frame')}</Label>
                                    <div class="finish-options" role="group" aria-label={$_('route-frame-frame')}>{#each finishes as finish}<Button variant={design.finish === finish ? 'secondary' : 'outline'} class="finish-button" aria-pressed={design.finish === finish} onclick={() => design.finish = finish}><span class={`finish-swatch ${finish}`}></span>{$_(`route-frame-finish-${finish}`)}</Button>{/each}</div>
                                    <div class="range-label"><Label for="relief">{$_('route-frame-relief')}</Label><output for="relief">{design.relief.toFixed(1)}×</output></div>
                                    <Slider type="single" min={0.5} max={2} step={0.1} value={design.relief} onValueChange={(value) => design.relief = value} thumbProps={{ 'id': "relief", 'aria-label': $_('route-frame-relief') }} />
                                    <div class="range-captions"><span>{$_('route-frame-subtle')}</span><span>{$_('route-frame-bold')}</span></div>
                                    {#if !webglUnavailable}
                                        <Separator class="control-separator" />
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
                    </Accordion.Root>
                </div>
            </ScrollArea.Root>
{/snippet}

<BitsConfig defaultPortalTo="#route-frame-portals">
<div class="studio route-frame-ui" data-testid="route-frame-studio" data-output-mode={outputMode} data-poster-ratio={posterRatio} data-ready={previewReady ? 'true' : 'false'} data-webgl={webglUnavailable ? 'unavailable' : 'available'} data-map-style={design.mapStyle ?? 'vector'} data-map-status={mapStatus} data-map-provider={mapStatus === 'ready' && design.showMap && design.mapStyle === 'satellite' && !design.photoDataUrl ? satelliteDetails?.provider : undefined} data-contour-status={contourStatus} data-terrain-overlay-status={terrainOverlayStatus} data-terrain3d-status={terrainStatus} data-theme={design.theme}>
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
                    {:else}
                        <Button class="export-button" data-testid="purchase-frame" aria-haspopup="dialog" aria-expanded={purchaseOpen} onclick={() => purchaseOpen = true}><ShoppingBag size={18} aria-hidden="true" />{$_('route-frame-purchase-frame')}</Button>
                    {/if}
                </div>
                {#if exportNotice}<p class="export-message" class:error={exportNotice === 'error'} role="status" data-testid="export-notice">{$_(`route-frame-export-${exportNotice}`)}</p>{/if}
            </footer>
        </aside>
        {/if}

        <main class="preview-column" aria-label={$_(outputMode === 'poster' ? 'route-frame-poster-preview' : 'route-frame-preview')}>
            <h1 class="sr-only">{$_('route-frame-heading')}</h1>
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
                        <PosterPreview bind:this={posterPreview} src={fallbackImage} alt={$_('route-frame-poster-alt')} updating={previewLoading} {language} />
                        {#if posterPreviewError}<div class="preview-error" role="alert"><p>{$_('route-frame-preview-error')}</p><Button variant="outline" onclick={retryPreview}>{$_('route-frame-preview-retry')}</Button></div>{/if}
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
            {#if isMobile.current && ((mapStatus === 'unavailable' && design.showMap && !design.photoDataUrl) || (outputMode === 'frame' && webglUnavailable))}<aside class="canvas-notice">{@render previewStatus()}</aside>{/if}
        </main>
    </div>
    {#if isMobile.current}
        <nav class="mobile-dock" data-testid="mobile-tools" aria-label={$_('route-frame-editor')}>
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
        {#if exportNotice}<p class="mobile-export-message" class:error={exportNotice === 'error'} role="status" data-testid="export-notice">{$_(`route-frame-export-${exportNotice}`)}</p>{/if}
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
    <CreatorDialogs bind:purchaseOpen bind:aboutOpen />
    <SaveImageDialog bind:image={saveImage} returnFocus={exportReturnFocus} />
    <div id="route-frame-portals"></div>
</div>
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
    .studio :global(.current-theme) { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 14px; color: #78716c; font-size: 12px; }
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
    .studio :global(.microcopy) { color: #a8a29e; font-size: 11px; line-height: 1.75; margin: 8px 0 0; }
    .studio :global(.error-note) { color: #b35e43; font-size: 12px; margin: 9px 0 0; }
    .studio :global(.export-area) { padding: 18px 24px 16px; border-top: 1px solid var(--ui-border); background: #fffffffa; z-index: 10; }
    .studio :global(.export-buttons) { display: flex; flex-direction: column; gap: 8px; }
    .studio :global(.export-button) { width: 100%; height: auto; min-height: 48px; gap: 10px; font-size: 14px; font-weight: 500; border-radius: 9px; box-shadow: 0 4px 10px var(--ui-primary-shadow); }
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
        .studio :global(.frame-preview) { min-height: 0; }
        .studio :global(.canvas-notice) { position: absolute; inset: calc(76px + env(safe-area-inset-top)) 16px auto; z-index: 3; padding: 10px 14px; border-radius: 12px; background: #fffffff0; box-shadow: 0 4px 18px #1725360a; }
        .studio :global(.canvas-notice .output-status) { margin: 0; font-size: 12px; }
        .studio :global(.canvas-notice .output-status p) { justify-content: flex-start; }
        .studio :global(.canvas-notice button) { min-height: 44px; }
        .studio :global(.mobile-dock) { position: fixed; inset: auto auto calc(18px + env(safe-area-inset-bottom)) 50%; z-index: 30; display: flex; align-items: center; gap: 12px; width: min(calc(100% - 32px), 480px); transform: translateX(-50%); }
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
        .studio :global(.mobile-settings-sheet .editor-section:last-child) { border-bottom: 0; }
        .studio :global(.mobile-settings-sheet .section-content) { padding-bottom: 20px; }
        .studio :global(.mobile-settings-sheet .theme-preview) { height: 62px; }
        .studio :global(.mobile-settings-sheet .theme-name) { font-size: 12px; }
        .studio :global(.theme-picker-header) { padding-left: 18px; }
        .studio :global(.theme-picker-body) { padding: 14px 16px 18px; }
        .studio :global(.theme-picker-options) { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
        .studio :global(.theme-picker .theme-preview) { height: 56px; }
        .studio :global(.mobile-settings-sheet .track-summary dt) { font-size: 12px; }
        .studio :global(.mobile-settings-sheet .track-summary dd) { font-size: 18px; }
        .studio :global(.mobile-settings-sheet .track-name strong) { font-size: 14px; }
        .studio :global(.mobile-settings-sheet .track-meta) { min-height: 44px; }
        .studio :global(.mobile-settings-sheet .sample-button) { min-height: 44px; font-size: 12px; }
        .studio :global(.mobile-settings-sheet .point-count) { font-size: 12px; }
        .studio :global(.mobile-settings-sheet .map-style-button), .studio :global(.mobile-settings-sheet .finish-button) { min-height: 44px; font-size: 13px; }
        .studio :global(.mobile-settings-sheet [data-slot='toggle-group-item']) { min-height: 44px; padding: 8px 14px; font-size: 13px; }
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
