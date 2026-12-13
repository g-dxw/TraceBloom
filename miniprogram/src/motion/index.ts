import { AbortController, resetFrameTerrainFailures, type FrameDesign, type FrameTrack } from '../core/index';
import {
    ANIMATION_DURATION_PRESETS,
    DEFAULT_ANIMATION_DURATION_SEC,
    canExportMiniappAndroidMotionPhoto,
    canExportMiniappIosLivePhoto,
    canExportMiniappRouteVideo,
    createMiniappRouteAnimation,
    exportMiniappAndroidMotionPhoto,
    exportMiniappIosLivePhoto,
    exportMiniappRouteVideo,
    getAnimationTotalDuration,
    removeMiniappAndroidMotionPhoto,
    removeMiniappIosLivePhoto,
    saveMiniappRouteVideo,
    shareMiniappAndroidMotionPhoto,
    shareMiniappIosLivePhoto,
    type AnimationExportProgress,
    type FrameAnimationConfig,
    type MiniappAndroidMotionPhoto,
    type MiniappIosLivePhoto,
    type MiniappRouteAnimation,
    type MiniappRouteAnimationCanvas,
} from '../core/route-video';

type Language = 'zh' | 'en';
type RouteAnimationInput = { track: FrameTrack; design: FrameDesign; language: Language };
type ShareKind = 'motion' | 'ios-live';
type ExportKind = 'mp4' | ShareKind;
type Option = 'showHeadPulse' | 'syncElevation' | 'syncStats';
type ExportPhase = AnimationExportProgress['phase'];
type ChoiceEvent<T> = { currentTarget: { dataset: { value: T } } };
type SliderEvent = { detail: { value: number } };
type PrivacyResolve = (result: { event: 'agree' | 'disagree'; buttonId?: string }) => void;

