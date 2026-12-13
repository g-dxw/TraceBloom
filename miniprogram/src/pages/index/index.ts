import {
    AbortController,
    FRAME_THEMES,
    createMiniappDesign,
    createMiniappFrameScene,
    createMiniappTrackPhotoGallery,
    createSampleTrack,
    getFrameDisplayDurationSeconds,
    getFrameTheme,
    prepareMiniappTrack,
    readMiniappTrackFile,
    renderMiniappPoster,
    resetFrameTerrainFailures,
    importMiniappTrackLink,
    resolveMiniappJourneyLocation,
    type FrameDesign,
    type FrameTheme,
    type FrameTrack,
    type FramePosterRatio,
    type FrameView,
    type FrameFinish,
    type FrameSize,
    type FrameComposition,
} from '../../core/index';
import {
    MINIAPP_POSTER_PRESETS, MINIAPP_POSTER_DEFAULT_LONG_EDGE,
    getMiniappPosterFormat, getMiniappPosterResolutionLimits, isMiniappPosterRatio,
} from '../../poster-format';
import zh from '../../../../src/lib/i18n/locales/zh.json';
import en from '../../../../src/lib/i18n/locales/en.json';
import { formatFrameJourneySubtitle, getFrameJourneyDates, type FrameJourneyLocation } from '../../../../src/lib/route-frame/journey';

type TerrainMode = 'none' | 'hillshade' | 'layered';
type EditorTool = 'source' | 'style' | 'layers' | 'settings';
type BusyKind = '' | 'import' | 'render' | 'photo' | 'save';
type PrivacyResolve = (result: { event: 'agree' | 'disagree'; buttonId?: string }) => void;
type InputEvent = { detail: { value: string } };
type ValueEvent = { detail: { value: number | boolean } };
type ChoiceEvent = { currentTarget: { dataset: { id?: string } } };
type DetailField = 'routeWidth' | 'mapContrast' | 'contourDensity' | 'terrainShading' | 'photoSaturation' | 'photoOpacity' | 'maskOpacity' | 'relief' | 'terrain3dStrength';
type DetailEvent = { detail: { value: number }; currentTarget: { dataset: { field?: string } } };
type ResolutionEvent = InputEvent & { currentTarget: { dataset: { axis?: string } } };
type PreviewEvent = { detail: { x: number; y: number; scale?: number; source?: string } };
type PreviewTouchEvent = { changedTouches?: Array<{ clientX?: number; clientY?: number; pageX?: number; pageY?: number }>; touches?: unknown[] };
type Copy = Record<string, string>;
type NativeFrameScene = ReturnType<typeof createMiniappFrameScene>;
type FrameTouchEvent = Parameters<NativeFrameScene['touchStart']>[0];
type TrackThumbnail = { id: string; label: string; src: string; failed: boolean };
const PHOTO_PAGE_SIZE = 6;

const THEME_NAMES = Object.fromEntries(FRAME_THEMES.map((id) => [id, (zh as Copy)[`route-frame-theme-${id}`]])) as Record<FrameTheme, string>;
const THEMES = FRAME_THEMES.map((id) => ({
    id, name: THEME_NAMES[id], ...getFrameTheme(id).palette,
    artwork: `/assets/themes/${id}.svg`,
    swatchColors: [...(getFrameTheme(id).swatchColors ?? [getFrameTheme(id).map.background, getFrameTheme(id).palette.ink, getFrameTheme(id).map.water, getFrameTheme(id).palette.route])],
}));
const THEME_GROUPS = [
    { title: '经典配色', themes: THEMES.slice(0, 8) },
    { title: '地图配色', themes: THEMES.slice(8) },
];
const DETAIL_LIMITS: Record<DetailField, { min: number; max: number; step: number; default: number }> = {
    routeWidth: { min: 0.8, max: 3, step: 0.1, default: 1.6 },
    mapContrast: { min: 0, max: 100, step: 5, default: 50 },
    contourDensity: { min: 1, max: 5, step: 1, default: 3 },
    terrainShading: { min: 0, max: 5, step: 1, default: 3 },
    photoSaturation: { min: 0, max: 120, step: 5, default: 50 },
    photoOpacity: { min: 0, max: 100, step: 5, default: 50 },
    maskOpacity: { min: 0, max: 100, step: 5, default: 100 },
    relief: { min: 0.5, max: 2, step: 0.1, default: 1 },
    terrain3dStrength: { min: 1, max: 5, step: 1, default: 3 },
};
const DEFAULT_FORMAT = getMiniappPosterFormat();
const EDITOR_TOOLS: ReadonlyArray<{ id: EditorTool; title: string; label: string }> = [
    { id: 'source', title: '轨迹与文字', label: '轨迹' },
    { id: 'style', title: '海报配色', label: '配色' },
    { id: 'layers', title: '地图与图层', label: '图层' },
    { id: 'settings', title: '画布与相框', label: '设置' },
];
const TERRAIN_MODES: ReadonlyArray<{ id: TerrainMode; name: string; caption: string }> = [
    { id: 'none', name: '不叠加', caption: '让轨迹成为主角' },
    { id: 'hillshade', name: zh['route-frame-terrain-style-hillshade'], caption: zh['route-frame-terrain-overlay-note'] },
    { id: 'layered', name: zh['route-frame-terrain-style-layered'], caption: zh['route-frame-terrain-layered-note'] },
];
const ERROR_MESSAGES: Record<string, string> = {
    FRAME_FILE_LIMIT: '文件超过 20 MB，请先精简或分段后再导入。',
    FRAME_POINT_LIMIT: '轨迹点超过 50,000 个，请先分段或精简轨迹。原始文件未被修改。',
    FRAME_NO_POINTS: '文件里没有可用的轨迹线。请确认它包含路线，而不只是地点标记。',
    FRAME_INVALID_XML: '轨迹文件格式不完整，或含有不支持的内容。请重新从记录软件导出。',
    FRAME_INVALID_COORDINATE: '轨迹里有无效坐标，请检查原文件后重试。',
    FRAME_INVALID_ARCHIVE: '这个 KMZ 文件无法解压，请重新导出或改用 KML 文件。',
    FRAME_KML_NOT_FOUND: 'KMZ 里没有找到 KML 轨迹，请检查文件内容。',
    FRAME_UNSUPPORTED_FORMAT: '请选择 GPX、TCX、KML 或 KMZ 格式的轨迹文件。',
    FRAME_CANVAS_UNAVAILABLE: '无法建立海报画布，请更新微信后再试。',
    MINIAPP_CANVAS_NOT_READY: '海报画布尚未准备好，请返回后重新打开小程序。',
    MINIAPP_EXPORT_SIZE: '海报尺寸生成异常，请重新生成后保存。',
    MINIAPP_PHOTO_LIMIT: '照片较大，请选择小于 8 MB 的照片后再试。',
    MINIAPP_PHOTO_FORMAT: '暂时无法读取这张照片，请转换为 JPG、PNG 或 WebP 后再试。',
};

interface EditorSession {
    track: FrameTrack;
    gallery: ReturnType<typeof createMiniappTrackPhotoGallery> | null;
    thumbnailController: AbortController | null;
    design: FrameDesign;
    operation: number;
    controller: InstanceType<typeof AbortController> | null;
    canvas: WechatMiniprogram.Canvas | null;
    frameScene: NativeFrameScene | null;
    frameOperation: number;
    privacyResolve: PrivacyResolve | null;
    textPreviewPending: boolean;
    formatPreviewPending: boolean;
    outputLongEdge: number;
    resolutionInput: { axis: 'width' | 'height'; value: string } | null;
    unloaded: boolean;
    designRevision: number;
    renderRevision: number;
    renderPromise: Promise<boolean> | null;
    previewTimer: ReturnType<typeof setTimeout> | null;
    sheetTimer: ReturnType<typeof setTimeout> | null;
    savePending: boolean;
    saveAttempt: number;
    subtitleEdited: boolean;
    titleEdited: boolean;
    lastPreviewTap: { time: number; x: number; y: number } | null;
    locationController: InstanceType<typeof AbortController> | null;
    locations: Partial<Record<'zh' | 'en', FrameJourneyLocation>>;
}

