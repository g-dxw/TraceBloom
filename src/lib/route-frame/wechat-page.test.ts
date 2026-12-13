import { beforeAll, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import {
    AbortController, FRAME_THEMES, FRAME_COMPOSITIONS, createMiniappDesign, createSampleTrack, getFrameDisplayDurationSeconds,
    getFrameTheme, type FrameDesign, type FramePosterOptions, type FrameTrack,
} from '../../../miniprogram/src/core/index';
import { FRAME_POSTER_PRESETS, getFramePosterPixelDimensions } from './canvas';

type DetailEvent = { detail: { value: number }; currentTarget: { dataset: { field: string } } };
type ResolutionEvent = { detail: { value: string }; currentTarget: { dataset: { axis: 'width' | 'height' } } };
type ChoiceEvent = { currentTarget: { dataset: { id: string } } };
type FrameTouchEvent = { touches: { x: number; y: number; clientX: number; clientY: number }[]; changedTouches?: { x: number; y: number; clientX: number; clientY: number }[] };

interface NativePage {
    data: Record<string, unknown>;
    _session: { canvas: unknown; design: FrameDesign; track: FrameTrack };
    setData(data: Record<string, unknown>, callback?: () => void): void;
    onLoad(): void;
    onShow(): void;
    onReady(): void;
    onChangeOutputMode(event: ChoiceEvent): void;
    onChangeFrameSize(event: ChoiceEvent): void;
    onChangeFrameFinish(event: ChoiceEvent): void;
    onChangeComposition(event: ChoiceEvent): void;
    onToggleTerrain3d(event: { detail?: { value?: boolean } }): void;
    onChangeFrameView(event: ChoiceEvent): void;
    onFrameTouchStart(event: FrameTouchEvent): void;
    onFrameTouchMove(event: FrameTouchEvent): void;
    onFrameTouchEnd(event: FrameTouchEvent): void;
    onOpenPurchase(): void;
    onClosePurchase(): void;
    onOpenTrackPhotos(): void;
    onSearchTrackPhotos(event: { detail: { value: string } }): void;
    onSelectTrackPhoto(event: ChoiceEvent): Promise<void>;
    onCloseTrackPhotos(): void;
    renderPoster(): Promise<boolean>;
    onSave(): Promise<void>;
    onImportTrack(): Promise<void>;
    onUseExample(): void;
    onImportTrackLink(): Promise<void>;
    onTrackLinkInput(event: { detail: { value: string } }): void;
    onSourceMethodChange(event: { currentTarget: { dataset: { id: string } } }): void;
    onCancel(): void;
    onRouteOnly(): void;
    onResetPreview(): void;
    onTitleInput(event: { detail: { value: string } }): void;
    onSubtitleInput(event: { detail: { value: string } }): void;
    onThemeChange(event: { currentTarget: { dataset: { id: string } } }): void;
    onTerrainChange(event: { currentTarget: { dataset: { id: string } } }): void;
    onContoursChange(event: { detail: { value: boolean } }): void;
    onDetailChanging(event: DetailEvent): void;
    onDetailChange(event: DetailEvent): void;
    onPosterRatioChange(event: { currentTarget: { dataset: { id: string } } }): void;
    onResolutionInput(event: ResolutionEvent): void;
    onResolutionBlur(): void;
    onResolutionCommit(): void;
    onOpenTool(event: { currentTarget: { dataset: { id: string } } }): void;
    onCloseTool(): void;
    onTextCommit(): void;
    onChangeLanguage(): void;
    onOpenThemeDialog(): void;
    onCloseThemeDialog(): void;
    onToggleField(event: { currentTarget: { dataset: { field: string } } }): void;
    onPreviewChange(event: { detail: { x: number; y: number; source?: string } }): void;
    onPreviewScale(event: { detail: { x: number; y: number; scale: number } }): void;
    onUnload(): void;
    onPreviewTouchEnd(event: { touches?: unknown[]; changedTouches?: { clientX: number; clientY: number }[] }): void;
    onAgreePrivacyAuthorization(): void;
    onDeclinePrivacyAuthorization(): void;
}

let pageBundle = '';
beforeAll(async () => {
    const result = await build({
        entryPoints: ['miniprogram/src/pages/index/index.ts'], bundle: true, write: false,
        platform: 'browser', format: 'cjs', target: ['es2020'], external: ['../../core/index'],
    });
    pageBundle = result.outputFiles[0].text;
});

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

function pageFixture(withPrivacy = false) {
    let definition: NativePage | undefined;
    const canvas = { width: 0, height: 0, getContext: () => ({ clearRect: vi.fn(), drawImage }) };
    const drawImage = vi.fn();
    const source = { width: 1200, height: 1800 } as HTMLCanvasElement;
    const frameCanvas = { width: 375, height: 600, getContext: vi.fn() };
    let frameCallbacks: {
        onReady?(ready: boolean): void;
        onMapStatus?(status: string): void;
        onContourStatus?(status: string): void;
        onTerrainOverlayStatus?(status: string): void;
        onTerrainStatus?(status: string): void;
    } = {};
    const scene = {
        update: vi.fn(async (_track: FrameTrack, design: FrameDesign, _language: 'zh' | 'en', _signal?: AbortSignal) => {
            frameCallbacks.onMapStatus?.(design.photoDataUrl || !design.showMap ? 'off' : 'ready');
            frameCallbacks.onContourStatus?.(design.showContours ? 'ready' : 'off');
            frameCallbacks.onTerrainOverlayStatus?.(design.showTerrainOverlay ? 'ready' : 'off');
            frameCallbacks.onTerrainStatus?.(design.showTerrain3d ? 'ready' : 'off');
            frameCallbacks.onReady?.(true);
            return true;
        }),
        resize: vi.fn(), setView: vi.fn(), reset: vi.fn(),
        touchStart: vi.fn(), touchMove: vi.fn(), touchEnd: vi.fn(), dispose: vi.fn(() => frameCallbacks.onReady?.(false)),
    };
    let outputNumber = 0;
    const exportFile = vi.fn((options: { success(result: { tempFilePath: string }): void }) => options.success({ tempFilePath: `wxfile://poster-${++outputNumber}.png` }));
    const saveImage = vi.fn((options: { success(): void }) => options.success());
    const chooseFile = vi.fn((options: { success(result: unknown): void }) => options.success({ tempFiles: [{ name: '中文轨迹.gpx', path: 'wxfile://route.gpx', size: 1500 }] }));
    const fs = { unlink: vi.fn() };
    const wxApi: Record<string, unknown> = {
        getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }), getFileSystemManager: () => fs,
        createSelectorQuery: () => {
            let selector = '';
            let callback: ((result: unknown) => void) | undefined;
            const query = {
                in: () => query,
                select: (value: string) => { selector = value; return query; },
                fields: (_options: unknown, listener: (result: unknown) => void) => { callback = listener; return query; },
                exec: () => callback?.({ node: selector === '#frame-preview-canvas' ? frameCanvas : canvas, width: 375, height: 600 }),
            };
            return query;
        },
        nextTick: (callback: () => void) => queueMicrotask(callback),
        canvasToTempFilePath: exportFile, saveImageToPhotosAlbum: saveImage,
        chooseMessageFile: chooseFile, showToast: vi.fn(), hideKeyboard: vi.fn(),
    };
    if (withPrivacy) {
        let authorized = false;
        let listener: ((resolve: (result: { event: string; buttonId?: string }) => void) => void) | undefined;
        wxApi.onNeedPrivacyAuthorization = (callback: typeof listener) => { listener = callback; };
        wxApi.getPrivacySetting = (options: { success(result: unknown): void }) => options.success({ privacyContractName: '《TraceBloom 隐私保护指引》' });
        wxApi.requirePrivacyAuthorize = (options: { success(): void; fail(result: unknown): void }) => {
            if (authorized) { options.success(); return; }
            listener?.((result) => {
                if (result.event === 'agree' && result.buttonId === 'agree-privacy') { authorized = true; options.success(); }
                else options.fail({ errMsg: 'requirePrivacyAuthorize:fail privacy permission is not authorized' });
            });
        };
    }
    const render = vi.fn(async (_track: FrameTrack, design: FrameDesign, options: FramePosterOptions = {}) => {
        Object.assign(source, getFramePosterPixelDimensions(design.posterRatio ?? '2:3', options.outputLongEdge));
        options.onMapStatus?.(design.photoDataUrl || !design.showMap ? 'off' : 'ready');
        options.onContourStatus?.(design.showContours ? 'ready' : 'off');
        options.onTerrainOverlayStatus?.(design.showTerrainOverlay ? 'ready' : 'off');
        return source;
    });
    const imported = { ...createSampleTrack(), name: '中文轨迹', isSample: false };
    const gallery = {
        photos: Array.from({ length: 8 }, (_, index) => ({ id: `photo-${index}`, label: `标注 ${index}`, searchText: `标注 ${index} 说明 ${index}` })),
        loadThumbnail: vi.fn(async (id: string, _signal: AbortSignal) => `wxfile://${id}.png`),
        loadPhoto: vi.fn(async () => ({ dataUrl: 'data:image/jpeg;base64,AAAA', width: 50, height: 60 })),
        dispose: vi.fn(),
    };
    const timers = new Map<number, () => void>();
    let timerId = 0;
    const core = {
        AbortController, FRAME_THEMES, FRAME_COMPOSITIONS, createMiniappDesign, createSampleTrack, getFrameDisplayDurationSeconds, getFrameTheme,
        createMiniappFrameScene: vi.fn((_canvas: unknown, options: Record<string, unknown>) => { frameCallbacks = options; return scene; }),
        createMiniappTrackPhotoGallery: vi.fn(() => gallery),
        renderMiniappPoster: render, resetFrameTerrainFailures: vi.fn(),
        readMiniappTrackFile: vi.fn(async () => imported), prepareMiniappTrack: vi.fn(async (track: FrameTrack) => track),
        importMiniappTrackLink: vi.fn(async (_text: string, _signal?: AbortSignal) => imported),
        resolveMiniappJourneyLocation: vi.fn(async (_track: FrameTrack, _language: 'zh' | 'en', _signal?: AbortSignal) => null as { country?: string; province?: string; city?: string } | null),
    };
    runInNewContext(pageBundle, {
        Page: (options: NativePage) => { definition = options; }, wx: wxApi, require: () => core,
        setTimeout: (callback: () => void) => { const id = ++timerId; timers.set(id, callback); return id; },
        clearTimeout: (id: number) => timers.delete(id),
    });
    const page = { ...definition!, data: structuredClone(definition!.data), setData(data: Record<string, unknown>, callback?: () => void) { Object.assign(this.data, data); callback?.(); } };
    page.onLoad();
    page.onShow();
    page._session.canvas = canvas;
    const flushTimers = async () => {
        const pending = [...timers.values()];
        timers.clear();
        pending.forEach(callback => callback());
        await nextTurn();
    };
    return { page, render, source, canvas, frameCanvas, scene, drawImage, exportFile, saveImage, chooseFile, core, gallery, wxApi, flushTimers, timers };
}