const COPY = {
    zh: {
        title: '轨迹动画', preview: '动画预览', missing: '请从海报页面打开轨迹动画。',
        play: '播放', pause: '暂停', replay: '重播', scrub: '动画进度',
        timing: '时长', pulse: '行进光点', elevation: '海拔联动', stats: '数据联动',
        loading: '正在准备动画底图…', previewError: '动画预览未完成，请重试。',
        mapError: '底图加载失败，请检查网络后重试。', retry: '重试',
        video: '导出 MP4', motion: '安卓实况 JPG', iosLive: 'iOS 实况 ZIP', save: '保存到相册', saveDone: '视频已保存到相册。',
        shareJpg: '分享 JPG 原文件', shareJpgNote: '通过微信分享原文件，保留实况数据。能否播放实况取决于接收设备。',
        shareZip: '分享 ZIP 原文件', shareZipNote: '解压后，在 Mac 上将同名 JPG 和 MOV 一起导入「照片」。',
        videoReady: 'MP4 已生成。', motionReady: '安卓实况 JPG 已生成。', iosLiveReady: 'iOS 实况 ZIP 已生成。',
        motionUnsupported: '当前设备的微信不能导出安卓实况 JPG。',
        iosLiveUnsupported: '当前设备的微信不能导出 iOS 实况 ZIP。',
        videoUnsupported: '此设备暂不能导出 MP4，可以继续预览动画。',
        deviceRequired: '微信开发者工具仅支持预览，请用手机微信扫码后导出。',
        exportError: '动画导出失败，请重试。', saveError: '视频未能保存到相册，请重试。',
        albumUnsupported: '当前微信版本不能保存视频到相册。',
        shareError: '无法分享实况原文件，请重试。', saving: '正在保存到相册…', sharing: '正在打开微信分享…',
        preparing: '正在准备导出…', encoding: '正在编码', packaging: '正在生成文件…', cancel: '取消',
        permissionNeeded: '请在微信设置中允许保存到相册。', settings: '打开微信设置',
        privacyTitle: '保存视频前', privacyIntro: '把生成的视频保存到手机相册需要你的授权。',
        privacyContract: '查看隐私保护指引', privacyDecline: '暂不同意', privacyAgree: '同意并继续',
        privacyError: '请先同意隐私保护指引，再保存视频。', privacyLinkError: '暂时无法打开隐私保护指引。',
    },
    en: {
        title: 'Route animation', preview: 'Animation preview', missing: 'Open Route animation from the poster editor.',
        play: 'Play', pause: 'Pause', replay: 'Replay', scrub: 'Animation progress',
        timing: 'Duration', pulse: 'Pulse dot', elevation: 'Sync elevation', stats: 'Live stats',
        loading: 'Preparing animation…', previewError: 'Couldn’t load the animation preview. Try again.',
        mapError: 'Couldn’t load the map. Check your connection and try again.', retry: 'Retry',
        video: 'Export MP4', motion: 'Android Motion JPG', iosLive: 'iOS Live Photo ZIP', save: 'Save to Photos', saveDone: 'Video saved to Photos.',
        shareJpg: 'Share original JPG', shareJpgNote: 'Share the original file in WeChat to preserve motion. Playback depends on the receiving device.',
        shareZip: 'Share original ZIP', shareZipNote: 'Unzip the matching JPG and MOV files, then import both into Photos on a Mac.',
        videoReady: 'MP4 is ready.', motionReady: 'Android Motion JPG is ready.', iosLiveReady: 'iOS Live Photo ZIP is ready.',
        motionUnsupported: 'WeChat on this device can’t export an Android Motion JPG.',
        iosLiveUnsupported: 'WeChat on this device can’t export an iOS Live Photo ZIP.',
        videoUnsupported: 'This device can preview the animation. MP4 export is unavailable.',
        deviceRequired: 'To export, scan the preview code with WeChat on your phone.',
        exportError: 'Couldn’t export the animation. Try again.', saveError: 'Couldn’t save the video to Photos. Try again.',
        albumUnsupported: 'This version of WeChat can’t save videos to Photos.',
        shareError: 'Couldn’t share the original file. Try again.', saving: 'Saving to Photos…', sharing: 'Opening WeChat sharing…',
        preparing: 'Preparing export…', encoding: 'Encoding', packaging: 'Creating file…', cancel: 'Cancel',
        permissionNeeded: 'Allow photo album access in WeChat settings.', settings: 'Open WeChat settings',
        privacyTitle: 'Before saving the video', privacyIntro: 'Saving this video to your photo library requires your permission.',
        privacyContract: 'View the Privacy Protection Guidelines', privacyDecline: 'Decline', privacyAgree: 'Agree and continue',
        privacyError: 'Agree to the Privacy Protection Guidelines before saving.', privacyLinkError: 'Couldn’t open the Privacy Protection Guidelines.',
    },
};

type MotionData = {
    copy: typeof COPY.zh;
    durationChoices: readonly number[];
    durationSec: number;
    showHeadPulse: boolean;
    syncElevation: boolean;
    syncStats: boolean;
    showElevationOption: boolean;
    showStatsOption: boolean;
    previewReady: boolean;
    previewLoading: boolean;
    previewError: string;
    hasInput: boolean;
    canvasWidth: number;
    canvasHeight: number;
    playing: boolean;
    playPosition: number;
    elapsed: string;
    total: string;
    videoSupported: boolean;
    motionSupported: boolean;
    iosLiveSupported: boolean;
    exporting: boolean;
    phase: ExportPhase;
    exportPercent: number;
    canSave: boolean;
    shareKind: ShareKind | '';
    saving: boolean;
    sharing: boolean;
    notice: string;
    error: string;
    needAlbumSettings: boolean;
    privacyVisible: boolean;
};

type ExportedFile =
    | { kind: 'mp4'; path: string }
    | { kind: 'motion'; result: MiniappAndroidMotionPhoto }
    | { kind: 'ios-live'; result: MiniappIosLivePhoto };