interface EditorData {
    tools: typeof EDITOR_TOOLS;
    activeTool: EditorTool;
    sheetOpen: boolean;
    sheetClosing: boolean;
    sheetTitle: string;
    headerTop: number;
    headerWidth: number;
    dockBottom: number;
    themes: typeof THEMES;
    themeGroups: typeof THEME_GROUPS;
    classicThemes: typeof THEMES;
    extraThemes: typeof THEMES;
    selectedTheme: typeof THEMES[number];
    referenceThemeSelected: boolean;
    themeDialogOpen: boolean;
    aboutOpen: boolean;
    purchaseOpen: boolean;
    outputMode: 'poster' | 'frame';
    frameSize: FrameSize;
    frameFinish: FrameFinish;
    composition: FrameComposition;
    relief: number;
    showTerrain3d: boolean;
    terrain3dStrength: number;
    terrain3dStatusText: string;
    terrain3dCanRetry: boolean;
    frameView: FrameView;
    frameReady: boolean;
    frameError: string;
    frameTop: number;
    frameHeight: number;
    language: 'zh' | 'en';
    copy: Copy;
    sourceMethod: 'upload' | 'link';
    trackLink: string;
    linkImporting: boolean;
    linkError: string;
    linkStatus: string;
    terrainModes: typeof TERRAIN_MODES;
    title: string;
    subtitle: string;
    theme: FrameTheme;
    themeName: string;
    terrainMode: TerrainMode;
    showMap: boolean;
    showStats: boolean;
    showContours: boolean;
    mapContrast: number;
    contourDensity: number;
    terrainShading: number;
    photoSaturation: number;
    maskOpacity: number;
    routeWidth: number;
    routeWidthLabel: string;
    posterRatio: FramePosterRatio;
    outputLongEdge: number;
    outputWidth: number | string;
    outputHeight: number | string;
    formatPresets: ReadonlyArray<typeof MINIAPP_POSTER_PRESETS[number] & { outputWidth: number; outputHeight: number }>;
    formatLimits: ReturnType<typeof getMiniappPosterResolutionLimits>;
    trackName: string;
    trackDetails: string;
    isSample: boolean;
    distanceLabel: string;
    ascentLabel: string;
    durationLabel: string;
    photoPath: string;
    trackPhotoId: string;
    trackPhotoButton: string;
    trackPhotoDialog: boolean;
    trackPhotoQuery: string;
    trackThumbnails: TrackThumbnail[];
    trackPhotoMore: string;
    trackPhotoError: string;
    photoOpacity: number;
    posterPath: string;
    previewWidth: number;
    previewHeight: number;
    previewAreaHeight: number;
    previewX: number;
    previewY: number;
    previewScale: number;
    busy: boolean;
    blocking: boolean;
    busyKind: BusyKind;
    statusText: string;
    dirty: boolean;
    canSave: boolean;
    renderIncomplete: boolean;
    errorTitle: string;
    errorText: string;
    canRetryRender: boolean;
    albumPermissionDenied: boolean;
    privacyAvailable: boolean;
    privacyVisible: boolean;
    privacyContractName: string;
    mapStatusText: string;
    terrainStatusText: string;
    contourStatusText: string;
    mapCanRetry: boolean;
    terrainCanRetry: boolean;
    contourCanRetry: boolean;
}

interface EditorMethods {
    _session: EditorSession | null;
    beginOperation(kind: BusyKind, text: string): number;
    isCurrent(operation: number): boolean;
    finishOperation(operation: number): void;
    showError(title: string, error: unknown, retryRender?: boolean): void;
    updateTrackData(): void;
    updateDesignData(): void;
    updatePreviewLayout(windowWidth?: number, windowHeight?: number): void;
    onOpenTool(event: ChoiceEvent): void;
    onCloseTool(): void;
    requirePrivacy(): Promise<void>;
    exportPoster(canvas: HTMLCanvasElement, operation: number, expected?: { width: number; height: number }): Promise<string>;
    renderPoster(): Promise<boolean>;
    performRender(): Promise<boolean>;
    performFrameRender(): Promise<boolean>;
    ensureFrameScene(operation: number): Promise<NativeFrameScene>;
    onChangeOutputMode(event: ChoiceEvent): void;
    onChangeFrameSize(event: ChoiceEvent): void;
    onChangeFrameFinish(event: ChoiceEvent): void;
    onChangeComposition(event: ChoiceEvent): void;
    onToggleTerrain3d(event: ValueEvent): void;
    onChangeFrameView(event: ChoiceEvent): void;
    onFrameTouchStart(event: FrameTouchEvent): void;
    onFrameTouchMove(event: FrameTouchEvent): void;
    onFrameTouchEnd(event: FrameTouchEvent): void;
    onOpenPurchase(): void;
    onClosePurchase(): void;
    onOpenMedals(): void;
    onOpenMotion(): void;
    schedulePreview(delay?: number): void;
    flushPreview(): Promise<boolean>;
    updateThemeData(): void;
    onOpenThemeDialog(): void;
    onCloseThemeDialog(): void;
    onOpenAbout(): void;
    onCloseAbout(): void;
    onCopyProject(): void;
    onCopyHomepage(): void;
    onPreviewContact(): void;
    onChangeLanguage(): void;
    onTerrainToggle(event: ValueEvent): void;
    onToggleField(event: { currentTarget: { dataset: { field?: string } } }): void;
    onPreviewChange(event: PreviewEvent): void;
    onPreviewScale(event: PreviewEvent): void;
    onPreviewTouchEnd(event: PreviewTouchEvent): void;
    markTextDirty(): void;
    onImportTrack(): Promise<void>;
    onSourceMethodChange(event: ChoiceEvent): void;
    onTrackLinkInput(event: InputEvent): void;
    onImportTrackLink(): Promise<void>;
    resolveJourneySubtitle(): Promise<void>;
    onUseExample(): void;
    onTitleInput(event: InputEvent): void;
    onSubtitleInput(event: InputEvent): void;
    onTextCommit(): void;
    onUpdatePreview(): void;
    onThemeChange(event: ChoiceEvent): void;
    onTerrainChange(event: ChoiceEvent): void;
    onContoursChange(event: ValueEvent): void;
    onDetailChanging(event: DetailEvent): void;
    onDetailChange(event: DetailEvent): void;
    onPosterRatioChange(event: ChoiceEvent): void;
    onResolutionInput(event: ResolutionEvent): void;
    onResolutionBlur(): void;
    commitResolution(): boolean;
    onResolutionCommit(): void;
    onMapChange(event: ValueEvent): void;
    onStatsChange(event: ValueEvent): void;
    onChoosePhoto(): Promise<void>;
    resetTrackPhotos(): void;
    onOpenTrackPhotos(): void;
    onCloseTrackPhotos(): void;
    onSearchTrackPhotos(event: InputEvent): void;
    onMoreTrackPhotos(): void;
    loadTrackThumbnails(limit: number): void;
    onSelectTrackPhoto(event: ChoiceEvent): Promise<void>;
    onRemovePhoto(): void;
    onPhotoOpacityChange(event: ValueEvent): void;
    onRouteOnly(): void;
    onResetPreview(): void;
    onCancel(): void;
    onSave(): Promise<void>;
    onAlbumSettings(): void;
    onOpenPrivacyContract(): void;
    onAgreePrivacyAuthorization(): void;
    onDeclinePrivacyAuthorization(): void;
    noop(): void;
}

function errorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : error && typeof error === 'object' && 'errMsg' in error
        ? String(error.errMsg) : String(error ?? '');
    if (ERROR_MESSAGES[message]) return ERROR_MESSAGES[message];
    if (/privacy|隐私/i.test(message)) return '需要先阅读并同意隐私保护指引。你可以再次点击刚才的按钮继续。';
    if (/auth.*deny|auth.*denied|authorize.*fail|permission/i.test(message)) return '没有获得所需权限。你可以重新尝试，并在微信设置中允许相应权限。';
    if (/canvasToTempFilePath/i.test(message)) return '海报图片导出失败，请重新生成后再试。';
    if (/readFile|no such file|ENOENT/i.test(message)) return '无法读取这个文件，文件可能已过期。请重新选择后再试。';
    if (/timeout|network|request|fetch/i.test(message)) return '网络连接暂时不可用，请稍后重新加载。已导入的文件仍留在本机。';
    return '这一步未能完成，请重试。也可以重新打开小程序后再试。';
}