describe('native mini-program editor behavior', () => {
    it('exports the node canvas at 1200×1800 and keeps zoom resets local', async () => {
        const fixture = pageFixture();
        expect(await fixture.page.renderPoster()).toBe(true);
        expect(fixture.drawImage).toHaveBeenCalledWith(fixture.source, 0, 0, 1200, 1800);
        expect(fixture.exportFile).toHaveBeenCalledWith(expect.objectContaining({
            canvas: fixture.canvas, width: 1200, height: 1800, destWidth: 1200, destHeight: 1800, fileType: 'png',
        }), fixture.page);
        fixture.page.onResetPreview();
        fixture.page.onResetPreview();
        expect(fixture.render).toHaveBeenCalledOnce();
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'wxfile://poster-1.png' }));
    });

    it('pans, pinches and double-taps the existing preview without rendering again', async () => {
        const fixture = pageFixture();
        expect(await fixture.page.renderPoster()).toBe(true);
        fixture.page.onPreviewChange({ detail: { x: 140, y: 160, source: 'touch' } });
        fixture.page.onPreviewScale({ detail: { x: 140, y: 160, scale: 3.5 } });
        expect(fixture.page.data).toMatchObject({ previewX: 140, previewY: 160, previewScale: 3.5 });
        const tap = { touches: [], changedTouches: [{ clientX: 180, clientY: 250 }] };
        fixture.page.onPreviewTouchEnd(tap);
        fixture.page.onPreviewTouchEnd(tap);
        expect(fixture.page.data.previewScale).toBe(1);
        expect(fixture.page.data.previewX).not.toBe(140);
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.exportFile).toHaveBeenCalledOnce();
    });

    it('opens the additional H5 themes and selects one without losing the current design', async () => {
        const fixture = pageFixture();
        expect(fixture.page.data.classicThemes).toHaveLength(8);
        expect(fixture.page.data.extraThemes).toHaveLength(20);
        fixture.page.onOpenThemeDialog();
        expect(fixture.page.data.themeDialogOpen).toBe(true);
        fixture.page.onThemeChange({ currentTarget: { dataset: { id: 'sakura-branch' } } });
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ themeDialogOpen: false, theme: 'sakura-branch', referenceThemeSelected: true });
        const theme = fixture.page.data.selectedTheme as { artwork: string };
        expect(theme.artwork).toBe('/assets/themes/sakura-branch.svg');
        fixture.page.onOpenThemeDialog();
        fixture.page.onCloseThemeDialog();
        expect(fixture.page.data.themeDialogOpen).toBe(false);
        expect(fixture.render).toHaveBeenCalledOnce();
    });

    it('uses the visible custom switches to keep contour and terrain layers independent', async () => {
        const fixture = pageFixture();
        fixture.page.onToggleField({ currentTarget: { dataset: { field: 'showContours' } } });
        await nextTurn();
        fixture.page.onToggleField({ currentTarget: { dataset: { field: 'showTerrainOverlay' } } });
        await nextTurn();
        fixture.page.onToggleField({ currentTarget: { dataset: { field: 'showContours' } } });
        await nextTurn();
        expect(fixture.page._session.design).toMatchObject({ showContours: false, showTerrainOverlay: true });
        expect(fixture.page.data).toMatchObject({ showContours: false, terrainMode: 'hillshade' });
        expect(fixture.page.data.canSave).toBe(true);
    });

    it('blocks saving a missing selected map until the user explicitly switches to route only', async () => {
        const fixture = pageFixture();
        fixture.render.mockImplementation(async (_track, design, options = {}) => {
            options.onMapStatus?.(design.showMap ? 'unavailable' : 'off');
            options.onContourStatus?.('off'); options.onTerrainOverlayStatus?.('off');
            return fixture.source;
        });
        expect(await fixture.page.renderPoster()).toBe(false);
        expect(fixture.page.data).toMatchObject({ canSave: false, renderIncomplete: true, canRetryRender: true });
        await fixture.page.onSave();
        expect(fixture.saveImage).not.toHaveBeenCalled();
        fixture.page.onRouteOnly();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ canSave: true, renderIncomplete: false, showMap: false, terrainMode: 'none' });
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledOnce();
    });

    it('does not treat a photo replacing the map as a failed map', async () => {
        const fixture = pageFixture();
        fixture.page._session.design.photoDataUrl = 'data:image/png;base64,aW1hZ2U=';
        expect(await fixture.page.renderPoster()).toBe(true);
        expect(fixture.page.data).toMatchObject({ canSave: true, renderIncomplete: false, errorText: '' });
    });

    it.each(['contours', 'hillshade', 'layered'] as const)('saves valid flat terrain with an empty %s layer', async mode => {
        const fixture = pageFixture();
        Object.assign(fixture.page._session.design, {
            showContours: mode === 'contours',
            showTerrainOverlay: mode !== 'contours',
            terrainStyle: mode === 'layered' ? 'layered' : 'hillshade',
        });
        fixture.render.mockImplementation(async (_track, design, options = {}) => {
            options.onMapStatus?.('ready');
            options.onContourStatus?.(design.showContours ? 'empty' : 'off');
            options.onTerrainOverlayStatus?.(design.showTerrainOverlay ? 'empty' : 'off');
            return fixture.source;
        });
        expect(await fixture.page.renderPoster()).toBe(true);
        expect(fixture.page.data).toMatchObject({ canSave: true, renderIncomplete: false, canRetryRender: false, errorText: '' });
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledOnce();
    });

    it('keeps manual text across theme, terrain and final save rendering', async () => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '我的五台山' } });
        fixture.page.onSubtitleInput({ detail: { value: '和朋友一起走过的路' } });
        expect(fixture.render).not.toHaveBeenCalled();
        expect(fixture.page.data.dirty).toBe(true);
        fixture.page.onThemeChange({ currentTarget: { dataset: { id: 'forest' } } });
        await nextTurn();
        fixture.page.onTerrainChange({ currentTarget: { dataset: { id: 'layered' } } });
        await nextTurn();
        expect(fixture.page._session.design).toMatchObject({
            title: '我的五台山', subtitle: '和朋友一起走过的路', theme: 'forest',
            terrainStyle: 'layered', showTerrainOverlay: true,
        });
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledOnce();
        expect(fixture.page.data.subtitle).toBe('和朋友一起走过的路');
    });

    it('updates text automatically after typing settles without closing the editor', async () => {
        const fixture = pageFixture();
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'source' } } });
        fixture.page.onTitleInput({ detail: { value: '清晨' } });
        fixture.page.onTitleInput({ detail: { value: '清晨的山路' } });
        fixture.page.onSubtitleInput({ detail: { value: '我自己写的副标题' } });
        expect(fixture.render).not.toHaveBeenCalled();
        await fixture.flushTimers();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.render).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            title: '清晨的山路', subtitle: '我自己写的副标题',
        }), expect.anything());
        expect(fixture.page.data).toMatchObject({ sheetOpen: true, dirty: false, canSave: true });
        fixture.page.onCloseTool();
        await fixture.flushTimers();
        expect(fixture.render).toHaveBeenCalledOnce();
    });

    it('keeps editing available during a slow preview and ignores superseded output', async () => {
        const fixture = pageFixture();
        let finishFirst: ((canvas: HTMLCanvasElement) => void) | undefined;
        fixture.render.mockImplementationOnce((_track, _design, options = {}) => new Promise(resolve => {
            finishFirst = canvas => { options.onMapStatus?.('ready'); resolve(canvas); };
        }));
        const oldPreview = fixture.page.renderPoster();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ busyKind: 'render', blocking: false });
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'style' } } });
        fixture.page.onTitleInput({ detail: { value: '最新的标题' } });
        fixture.page.onThemeChange({ currentTarget: { dataset: { id: 'forest' } } });
        await nextTurn();
        finishFirst!(fixture.source);
        expect(await oldPreview).toBe(false);
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledTimes(2);
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            title: '最新的标题', theme: 'forest',
        }), expect.anything());
        expect(fixture.exportFile).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ sheetOpen: true, title: '最新的标题', theme: 'forest', dirty: false, canSave: true });
        await fixture.flushTimers();
        expect(fixture.render).toHaveBeenCalledTimes(2);
    });

    it('saves the latest design when save is tapped during preview rendering', async () => {
        const fixture = pageFixture();
        let finishFirst: ((canvas: HTMLCanvasElement) => void) | undefined;
        fixture.render.mockImplementationOnce((_track, _design, options = {}) => new Promise(resolve => {
            finishFirst = canvas => { options.onMapStatus?.('ready'); resolve(canvas); };
        }));
        const oldPreview = fixture.page.renderPoster();
        await nextTurn();
        fixture.page.onTitleInput({ detail: { value: '保存当前这一版' } });
        const saved = fixture.page.onSave();
        await nextTurn();
        finishFirst!(fixture.source);
        await oldPreview;
        await saved;
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ title: '保存当前这一版' }), expect.anything());
        expect(fixture.saveImage).toHaveBeenCalledOnce();
        expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: fixture.page.data.posterPath }));
        await fixture.flushTimers();
        expect(fixture.saveImage).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ dirty: false, canSave: true, busy: false, blocking: false });
    });

    it('cancels save preparation without writing an obsolete image to the album', async () => {
        const fixture = pageFixture();
        let finishRender: ((canvas: HTMLCanvasElement) => void) | undefined;
        fixture.render.mockImplementation((_track, _design, options = {}) => new Promise(resolve => {
            finishRender = canvas => { options.onMapStatus?.('ready'); resolve(canvas); };
        }));
        const saved = fixture.page.onSave();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ blocking: true, busyKind: 'render' });
        fixture.page.onCancel();
        finishRender!(fixture.source);
        await saved;
        expect(fixture.saveImage).not.toHaveBeenCalled();
        expect(fixture.exportFile).not.toHaveBeenCalled();
        expect(fixture.page.data).toMatchObject({ blocking: false, busy: false, dirty: true, canSave: false });
    });

    it.each([false, true])('keeps a restarted save locked when the cancelled render settles (edited: %s)', async edited => {
        const fixture = pageFixture();
        const finishRenders: Array<(canvas: HTMLCanvasElement) => void> = [];
        fixture.render.mockImplementation((_track, _design, options = {}) => new Promise(resolve => {
            finishRenders.push(canvas => { options.onMapStatus?.('ready'); resolve(canvas); });
        }));
        const previousTitle = fixture.page.data.title;
        const cancelled = fixture.page.onSave();
        await nextTurn();
        fixture.page.onCancel();
        if (edited) fixture.page.onTitleInput({ detail: { value: '取消后重新编辑的标题' } });
        const restarted = fixture.page.onSave();
        await nextTurn();
        expect(finishRenders).toHaveLength(2);

        finishRenders[0](fixture.source);
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ blocking: true, busyKind: 'render', dirty: true });
        fixture.page.onTitleInput({ detail: { value: '保存期间不应接受这次修改' } });
        expect(fixture.page.data.title).toBe(edited ? '取消后重新编辑的标题' : previousTitle);
        expect(fixture.saveImage).not.toHaveBeenCalled();

        finishRenders[1](fixture.source);
        await Promise.all([cancelled, restarted]);
        expect(fixture.exportFile).toHaveBeenCalledOnce();
        expect(fixture.saveImage).toHaveBeenCalledOnce();
        expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: fixture.page.data.posterPath }));
        expect(fixture.page.data).toMatchObject({ blocking: false, busy: false, dirty: false, canSave: true });
    });

    it('cancels a pending text preview when the page unloads', async () => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '退出前尚未绘制的标题' } });
        fixture.page.onUnload();
        await fixture.flushTimers();
        expect(fixture.render).not.toHaveBeenCalled();
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('preserves manually entered text when the UI language changes', async () => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '五台山顺朝' } });
        fixture.page.onSubtitleInput({ detail: { value: '这一行始终由我决定' } });
        fixture.page.onChangeLanguage();
        await nextTurn();
        await fixture.flushTimers();
        expect(fixture.page.data.language).toBe('en');
        expect(fixture.page._session.design).toMatchObject({ title: '五台山顺朝', subtitle: '这一行始终由我决定' });
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            title: '五台山顺朝', subtitle: '这一行始终由我决定',
        }), expect.objectContaining({ language: 'en' }));
    });

    it('keeps a newly opened drawer open after the previous close animation was interrupted', async () => {
        const fixture = pageFixture();
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'source' } } });
        fixture.page.onCloseTool();
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'layers' } } });
        await fixture.flushTimers();
        expect(fixture.page.data).toMatchObject({ sheetOpen: true, sheetClosing: false, activeTool: 'layers' });
        expect(fixture.render).not.toHaveBeenCalled();
    });

    it('offers every H5 theme and renders an additional theme without resetting manual text', async () => {
        const fixture = pageFixture();
        const themes = fixture.page.data.themes as { id: string }[];
        expect(themes.map(({ id }) => id)).toEqual([...FRAME_THEMES]);
        expect(themes).toHaveLength(28);
        fixture.page.onTitleInput({ detail: { value: '抹茶色的山路' } });
        fixture.page.onSubtitleInput({ detail: { value: '保留这段手写文字' } });
        fixture.page.onThemeChange({ currentTarget: { dataset: { id: 'matcha-latte' } } });
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            theme: 'matcha-latte', title: '抹茶色的山路', subtitle: '保留这段手写文字',
        }), expect.anything());
        expect(fixture.page.data).toMatchObject({ theme: 'matcha-latte', canSave: true });
    });

    it.each([
        ['routeWidth', 2.4], ['mapContrast', 85], ['contourDensity', 5], ['terrainShading', 4],
        ['photoSaturation', 110], ['photoOpacity', 75], ['maskOpacity', 30],
    ] as const)('commits %s once when dragging finishes and preserves manual text', async (field, value) => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '我的轨迹' } });
        fixture.page.onSubtitleInput({ detail: { value: '自己调整的海报' } });
        const event = { detail: { value }, currentTarget: { dataset: { field } } };
        fixture.page.onDetailChanging(event);
        expect(fixture.page.data[field]).toBe(value);
        expect(fixture.page._session.design[field]).toBe(value);
        expect(fixture.render).not.toHaveBeenCalled();
        fixture.page.onDetailChange(event);
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.render).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            [field]: value, title: '我的轨迹', subtitle: '自己调整的海报',
        }), expect.anything());
        expect(fixture.page.data.canSave).toBe(true);
    });

    it('previews the latest slider position while dragging without requiring release', async () => {
        const fixture = pageFixture();
        for (const value of [1.8, 2.1, 2.5]) {
            fixture.page.onDetailChanging({ detail: { value }, currentTarget: { dataset: { field: 'routeWidth' } } });
        }
        expect(fixture.render).not.toHaveBeenCalled();
        await fixture.flushTimers();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ routeWidth: 2.5 }), expect.anything());
        fixture.page.onDetailChange({ detail: { value: 2.5 }, currentTarget: { dataset: { field: 'routeWidth' } } });
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
    });

    it('clamps released detail values and rejects non-finite or unrecognized fields', async () => {
        const fixture = pageFixture();
        fixture.page.onDetailChange({ detail: { value: 99 }, currentTarget: { dataset: { field: 'routeWidth' } } });
        await nextTurn();
        expect(fixture.page._session.design.routeWidth).toBe(3);
        fixture.page.onDetailChange({ detail: { value: -15 }, currentTarget: { dataset: { field: 'photoOpacity' } } });
        await nextTurn();
        expect(fixture.page._session.design.photoOpacity).toBe(0);
        const before = { ...fixture.page._session.design };
        const renderCount = fixture.render.mock.calls.length;
        for (const [field, value] of [['mapContrast', NaN], ['photoSaturation', Infinity], ['title', 20], ['__proto__', 1]] as const) {
            const event = { detail: { value }, currentTarget: { dataset: { field } } };
            fixture.page.onDetailChanging(event);
            fixture.page.onDetailChange(event);
        }
        await nextTurn();
        expect(fixture.page._session.design).toEqual(before);
        expect(fixture.render).toHaveBeenCalledTimes(renderCount);
    });

    it('keeps contours, density and strength independent of the terrain overlay selection', async () => {
        const fixture = pageFixture();
        fixture.page.onContoursChange({ detail: { value: true } });
        await nextTurn();
        fixture.page.onDetailChange({ detail: { value: 5 }, currentTarget: { dataset: { field: 'contourDensity' } } });
        await nextTurn();
        fixture.page.onDetailChange({ detail: { value: 4 }, currentTarget: { dataset: { field: 'terrainShading' } } });
        await nextTurn();
        for (const terrainMode of ['hillshade', 'layered', 'none']) {
            fixture.page.onTerrainChange({ currentTarget: { dataset: { id: terrainMode } } });
            await nextTurn();
            expect(fixture.page._session.design).toMatchObject({
                showContours: true, contourDensity: 5, terrainShading: 4,
                showTerrainOverlay: terrainMode !== 'none',
            });
            expect(fixture.page.data).toMatchObject({ showContours: true, terrainMode, contourDensity: 5, terrainShading: 4 });
        }
        expect(fixture.render.mock.calls.some(([, design]) => design.showContours && design.showTerrainOverlay && design.terrainStyle === 'layered')).toBe(true);
    });

    it('exports landscape ratios using their actual dimensions', async () => {
        const fixture = pageFixture();
        const presets = fixture.page.data.formatPresets as { ratio: string }[];
        expect(presets.map(({ ratio }) => ratio)).toEqual(FRAME_POSTER_PRESETS.map(({ ratio }) => ratio));
        fixture.page.onPosterRatioChange({ currentTarget: { dataset: { id: '16:9' } } });
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ posterRatio: '16:9', outputWidth: 1800, outputHeight: 1013 });
        expect(fixture.page._session.design.posterRatio).toBe('16:9');
        expect(fixture.canvas).toMatchObject({ width: 1800, height: 1013 });
        expect(fixture.exportFile).toHaveBeenCalledWith(expect.objectContaining({
            width: 1800, height: 1013, destWidth: 1800, destHeight: 1013,
        }), fixture.page);
        expect(Number(fixture.page.data.previewWidth)).toBeGreaterThan(Number(fixture.page.data.previewHeight));
        const renderCount = fixture.render.mock.calls.length;
        fixture.page.onPosterRatioChange({ currentTarget: { dataset: { id: 'invalid-ratio' } } });
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledTimes(renderCount);
        expect(fixture.page._session.design.posterRatio).toBe('16:9');
    });

    it('links a committed width to height and saves the selected output resolution', async () => {
        const fixture = pageFixture();
        fixture.page.onResolutionInput({ detail: { value: '1000' }, currentTarget: { dataset: { axis: 'width' } } });
        expect(fixture.render).not.toHaveBeenCalled();
        fixture.page.onResolutionCommit();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ outputWidth: 1000, outputHeight: 1500, outputLongEdge: 1500 });
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.render).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ outputLongEdge: 1500 }));
        expect(fixture.exportFile).toHaveBeenCalledWith(expect.objectContaining({
            width: 1000, height: 1500, destWidth: 1000, destHeight: 1500,
        }), fixture.page);
        fixture.page.onResolutionCommit();
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'wxfile://poster-1.png' }));
    });

    it.each(['drawer close', 'save'] as const)('commits pending resolution input before %s without reusing the old image', async action => {
        const fixture = pageFixture();
        expect(await fixture.page.renderPoster()).toBe(true);
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'settings' } } });
        fixture.page.onResolutionInput({ detail: { value: '2100' }, currentTarget: { dataset: { axis: 'height' } } });
        expect(fixture.render).toHaveBeenCalledOnce();
        if (action === 'save') await fixture.page.onSave();
        else { fixture.page.onCloseTool(); await nextTurn(); }
        expect(fixture.render).toHaveBeenCalledTimes(2);
        expect(fixture.page.data).toMatchObject({ outputWidth: 1400, outputHeight: 2100, canSave: true, posterPath: 'wxfile://poster-2.png' });
        expect(fixture.exportFile).toHaveBeenLastCalledWith(expect.objectContaining({
            width: 1400, height: 2100, destWidth: 1400, destHeight: 2100,
        }), fixture.page);
        if (action === 'save') expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'wxfile://poster-2.png' }));
        else expect(fixture.page.data.sheetOpen).toBe(false);
    });

    it.each(['save', 'ratio', 'close'] as const)('preserves a %s action delivered after resolution blur', async action => {
        const fixture = pageFixture();
        expect(await fixture.page.renderPoster()).toBe(true);
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'settings' } } });
        fixture.page.onResolutionInput({ detail: { value: '2100' }, currentTarget: { dataset: { axis: 'height' } } });
        fixture.page.onResolutionBlur();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ busy: true, blocking: false, dirty: true, canSave: false, outputWidth: 1400, outputHeight: 2100 });
        if (action === 'save') await fixture.page.onSave();
        else if (action === 'ratio') {
            fixture.page.onPosterRatioChange({ currentTarget: { dataset: { id: '4:3' } } });
            await nextTurn();
        } else { fixture.page.onCloseTool(); await nextTurn(); }
        const width = action === 'ratio' ? 2100 : 1400;
        const height = action === 'ratio' ? 1575 : 2100;
        expect(fixture.render).toHaveBeenCalledTimes(2);
        expect(fixture.page.data).toMatchObject({ busy: false, dirty: false, canSave: true, outputWidth: width, outputHeight: height, posterPath: 'wxfile://poster-2.png' });
        expect(fixture.exportFile).toHaveBeenLastCalledWith(expect.objectContaining({
            width, height, destWidth: width, destHeight: height,
        }), fixture.page);
        if (action === 'save') expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'wxfile://poster-2.png' }));
        if (action === 'ratio') expect(fixture.page._session.design.posterRatio).toBe('4:3');
        if (action === 'close') expect(fixture.page.data.sheetOpen).toBe(false);
    });

    it('renders a blurred resolution once on confirm and does not repeat it on drawer close', async () => {
        const fixture = pageFixture();
        fixture.page.onResolutionInput({ detail: { value: '1000' }, currentTarget: { dataset: { axis: 'width' } } });
        fixture.page.onResolutionBlur();
        expect(fixture.render).not.toHaveBeenCalled();
        fixture.page.onResolutionCommit();
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        fixture.page.onResolutionCommit();
        fixture.page.onCloseTool();
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ outputWidth: 1000, outputHeight: 1500, canSave: true, dirty: false });
    });

    it('links height edits, caps native export size and safely restores incomplete input', async () => {
        const fixture = pageFixture();
        fixture.page.onResolutionInput({ detail: { value: '2100' }, currentTarget: { dataset: { axis: 'height' } } });
        fixture.page.onResolutionCommit();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ outputWidth: 1400, outputHeight: 2100, outputLongEdge: 2100 });
        fixture.page.onResolutionInput({ detail: { value: '99999' }, currentTarget: { dataset: { axis: 'height' } } });
        fixture.page.onResolutionCommit();
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ outputWidth: 1600, outputHeight: 2400, outputLongEdge: 2400 });
        const renderCount = fixture.render.mock.calls.length;
        for (const value of ['', '-', 'NaN']) {
            fixture.page.onResolutionInput({ detail: { value }, currentTarget: { dataset: { axis: 'width' } } });
            expect(fixture.render).toHaveBeenCalledTimes(renderCount);
            fixture.page.onResolutionCommit();
            await nextTurn();
            expect(fixture.page.data).toMatchObject({ outputWidth: 1600, outputHeight: 2400, outputLongEdge: 2400 });
        }
        expect(fixture.render).toHaveBeenCalledTimes(renderCount);
    });

    it('rejects an incorrectly sized rendered image before native export', async () => {
        const fixture = pageFixture();
        fixture.render.mockResolvedValue({ width: 300, height: 450 } as HTMLCanvasElement);
        expect(await fixture.page.renderPoster()).toBe(false);
        expect(fixture.exportFile).not.toHaveBeenCalled();
        expect(fixture.page.data).toMatchObject({ canSave: false, renderIncomplete: true, canRetryRender: true });
        expect(fixture.page.data.errorText).toBe('海报尺寸生成异常，请重新生成后保存。');
    });

    it('ignores a cancelled render even if the native renderer resolves later', async () => {
        const fixture = pageFixture();
        let finishRender: ((canvas: HTMLCanvasElement) => void) | undefined;
        fixture.render.mockImplementation((_track, _design, options = {}) => new Promise((resolve) => {
            finishRender = (canvas) => { options.onMapStatus?.('ready'); resolve(canvas); };
        }));
        fixture.page.data.posterPath = 'wxfile://previous-poster.png';
        const pending = fixture.page.renderPoster();
        await nextTurn();
        fixture.page.onCancel();
        finishRender!(fixture.source);
        expect(await pending).toBe(false);
        expect(fixture.page.data).toMatchObject({ busy: false, posterPath: 'wxfile://previous-poster.png', canSave: false, dirty: true, statusText: '' });
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('does not restart a cancelled detail render when the drawer closes', async () => {
        const fixture = pageFixture();
        let finishRender: ((canvas: HTMLCanvasElement) => void) | undefined;
        fixture.render.mockImplementation((_track, _design, options = {}) => new Promise((resolve) => {
            finishRender = (canvas) => { options.onMapStatus?.('ready'); resolve(canvas); };
        }));
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'source' } } });
        fixture.page.onTitleInput({ detail: { value: '手动标题' } });
        fixture.page.onDetailChange({ detail: { value: 2 }, currentTarget: { dataset: { field: 'routeWidth' } } });
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        fixture.page.onCancel();
        finishRender!(fixture.source);
        await nextTurn();
        fixture.page.onCloseTool();
        await nextTurn();
        expect(fixture.render).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ busy: false, sheetOpen: false, title: '手动标题', dirty: true });
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('imports a shared track link through the visible source form and keeps success feedback open', async () => {
        const fixture = pageFixture();
        fixture.page.onOpenTool({ currentTarget: { dataset: { id: 'source' } } });
        fixture.page.onSourceMethodChange({ currentTarget: { dataset: { id: 'link' } } });
        const text = 'https://www.2bulu.com/track/track_detail.htm?trackId=12345';
        fixture.page.onTrackLinkInput({ detail: { value: text } });
        await fixture.page.onImportTrackLink();
        expect(fixture.core.importMiniappTrackLink).toHaveBeenCalledWith(text, expect.anything());
        expect(fixture.core.prepareMiniappTrack).toHaveBeenCalledOnce();
        expect(fixture.page.data).toMatchObject({ sourceMethod: 'link', sheetOpen: true, linkImporting: false, linkError: '', isSample: false, trackName: '中文轨迹', canSave: true });
        expect(fixture.page.data.linkStatus).toBeTruthy();
    });

    it('loads track photos on demand and keeps full image bytes out of native Page data', async () => {
        const { page, core, gallery } = pageFixture();
        core.importMiniappTrackLink.mockResolvedValueOnce({
            ...createSampleTrack(), isSample: false,
            photos: [{ id: 'photo-0', source: 'gpx-wpt', url: 'https://img.2bulu.com/a.jpg', index: 1 }],
        });
        await page.onImportTrackLink();
        expect(gallery.loadThumbnail).not.toHaveBeenCalled();
        page.onOpenTrackPhotos();
        await nextTurn();
        expect(gallery.loadThumbnail).toHaveBeenCalledTimes(6);
        page.onSearchTrackPhotos({ detail: { value: '说明 7' } });
        await nextTurn();
        expect(page.data.trackThumbnails).toEqual([expect.objectContaining({ id: 'photo-7', src: 'wxfile://photo-7.png' })]);
        const choice = { currentTarget: { dataset: { id: 'photo-7' } } };
        gallery.loadPhoto.mockRejectedValueOnce(new Error('MINIAPP_PHOTO_NETWORK'));
        await page.onSelectTrackPhoto(choice);
        expect(page.data.trackPhotoError).toBeTruthy();
        expect(page.data.trackPhotoDialog).toBe(true);
        await page.onSelectTrackPhoto(choice);
        expect(page.data).toMatchObject({ trackPhotoDialog: false, trackPhotoId: 'photo-7', canSave: true });
        expect(page._session.design.photoDataUrl).toBe('data:image/jpeg;base64,AAAA');
        expect(JSON.stringify(page.data)).not.toContain('base64,AAAA');
        await page.onImportTrack();
        expect(gallery.dispose).toHaveBeenCalledOnce();
        expect(page.data).toMatchObject({ trackPhotoButton: '', trackPhotoId: '', photoPath: '' });
        expect(page._session.design.photoDataUrl).toBeNull();
    });

    it('aborts in-flight thumbnails when the picker closes and discards late results', async () => {
        const { page, core, gallery } = pageFixture();
        core.readMiniappTrackFile.mockResolvedValueOnce({
            ...createSampleTrack(), isSample: false,
            photos: [{ id: 'photo-0', source: 'kmz-embedded', url: 'data:image/jpeg;base64,AAAA', index: 1 }],
        });
        await page.onImportTrack();
        let resolveThumbnails!: (path: string) => void;
        const delayed = new Promise<string>(resolve => { resolveThumbnails = resolve; });
        gallery.loadThumbnail.mockImplementation(() => delayed);
        page.onOpenTrackPhotos();
        expect(gallery.loadThumbnail).toHaveBeenCalledTimes(2);
        page.onCloseTrackPhotos();
        expect(gallery.loadThumbnail.mock.calls.every(([, signal]) => signal.aborted)).toBe(true);
        resolveThumbnails('wxfile://late.png');
        await nextTurn();
        expect(page.data.trackThumbnails).toEqual([]);
        page.onUnload();
        expect(gallery.dispose).toHaveBeenCalledOnce();
    });

    it('keeps a new link import busy when a cancelled older import resolves later', async () => {
        const fixture = pageFixture();
        let finishOld: ((track: FrameTrack) => void) | undefined;
        let finishNew: ((track: FrameTrack) => void) | undefined;
        fixture.core.importMiniappTrackLink
            .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve; }));
        fixture.page.onTrackLinkInput({ detail: { value: 'https://www.2bulu.com/track/track_detail.htm?trackId=1' } });
        const older = fixture.page.onImportTrackLink();
        await nextTurn();
        const oldSignal = fixture.core.importMiniappTrackLink.mock.calls[0][1];
        fixture.page.onCancel();
        expect(oldSignal?.aborted).toBe(true);
        fixture.page.onTrackLinkInput({ detail: { value: 'https://www.2bulu.com/track/track_detail.htm?trackId=2' } });
        const newer = fixture.page.onImportTrackLink();
        await nextTurn();
        finishOld!({ ...createSampleTrack(), name: '旧链接', isSample: false });
        await older;
        expect(fixture.page.data).toMatchObject({ linkImporting: true, busyKind: 'import', blocking: true, isSample: true });
        finishNew!({ ...createSampleTrack(), name: '新链接', isSample: false });
        await newer;
        expect(fixture.page.data).toMatchObject({ linkImporting: false, blocking: false, trackName: '新链接', canSave: true });
        expect(fixture.core.prepareMiniappTrack).toHaveBeenCalledOnce();
    });

    it('keeps a manually edited subtitle when an automatic location arrives or language changes', async () => {
        const fixture = pageFixture();
        let finishLocation: ((location: { city: string }) => void) | undefined;
        fixture.core.resolveMiniappJourneyLocation.mockImplementationOnce(() => new Promise(resolve => { finishLocation = resolve; }));
        await fixture.page.onImportTrack();
        fixture.page.onSubtitleInput({ detail: { value: '自己记录的旅途' } });
        finishLocation!({ city: '不应覆盖的城市' });
        await nextTurn();
        fixture.page.onChangeLanguage();
        await fixture.flushTimers();
        expect(fixture.page._session.design.subtitle).toBe('自己记录的旅途');
        expect(fixture.page.data).toMatchObject({ subtitle: '自己记录的旅途', language: 'en' });
        expect(fixture.core.resolveMiniappJourneyLocation).toHaveBeenCalledOnce();
    });

    it('ignores an old-language location response after switching languages', async () => {
        const fixture = pageFixture();
        let finishChinese: ((location: { city: string }) => void) | undefined;
        let finishEnglish: ((location: { city: string }) => void) | undefined;
        fixture.core.resolveMiniappJourneyLocation
            .mockImplementationOnce(() => new Promise(resolve => { finishChinese = resolve; }))
            .mockImplementationOnce(() => new Promise(resolve => { finishEnglish = resolve; }));
        await fixture.page.onImportTrack();
        fixture.page.onChangeLanguage();
        finishEnglish!({ city: 'Nanchuan' });
        await nextTurn();
        finishChinese!({ city: '过期中文地点' });
        await nextTurn();
        await fixture.flushTimers();
        expect(fixture.page.data.subtitle).toContain('Nanchuan');
        expect(fixture.page.data.subtitle).not.toContain('过期中文地点');
        expect(fixture.core.resolveMiniappJourneyLocation.mock.calls[0][2]?.aborted).toBe(true);
    });

    it('ignores a previous track location after the user switches back to the example', async () => {
        const fixture = pageFixture();
        let finishLocation: ((location: { city: string }) => void) | undefined;
        fixture.core.resolveMiniappJourneyLocation.mockImplementationOnce(() => new Promise(resolve => { finishLocation = resolve; }));
        await fixture.page.onImportTrack();
        const signal = fixture.core.resolveMiniappJourneyLocation.mock.calls[0][2];
        fixture.page.onUseExample();
        const exampleSubtitle = fixture.page.data.subtitle;
        finishLocation!({ city: '旧轨迹的地点' });
        await nextTurn();
        await fixture.flushTimers();
        expect(signal?.aborted).toBe(true);
        expect(fixture.page.data).toMatchObject({ isSample: true, subtitle: exampleSubtitle });
        expect(fixture.page.data.subtitle).not.toContain('旧轨迹的地点');
    });

    it('lets privacy refusal end cleanly and retries the file picker after native agreement', async () => {
        const fixture = pageFixture(true);
        const refused = fixture.page.onImportTrack();
        expect(fixture.page.data.privacyVisible).toBe(true);
        fixture.page.onDeclinePrivacyAuthorization();
        await refused;
        expect(fixture.page.data).toMatchObject({ busy: false, privacyVisible: false, isSample: true });
        expect(fixture.chooseFile).not.toHaveBeenCalled();
        const retried = fixture.page.onImportTrack();
        fixture.page.onAgreePrivacyAuthorization();
        await retried;
        expect(fixture.chooseFile).toHaveBeenCalledOnce();
        expect(fixture.core.readMiniappTrackFile).toHaveBeenCalledWith({ name: '中文轨迹.gpx', path: 'wxfile://route.gpx', size: 1500 }, expect.anything());
        expect(fixture.page.data).toMatchObject({ busy: false, privacyVisible: false, isSample: false, trackName: '中文轨迹', canSave: true });
    });
});

