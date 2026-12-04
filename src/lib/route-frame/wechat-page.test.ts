import { beforeAll, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import {
    AbortController, createMiniappDesign, createSampleTrack, getFrameDisplayDurationSeconds,
    getFrameTheme, type FrameDesign, type FramePosterOptions, type FrameTrack,
} from '../../../miniprogram/src/core/index';

interface NativePage {
    data: Record<string, unknown>;
    _session: { canvas: unknown; design: FrameDesign; track: FrameTrack };
    setData(data: Record<string, unknown>, callback?: () => void): void;
    onLoad(): void;
    renderPoster(): Promise<boolean>;
    onSave(): Promise<void>;
    onImportTrack(): Promise<void>;
    onCancel(): void;
    onRouteOnly(): void;
    onResetPreview(): void;
    onTitleInput(event: { detail: { value: string } }): void;
    onSubtitleInput(event: { detail: { value: string } }): void;
    onThemeChange(event: { currentTarget: { dataset: { id: string } } }): void;
    onTerrainChange(event: { currentTarget: { dataset: { id: string } } }): void;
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
    let outputNumber = 0;
    const exportFile = vi.fn((options: { success(result: { tempFilePath: string }): void }) => options.success({ tempFilePath: `wxfile://poster-${++outputNumber}.png` }));
    const saveImage = vi.fn((options: { success(): void }) => options.success());
    const chooseFile = vi.fn((options: { success(result: unknown): void }) => options.success({ tempFiles: [{ name: '中文轨迹.gpx', path: 'wxfile://route.gpx', size: 1500 }] }));
    const fs = { unlink: vi.fn() };
    const wxApi: Record<string, unknown> = {
        getWindowInfo: () => ({ windowWidth: 375 }), getFileSystemManager: () => fs,
        nextTick: (callback: () => void) => queueMicrotask(callback),
        canvasToTempFilePath: exportFile, saveImageToPhotosAlbum: saveImage,
        chooseMessageFile: chooseFile, showToast: vi.fn(),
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
        options.onMapStatus?.(design.photoDataUrl || !design.showMap ? 'off' : 'ready');
        options.onContourStatus?.(design.showContours ? 'ready' : 'off');
        options.onTerrainOverlayStatus?.(design.showTerrainOverlay ? 'ready' : 'off');
        return source;
    });
    const imported = { ...createSampleTrack(), name: '中文轨迹', isSample: false };
    const core = {
        AbortController, createMiniappDesign, createSampleTrack, getFrameDisplayDurationSeconds, getFrameTheme,
        renderMiniappPoster: render, resetFrameTerrainFailures: vi.fn(),
        readMiniappTrackFile: vi.fn(async () => imported), prepareMiniappTrack: vi.fn(async (track: FrameTrack) => track),
    };
    runInNewContext(pageBundle, { Page: (options: NativePage) => { definition = options; }, wx: wxApi, require: () => core });
    const page = { ...definition!, data: structuredClone(definition!.data), setData(data: Record<string, unknown>, callback?: () => void) { Object.assign(this.data, data); callback?.(); } };
    page.onLoad();
    page._session.canvas = canvas;
    return { page, render, source, canvas, drawImage, exportFile, saveImage, chooseFile, core };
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
