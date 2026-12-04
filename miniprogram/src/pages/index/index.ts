import {
    AbortController,
    createMiniappDesign,
    createSampleTrack,
    getFrameDisplayDurationSeconds,
    getFrameTheme,
    prepareMiniappTrack,
    readMiniappTrackFile,
    renderMiniappPoster,
    resetFrameTerrainFailures,
    type FrameDesign,
    type FrameTheme,
    type FrameTrack,
} from '../../core/index';

type TerrainMode = 'none' | 'contours' | 'hillshade' | 'layered';
type BusyKind = '' | 'import' | 'render' | 'photo' | 'save';
type PrivacyResolve = (result: { event: 'agree' | 'disagree'; buttonId?: string }) => void;
type InputEvent = { detail: { value: string } };
type ValueEvent = { detail: { value: number | boolean } };
type ChoiceEvent = { currentTarget: { dataset: { id?: string } } };

const THEME_NAMES: ReadonlyArray<{ id: FrameTheme; name: string }> = [
    { id: 'midnight', name: '深夜' }, { id: 'alpine', name: '雪山' },
    { id: 'ember', name: '落日' }, { id: 'noir', name: '黑白' },
    { id: 'blueprint', name: '蓝图' }, { id: 'atlas', name: '远海' },
    { id: 'forest', name: '山林' }, { id: 'terracotta', name: '赤陶' },
];
const THEMES = THEME_NAMES.map(({ id, name }) => ({ id, name, ...getFrameTheme(id).palette }));
const TERRAIN_MODES: ReadonlyArray<{ id: TerrainMode; name: string; caption: string }> = [
    { id: 'none', name: '不叠加', caption: '让轨迹成为主角' },
    { id: 'contours', name: '等高线', caption: '看见山的纹理' },
    { id: 'hillshade', name: '高程阴影', caption: '柔和的山地起伏' },
    { id: 'layered', name: '层叠地形', caption: '一层一层的山峦' },
];
const ELEVATION_LABELS: Record<string, string> = {
    file: '保留文件海拔', terrain: '使用地形补充海拔', mixed: '保留文件海拔并补充缺失值', none: '无海拔数据',
};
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
    design: FrameDesign;
    operation: number;
    controller: InstanceType<typeof AbortController> | null;
    canvas: WechatMiniprogram.Canvas | null;
    privacyResolve: PrivacyResolve | null;
    unloaded: boolean;
}

interface EditorData {
    themes: typeof THEMES;
    terrainModes: typeof TERRAIN_MODES;
    title: string;
    subtitle: string;
    theme: FrameTheme;
    themeName: string;
    terrainMode: TerrainMode;
    showMap: boolean;
    showStats: boolean;
    trackName: string;
    trackDetails: string;
    isSample: boolean;
    distanceLabel: string;
    ascentLabel: string;
    durationLabel: string;
    photoPath: string;
    photoOpacity: number;
    posterPath: string;
    previewWidth: number;
    previewHeight: number;
    previewAreaHeight: number;
    previewX: number;
    previewY: number;
    previewScale: number;
    busy: boolean;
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
}

interface EditorMethods {
    _session: EditorSession | null;
    beginOperation(kind: BusyKind, text: string): number;
    isCurrent(operation: number): boolean;
    finishOperation(operation: number): void;
    showError(title: string, error: unknown, retryRender?: boolean): void;
    updateTrackData(): void;
    updatePreviewLayout(windowWidth?: number): void;
    requirePrivacy(): Promise<void>;
    exportPoster(canvas: HTMLCanvasElement, operation: number): Promise<string>;
    renderPoster(): Promise<boolean>;
    markTextDirty(): void;
    onImportTrack(): Promise<void>;
    onUseExample(): void;
    onTitleInput(event: InputEvent): void;
    onSubtitleInput(event: InputEvent): void;
    onTextCommit(): void;
    onUpdatePreview(): void;
    onThemeChange(event: ChoiceEvent): void;
    onTerrainChange(event: ChoiceEvent): void;
    onMapChange(event: ValueEvent): void;
    onStatsChange(event: ValueEvent): void;
    onChoosePhoto(): Promise<void>;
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
    return hours > 0 ? `${hours}时${String(minutes).padStart(2, '0')}分`
        : `${minutes}分${String(rounded % 60).padStart(2, '0')}秒`;
}