describe('native mini-program frame mode', () => {
    const choose = (id: string): ChoiceEvent => ({ currentTarget: { dataset: { id } } });
    const detail = (field: string, value: number): DetailEvent => ({ detail: { value }, currentTarget: { dataset: { field } } });

    it('opens the native 3D scene with the existing design instead of exporting a flat image', async () => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '相框里的山路' } });
        fixture.page.onSubtitleInput({ detail: { value: '保留我写的旅程' } });
        fixture.page.onThemeChange(choose('forest'));
        await nextTurn();
        const posterRenders = fixture.render.mock.calls.length;
        const exports = fixture.exportFile.mock.calls.length;

        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();

        expect(fixture.page.data.outputMode).toBe('frame');
        expect(fixture.core.createMiniappFrameScene).toHaveBeenCalledWith(fixture.frameCanvas, expect.anything());
        expect(fixture.scene.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            title: '相框里的山路', subtitle: '保留我写的旅程', theme: 'forest',
        }), 'zh', expect.anything());
        expect(fixture.render).toHaveBeenCalledTimes(posterRenders);
        expect(fixture.exportFile).toHaveBeenCalledTimes(exports);
        expect(fixture.page.data.canSave).toBe(false);
    });

    it('applies frame material, physical size, composition and relief while keeping recorded activity data', async () => {
        const fixture = pageFixture();
        const originalTrack = structuredClone(fixture.page._session.track);
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        fixture.page.onChangeFrameSize(choose('A3'));
        await nextTurn();
        fixture.page.onChangeFrameFinish(choose('oak'));
        await nextTurn();
        fixture.page.onChangeComposition(choose('ridge'));
        await nextTurn();
        fixture.page.onDetailChange(detail('relief', 1.7));
        await nextTurn();

        expect(fixture.scene.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            size: 'A3', finish: 'oak', composition: 'ridge', relief: 1.7,
        }), 'zh', expect.anything());
        expect(fixture.page._session.track).toEqual(originalTrack);
        const updates = fixture.scene.update.mock.calls.length;
        fixture.page.onChangeFrameSize(choose('A2'));
        fixture.page.onChangeFrameFinish(choose('chrome'));
        fixture.page.onChangeComposition(choose('__proto__'));
        await nextTurn();
        expect(fixture.scene.update).toHaveBeenCalledTimes(updates);
        expect(fixture.page._session.design).toMatchObject({ size: 'A3', finish: 'oak', composition: 'ridge', relief: 1.7 });
    });

    it('carries the chosen layered terrain, density and shading into the 3D sandbox', async () => {
        const fixture = pageFixture();
        fixture.page.onTerrainChange(choose('layered'));
        await nextTurn();
        fixture.page.onDetailChange(detail('contourDensity', 5));
        await nextTurn();
        fixture.page.onDetailChange(detail('terrainShading', 4));
        await nextTurn();
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        fixture.page.onToggleTerrain3d({ detail: { value: true } });
        await nextTurn();
        fixture.page.onDetailChange(detail('terrain3dStrength', 5));
        await nextTurn();

        expect(fixture.scene.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            showTerrainOverlay: true, terrainStyle: 'layered', contourDensity: 5, terrainShading: 4,
            showTerrain3d: true, terrain3dStrength: 5,
        }), 'zh', expect.anything());
        expect(fixture.page.data).toMatchObject({ terrainMode: 'layered', showTerrain3d: true, terrain3dStrength: 5 });
    });

    it('toggles 3D terrain on and off from native button taps without a detail value', async () => {
        const fixture = pageFixture();
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        fixture.page.onToggleTerrain3d({ detail: {} });
        await nextTurn();
        expect(fixture.page.data.showTerrain3d).toBe(true);
        expect(fixture.scene.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ showTerrain3d: true }), 'zh', expect.anything());

        fixture.page.onToggleTerrain3d({});
        await nextTurn();
        expect(fixture.page.data.showTerrain3d).toBe(false);
        expect(fixture.scene.update).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ showTerrain3d: false }), 'zh', expect.anything());
    });

    it('rotates, pinches, switches viewpoint and resets without rebuilding map resources', async () => {
        const fixture = pageFixture();
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        const updates = fixture.scene.update.mock.calls.length;
        const event = { touches: [{ x: 40, y: 60, clientX: 40, clientY: 60 }] };
        fixture.page.onFrameTouchStart(event);
        fixture.page.onFrameTouchMove({ touches: [...event.touches, { x: 140, y: 160, clientX: 140, clientY: 160 }] });
        fixture.page.onFrameTouchEnd({ touches: [], changedTouches: event.touches });
        fixture.page.onChangeFrameView(choose('side'));
        fixture.page.onResetPreview();
        await nextTurn();

        expect(fixture.scene.touchStart).toHaveBeenCalledOnce();
        expect(fixture.scene.touchMove).toHaveBeenCalledOnce();
        expect(fixture.scene.touchEnd).toHaveBeenCalledOnce();
        expect(fixture.scene.setView).toHaveBeenCalledWith('side');
        expect(fixture.scene.reset).toHaveBeenCalledOnce();
        expect(fixture.scene.update).toHaveBeenCalledTimes(updates);
        expect(fixture.render).not.toHaveBeenCalled();
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('opens purchase information and never writes the frame preview into the photo album', async () => {
        const fixture = pageFixture();
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        fixture.page.onOpenPurchase();
        expect(fixture.page.data.purchaseOpen).toBe(true);
        fixture.page.onClosePurchase();
        expect(fixture.page.data.purchaseOpen).toBe(false);
        await fixture.page.onSave();
        expect(fixture.saveImage).not.toHaveBeenCalled();
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('returns to a poster rendered from the latest frame edits and disposes the 3D scene', async () => {
        const fixture = pageFixture();
        expect(await fixture.page.renderPoster()).toBe(true);
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        fixture.page.onTitleInput({ detail: { value: '在相框里修改的标题' } });
        fixture.page.onThemeChange(choose('matcha-latte'));
        await nextTurn();
        fixture.page.onChangeOutputMode(choose('poster'));
        await nextTurn();

        expect(fixture.page.data).toMatchObject({ outputMode: 'poster', title: '在相框里修改的标题', theme: 'matcha-latte', canSave: true });
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            title: '在相框里修改的标题', theme: 'matcha-latte', posterRatio: '2:3',
        }), expect.anything());
        expect(fixture.scene.dispose).toHaveBeenCalledOnce();
        await fixture.page.onSave();
        expect(fixture.saveImage).toHaveBeenCalledWith(expect.objectContaining({ filePath: fixture.page.data.posterPath }));
    });

    it('ignores a late 3D update after returning to the poster', async () => {
        const fixture = pageFixture();
        let finishFrame: ((ready: boolean) => void) | undefined;
        fixture.scene.update.mockImplementationOnce(() => new Promise(resolve => { finishFrame = resolve; }));
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        const signal = fixture.scene.update.mock.calls[0][3];
        fixture.page.onChangeOutputMode(choose('poster'));
        await nextTurn();
        const posterPath = fixture.page.data.posterPath;
        finishFrame!(true);
        await nextTurn();

        expect(signal?.aborted).toBe(true);
        expect(fixture.page.data).toMatchObject({ outputMode: 'poster', busy: false, canSave: true, posterPath });
        expect(fixture.exportFile).toHaveBeenCalledOnce();
        expect(fixture.scene.dispose).toHaveBeenCalledOnce();
    });

    it('releases a pending frame render on unload and rejects its late completion', async () => {
        const fixture = pageFixture();
        let finishFrame: ((ready: boolean) => void) | undefined;
        fixture.scene.update.mockImplementationOnce(() => new Promise(resolve => { finishFrame = resolve; }));
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();
        const signal = fixture.scene.update.mock.calls[0][3];
        fixture.page.onUnload();
        const dataAfterUnload = { ...fixture.page.data };
        finishFrame!(true);
        await nextTurn();
        await fixture.flushTimers();

        expect(signal?.aborted).toBe(true);
        expect(fixture.scene.dispose).toHaveBeenCalledOnce();
        expect(fixture.page.data).toEqual(dataAfterUnload);
        expect(fixture.exportFile).not.toHaveBeenCalled();
    });

    it('reports unsupported native WebGL and lets the same design return to an editable poster', async () => {
        const fixture = pageFixture();
        fixture.page.onTitleInput({ detail: { value: '旧设备上也保留这个标题' } });
        fixture.core.createMiniappFrameScene.mockImplementationOnce(() => { throw new Error('MINIAPP_WEBGL2_UNAVAILABLE'); });
        fixture.page.onChangeOutputMode(choose('frame'));
        await nextTurn();

        expect(fixture.page.data.frameError).toBeTruthy();
        expect(fixture.page.data).toMatchObject({ frameReady: false, canSave: false, busy: false });
        expect(fixture.scene.update).not.toHaveBeenCalled();
        expect(fixture.exportFile).not.toHaveBeenCalled();
        fixture.page.onChangeOutputMode(choose('poster'));
        await nextTurn();
        expect(fixture.page.data).toMatchObject({ outputMode: 'poster', title: '旧设备上也保留这个标题', frameError: '', canSave: true });
        expect(fixture.render).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ title: '旧设备上也保留这个标题' }), expect.anything());
    });
});