type Session = {
    visible: boolean;
    input: RouteAnimationInput | null;
    owner: WechatMiniprogram.EventChannel | null;
    onInput: ((input: RouteAnimationInput) => void) | null;
    canvas: MiniappRouteAnimationCanvas | null;
    scene: MiniappRouteAnimation | null;
    prepare: AbortController | null;
    export: AbortController | null;
    stopFrame: (() => void) | null;
    progress: number;
    autoplay: boolean;
    exported: ExportedFile | null;
    fileInUse: boolean;
    retrySaveOnShow: boolean;
    privacyResolve: PrivacyResolve | null;
};

type MotionMethods = {
    _session: Session | null;
    configurePrivacy(): void;
    buildConfig(): FrameAnimationConfig;
    updateCanvasSize(windowSize?: { windowWidth: number; windowHeight: number }): void;
    preparePreview(): Promise<void>;
    drawProgress(progress: number, updateUi?: boolean): void;
    startPreview(): void;
    pausePreview(): void;
    onTogglePlayback(): void;
    onReplay(): void;
    onScrub(event: SliderEvent): void;
    clearExport(): void;
    onDurationChange(event: ChoiceEvent<number>): void;
    onToggleOption(event: ChoiceEvent<Option>): void;
    onRetryPreview(): void;
    onExport(event: ChoiceEvent<ExportKind>): Promise<void>;
    onCancelExport(): void;
    onSaveVideo(): Promise<void>;
    onAlbumSettings(): void;
    onShareLivePhoto(): Promise<void>;
    onPrivacyContract(): void;
    onPrivacyAgree(): void;
    onPrivacyDecline(): void;
};

function errorText(error: unknown): string {
    if (error && typeof error === 'object' && 'errMsg' in error) return String(error.errMsg);
    return error instanceof Error ? error.message : String(error ?? '');
}

function discardFile(file: ExportedFile | null) {
    if (file?.kind === 'motion') {
        removeMiniappAndroidMotionPhoto(file.result.filePath);
    } else if (file?.kind === 'ios-live') {
        removeMiniappIosLivePhoto(file.result.filePath);
    } else if (file) {
        wx.getFileSystemManager().unlink({ filePath: file.path, fail() { /* The temporary video may have expired. */ } });
    }
}

function windowDimensions() {
    return typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
}