function isCancelled(error: unknown): boolean {
    return !!(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')
        || !!(error && typeof error === 'object' && 'errMsg' in error && /cancel/i.test(String(error.errMsg)));
}

function discardTempFile(filePath: string): void {
    if (!filePath) return;
    wx.getFileSystemManager().unlink({ filePath, fail() { /* Temporary files may already have expired. */ } });
}

function formatDuration(track: FrameTrack): string {
    const seconds = getFrameDisplayDurationSeconds(track);
    if (seconds === null || !Number.isFinite(seconds)) return '—';
    const rounded = Math.max(0, Math.round(seconds));
    const hours = Math.floor(rounded / 3600), minutes = Math.floor(rounded % 3600 / 60);
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}

function themeChoices(copy: Copy): typeof THEMES {
    return THEMES.map((theme) => ({ ...theme, name: copy[`route-frame-theme-${theme.id}`] ?? theme.name }));
}

function toolTitle(copy: Copy, tool: EditorTool): string {
    const keys = { source: 'route-frame-source', style: 'route-frame-style', layers: 'route-frame-layers', settings: 'route-frame-mobile-settings-title' };
    return copy[keys[tool]];
}

function formatChoices(longEdge = MINIAPP_POSTER_DEFAULT_LONG_EDGE) {
    return MINIAPP_POSTER_PRESETS.map((preset) => {
        const dimensions = getMiniappPosterFormat(preset.ratio, longEdge);
        return { ...preset, outputWidth: dimensions.width, outputHeight: dimensions.height };
    });
}

Page<EditorData, EditorMethods>({
    data: {
        tools: EDITOR_TOOLS, activeTool: 'source', sheetOpen: false, sheetClosing: false, sheetTitle: toolTitle(zh, 'source'),
        headerTop: 48, headerWidth: 220, dockBottom: 52,
        themes: THEMES, themeGroups: THEME_GROUPS, terrainModes: TERRAIN_MODES,
        classicThemes: THEMES.slice(0, 8), extraThemes: THEMES.slice(8), selectedTheme: THEMES[0],
        referenceThemeSelected: false, themeDialogOpen: false, aboutOpen: false, language: 'zh', copy: zh,
        purchaseOpen: false, outputMode: 'poster', frameSize: 'A4', frameFinish: 'black', composition: 'classic',
        relief: 1, showTerrain3d: false, terrain3dStrength: 3, terrain3dStatusText: '', terrain3dCanRetry: false,
        frameView: 'perspective', frameReady: false, frameError: '',
        frameTop: 112, frameHeight: 480,
        sourceMethod: 'upload', trackLink: '', linkImporting: false, linkError: '', linkStatus: '',
        title: '', subtitle: '', theme: 'midnight', themeName: '炭黑橙', terrainMode: 'none', showMap: true, showStats: true,
        showContours: false, mapContrast: 50, contourDensity: 3, terrainShading: 3,
        photoSaturation: 50, maskOpacity: 100, routeWidth: 1.6, routeWidthLabel: '1.6',
        posterRatio: DEFAULT_FORMAT.ratio, outputLongEdge: DEFAULT_FORMAT.longEdge,
        outputWidth: DEFAULT_FORMAT.width, outputHeight: DEFAULT_FORMAT.height,
        formatPresets: formatChoices(), formatLimits: getMiniappPosterResolutionLimits(),
        trackName: '厦门 · 鼓浪屿', trackDetails: '', isSample: true, distanceLabel: '—', ascentLabel: '—', durationLabel: '—',
        photoPath: '', photoOpacity: 50, posterPath: '', previewWidth: 295, previewHeight: 442.5,
        trackPhotoId: '', trackPhotoButton: '', trackPhotoDialog: false, trackPhotoQuery: '',
        trackThumbnails: [], trackPhotoMore: '', trackPhotoError: '',
        previewAreaHeight: 490.5, previewX: 24, previewY: 24, previewScale: 1,
        busy: false, blocking: false, busyKind: '', statusText: '', dirty: false, canSave: false, renderIncomplete: false,
        errorTitle: '', errorText: '', canRetryRender: false, albumPermissionDenied: false,
        privacyAvailable: false, privacyVisible: false, privacyContractName: '《小程序隐私保护指引》',
        mapStatusText: '', terrainStatusText: '', contourStatusText: '', mapCanRetry: false, terrainCanRetry: false, contourCanRetry: false,
    },
    _session: null,

    onLoad() {
        const track = createSampleTrack();
        this._session = {
            track, design: createMiniappDesign(track), operation: 0, controller: null,
            gallery: null, thumbnailController: null,
            canvas: null, privacyResolve: null, textPreviewPending: false, formatPreviewPending: false, unloaded: false,
            frameScene: null, frameOperation: -1,
            outputLongEdge: MINIAPP_POSTER_DEFAULT_LONG_EDGE, resolutionInput: null,
            designRevision: 0, renderRevision: -1, renderPromise: null, previewTimer: null, sheetTimer: null,
            savePending: false, saveAttempt: 0, subtitleEdited: false, titleEdited: false, lastPreviewTap: null,
            locationController: null, locations: {},
        };
        this._session.design.title = zh['route-frame-sample-title'];
        this._session.design.subtitle = formatFrameJourneySubtitle({
            country: zh['route-frame-sample-country'], province: zh['route-frame-sample-province'], city: zh['route-frame-sample-city'],
        }, getFrameJourneyDates(track));
        this.updateTrackData();
        this.updateDesignData();
        this.updatePreviewLayout();
    },

    // WeChat keeps one privacy listener. Restore the editor's after returning
    // from the animation page, which handles its own album authorization.
    onShow() {
        const privacyAvailable = typeof wx.onNeedPrivacyAuthorization === 'function' && typeof wx.requirePrivacyAuthorize === 'function';
        this.setData({ privacyAvailable });
        if (privacyAvailable) {
            // The SDK declaration currently types the resolve function as a result object;
            // the official API documentation embedded in that declaration specifies a function.
            const register = wx.onNeedPrivacyAuthorization as unknown as (listener: (resolve: PrivacyResolve) => void) => void;
            register((resolve) => {
                if (!this._session || this._session.unloaded) { resolve({ event: 'disagree' }); return; }
                this._session.privacyResolve?.({ event: 'disagree' });
                this._session.privacyResolve = resolve;
                this.setData({ privacyVisible: true });
            });
            wx.getPrivacySetting({ success: (result) => {
                if (this._session && !this._session.unloaded && result.privacyContractName) {
                    this.setData({ privacyContractName: result.privacyContractName });
                }
            } });
        }
    },

    onReady() {
        wx.createSelectorQuery().in(this).select('#poster-export-canvas').fields({ node: true, size: true }, (result) => {
            if (!this._session || this._session.unloaded) return;
            const node = (result as { node?: WechatMiniprogram.Canvas } | null)?.node;
            if (!node) { this.showError('画布尚未准备好', new Error('MINIAPP_CANVAS_NOT_READY')); return; }
            this._session.canvas = node;
            void this.renderPoster();
        }).exec();
    },

    onResize(event) { this.updatePreviewLayout(event.size.windowWidth, event.size.windowHeight); },

    onUnload() {
        const session = this._session;
        if (!session) return;
        session.unloaded = true;
        if (session.previewTimer !== null) clearTimeout(session.previewTimer);
        if (session.sheetTimer !== null) clearTimeout(session.sheetTimer);
        session.operation++;
        session.controller?.abort();
        session.frameScene?.dispose(); session.frameScene = null;
        session.locationController?.abort();
        session.thumbnailController?.abort();
        session.gallery?.dispose();
        session.privacyResolve?.({ event: 'disagree' });
        session.privacyResolve = null;
        discardTempFile(this.data.posterPath);
    },

    onShareAppMessage() { return { title: 'TraceBloom · 把走过的路，留在一张海报里', path: '/pages/index/index' }; },

    beginOperation(kind, text) {
        const session = this._session!;
        if (session.previewTimer !== null) { clearTimeout(session.previewTimer); session.previewTimer = null; }
        session.controller?.abort();
        session.controller = new AbortController();
        session.operation++;
        if (kind === 'render') { session.textPreviewPending = false; session.formatPreviewPending = false; }
        this.setData({ busy: true, blocking: kind !== 'render' || session.savePending, busyKind: kind, statusText: text, errorText: '', errorTitle: '', albumPermissionDenied: false, canRetryRender: false });
        return session.operation;
    },

    isCurrent(operation) { return !!this._session && !this._session.unloaded && this._session.operation === operation && !this._session.controller?.signal.aborted; },

    finishOperation(operation) {
        if (!this.isCurrent(operation)) return;
        this._session!.controller = null;
        this.setData({ busy: false, blocking: this._session!.savePending, busyKind: '', statusText: '' });
    },

    showError(title, error, retryRender = false) {
        if (!this._session || this._session.unloaded) return;
        this.setData({ errorTitle: title, errorText: errorMessage(error), canRetryRender: retryRender });
    },

    updateTrackData() {
        const { track, design, gallery } = this._session!;
        const points = track.rawPointCount ?? track.pointCount;
        this.setData({
            trackName: track.isSample ? this.data.copy['route-frame-sample-name'] : track.name, isSample: track.isSample, title: design.title, subtitle: design.subtitle,
            distanceLabel: Number.isFinite(track.distanceKm) ? track.distanceKm.toFixed(2) : '—',
            ascentLabel: track.ascentM !== null && Number.isFinite(track.ascentM) ? String(Math.round(track.ascentM)) : '—',
            durationLabel: formatDuration(track),
            trackDetails: this.data.copy['route-frame-points'].replace('{count}', points.toLocaleString(this.data.language)),
            trackPhotoButton: gallery?.photos.length
                ? this.data.copy['route-frame-track-photos-picker-open'].replace('{count}', String(gallery.photos.length)) : '',
        });
    },

    updateDesignData() {
        const { design, outputLongEdge } = this._session!;
        const format = getMiniappPosterFormat(design.posterRatio, outputLongEdge);
        const details = Object.fromEntries(Object.entries(DETAIL_LIMITS).map(([field, limits]) => [field, design[field as DetailField] ?? limits.default]));
        this.setData({
            ...details, routeWidthLabel: design.routeWidth.toFixed(1), theme: design.theme, themeName: THEME_NAMES[design.theme],
            frameSize: design.size, frameFinish: design.finish, composition: design.composition ?? 'classic', showTerrain3d: !!design.showTerrain3d,
            showMap: design.showMap, showStats: design.showStats, showContours: !!design.showContours,
            terrainMode: design.showTerrainOverlay ? (design.terrainStyle === 'layered' ? 'layered' : 'hillshade') : 'none',
            posterRatio: format.ratio, outputWidth: format.width, outputHeight: format.height, outputLongEdge: format.longEdge,
            formatLimits: getMiniappPosterResolutionLimits(format.ratio),
            formatPresets: formatChoices(outputLongEdge),
        });
        this.updateThemeData();
    },

    updateThemeData() {
        const themes = themeChoices(this.data.copy);
        const selectedTheme = themes.find(({ id }) => id === this._session?.design.theme) ?? themes[0];
        this.setData({
            themes, classicThemes: themes.slice(0, 8), extraThemes: themes.slice(8), selectedTheme,
            themeGroups: [{ title: this.data.copy['route-frame-theme-collection-classic'], themes: themes.slice(0, 8) }, { title: this.data.copy['route-frame-theme-collection-map'], themes: themes.slice(8) }],
            themeName: selectedTheme.name, referenceThemeSelected: themes.findIndex(({ id }) => id === selectedTheme.id) >= 8,
        });
    },

    onOpenThemeDialog() { if (!this.data.blocking) this.setData({ themeDialogOpen: true }); },
    onCloseThemeDialog() { this.setData({ themeDialogOpen: false }); },
    onOpenAbout() { this.setData({ aboutOpen: true }); },
    onCloseAbout() { this.setData({ aboutOpen: false }); },
    onCopyProject() { wx.setClipboardData({ data: 'https://github.com/g-dxw/TraceBloom' }); },
    onCopyHomepage() { wx.setClipboardData({ data: 'https://cqaiclub.online/' }); },
    onPreviewContact() { wx.previewImage({ urls: ['/assets/creator/wechat-contact-qr.png'] }); },
    onOpenPurchase() { if (!this.data.blocking) this.setData({ purchaseOpen: true }); },
    onClosePurchase() { this.setData({ purchaseOpen: false }); },
    onOpenMedals() {
        if (this.data.blocking || this.data.outputMode !== 'frame') return;
        wx.navigateTo({ url: `/medals/index?lang=${this.data.language}` });
    },
    onOpenMotion() {
        const session = this._session;
        if (!session || this.data.blocking || this.data.outputMode !== 'poster') return;
        this.commitResolution();
        const input = { track: session.track, design: { ...session.design }, language: this.data.language };
        wx.navigateTo({
            url: '/motion/index',
            success: ({ eventChannel }) => eventChannel.emit('route-animation', input),
        });
    },
    onChangeOutputMode(event) {
        const session = this._session, mode = event.currentTarget.dataset.id;
        if (!session || this.data.blocking || (mode !== 'poster' && mode !== 'frame') || mode === this.data.outputMode) return;
        this.commitResolution();
        if (mode === 'poster') { session.frameScene?.dispose(); session.frameScene = null; }
        this.setData({ outputMode: mode, frameReady: false, frameError: '', purchaseOpen: false });
        this.updatePreviewLayout();
        this.schedulePreview(0);
    },
    onChangeFrameSize(event) {
        const value = event.currentTarget.dataset.id;
        if (!this._session || this.data.blocking || (value !== 'A4' && value !== 'A3') || value === this._session.design.size) return;
        this._session.design.size = value; this.setData({ frameSize: value }); this.schedulePreview(0);
    },
    onChangeFrameFinish(event) {
        const value = event.currentTarget.dataset.id;
        if (!this._session || this.data.blocking || !['black', 'oak', 'white'].includes(value ?? '') || value === this._session.design.finish) return;
        this._session.design.finish = value as FrameFinish; this.setData({ frameFinish: value as FrameFinish }); this.schedulePreview(0);
    },
    onChangeComposition(event) {
        const value = event.currentTarget.dataset.id;
        if (!this._session || this.data.blocking || !['classic', 'summit', 'ridge'].includes(value ?? '') || value === this._session.design.composition) return;
        this._session.design.composition = value as FrameComposition; this.setData({ composition: value as FrameComposition }); this.schedulePreview(0);
    },
    onToggleTerrain3d(event) {
        if (!this._session || this.data.blocking) return;
        const enabled = event.detail?.value === undefined ? !this._session.design.showTerrain3d : !!event.detail.value;
        this._session.design.showTerrain3d = enabled;
        this.setData({ showTerrain3d: enabled }); this.schedulePreview(0);
    },
    onChangeFrameView(event) {
        const view = event.currentTarget.dataset.id;
        if (this.data.blocking || (view !== 'front' && view !== 'perspective' && view !== 'side')) return;
        this.setData({ frameView: view }); this._session?.frameScene?.setView(view);
    },
    onFrameTouchStart(event) {
        if (this.data.outputMode === 'frame' && !this.data.sheetOpen && !this.data.blocking && !this.data.purchaseOpen && !this.data.aboutOpen && !this.data.themeDialogOpen) this._session?.frameScene?.touchStart(event);
    },
    onFrameTouchMove(event) {
        if (this.data.outputMode === 'frame' && !this.data.sheetOpen && !this.data.blocking && !this.data.purchaseOpen && !this.data.aboutOpen && !this.data.themeDialogOpen) this._session?.frameScene?.touchMove(event);
    },
    onFrameTouchEnd(event) { this._session?.frameScene?.touchEnd(event); },
    onChangeLanguage() {
        const session = this._session;
        if (!session || this.data.blocking) return;
        const language = this.data.language === 'zh' ? 'en' : 'zh';
        const copy = language === 'zh' ? zh : en;
        if (session.track.isSample && !session.titleEdited) session.design.title = copy['route-frame-sample-title'];
        if (!session.subtitleEdited) session.design.subtitle = formatFrameJourneySubtitle(session.track.isSample ? {
            country: copy['route-frame-sample-country'], province: copy['route-frame-sample-province'], city: copy['route-frame-sample-city'],
        } : session.locations[language] ?? null, getFrameJourneyDates(session.track));
        this.setData({ language, copy, sheetTitle: toolTitle(copy, this.data.activeTool),
            tools: EDITOR_TOOLS.map((tool) => ({ ...tool, title: toolTitle(copy, tool.id), label: copy[`route-frame-mobile-${tool.id}`] ?? tool.label })),
            terrainModes: TERRAIN_MODES.map((mode) => ({ ...mode, name: mode.id === 'none' ? mode.name : copy[`route-frame-terrain-style-${mode.id}`] })),
        });
        this.updateTrackData(); this.updateThemeData(); this.schedulePreview(0);
        void this.resolveJourneySubtitle();
    },

    onTerrainToggle(event) {
        if (!this._session || this.data.blocking) return;
        const enabled = !!event.detail.value;
        this._session.design.showTerrainOverlay = enabled;
        this.setData({ terrainMode: enabled ? this._session.design.terrainStyle ?? 'hillshade' : 'none' });
        this.schedulePreview(0);
    },
    onToggleField(event) {
        if (!this._session || this.data.blocking) return;
        const field = event.currentTarget.dataset.field;
        if (field === 'showTerrainOverlay') { this.onTerrainToggle({ detail: { value: !this._session.design.showTerrainOverlay } }); return; }
        if (field !== 'showMap' && field !== 'showStats' && field !== 'showContours') return;
        this._session.design[field] = !this._session.design[field];
        this.setData({ [field]: this._session.design[field] }); this.schedulePreview(0);
    },

    updatePreviewLayout(windowWidth, windowHeight) {
        const info = wx.getWindowInfo();
        const width = windowWidth ?? info.windowWidth;
        const height = windowHeight ?? info.windowHeight ?? Math.round(width * 1.9);
        const safeBottom = info.safeArea ? Math.max(0, Math.min(48, info.screenHeight - info.safeArea.bottom)) : 0;
        const capsule = typeof wx.getMenuButtonBoundingClientRect === 'function' ? wx.getMenuButtonBoundingClientRect() : null;
        const headerTop = Math.max(info.statusBarHeight || 0, capsule && capsule.height > 0 ? capsule.top + (capsule.height - 44) / 2 : (info.statusBarHeight || 24) + 6);
        const headerWidth = capsule && capsule.left > 32 ? capsule.left - 32 : width - 128;
        const stageTop = headerTop + 64;
        const stageBottom = 148 + safeBottom;
        const stageHeight = Math.max(60, height - stageTop - stageBottom);
        const format = getMiniappPosterFormat(this._session?.design.posterRatio);
        const aspect = format.width / format.height;
        const previewWidth = Math.max(40, Math.min(width - 48, 600, stageHeight * aspect));
        const previewHeight = previewWidth / aspect;
        this.setData({
            headerTop, headerWidth, dockBottom: 18 + safeBottom,
            frameTop: stageTop, frameHeight: stageHeight,
            previewWidth, previewHeight, previewAreaHeight: height,
            previewX: (width - previewWidth) / 2, previewY: stageTop + (stageHeight - previewHeight) / 2, previewScale: 1,
        });
        this._session?.frameScene?.resize(width, stageHeight, Math.min(info.pixelRatio || 1, 2));
    },

    onOpenTool(event) {
        const tool = EDITOR_TOOLS.find(({ id }) => id === event.currentTarget.dataset.id);
        if (!tool) return;
        if (this._session?.sheetTimer !== null) clearTimeout(this._session?.sheetTimer);
        if (this._session) this._session.sheetTimer = null;
        this.setData({ activeTool: tool.id, sheetTitle: toolTitle(this.data.copy, tool.id), sheetOpen: true, sheetClosing: false });
    },
    onCloseTool() {
        if (this.data.trackPhotoDialog) this.onCloseTrackPhotos();
        const formatChanged = this.commitResolution();
        this.setData({ sheetOpen: false, sheetClosing: true });
        const session = this._session;
        if (session) {
            if (session.sheetTimer !== null) clearTimeout(session.sheetTimer);
            session.sheetTimer = setTimeout(() => {
                if (!session.unloaded) this.setData({ sheetOpen: false, sheetClosing: false });
                session.sheetTimer = null;
            }, 160);
        }
        wx.hideKeyboard();
        if ((formatChanged || session?.formatPreviewPending || session?.textPreviewPending) && !this.data.blocking) void this.flushPreview();
    },

    requirePrivacy() {
        if (!this.data.privacyAvailable) return Promise.resolve();
        return new Promise((resolve, reject) => { wx.requirePrivacyAuthorize({ success: () => resolve(), fail: reject }); });
    },

    async exportPoster(source, operation, expected) {
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        const canvas = this._session!.canvas;
        if (!canvas) throw new Error('MINIAPP_CANVAS_NOT_READY');
        const { width, height } = expected ?? getMiniappPosterFormat(this._session!.design.posterRatio, this._session!.outputLongEdge);
        if (source.width !== width || source.height !== height) throw new Error('MINIAPP_EXPORT_SIZE');
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d');
        context.clearRect(0, 0, width, height);
        context.drawImage(source as unknown as WechatMiniprogram.Canvas, 0, 0, width, height);
        await new Promise<void>((resolve) => wx.nextTick(resolve));
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        return new Promise((resolve, reject) => wx.canvasToTempFilePath({
            canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height, fileType: 'png',
            success: ({ tempFilePath }) => resolve(tempFilePath), fail: reject,
        }, this));
    },

    renderPoster() {
        const promise = this.performRender();
        if (this._session) this._session.renderPromise = promise;
        return promise;
    },

    async ensureFrameScene(operation) {
        const session = this._session!;
        if (session.frameScene) return session.frameScene;
        await new Promise<void>((resolve) => wx.nextTick(resolve));
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        const result = await new Promise<{ node?: Parameters<typeof createMiniappFrameScene>[0]; width?: number; height?: number } | null>((resolve) => {
            wx.createSelectorQuery().in(this).select('#frame-preview-canvas').fields({ node: true, size: true }, value => resolve(value as never)).exec();
        });
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        if (!result?.node) throw new Error('MINIAPP_CANVAS_NOT_READY');
        const info = wx.getWindowInfo();
        const current = () => this.data.outputMode === 'frame' && this.isCurrent(session.frameOperation);
        session.frameScene = createMiniappFrameScene(result.node, {
            width: result.width || info.windowWidth, height: result.height || info.windowHeight || this.data.previewAreaHeight,
            pixelRatio: Math.min(info.pixelRatio || 1, 2), view: this.data.frameView,
            onReady: ready => { if (current()) this.setData({ frameReady: ready }); },
            onError: error => {
                if (!current()) return;
                const key = error === 'webgl-unavailable' ? 'route-frame-webgl-fallback' : 'route-frame-preview-error';
                this.setData({ frameError: this.data.copy[key] || this.data.copy['route-frame-preview-error'], frameReady: false, canRetryRender: true });
            },
            onMapStatus: status => {
                if (current()) this.setData({ mapStatusText: this.data.copy[`route-frame-map-${status}`] || '', mapCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: this.data.copy['route-frame-map-loading'] } : {}) });
            },
            onContourStatus: status => {
                if (current()) this.setData({ contourStatusText: this.data.copy[`route-frame-contours-${status}`] || '', contourCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: this.data.copy['route-frame-contours-loading'] } : {}) });
            },
            onTerrainOverlayStatus: status => {
                if (current()) this.setData({ terrainStatusText: this.data.copy[`route-frame-terrain-overlay-${status}`] || '', terrainCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: this.data.copy['route-frame-terrain-overlay-loading'] } : {}) });
            },
            onTerrainStatus: status => {
                if (current()) this.setData({ terrain3dStatusText: this.data.copy[`route-frame-terrain3d-${status}`] || '', terrain3dCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: this.data.copy['route-frame-terrain3d-loading'] } : {}) });
            },
        });
        return session.frameScene;
    },

    async performFrameRender() {
        const session = this._session;
        if (!session || session.unloaded) return false;
        const operation = this.beginOperation('render', this.data.copy['route-frame-updating']);
        session.frameOperation = operation;
        const revision = session.designRevision, signal = session.controller!.signal;
        session.renderRevision = revision;
        const design = { ...session.design }, track = session.track, language = this.data.language, copy = this.data.copy;
        this.setData({ frameError: '', frameReady: false, mapCanRetry: false, contourCanRetry: false, terrainCanRetry: false, terrain3dCanRetry: false,
            mapStatusText: copy[design.photoDataUrl ? 'route-frame-photo-background' : `route-frame-map-${design.showMap ? 'loading' : 'off'}`],
            contourStatusText: copy[`route-frame-contours-${design.showContours ? 'loading' : 'off'}`],
            terrainStatusText: copy[`route-frame-terrain-overlay-${design.showTerrainOverlay ? 'loading' : 'off'}`],
            terrain3dStatusText: copy[`route-frame-terrain3d-${design.showTerrain3d ? 'loading' : 'off'}`],
        });
        try {
            const scene = await this.ensureFrameScene(operation);
            if (!this.isCurrent(operation)) return false;
            const ready = await scene.update(track, design, language, signal);
            if (!this.isCurrent(operation) || session.designRevision !== revision) return false;
            const incomplete = this.data.mapCanRetry || this.data.contourCanRetry || this.data.terrainCanRetry || this.data.terrain3dCanRetry;
            this.setData({ frameReady: ready, dirty: !ready, canSave: false, renderIncomplete: !ready || incomplete, canRetryRender: !ready || incomplete });
            if (!ready && !this.data.frameError) this.setData({ frameError: copy['route-frame-preview-error'] });
            return ready && !incomplete;
        } catch (error) {
            if (this.isCurrent(operation) && !isCancelled(error)) {
                const unsupported = error instanceof Error && /^MINIAPP_WEBGL(?:2)?_UNAVAILABLE$/.test(error.message);
                this.setData({ frameError: copy[unsupported ? 'route-frame-webgl-fallback' : 'route-frame-preview-error'] || copy['route-frame-preview-error'],
                    frameReady: false, renderIncomplete: true, canRetryRender: true, canSave: false });
            }
            return false;
        } finally { this.finishOperation(operation); }
    },

    async performRender() {
        if (this.data.outputMode === 'frame') return this.performFrameRender();
        const session = this._session;
        if (!session || session.unloaded || !session.canvas) return false;
        const operation = this.beginOperation('render', this.data.copy['route-frame-updating']);
        const signal = session.controller!.signal;
        const revision = session.designRevision;
        session.renderRevision = revision;
        const design = { ...session.design }, track = session.track;
        const outputLongEdge = session.outputLongEdge, language = this.data.language;
        const expected = getMiniappPosterFormat(design.posterRatio, outputLongEdge);
        const copy = this.data.copy;
        const mapRequired = design.showMap && !design.photoDataUrl;
        let mapReady = !mapRequired, contourReady = !design.showContours, terrainReady = !design.showTerrainOverlay;
        this.setData({
            mapStatusText: copy[design.photoDataUrl ? 'route-frame-photo-background' : `route-frame-map-${mapRequired ? 'loading' : 'off'}`],
            terrainStatusText: copy[`route-frame-terrain-overlay-${design.showTerrainOverlay ? 'loading' : 'off'}`],
            contourStatusText: copy[`route-frame-contours-${design.showContours ? 'loading' : 'off'}`],
            mapCanRetry: false, terrainCanRetry: false, contourCanRetry: false,
        });
        try {
            await new Promise<void>((resolve) => wx.nextTick(resolve));
            if (!this.isCurrent(operation)) return false;
            const source = await renderMiniappPoster(track, design, {
                outputLongEdge, language, signal,
                onMapStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    mapReady = status === 'ready' || !mapRequired;
                    this.setData({ mapStatusText: copy[`route-frame-map-${status}`] ?? '', mapCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: copy['route-frame-map-loading'] } : {}) });
                },
                onContourStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    contourReady = status === 'ready' || status === 'empty' || !design.showContours;
                    this.setData({ contourStatusText: copy[`route-frame-contours-${status}`] ?? '', contourCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: copy['route-frame-contours-loading'] } : {}) });
                },
                onTerrainOverlayStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    terrainReady = status === 'ready' || status === 'empty' || !design.showTerrainOverlay;
                    this.setData({ terrainStatusText: copy[`route-frame-terrain-overlay-${status}`] ?? '', terrainCanRetry: status === 'unavailable', ...(status === 'loading' ? { statusText: copy['route-frame-terrain-overlay-loading'] } : {}) });
                },
            });
            if (!this.isCurrent(operation) || revision !== session.designRevision) return false;
            this.setData({ statusText: copy['route-frame-exporting'] });
            const posterPath = await this.exportPoster(source, operation, expected);
            if (!this.isCurrent(operation) || revision !== session.designRevision) { discardTempFile(posterPath); return false; }
            const previousPath = this.data.posterPath;
            const missing = [!mapReady && '地图底图', !contourReady && '等高线', !terrainReady && '地形叠加'].filter(Boolean);
            this.setData({
                posterPath, dirty: false, canSave: !missing.length, renderIncomplete: !!missing.length,
                errorTitle: missing.length ? '部分图层还未加载完成' : '',
                errorText: missing.length ? `${missing.join('、')}暂时没有加载成功。请重新加载，或选择「只保留轨迹」后再保存。` : '',
                canRetryRender: !!missing.length,
            });
            if (previousPath !== posterPath) discardTempFile(previousPath);
            return !missing.length;
        } catch (error) {
            if (this.isCurrent(operation) && !isCancelled(error)) {
                this.setData({ canSave: false, renderIncomplete: true });
                this.showError('海报未能生成', error, true);
            }
            return false;
        } finally { this.finishOperation(operation); }
    },

    schedulePreview(delay = 180) {
        const session = this._session;
        if (!session || session.unloaded || this.data.blocking) return;
        if (session.previewTimer !== null) clearTimeout(session.previewTimer);
        session.previewTimer = null;
        // Invalidate immediately: an earlier map response must not overwrite new edits
        // while the debounce is waiting for the next keystroke or slider movement.
        session.designRevision++;
        session.operation++;
        session.controller?.abort(); session.controller = null;
        const available = this.data.outputMode === 'frame' || !!session.canvas;
        this.setData({ dirty: true, canSave: false, busy: available, busyKind: available ? 'render' : '',
            statusText: available ? this.data.copy['route-frame-updating'] : '', errorText: '', errorTitle: '' });
        if (!available) return;
        if (delay <= 0) { void this.renderPoster(); return; }
        session.previewTimer = setTimeout(() => {
            session.previewTimer = null;
            if (!session.unloaded && !this.data.blocking) void this.renderPoster();
        }, delay);
    },

    async flushPreview() {
        const session = this._session;
        if (!session || session.unloaded) return false;
        if (session.previewTimer !== null) { clearTimeout(session.previewTimer); session.previewTimer = null; }
        if (!this.data.dirty && (this.data.outputMode === 'frame' ? this.data.frameReady && !this.data.renderIncomplete : this.data.canSave && this.data.posterPath)) return true;
        const revision = session.designRevision;
        const result = this.data.busyKind === 'render' && session.renderRevision === revision && session.renderPromise
            ? await session.renderPromise : await this.renderPoster();
        if (session.unloaded) return false;
        if (session.designRevision !== revision) return this.flushPreview();
        return result && !this.data.dirty && (this.data.outputMode === 'frame' ? this.data.frameReady : this.data.canSave);
    },

    markTextDirty() {
        if (this._session) this._session.textPreviewPending = true;
        this.schedulePreview();
    },

    onSourceMethodChange(event) {
        const method = event.currentTarget.dataset.id;
        if (!this.data.blocking && (method === 'upload' || method === 'link')) this.setData({ sourceMethod: method });
    },
    onTrackLinkInput(event) { if (!this.data.blocking) this.setData({ trackLink: event.detail.value.slice(0, 8192), linkError: '', linkStatus: '' }); },
    async onImportTrackLink() {
        const session = this._session;
        if (!session || this.data.blocking) return;
        const operation = this.beginOperation('import', this.data.copy['route-frame-link-wait']);
        this.setData({ linkImporting: true, linkError: '', linkStatus: '' });
        try {
            const recorded = await importMiniappTrackLink(this.data.trackLink, session.controller!.signal);
            if (!this.isCurrent(operation)) return;
            const track = await prepareMiniappTrack(recorded, { signal: session.controller!.signal,
                onStatus: (status) => { if (this.isCurrent(operation)) this.setData({ statusText: this.data.copy[status === 'elevation' ? 'route-frame-importing-elevation' : 'route-frame-importing'] }); },
            });
            if (!this.isCurrent(operation)) return;
            session.locationController?.abort(); session.locations = {};
            session.subtitleEdited = false; session.titleEdited = false;
            session.track = track;
            this.resetTrackPhotos();
            const initial = createMiniappDesign(track);
            session.design = { ...session.design, title: initial.title, subtitle: initial.subtitle };
            this.updateTrackData();
            this.setData({ dirty: true, canSave: false, renderIncomplete: false, linkImporting: false, linkStatus: this.data.copy['route-frame-link-success'] });
            this.finishOperation(operation); this.onResetPreview();
            void this.resolveJourneySubtitle();
            await this.renderPoster();
        } catch (error) {
            if (this.isCurrent(operation) && !isCancelled(error)) {
                const code = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'upstream_error';
                this.setData({ linkError: this.data.copy[`route-frame-link-error-${code}`] ?? errorMessage(error), linkStatus: '' });
            }
        } finally {
            if (!session.unloaded && (this.isCurrent(operation) || this.data.busyKind !== 'import')) this.setData({ linkImporting: false });
            this.finishOperation(operation);
        }
    },

    async resolveJourneySubtitle() {
        const session = this._session;
        if (!session || session.unloaded) return;
        session.locationController?.abort();
        session.locationController = null;
        if (session.subtitleEdited || session.track.isSample) return;
        const track = session.track, language = this.data.language;
        const controller = new AbortController();
        session.locationController = controller;
        try {
            const location = session.locations[language] ?? await resolveMiniappJourneyLocation(track, language, controller.signal);
            if (session.unloaded || controller.signal.aborted || session.track !== track || language !== this.data.language) return;
            if (location) session.locations[language] = location;
            // A later response must never replace a manually edited subtitle.
            if (session.subtitleEdited || this.data.blocking) return;
            const subtitle = formatFrameJourneySubtitle(location, getFrameJourneyDates(track));
            if (subtitle === session.design.subtitle) return;
            session.design.subtitle = subtitle; this.setData({ subtitle });
            if (!this.data.blocking) this.schedulePreview();
        } catch { /* Known recording dates and the editable subtitle remain usable. */ }
        finally { if (session.locationController === controller) session.locationController = null; }
    },

    async onImportTrack() {
        if (this.data.blocking || !this._session) return;
        const operation = this.beginOperation('import', '请选择一份轨迹文件');
        try {
            await this.requirePrivacy();
            if (!this.isCurrent(operation)) return;
            const file = await new Promise<WechatMiniprogram.ChooseMessageFileSuccessCallbackResult['tempFiles'][number]>((resolve, reject) => wx.chooseMessageFile({
                count: 1, type: 'file', extension: ['gpx', 'tcx', 'kml', 'kmz', 'GPX', 'TCX', 'KML', 'KMZ'],
                success: (result) => result.tempFiles[0] ? resolve(result.tempFiles[0]) : reject(new Error('FRAME_NO_POINTS')), fail: reject,
            }));
            if (!this.isCurrent(operation)) return;
            this.setData({ statusText: '正在读取轨迹文件' });
            const session = this._session!;
            const parsed = await readMiniappTrackFile({ name: file.name, path: file.path, size: file.size }, session.controller!.signal);
            if (!this.isCurrent(operation)) return;
            const track = await prepareMiniappTrack(parsed, {
                signal: session.controller!.signal,
                onStatus: (status) => { if (this.isCurrent(operation)) this.setData({ statusText: status === 'elevation' ? '正在检查并补充海拔' : '正在整理轨迹画面' }); },
            });
            if (!this.isCurrent(operation)) return;
            session.locationController?.abort(); session.locations = {};
            session.subtitleEdited = false; session.titleEdited = false;
            session.track = track;
            this.resetTrackPhotos();
            const initial = createMiniappDesign(track);
            session.design = { ...session.design, title: initial.title, subtitle: initial.subtitle };
            this.updateTrackData();
            this.setData({ dirty: true, canSave: false, renderIncomplete: false, sheetOpen: false });
            this.finishOperation(operation);
            this.onResetPreview();
            void this.resolveJourneySubtitle();
            await this.renderPoster();
        } catch (error) { if (this.isCurrent(operation) && !isCancelled(error)) this.showError('轨迹未能导入', error); }
        finally { this.finishOperation(operation); }
    },

    onUseExample() {
        if (this.data.blocking || !this._session) return;
        this._session.locationController?.abort(); this._session.locationController = null; this._session.locations = {};
        const track = createSampleTrack();
        this._session.track = track;
        this.resetTrackPhotos();
        this._session.design = createMiniappDesign(track);
        this._session.design.title = this.data.copy['route-frame-sample-title'];
        this._session.design.subtitle = formatFrameJourneySubtitle({ country: this.data.copy['route-frame-sample-country'], province: this.data.copy['route-frame-sample-province'], city: this.data.copy['route-frame-sample-city'] }, getFrameJourneyDates(track));
        this._session.subtitleEdited = false; this._session.titleEdited = false;
        this._session.outputLongEdge = MINIAPP_POSTER_DEFAULT_LONG_EDGE;
        this._session.resolutionInput = null;
        this.updateDesignData();
        this.setData({ photoPath: '', dirty: true, canSave: false, sheetOpen: false });
        this.updateTrackData(); this.onResetPreview(); this.schedulePreview(0);
    },

    onTitleInput(event) {
        if (!this._session || this.data.blocking) return;
        this._session.design.title = event.detail.value.slice(0, 80);
        this._session.titleEdited = true;
        this.setData({ title: this._session.design.title }); this.markTextDirty();
    },
    onSubtitleInput(event) {
        if (!this._session || this.data.blocking) return;
        this._session.locationController?.abort(); this._session.locationController = null;
        this._session.design.subtitle = event.detail.value.slice(0, 120);
        this._session.subtitleEdited = true;
        this.setData({ subtitle: this._session.design.subtitle }); this.markTextDirty();
    },
    onTextCommit() { if (!this.data.blocking && this._session?.textPreviewPending) void this.flushPreview(); },
    onUpdatePreview() {
        if (this.data.blocking) return;
        this.commitResolution(); resetFrameTerrainFailures();
        if (this.data.outputMode === 'frame' && this.data.frameError && this._session) {
            this._session.frameScene?.dispose(); this._session.frameScene = null;
        }
        void this.renderPoster();
    },

    onThemeChange(event) {
        if (this.data.blocking || !this._session) return;
        const choice = THEMES.find((theme) => theme.id === event.currentTarget.dataset.id);
        if (!choice) return;
        this.commitResolution();
        this._session.design.theme = choice.id;
        this.setData({ theme: choice.id, themeDialogOpen: false }); this.updateThemeData(); this.schedulePreview(0);
    },
    onTerrainChange(event) {
        if (this.data.blocking || !this._session) return;
        const choice = TERRAIN_MODES.find((mode) => mode.id === event.currentTarget.dataset.id);
        if (!choice) return;
        Object.assign(this._session.design, { showTerrainOverlay: choice.id !== 'none', ...(choice.id !== 'none' ? { terrainStyle: choice.id } : {}) });
        this.setData({ terrainMode: choice.id }); this.schedulePreview(0);
    },
    onContoursChange(event) {
        if (this.data.blocking || !this._session) return;
        this._session.design.showContours = !!event.detail.value;
        this.setData({ showContours: !!event.detail.value }); this.schedulePreview(0);
    },
    onDetailChanging(event) {
        if (this.data.blocking || !this._session) return;
        const field = event.currentTarget.dataset.field;
        if (!field || !Object.prototype.hasOwnProperty.call(DETAIL_LIMITS, field) || !Number.isFinite(event.detail.value)) return;
        const limits = DETAIL_LIMITS[field as DetailField];
        const value = Number((Math.round((Math.min(limits.max, Math.max(limits.min, event.detail.value)) - limits.min) / limits.step) * limits.step + limits.min).toFixed(1));
        this.setData({ [field]: value, ...(field === 'routeWidth' ? { routeWidthLabel: value.toFixed(1) } : {}) });
        const key = field as DetailField;
        if (this._session.design[key] !== value) {
            this._session.design[key] = value;
            this.schedulePreview(80);
        }
    },
    onDetailChange(event) {
        if (this.data.blocking || !this._session) return;
        const field = event.currentTarget.dataset.field;
        if (!field || !Object.prototype.hasOwnProperty.call(DETAIL_LIMITS, field) || !Number.isFinite(event.detail.value)) return;
        const key = field as DetailField;
        const before = this._session.design[key];
        this.onDetailChanging(event);
        if (before !== this._session.design[key] || this._session.previewTimer !== null) void this.flushPreview();
    },
    onPosterRatioChange(event) {
        if (this.data.blocking || !this._session) return;
        const ratio = event.currentTarget.dataset.id;
        if (!isMiniappPosterRatio(ratio)) return;
        const resolutionChanged = this.commitResolution() || this._session.formatPreviewPending;
        if (this._session.design.posterRatio === ratio && !resolutionChanged) return;
        this._session.design.posterRatio = ratio;
        this.updateDesignData();
        this.updatePreviewLayout();
        this.schedulePreview(0);
    },
    onResolutionInput(event) {
        if (this.data.blocking || !this._session) return;
        const axis = event.currentTarget.dataset.axis;
        if (axis !== 'width' && axis !== 'height') return;
        this._session.resolutionInput = { axis, value: event.detail.value };
        this.setData({ [axis === 'width' ? 'outputWidth' : 'outputHeight']: event.detail.value });
    },
    onResolutionBlur() {
        // Keep the following tap (save, ratio, close) available instead of
        // starting a render that disables its target between blur and tap.
        this.commitResolution();
    },
    commitResolution() {
        const session = this._session;
        if (!session || !session.resolutionInput || this.data.blocking) return false;
        const { axis, value } = session.resolutionInput;
        session.resolutionInput = null;
        const format = getMiniappPosterFormat(session.design.posterRatio, value, axis, session.outputLongEdge);
        const changed = session.outputLongEdge !== format.longEdge;
        session.outputLongEdge = format.longEdge;
        if (changed) session.formatPreviewPending = true;
        this.setData({ outputWidth: format.width, outputHeight: format.height, outputLongEdge: format.longEdge, ...(changed ? { dirty: true, canSave: false } : {}) });
        if (changed) {
            this.updateDesignData();
            this.schedulePreview();
        }
        return changed;
    },
    onResolutionCommit() {
        if (this.commitResolution() || (this._session?.formatPreviewPending && !this.data.blocking)) void this.flushPreview();
    },
    onMapChange(event) {
        if (this.data.blocking || !this._session) return;
        this._session.design.showMap = !!event.detail.value;
        this.setData({ showMap: !!event.detail.value }); this.schedulePreview(0);
    },
    onStatsChange(event) {
        if (this.data.blocking || !this._session) return;
        this._session.design.showStats = !!event.detail.value;
        this.setData({ showStats: !!event.detail.value }); this.schedulePreview(0);
    },

    resetTrackPhotos() {
        const session = this._session!;
        this.onCloseTrackPhotos();
        session.gallery?.dispose();
        session.gallery = session.track.photos?.length
            ? createMiniappTrackPhotoGallery(session.track, this.data.copy['route-frame-track-photos-fallback-label']) : null;
        if (this.data.trackPhotoId) {
            session.design.photoDataUrl = null;
            this.setData({ trackPhotoId: '', photoPath: '' });
        }
    },

    onOpenTrackPhotos() {
        if (this.data.blocking || !this._session?.gallery?.photos.length) return;
        this.setData({ trackPhotoDialog: true, trackPhotoQuery: '', trackPhotoError: '' });
        this.loadTrackThumbnails(PHOTO_PAGE_SIZE);
    },

    onCloseTrackPhotos() {
        const session = this._session;
        if (!session) return;
        session.thumbnailController?.abort();
        session.thumbnailController = null;
        this.setData({ trackPhotoDialog: false, trackThumbnails: [], trackPhotoError: '', trackPhotoQuery: '' });
    },

    onSearchTrackPhotos(event) {
        this.setData({ trackPhotoQuery: event.detail.value });
        this.loadTrackThumbnails(PHOTO_PAGE_SIZE);
    },

    onMoreTrackPhotos() {
        this.loadTrackThumbnails(this.data.trackThumbnails.length + PHOTO_PAGE_SIZE);
    },

    loadTrackThumbnails(limit) {
        const session = this._session;
        const gallery = session?.gallery;
        if (!session || !gallery || !this.data.trackPhotoDialog) return;
        session.thumbnailController?.abort();
        const controller = new AbortController();
        session.thumbnailController = controller;
        const query = this.data.trackPhotoQuery.trim().toLowerCase();
        const matches = gallery.photos.filter(photo => photo.searchText.includes(query));
        const previous = new Map(this.data.trackThumbnails.map(photo => [photo.id, photo.src]));
        const photos = matches.slice(0, limit).map(({ id, label }) => ({ id, label, src: previous.get(id) ?? '', failed: false }));
        const remaining = matches.length - photos.length;
        this.setData({
            trackThumbnails: photos, trackPhotoError: '',
            trackPhotoMore: remaining ? this.data.copy['route-frame-track-photos-show-more'].replace('{count}', String(remaining)) : '',
        });
        // Originals are decoded locally. Limit concurrent requests and only load visible batches.
        const pending = photos.filter(photo => !photo.src);
        const loadNext = async () => {
            while (!controller.signal.aborted && pending.length) {
                const photo = pending.shift()!;
                try { photo.src = await gallery.loadThumbnail(photo.id, controller.signal); }
                catch { photo.failed = true; }
                if (controller.signal.aborted || session.unloaded) return;
                this.setData({ trackThumbnails: photos });
            }
        };
        void loadNext();
        void loadNext();
    },

    async onSelectTrackPhoto(event) {
        const session = this._session;
        const photo = this.data.trackThumbnails.find(item => item.id === event.currentTarget.dataset.id);
        if (!session?.gallery || !photo || this.data.blocking || !this.data.trackPhotoDialog) return;
        if (photo.failed) { this.loadTrackThumbnails(this.data.trackThumbnails.length); return; }
        if (!photo.src) return;
        const operation = this.beginOperation('photo', this.data.copy['route-frame-track-photos-loading']);
        try {
            const image = await session.gallery.loadPhoto(photo.id, session.controller!.signal);
            if (!this.isCurrent(operation)) return;
            session.design.photoDataUrl = image.dataUrl;
            this.onCloseTrackPhotos();
            this.setData({ photoPath: photo.src, trackPhotoId: photo.id, dirty: true, canSave: false, sheetOpen: false });
            this.finishOperation(operation);
            await this.renderPoster();
        } catch (error) {
            if (!this.isCurrent(operation) || isCancelled(error)) return;
            const code = error instanceof Error ? error.message : '';
            const reason = code === 'MINIAPP_PHOTO_LIMIT' ? 'too_large' : code === 'MINIAPP_PHOTO_FORMAT' ? 'invalid_image' : 'network';
            this.setData({ trackPhotoError: this.data.copy[`route-frame-track-photo-error-${reason}`] });
        } finally { this.finishOperation(operation); }
    },

    async onChoosePhoto() {
        if (this.data.blocking || !this._session) return;
        const operation = this.beginOperation('photo', '请选择一张旅途照片');
        try {
            await this.requirePrivacy();
            if (!this.isCurrent(operation)) return;
            const chosen = await new Promise<WechatMiniprogram.ChooseMediaSuccessCallbackResult['tempFiles'][number]>((resolve, reject) => wx.chooseMedia({
                count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['compressed'],
                success: (result) => result.tempFiles[0] ? resolve(result.tempFiles[0]) : reject(new Error('MINIAPP_PHOTO_FORMAT')), fail: reject,
            }));
            if (!this.isCurrent(operation)) return;
            this.setData({ statusText: '正在处理照片' });
            let photoPath = chosen.tempFilePath;
            let info = await new Promise<WechatMiniprogram.GetImageInfoSuccessCallbackResult>((resolve, reject) => wx.getImageInfo({ src: photoPath, success: resolve, fail: reject }));
            if (!this.isCurrent(operation)) return;
            const longestEdge = Math.max(info.width, info.height);
            if (longestEdge > 2000 || chosen.size > 2 * 1024 * 1024 || !/^(jpeg|jpg|png|webp)$/i.test(info.type)) {
                const ratio = Math.min(1, 2000 / longestEdge);
                const compressed = await new Promise<WechatMiniprogram.CompressImageSuccessCallbackResult>((resolve, reject) => wx.compressImage({
                    src: photoPath, quality: 85, compressedWidth: Math.round(info.width * ratio), compressedHeight: Math.round(info.height * ratio), success: resolve, fail: reject,
                }));
                photoPath = compressed.tempFilePath;
                info = await new Promise<WechatMiniprogram.GetImageInfoSuccessCallbackResult>((resolve, reject) => wx.getImageInfo({ src: photoPath, success: resolve, fail: reject }));
            }
            if (!this.isCurrent(operation)) return;
            const mime = /^(jpe?g)$/i.test(info.type) ? 'jpeg' : /^(png|webp)$/i.test(info.type) ? info.type.toLowerCase() : '';
            if (!mime) throw new Error('MINIAPP_PHOTO_FORMAT');
            const stat = await new Promise<WechatMiniprogram.GetFileInfoSuccessCallbackResult>((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: photoPath, success: resolve, fail: reject }));
            if (stat.size > 8 * 1024 * 1024) throw new Error('MINIAPP_PHOTO_LIMIT');
            const data = await new Promise<string>((resolve, reject) => wx.getFileSystemManager().readFile({
                filePath: photoPath, encoding: 'base64', success: (result) => typeof result.data === 'string' ? resolve(result.data) : reject(new Error('MINIAPP_PHOTO_FORMAT')), fail: reject,
            }));
            if (!this.isCurrent(operation)) return;
            this._session!.design.photoDataUrl = `data:image/${mime};base64,${data}`;
            this.setData({ photoPath, trackPhotoId: '', dirty: true, canSave: false, sheetOpen: false });
            this.finishOperation(operation); await this.renderPoster();
        } catch (error) { if (this.isCurrent(operation) && !isCancelled(error)) this.showError('照片未能添加', error); }
        finally { this.finishOperation(operation); }
    },

    onRemovePhoto() {
        if (this.data.blocking || !this._session) return;
        this._session.design.photoDataUrl = null;
        this.setData({ photoPath: '', trackPhotoId: '' }); this.schedulePreview(0);
    },
    onPhotoOpacityChange(event) {
        this.onDetailChange({ detail: { value: Number(event.detail.value) }, currentTarget: { dataset: { field: 'photoOpacity' } } });
    },

    onRouteOnly() {
        if (this.data.blocking || !this._session) return;
        Object.assign(this._session.design, { showMap: false, showContours: false, showTerrainOverlay: false, showTerrain3d: false, photoDataUrl: null });
        this.setData({ showMap: false, showContours: false, showTerrain3d: false, terrainMode: 'none', photoPath: '', trackPhotoId: '' }); this.schedulePreview(0);
    },
    onResetPreview() {
        if (this.data.outputMode === 'frame') { this._session?.frameScene?.reset(); return; }
        // Reset uses a new value before 1, so a prior native pinch is reset even
        // when the logical data value was already 1. No poster rendering occurs.
        this.setData({ previewScale: 1.0001 }, () => { if (this._session && !this._session.unloaded) this.updatePreviewLayout(); });
    },
    onPreviewChange(event) {
        if (!Number.isFinite(event.detail.x) || !Number.isFinite(event.detail.y)) return;
        // The native component already moved; record its position without asking
        // the renderer (or the network) for a different poster.
        this.data.previewX = event.detail.x; this.data.previewY = event.detail.y;
        if (event.detail.source && this._session) this._session.lastPreviewTap = null;
    },
    onPreviewScale(event) {
        this.onPreviewChange(event);
        if (typeof event.detail.scale === 'number' && Number.isFinite(event.detail.scale)) this.data.previewScale = Math.max(0.25, Math.min(5, event.detail.scale));
        if (this._session) this._session.lastPreviewTap = null;
    },
    onPreviewTouchEnd(event) {
        const session = this._session;
        if (!session || this.data.sheetOpen || this.data.blocking) return;
        if (event.changedTouches?.length !== 1 || event.touches?.length) { session.lastPreviewTap = null; return; }
        const point = event.changedTouches[0];
        const x = point.clientX ?? point.pageX, y = point.clientY ?? point.pageY;
        if (x === undefined || y === undefined) return;
        const previous = session.lastPreviewTap, now = Date.now();
        if (previous && now - previous.time < 320 && Math.hypot(x - previous.x, y - previous.y) < 24) {
            session.lastPreviewTap = null; this.onResetPreview();
        } else session.lastPreviewTap = { time: now, x, y };
    },
    onCancel() {
        const session = this._session;
        if (!session || this.data.busyKind === 'save') return;
        if (session.previewTimer !== null) clearTimeout(session.previewTimer);
        session.previewTimer = null; session.savePending = false; session.saveAttempt++;
        session.textPreviewPending = false; session.formatPreviewPending = false;
        session.operation++; session.controller?.abort(); session.controller = null;
        session.privacyResolve?.({ event: 'disagree' }); session.privacyResolve = null;
        const wasRendering = this.data.busyKind === 'render';
        this.setData({ busy: false, blocking: false, busyKind: '', statusText: '', privacyVisible: false, linkImporting: false, ...(wasRendering ? { dirty: true, canSave: false } : {}) });
        wx.showToast({ title: '已取消', icon: 'none' });
    },

    async onSave() {
        if (this.data.outputMode === 'frame') { this.onOpenPurchase(); return; }
        const session = this._session;
        if (this.data.blocking || !session || session.savePending) return;
        this.commitResolution();
        const saveAttempt = ++session.saveAttempt;
        session.savePending = true;
        this.setData({ sheetOpen: false, sheetClosing: false, themeDialogOpen: false, blocking: true });
        let operation: number | undefined;
        try {
            if (!await this.flushPreview() || session.unloaded || session.saveAttempt !== saveAttempt) return;
            if (!this.data.canSave || this.data.renderIncomplete || !this.data.posterPath) return;
            operation = this.beginOperation('save', this.data.language === 'zh' ? '正在保存到相册' : 'Saving to Photos');
            await this.requirePrivacy();
            if (!this.isCurrent(operation)) return;
            await new Promise<void>((resolve, reject) => wx.saveImageToPhotosAlbum({ filePath: this.data.posterPath, success: () => resolve(), fail: reject }));
            if (this.isCurrent(operation)) wx.showToast({ title: this.data.language === 'zh' ? '已保存到相册' : 'Saved to Photos', icon: 'success' });
        } catch (error) {
            if (operation === undefined || !this.isCurrent(operation) || isCancelled(error)) return;
            const denied = !!(error && typeof error === 'object' && 'errMsg' in error && /auth.*deny|auth.*denied|authorize.*fail/i.test(String(error.errMsg)));
            this.showError('图片尚未保存', error);
            this.setData({ albumPermissionDenied: denied });
        } finally {
            // A cancelled renderer can settle after a new save has started. Only
            // the current save owns its lock and may finish the save operation.
            if (session.saveAttempt === saveAttempt) {
                session.savePending = false;
                if (operation !== undefined) this.finishOperation(operation);
                if (!session.unloaded && this.data.busyKind !== 'import' && this.data.busyKind !== 'photo' && this.data.busyKind !== 'save') this.setData({ blocking: false });
            }
        }
    },

    onAlbumSettings() {
        if (this.data.blocking) return;
        wx.openSetting({ success: (result) => {
            if (result.authSetting['scope.writePhotosAlbum']) {
                this.setData({ albumPermissionDenied: false, errorText: '' }); void this.onSave();
            }
        } });
    },
    onOpenPrivacyContract() {
        if (typeof wx.openPrivacyContract !== 'function') return;
        wx.openPrivacyContract({ fail: () => { wx.showToast({ title: '暂时无法打开隐私指引', icon: 'none' }); } });
    },
    onAgreePrivacyAuthorization() {
        const session = this._session;
        const resolve = session?.privacyResolve;
        if (session) session.privacyResolve = null;
        this.setData({ privacyVisible: false });
        resolve?.({ event: 'agree', buttonId: 'agree-privacy' });
    },
    onDeclinePrivacyAuthorization() {
        const session = this._session;
        const resolve = session?.privacyResolve;
        if (session) session.privacyResolve = null;
        this.setData({ privacyVisible: false });
        resolve?.({ event: 'disagree' });
    },
    noop() {},
});
