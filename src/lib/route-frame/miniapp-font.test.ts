import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureMiniappRuntime, loadMiniappDisplayFont, type MiniappWxApi } from '../../../miniprogram/src/core/runtime';
import { FRAME_DISPLAY_FONT_FAMILY, FRAME_DISPLAY_FONT_FILE } from './display-font';

function fontRuntime() {
    const request = vi.fn<MiniappWxApi['request']>();
    const loadFontFace = vi.fn<NonNullable<MiniappWxApi['loadFontFace']>>();
    const readCompressedFile = vi.fn<NonNullable<ReturnType<MiniappWxApi['getFileSystemManager']>['readCompressedFile']>>(
        options => options.success({ data: new TextEncoder().encode('test').buffer }),
    );
    const wx: MiniappWxApi = {
        env: { USER_DATA_PATH: 'wxfile://usr' }, request, loadFontFace,
        getFileSystemManager: () => ({ readFile: vi.fn(), readCompressedFile, writeFileSync: vi.fn() }),
        createOffscreenCanvas: () => { throw new Error('Font loading must not allocate a canvas'); },
    };
    configureMiniappRuntime(wx, { apiBase: 'https://tracebloom.example' });
    return { request, loadFontFace, readCompressedFile, wx };
}

afterEach(() => vi.useRealTimers());

describe('native shared display font', () => {
    it('loads the bundled H5 face once for Canvas and UI without network requests', async () => {
        const fixture = fontRuntime();
        const first = loadMiniappDisplayFont();
        const next = loadMiniappDisplayFont();
        const options = fixture.loadFontFace.mock.calls[0][0];
        expect(options.family).toBe(FRAME_DISPLAY_FONT_FAMILY);
        expect(options.source).toBe('url("data:font/ttf;base64,dGVzdA==")');
        expect(options.scopes).toContain('native');
        expect(fixture.readCompressedFile.mock.calls[0][0]).toMatchObject({ filePath: `assets/fonts/${FRAME_DISPLAY_FONT_FILE}.br`, compressionAlgorithm: 'br' });
        options.success();
        await Promise.all([first, next, loadMiniappDisplayFont()]);
        expect(fixture.loadFontFace).toHaveBeenCalledTimes(1);
        expect(fixture.request).not.toHaveBeenCalled();
    });

    it('falls back when native font support or the bundled file is unavailable', async () => {
        const fixture = fontRuntime();
        fixture.loadFontFace.mockImplementation(options => options.fail());
        await expect(loadMiniappDisplayFont()).resolves.toBeUndefined();
        configureMiniappRuntime({ ...fixture.wx, loadFontFace: undefined }, { apiBase: 'https://tracebloom.example' });
        await expect(loadMiniappDisplayFont()).resolves.toBeUndefined();
        configureMiniappRuntime(fixture.wx, { apiBase: 'https://tracebloom.example' });
        fixture.readCompressedFile.mockImplementation(options => options.fail(new Error('missing font')));
        await expect(loadMiniappDisplayFont()).resolves.toBeUndefined();
        expect(fixture.request).not.toHaveBeenCalled();
    });

    it('releases the preview if a native implementation never calls back', async () => {
        vi.useFakeTimers();
        fontRuntime();
        const pending = loadMiniappDisplayFont();
        await vi.advanceTimersByTimeAsync(1500);
        await expect(pending).resolves.toBeUndefined();
    });

    it('cancels a render waiting for fonts while retaining the shared font load', async () => {
        const fixture = fontRuntime();
        const controller = new AbortController();
        const pending = loadMiniappDisplayFont(controller.signal);
        const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await cancelled;
        fixture.loadFontFace.mock.calls[0][0].success();
        await expect(loadMiniappDisplayFont()).resolves.toBeUndefined();
        expect(fixture.loadFontFace).toHaveBeenCalledTimes(1);
    });
});