Page<EditorData, EditorMethods>({
    data: {
        themes: THEMES, terrainModes: TERRAIN_MODES,
        title: '', subtitle: '', theme: 'midnight', themeName: '深夜', terrainMode: 'none', showMap: true, showStats: true,
        trackName: '厦门 · 鼓浪屿', trackDetails: '', isSample: true, distanceLabel: '—', ascentLabel: '—', durationLabel: '—',
        photoPath: '', photoOpacity: 50, posterPath: '', previewWidth: 295, previewHeight: 442.5,
        previewAreaHeight: 490.5, previewX: 24, previewY: 24, previewScale: 1,
        busy: false, busyKind: '', statusText: '', dirty: false, canSave: false, renderIncomplete: false,
        errorTitle: '', errorText: '', canRetryRender: false, albumPermissionDenied: false,
        privacyAvailable: false, privacyVisible: false, privacyContractName: '《小程序隐私保护指引》',
    },
    _session: null,

    onLoad() {
        const track = createSampleTrack();
        this._session = {
            track, design: createMiniappDesign(track), operation: 0, controller: null,
            canvas: null, privacyResolve: null, unloaded: false,
        };
        this.updateTrackData();
        this.updatePreviewLayout();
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

    onResize(event) { this.updatePreviewLayout(event.size.windowWidth); },

    onUnload() {
        const session = this._session;
        if (!session) return;
        session.unloaded = true;
        session.operation++;
        session.controller?.abort();
        session.privacyResolve?.({ event: 'disagree' });
        session.privacyResolve = null;
        discardTempFile(this.data.posterPath);
    },

    onShareAppMessage() { return { title: 'TraceBloom · 把走过的路，留在一张海报里', path: '/pages/index/index' }; },

    beginOperation(kind, text) {
        const session = this._session!;
        session.controller?.abort();
        session.controller = new AbortController();
        session.operation++;
        this.setData({ busy: true, busyKind: kind, statusText: text, errorText: '', errorTitle: '', albumPermissionDenied: false, canRetryRender: false });
        return session.operation;
    },

    isCurrent(operation) { return !!this._session && !this._session.unloaded && this._session.operation === operation && !this._session.controller?.signal.aborted; },

    finishOperation(operation) {
        if (!this.isCurrent(operation)) return;
        this._session!.controller = null;
        this.setData({ busy: false, busyKind: '', statusText: '' });
    },

    showError(title, error, retryRender = false) {
        if (!this._session || this._session.unloaded) return;
        this.setData({ errorTitle: title, errorText: errorMessage(error), canRetryRender: retryRender });
    },

    updateTrackData() {
        const { track, design } = this._session!;
        const points = track.rawPointCount ?? track.pointCount;
        this.setData({
            trackName: track.name, isSample: track.isSample, title: design.title, subtitle: design.subtitle,
            distanceLabel: Number.isFinite(track.distanceKm) ? track.distanceKm.toFixed(2) : '—',
            ascentLabel: track.ascentM !== null && Number.isFinite(track.ascentM) ? String(Math.round(track.ascentM)) : '—',
            durationLabel: formatDuration(track),
            trackDetails: `${points.toLocaleString()} 个轨迹点 · ${ELEVATION_LABELS[track.elevationSource ?? 'none'] ?? ELEVATION_LABELS.none}`,
        });
    },

    updatePreviewLayout(windowWidth) {
        const width = windowWidth ?? wx.getWindowInfo().windowWidth;
        const gutter = width > 600 ? 32 : width < 340 ? width * 24 / 750 : width * 32 / 750;
        const contentWidth = Math.min(width - gutter * 2, width > 600 ? 636 : width);
        const previewWidth = Math.min(400, Math.max(180, contentWidth - 48));
        const previewHeight = previewWidth * 1.5;
        this.setData({ previewWidth, previewHeight, previewAreaHeight: previewHeight + 48, previewX: (contentWidth - previewWidth) / 2, previewY: 24, previewScale: 1 });
    },

    requirePrivacy() {
        if (!this.data.privacyAvailable) return Promise.resolve();
        return new Promise((resolve, reject) => { wx.requirePrivacyAuthorize({ success: () => resolve(), fail: reject }); });
    },

    async exportPoster(source, operation) {
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        const canvas = this._session!.canvas;
        if (!canvas) throw new Error('MINIAPP_CANVAS_NOT_READY');
        if (source.width !== 1200 || source.height !== 1800) throw new Error('MINIAPP_EXPORT_SIZE');
        canvas.width = 1200; canvas.height = 1800;
        const context = canvas.getContext('2d');
        context.clearRect(0, 0, 1200, 1800);
        context.drawImage(source as unknown as WechatMiniprogram.Canvas, 0, 0, 1200, 1800);
        await new Promise<void>((resolve) => wx.nextTick(resolve));
        if (!this.isCurrent(operation)) throw new Error('AbortError');
        return new Promise((resolve, reject) => wx.canvasToTempFilePath({
            canvas, x: 0, y: 0, width: 1200, height: 1800, destWidth: 1200, destHeight: 1800, fileType: 'png',
            success: ({ tempFilePath }) => resolve(tempFilePath), fail: reject,
        }, this));
    },

    async renderPoster() {
        const session = this._session;
        if (!session || session.unloaded || !session.canvas) return false;
        const operation = this.beginOperation('render', '正在绘制海报');
        const signal = session.controller!.signal;
        const design = { ...session.design }, track = session.track;
        const mapRequired = design.showMap && !design.photoDataUrl;
        let mapReady = !mapRequired, contourReady = !design.showContours, terrainReady = !design.showTerrainOverlay;
        try {
            await new Promise<void>((resolve) => wx.nextTick(resolve));
            if (!this.isCurrent(operation)) return false;
            const source = await renderMiniappPoster(track, design, {
                outputLongEdge: 1800, language: 'zh', signal,
                onMapStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    mapReady = status === 'ready' || !mapRequired;
                    if (status === 'loading') this.setData({ statusText: '正在加载地图底图' });
                },
                onContourStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    contourReady = status === 'ready' || status === 'empty' || !design.showContours;
                    if (status === 'loading') this.setData({ statusText: '正在绘制等高线' });
                },
                onTerrainOverlayStatus: (status) => {
                    if (!this.isCurrent(operation)) return;
                    terrainReady = status === 'ready' || status === 'empty' || !design.showTerrainOverlay;
                    if (status === 'loading') this.setData({ statusText: design.terrainStyle === 'layered' ? '正在绘制层叠地形' : '正在绘制高程阴影' });
                },
            });
            if (!this.isCurrent(operation)) return false;
            this.setData({ statusText: '正在生成高清图片' });
            const posterPath = await this.exportPoster(source, operation);
            if (!this.isCurrent(operation)) { discardTempFile(posterPath); return false; }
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

    markTextDirty() { this.setData({ dirty: true, canSave: false }); },

    async onImportTrack() {
        if (this.data.busy || !this._session) return;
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
            session.track = track;
            const initial = createMiniappDesign(track);
            session.design = { ...session.design, title: initial.title, subtitle: initial.subtitle };
            this.updateTrackData();
            this.setData({ dirty: true, canSave: false, renderIncomplete: false });
            this.finishOperation(operation);
            this.onResetPreview();
            await this.renderPoster();
        } catch (error) { if (this.isCurrent(operation) && !isCancelled(error)) this.showError('轨迹未能导入', error); }
        finally { this.finishOperation(operation); }
    },

    onUseExample() {
        if (this.data.busy || !this._session) return;
        const track = createSampleTrack();
        this._session.track = track;
        this._session.design = createMiniappDesign(track);
        this.setData({ theme: 'midnight', themeName: '深夜', terrainMode: 'none', showMap: true, showStats: true, photoPath: '', photoOpacity: 50, dirty: true, canSave: false });
        this.updateTrackData(); this.onResetPreview(); void this.renderPoster();
    },

    onTitleInput(event) {
        if (!this._session || this.data.busy) return;
        this._session.design.title = event.detail.value.slice(0, 48);
        this.setData({ title: this._session.design.title }); this.markTextDirty();
    },
    onSubtitleInput(event) {
        if (!this._session || this.data.busy) return;
        this._session.design.subtitle = event.detail.value.slice(0, 120);
        this.setData({ subtitle: this._session.design.subtitle }); this.markTextDirty();
    },
    onTextCommit() { /* Input remains editable until the user explicitly updates or saves. */ },
    onUpdatePreview() { if (!this.data.busy) { resetFrameTerrainFailures(); void this.renderPoster(); } },

    onThemeChange(event) {
        if (this.data.busy || !this._session) return;
        const choice = THEME_NAMES.find((theme) => theme.id === event.currentTarget.dataset.id);
        if (!choice) return;
        this._session.design.theme = choice.id;
        this.setData({ theme: choice.id, themeName: choice.name }); void this.renderPoster();
    },
    onTerrainChange(event) {
        if (this.data.busy || !this._session) return;
        const choice = TERRAIN_MODES.find((mode) => mode.id === event.currentTarget.dataset.id);
        if (!choice) return;
        Object.assign(this._session.design, { showContours: choice.id === 'contours', showTerrainOverlay: choice.id === 'hillshade' || choice.id === 'layered', terrainStyle: choice.id === 'layered' ? 'layered' : 'hillshade', terrainShading: 3 });
        this.setData({ terrainMode: choice.id }); void this.renderPoster();
    },
    onMapChange(event) {
        if (this.data.busy || !this._session) return;
        this._session.design.showMap = !!event.detail.value;
        this.setData({ showMap: !!event.detail.value }); void this.renderPoster();
    },
    onStatsChange(event) {
        if (this.data.busy || !this._session) return;
        this._session.design.showStats = !!event.detail.value;
        this.setData({ showStats: !!event.detail.value }); void this.renderPoster();
    },

    async onChoosePhoto() {
        if (this.data.busy || !this._session) return;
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
            this.setData({ photoPath, dirty: true, canSave: false });
            this.finishOperation(operation); await this.renderPoster();
        } catch (error) { if (this.isCurrent(operation) && !isCancelled(error)) this.showError('照片未能添加', error); }
        finally { this.finishOperation(operation); }
    },

    onRemovePhoto() {
        if (this.data.busy || !this._session) return;
        this._session.design.photoDataUrl = null;
        this.setData({ photoPath: '' }); void this.renderPoster();
    },
    onPhotoOpacityChange(event) {
        if (this.data.busy || !this._session) return;
        const value = Math.min(100, Math.max(0, Number(event.detail.value)));
        this._session.design.photoOpacity = value;
        this.setData({ photoOpacity: value }); void this.renderPoster();
    },

    onRouteOnly() {
        if (this.data.busy || !this._session) return;
        Object.assign(this._session.design, { showMap: false, showContours: false, showTerrainOverlay: false, photoDataUrl: null });
        this.setData({ showMap: false, terrainMode: 'none', photoPath: '' }); void this.renderPoster();
    },
    onResetPreview() {
        // Reset uses a new value before 1, so a prior native pinch is reset even
        // when the logical data value was already 1. No poster rendering occurs.
        this.setData({ previewScale: 1.0001 }, () => { if (this._session && !this._session.unloaded) this.updatePreviewLayout(); });
    },
    onCancel() {
        const session = this._session;
        if (!session || this.data.busyKind === 'save') return;
        session.operation++; session.controller?.abort(); session.controller = null;
        session.privacyResolve?.({ event: 'disagree' }); session.privacyResolve = null;
        const wasRendering = this.data.busyKind === 'render';
        this.setData({ busy: false, busyKind: '', statusText: '', privacyVisible: false, ...(wasRendering ? { dirty: true, canSave: false } : {}) });
        wx.showToast({ title: '已取消', icon: 'none' });
    },

    async onSave() {
        if (this.data.busy || !this._session) return;
        if (this.data.dirty && !await this.renderPoster()) return;
        if (!this.data.canSave || this.data.renderIncomplete || !this.data.posterPath) return;
        const operation = this.beginOperation('save', '正在保存到相册');
        try {
            await this.requirePrivacy();
            if (!this.isCurrent(operation)) return;
            await new Promise<void>((resolve, reject) => wx.saveImageToPhotosAlbum({ filePath: this.data.posterPath, success: () => resolve(), fail: reject }));
            if (this.isCurrent(operation)) wx.showToast({ title: '已保存到相册', icon: 'success' });
        } catch (error) {
            if (!this.isCurrent(operation) || isCancelled(error)) return;
            const denied = !!(error && typeof error === 'object' && 'errMsg' in error && /auth.*deny|auth.*denied|authorize.*fail/i.test(String(error.errMsg)));
            this.showError('图片尚未保存', error);
            this.setData({ albumPermissionDenied: denied });
        } finally { this.finishOperation(operation); }
    },

    onAlbumSettings() {
        if (this.data.busy) return;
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