Page<MotionData, MotionMethods>({
    data: {
        copy: COPY.zh, durationChoices: ANIMATION_DURATION_PRESETS, durationSec: DEFAULT_ANIMATION_DURATION_SEC,
        showHeadPulse: true, syncElevation: true, syncStats: true, showElevationOption: false, showStatsOption: false,
        previewReady: false, previewLoading: false, previewError: '', hasInput: false,
        canvasWidth: 1, canvasHeight: 1, playing: false, playPosition: 0, elapsed: '0.0',
        total: getAnimationTotalDuration({ durationSec: DEFAULT_ANIMATION_DURATION_SEC }).toFixed(1),
        videoSupported: false, motionSupported: false, iosLiveSupported: false, exporting: false, phase: 'preparing', exportPercent: 0,
        canSave: false, shareKind: '', saving: false, sharing: false, notice: '', error: '',
        needAlbumSettings: false, privacyVisible: false,
    },
    _session: null,

    onLoad() {
        const session: Session = {
            visible: false, input: null, owner: null, onInput: null, canvas: null,
            scene: null, prepare: null, export: null, stopFrame: null, progress: 0, autoplay: true,
            exported: null, fileInUse: false, retrySaveOnShow: false, privacyResolve: null,
        };
        this._session = session;
        this.setData({
            videoSupported: canExportMiniappRouteVideo(),
            motionSupported: canExportMiniappAndroidMotionPhoto(),
            iosLiveSupported: canExportMiniappIosLivePhoto(),
        });
        const owner = this.getOpenerEventChannel();
        if (typeof owner.on === 'function') session.owner = owner;
        session.onInput = (input) => {
            if (this._session !== session || session.input || !input?.track || !input.design) return;
            session.input = input;
            const copy = COPY[input.language === 'en' ? 'en' : 'zh'];
            const { design } = input;
            const isHud = design.typographyStyle === 'hud' || (design.typographyStyle === undefined && design.posterStyle === 'outdoor-overlay');
            this.setData({
                copy, hasInput: true,
                showElevationOption: !isHud && design.showStats,
                showStatsOption: isHud || design.showStats,
            });
            wx.setNavigationBarTitle({ title: copy.title });
            void this.preparePreview();
        };
        session.owner?.on('route-animation', session.onInput);
    },

    onShow() {
        const session = this._session;
        if (!session) return;
        session.visible = true;
        this.configurePrivacy();
        if (session.scene && session.canvas && !session.export) this.drawProgress(session.progress);
        else if (!this.data.previewError) void this.preparePreview();
        if (session.retrySaveOnShow) {
            session.retrySaveOnShow = false;
            void this.onSaveVideo();
        }
    },

    onReady() {
        const session = this._session;
        wx.createSelectorQuery().in(this).select('#motion-canvas').fields({ node: true }, (result) => {
            if (!session || this._session !== session) return;
            session.canvas = (result as { node?: MiniappRouteAnimationCanvas } | null)?.node ?? null;
            if (session.canvas) void this.preparePreview();
            else this.setData({ previewError: this.data.copy.previewError });
        }).exec();
    },

    onResize(event) { this.updateCanvasSize(event.size); },

    onHide() {
        const session = this._session;
        if (!session) return;
        session.visible = false;
        this.pausePreview();
        session.autoplay = false;
        session.prepare?.abort();
        session.export?.abort();
    },

    onUnload() {
        const session = this._session;
        if (!session) return;
        this._session = null;
        session.visible = false;
        if (session.onInput) session.owner?.off('route-animation', session.onInput);
        session.stopFrame?.();
        session.prepare?.abort();
        session.export?.abort();
        session.scene?.dispose();
        session.privacyResolve?.({ event: 'disagree' });
        if (!session.fileInUse) discardFile(session.exported);
        session.input = null;
        session.canvas = null;
    },

    configurePrivacy() {
        const session = this._session;
        if (!session || typeof wx.onNeedPrivacyAuthorization !== 'function') return;
        // WeChat typings declare resolve as data, while the API passes a callback.
        const register = wx.onNeedPrivacyAuthorization as unknown as (callback: (resolve: PrivacyResolve) => void) => void;
        register((resolve) => {
            if (!session.visible || this._session !== session) {
                resolve({ event: 'disagree' });
                return;
            }
            session.privacyResolve?.({ event: 'disagree' });
            session.privacyResolve = resolve;
            this.setData({ privacyVisible: true });
        });
    },

    buildConfig() {
        return {
            durationSec: this.data.durationSec,
            showHeadPulse: this.data.showHeadPulse,
            syncElevation: this.data.showElevationOption && this.data.syncElevation,
            syncStats: this.data.showStatsOption && this.data.syncStats,
        };
    },

    updateCanvasSize(windowSize) {
        const scene = this._session?.scene;
        if (!scene) return;
        const { windowWidth, windowHeight } = windowSize ?? windowDimensions();
        const maxWidth = Math.min(680, windowWidth - 56);
        const maxHeight = Math.max(180, Math.min(520, windowHeight * .45));
        const scale = Math.min(maxWidth / scene.width, maxHeight / scene.height);
        this.setData({
            canvasWidth: Math.max(1, Math.floor(scene.width * scale)),
            canvasHeight: Math.max(1, Math.floor(scene.height * scale)),
        });
    },

    async preparePreview() {
        const session = this._session;
        if (!session?.visible || !session.input || !session.canvas || session.scene || session.prepare) return;
        const { track, design, language } = session.input;
        const controller = new AbortController();
        session.prepare = controller;
        this.setData({ previewReady: false, previewLoading: true, previewError: '' });
        try {
            const scene = await createMiniappRouteAnimation(track, design, this.buildConfig(), { language, signal: controller.signal });
            if (this._session !== session || controller.signal.aborted) {
                scene.dispose();
                return;
            }
            session.scene = scene;
            this.updateCanvasSize();
            this.drawProgress(session.progress);
            if (!session.scene) return;
            this.setData({ previewReady: true });
            if (session.autoplay) {
                session.autoplay = false;
                this.startPreview();
            }
        } catch (error) {
            if (this._session === session && !controller.signal.aborted) {
                this.setData({
                    previewError: errorText(error) === 'MINIAPP_VIDEO_MAP_UNAVAILABLE' ? this.data.copy.mapError : this.data.copy.previewError,
                });
            }
        } finally {
            if (this._session === session && session.prepare === controller) {
                session.prepare = null;
                this.setData({ previewLoading: false });
                if (controller.signal.aborted && session.visible) void this.preparePreview();
            }
        }
    },

    drawProgress(progress, updateUi = true) {
        const session = this._session;
        if (!session?.scene || !session.canvas) return;
        try {
            session.scene.draw(session.canvas, progress);
        } catch {
            this.pausePreview();
            session.scene.dispose();
            session.scene = null;
            this.setData({ previewReady: false, previewError: this.data.copy.previewError });
            return;
        }
        session.progress = progress;
        if (updateUi) {
            this.setData({ playPosition: Math.round(progress * 1000), elapsed: (progress * session.scene.durationSec).toFixed(1) });
        }
    },

    startPreview() {
        const session = this._session;
        if (!session?.visible || !session.scene || !session.canvas || session.stopFrame || session.export) return;
        const { canvas, scene } = session;
        const startedAt = Date.now() - session.progress * scene.durationSec * 1000;
        let lastUiUpdate = 0;
        this.setData({ playing: true });
        const frame = () => {
            if (this._session !== session || !session.visible) return;
            const now = Date.now();
            const progress = Math.min(1, (now - startedAt) / (scene.durationSec * 1000));
            const updateUi = progress >= 1 || now - lastUiUpdate >= 83;
            this.drawProgress(progress, updateUi);
            if (updateUi) lastUiUpdate = now;
            if (progress >= 1 || !session.scene) { this.pausePreview(); return; }
            if (canvas.requestAnimationFrame && canvas.cancelAnimationFrame) {
                const id = canvas.requestAnimationFrame(frame);
                session.stopFrame = () => canvas.cancelAnimationFrame?.(id);
            } else {
                const timer = setTimeout(frame, 16);
                session.stopFrame = () => clearTimeout(timer);
            }
        };
        frame();
    },

    pausePreview() {
        const session = this._session;
        if (!session) return;
        session.stopFrame?.();
        session.stopFrame = null;
        if (this.data.playing) {
            const duration = session.scene?.durationSec ?? 0;
            this.setData({ playing: false, playPosition: Math.round(session.progress * 1000), elapsed: (session.progress * duration).toFixed(1) });
        }
    },

    onTogglePlayback() {
        if (this.data.playing) { this.pausePreview(); return; }
        if ((this._session?.progress ?? 0) >= 1) this.drawProgress(0);
        this.startPreview();
    },

    onReplay() {
        this.pausePreview();
        this.drawProgress(0);
        this.startPreview();
    },

    onScrub(event) {
        if (!Number.isFinite(event.detail.value) || this.data.exporting) return;
        this.pausePreview();
        this.drawProgress(Math.min(1000, Math.max(0, event.detail.value)) / 1000);
    },

    clearExport() {
        const session = this._session;
        if (!session?.exported) return;
        discardFile(session.exported);
        session.exported = null;
        this.setData({ canSave: false, shareKind: '', notice: '', error: '', needAlbumSettings: false });
    },

    onDurationChange(event) {
        const session = this._session;
        const durationSec = Number(event.currentTarget.dataset.value);
        if (!session?.scene || session.export || session.fileInUse || durationSec === this.data.durationSec || !this.data.durationChoices.includes(durationSec)) return;
        this.clearExport();
        session.autoplay = this.data.playing;
        this.pausePreview();
        session.scene.dispose();
        session.scene = null;
        this.setData({ durationSec, total: getAnimationTotalDuration({ durationSec }).toFixed(1) });
        void this.preparePreview();
    },

    onToggleOption(event) {
        const session = this._session;
        const key = event.currentTarget.dataset.value;
        if (!session?.scene || session.export || session.fileInUse || !['showHeadPulse', 'syncElevation', 'syncStats'].includes(key)) return;
        this.clearExport();
        session.autoplay = this.data.playing;
        this.pausePreview();
        session.scene.dispose();
        session.scene = null;
        this.setData({ [key]: !this.data[key] });
        void this.preparePreview();
    },

    onRetryPreview() {
        resetFrameTerrainFailures();
        if (this._session?.canvas) void this.preparePreview();
        else this.onReady();
    },

    async onExport(event) {
        const session = this._session;
        const kind = event.currentTarget.dataset.value;
        if (!session?.visible || !session.input || !session.canvas || !session.scene || session.export || session.fileInUse) return;
        const { copy, videoSupported, motionSupported, iosLiveSupported } = this.data;
        const supported = { mp4: videoSupported, motion: motionSupported, 'ios-live': iosLiveSupported };
        if (!supported[kind]) return;
        this.pausePreview();
        const controller = new AbortController();
        session.export = controller;
        const { track, design, language } = session.input;
        this.setData({ exporting: true, phase: 'preparing', exportPercent: 0, notice: '', error: '', needAlbumSettings: false });
        const options = {
            language, signal: controller.signal,
            onProgress: ({ phase, percent }: AnimationExportProgress) => {
                if (this._session === session && session.export === controller && !controller.signal.aborted
                    && (this.data.phase !== phase || this.data.exportPercent !== percent)) {
                    this.setData({ phase, exportPercent: percent });
                }
            },
        };
        try {
            const config = this.buildConfig();
            let file: ExportedFile;
            if (kind === 'mp4') {
                const { tempFilePath } = await exportMiniappRouteVideo(track, design, config, options);
                file = { kind, path: tempFilePath };
            } else {
                const photoOptions = { ...options, coverCanvas: session.canvas };
                file = kind === 'motion'
                    ? { kind, result: await exportMiniappAndroidMotionPhoto(track, design, config, photoOptions) }
                    : { kind, result: await exportMiniappIosLivePhoto(track, design, config, photoOptions) };
            }
            if (this._session !== session || controller.signal.aborted) { discardFile(file); return; }
            discardFile(session.exported);
            session.exported = file;
            this.setData({
                canSave: file.kind === 'mp4',
                shareKind: file.kind === 'mp4' ? '' : file.kind,
                notice: { mp4: copy.videoReady, motion: copy.motionReady, 'ios-live': copy.iosLiveReady }[file.kind],
            });
        } catch (error) {
            if (this._session !== session || controller.signal.aborted) return;
            const message = errorText(error);
            if (/开发者工具.*不支持|请使用真机/.test(message)) {
                this.setData({ notice: copy.deviceRequired });
                return;
            }
            const unsupported = /MINIAPP_VIDEO_(?:UNSUPPORTED|WEBGL_UNAVAILABLE)|not support|unsupported/i.test(message);
            this.setData({
                videoSupported: this.data.videoSupported && !(unsupported && kind === 'mp4'),
                motionSupported: this.data.motionSupported && !(unsupported && kind === 'motion'),
                iosLiveSupported: this.data.iosLiveSupported && !(unsupported && kind === 'ios-live'),
                error: unsupported ? (kind === 'motion' ? copy.motionUnsupported : '')
                    : message === 'MINIAPP_VIDEO_MAP_UNAVAILABLE' ? copy.mapError : copy.exportError,
            });
        } finally {
            if (this._session === session && session.export === controller) {
                session.export = null;
                this.setData({ exporting: false });
                if (session.visible) this.drawProgress(session.progress);
            }
        }
    },

    onCancelExport() { this._session?.export?.abort(); },

    async onSaveVideo() {
        const session = this._session;
        const file = session?.exported;
        if (!session?.visible || file?.kind !== 'mp4' || session.export || session.fileInUse) return;
        const { copy } = this.data;
        session.fileInUse = true;
        this.setData({ saving: true, error: '', needAlbumSettings: false });
        try {
            if (typeof wx.requirePrivacyAuthorize === 'function') {
                await new Promise<void>((resolve, reject) => wx.requirePrivacyAuthorize({ success: () => resolve(), fail: reject }));
            }
            if (this._session !== session) return;
            await saveMiniappRouteVideo(file.path);
            if (this._session === session) this.setData({ notice: copy.saveDone });
        } catch (error) {
            if (this._session !== session) return;
            const message = errorText(error);
            if (/cancel/i.test(message)) return;
            const privacy = /privacy|隐私/i.test(message);
            const denied = !privacy && /auth.*den|authorize.*fail|permission|scope\.writePhotosAlbum/i.test(message);
            this.setData({
                needAlbumSettings: denied,
                error: privacy ? copy.privacyError : denied ? copy.permissionNeeded
                    : message === 'MINIAPP_VIDEO_ALBUM_UNSUPPORTED' ? copy.albumUnsupported : copy.saveError,
            });
        } finally {
            session.fileInUse = false;
            if (this._session === session) this.setData({ saving: false });
            else discardFile(file);
        }
    },

    onAlbumSettings() {
        const session = this._session;
        if (!session || session.fileInUse || session.export) return;
        wx.openSetting({
            success: ({ authSetting }) => {
                if (this._session !== session || !authSetting['scope.writePhotosAlbum']) return;
                this.setData({ needAlbumSettings: false, error: '' });
                if (session.visible) void this.onSaveVideo();
                else session.retrySaveOnShow = true;
            },
        });
    },

    async onShareLivePhoto() {
        const session = this._session;
        const file = session?.exported;
        if (!session?.visible || !file || file.kind === 'mp4' || session.export || session.fileInUse) return;
        session.fileInUse = true;
        this.setData({ sharing: true, error: '' });
        try {
            if (file.kind === 'motion') await shareMiniappAndroidMotionPhoto(file.result);
            else await shareMiniappIosLivePhoto(file.result);
        } catch (error) {
            if (this._session === session && !/cancel/i.test(errorText(error))) this.setData({ error: this.data.copy.shareError });
        } finally {
            session.fileInUse = false;
            if (this._session === session) this.setData({ sharing: false });
            else discardFile(file);
        }
    },

    onPrivacyContract() {
        if (typeof wx.openPrivacyContract !== 'function') return;
        wx.openPrivacyContract({ fail: () => wx.showToast({ title: this.data.copy.privacyLinkError, icon: 'none' }) });
    },

    onPrivacyAgree() {
        const session = this._session;
        const resolve = session?.privacyResolve;
        if (session) session.privacyResolve = null;
        this.setData({ privacyVisible: false });
        resolve?.({ event: 'agree', buttonId: 'motion-privacy-agree' });
    },

    onPrivacyDecline() {
        const session = this._session;
        const resolve = session?.privacyResolve;
        if (session) session.privacyResolve = null;
        this.setData({ privacyVisible: false });
        resolve?.({ event: 'disagree' });
    },
});
