import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import type { FrameDesign, FramePosterOptions, FrameTrack } from './types';
import type { FrameAnimationScene } from './animation';
import { buildAvcDecoderConfig, muxH264ToMp4 } from './mp4-muxer';
import { configureMiniappRuntime, type MiniappWxApi } from '../../../miniprogram/src/core/runtime';
import { readMiniappRecordedAvc } from '../../../miniprogram/src/core/route-video-avc';
import {
    canExportMiniappAndroidMotionPhoto,
    canExportMiniappIosLivePhoto,
    canExportMiniappRouteVideo,
    createMiniappRouteAnimation,
    exportMiniappAndroidMotionPhoto,
    exportMiniappIosLivePhoto,
    exportMiniappRouteVideo,
    removeMiniappAndroidMotionPhoto,
    removeMiniappIosLivePhoto,
    saveMiniappRouteVideo,
    shareMiniappAndroidMotionPhoto,
    shareMiniappIosLivePhoto,
} from '../../../miniprogram/src/core/route-video';

const { prepare, drawFrame, dispose } = vi.hoisted(() => ({
    prepare: vi.fn(),
    drawFrame: vi.fn(),
    dispose: vi.fn(),
}));
vi.mock('./animation', async importOriginal => {
    const shared = await importOriginal<typeof import('./animation')>();
    return { ...shared, prepareFrameAnimationScene: prepare, drawFrameAnimationFrame: drawFrame, disposeFrameAnimationScene: dispose };
});

const track = {} as FrameTrack;
const design = {} as FrameDesign;
const scene = { width: 4, height: 6 } as FrameAnimationScene;
const config = { durationSec: 0.5, holdSec: 0.25, fps: 4 };

function buildRecording() {
    const avcDecoderConfig = buildAvcDecoderConfig(
        [Uint8Array.of(0x67, 0x42, 0, 0x1e)],
        [Uint8Array.of(0x68, 0xce, 0x38, 0x80)],
    );
    const samples = [0, 250, -250].map((compositionOffset, index) => ({
        data: Uint8Array.of(0, 0, 0, 2, index ? 0x41 : 0x65, index),
        duration: 250,
        isKey: index === 0,
        compositionOffset,
    }));
    const mp4 = muxH264ToMp4({ width: scene.width, height: scene.height, timescale: 1000, avcDecoderConfig, samples });
    return { mp4, avcDecoderConfig, samples };
}

function mockNativeVideo() {
    const pixels = new Uint8ClampedArray(scene.width * scene.height * 4);
    const rasterContext = { getImageData: vi.fn(() => ({ data: pixels })) };
    const rasterCanvas = { width: scene.width, height: scene.height, getContext: vi.fn(() => rasterContext) };
    const gl = {
        NO_ERROR: 0,
        createProgram: vi.fn(() => ({})), createBuffer: vi.fn(() => ({})), createTexture: vi.fn(() => ({})),
        createShader: vi.fn(() => ({})), shaderSource: vi.fn(), compileShader: vi.fn(), getShaderParameter: vi.fn(() => true),
        attachShader: vi.fn(), linkProgram: vi.fn(), getProgramParameter: vi.fn(() => true), useProgram: vi.fn(),
        bindBuffer: vi.fn(), bufferData: vi.fn(), getAttribLocation: vi.fn(() => 0), enableVertexAttribArray: vi.fn(),
        vertexAttribPointer: vi.fn(), activeTexture: vi.fn(), bindTexture: vi.fn(), texParameteri: vi.fn(),
        uniform1i: vi.fn(), getUniformLocation: vi.fn(), texImage2D: vi.fn(), viewport: vi.fn(), getError: vi.fn(() => 0),
        texSubImage2D: vi.fn(), drawArrays: vi.fn(), flush: vi.fn(), deleteTexture: vi.fn(), deleteBuffer: vi.fn(),
        deleteProgram: vi.fn(), deleteShader: vi.fn(),
    };
    const glCanvas = { width: scene.width, height: scene.height, getContext: vi.fn(() => gl) };
    const tempFilePath = 'wxfile://tmp/mock.mp4';
    const recorder = {
        on: vi.fn<(event: string, listener: (value?: unknown) => void) => void>(),
        off: vi.fn(),
        start: vi.fn<() => Promise<void> | void>(async () => {}),
        requestFrame: vi.fn<(callback: () => void) => Promise<void> | void>(async callback => { callback(); }),
        stop: vi.fn<() => Promise<unknown> | void>(async () => ({ tempFilePath })),
        destroy: vi.fn(async () => {}),
    };
    const unlinkSync = vi.fn();
    const wx = {
        createOffscreenCanvas: vi.fn(({ type }: { type: string }) => type === 'webgl' ? glCanvas : rasterCanvas),
        createMediaRecorder: vi.fn(() => recorder),
        getVideoInfo: vi.fn(({ success }: { success: (result: unknown) => void }) => success({ width: 4, height: 6, duration: 1, type: 'mp4' })),
        getFileSystemManager: () => ({ unlinkSync }),
        saveVideoToPhotosAlbum: vi.fn(({ success }: { success: () => void }) => success()),
    };
    configureMiniappRuntime(wx as unknown as MiniappWxApi, { apiBase: 'https://trace.example' });
    return { wx, gl, glCanvas, rasterCanvas, tempFilePath, recorder, unlinkSync };
}

beforeEach(() => {
    vi.clearAllMocks();
    configureMiniappRuntime({} as MiniappWxApi, { apiBase: 'https://trace.example' });
    prepare.mockResolvedValue(scene);
});

afterEach(() => vi.useRealTimers());

describe('mini-program route animation preview', () => {
    it('uses shared timing, draws the completed hold, and keeps the backing canvas size stable', async () => {
        vi.useFakeTimers();
        const canvas = { width: 1, height: 1, getContext: vi.fn(() => ({}) as CanvasRenderingContext2D) };
        const preview = await createMiniappRouteAnimation(track, design, config);
        expect(prepare).toHaveBeenCalledWith(track, design, expect.objectContaining({ outputLongEdge: 720 }));
        const progress = vi.fn();
        const played = preview.play(canvas, { onProgress: progress });
        expect([canvas.width, canvas.height]).toEqual([4, 6]);
        expect(drawFrame).toHaveBeenNthCalledWith(1, expect.anything(), scene, 0, config);
        await vi.advanceTimersByTimeAsync(800);
        await played;
        expect(drawFrame).toHaveBeenLastCalledWith(expect.anything(), scene, 0.75, config);
        expect(progress).toHaveBeenLastCalledWith(1);
        preview.dispose();
        expect(dispose).toHaveBeenCalledWith(scene);
    });

    it('cancels superseded playback and scheduled frames on disposal', async () => {
        vi.useFakeTimers();
        const canvas = { width: 4, height: 6, getContext: () => ({}) as CanvasRenderingContext2D };
        const preview = await createMiniappRouteAnimation(track, design, config);
        const first = preview.play(canvas);
        const firstAborted = expect(first).rejects.toMatchObject({ name: 'AbortError' });
        const second = preview.play(canvas);
        const secondAborted = expect(second).rejects.toMatchObject({ name: 'AbortError' });
        preview.dispose();
        await Promise.all([firstAborted, secondAborted]);
        await vi.advanceTimersByTimeAsync(800);
        expect(drawFrame).toHaveBeenCalledTimes(2);
        expect(dispose).toHaveBeenCalledTimes(1);
    });

    it('releases the scene and reports an unavailable map', async () => {
        prepare.mockImplementationOnce(async (_, __, options: FramePosterOptions) => {
            options.onMapStatus?.('unavailable');
            return scene;
        });
        await expect(createMiniappRouteAnimation(track, design, config)).rejects.toThrow('MINIAPP_VIDEO_MAP_UNAVAILABLE');
        expect(dispose).toHaveBeenCalledWith(scene);
    });
});

describe('mini-program native route video export', () => {
    it('draws the cover and timeline to the WebGL recorder and verifies the MP4', async () => {
        const native = mockNativeVideo();
        const onProgress = vi.fn();
        expect(canExportMiniappRouteVideo()).toBe(true);
        const exported = await exportMiniappRouteVideo(track, design, config, { onProgress });
        expect(exported).toEqual({ tempFilePath: native.tempFilePath, width: 4, height: 6, durationSec: 1 });
        expect(native.wx.createMediaRecorder).toHaveBeenCalledWith(native.glCanvas, expect.objectContaining({ width: 4, height: 6, fps: 4 }));
        expect(native.gl.texSubImage2D).toHaveBeenCalledTimes(4);
        expect(drawFrame.mock.calls.map(call => call[2])).toEqual([0.75, 0, 0.25, 0.75]);
        expect(drawFrame.mock.calls[0][3]).toMatchObject({ showHeadPulse: false });
        expect(onProgress).toHaveBeenLastCalledWith({ phase: 'packaging', completedFrames: 4, totalFrames: 4, percent: 100 });
        expect(native.recorder.destroy).toHaveBeenCalledOnce();
        expect(native.gl.deleteTexture).toHaveBeenCalledOnce();
        expect(native.rasterCanvas.width).toBe(0);
        expect(native.glCanvas.width).toBe(0);

        await saveMiniappRouteVideo(exported.tempFilePath);
        expect(native.wx.saveVideoToPhotosAlbum).toHaveBeenCalledWith(expect.objectContaining({ filePath: native.tempFilePath }));
    });

    it('supports the callback recorder and skips the cover when disabled', async () => {
        const native = mockNativeVideo();
        const { recorder, tempFilePath } = native;
        const eventHandlers = new Map<string, (value?: unknown) => void>();
        recorder.on.mockImplementation((event, callback) => { eventHandlers.set(event, callback); });
        recorder.start.mockImplementation(() => { eventHandlers.get('start')?.(); });
        recorder.requestFrame.mockImplementation(callback => { callback(); });
        recorder.stop.mockImplementation(() => { eventHandlers.get('stop')?.({ tempFilePath }); });
        await expect(exportMiniappRouteVideo(track, design, { ...config, prependCoverFrame: false })).resolves.toMatchObject({ tempFilePath });
        expect(drawFrame.mock.calls.map(call => call[2])).toEqual([0, 0.25, 0.75]);
        expect(recorder.off).toHaveBeenCalledWith('start', expect.any(Function));
        expect(recorder.off).toHaveBeenCalledWith('stop', expect.any(Function));
    });

    it('cancels a stalled frame and ignores its eventual native callback', async () => {
        const native = mockNativeVideo();
        const controller = new AbortController();
        let lateDraw: (() => void) | undefined;
        let waitForFrame: (() => void) | undefined;
        const frameStarted = new Promise<void>(resolve => { waitForFrame = resolve; });
        native.recorder.requestFrame.mockImplementation(callback => {
            lateDraw = callback;
            waitForFrame?.();
        });
        const pending = exportMiniappRouteVideo(track, design, config, { signal: controller.signal });
        const aborted = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        await frameStarted;
        controller.abort();
        await aborted;
        lateDraw?.();
        expect(drawFrame).not.toHaveBeenCalled();
        expect(native.recorder.stop).not.toHaveBeenCalled();
        expect(native.recorder.destroy).toHaveBeenCalledOnce();
        expect(dispose).toHaveBeenCalledWith(scene);
    });

    it('rejects an invalid native output and releases its resources', async () => {
        const native = mockNativeVideo();
        native.wx.getVideoInfo.mockImplementationOnce(({ success }) => success({ width: 4, height: 6, duration: 0, type: 'mp4' }));
        await expect(exportMiniappRouteVideo(track, design, config)).rejects.toThrow('MINIAPP_VIDEO_INVALID_FILE');
        expect(native.unlinkSync).toHaveBeenCalledWith(native.tempFilePath);
        expect(native.recorder.destroy).toHaveBeenCalledOnce();
        expect(dispose).toHaveBeenCalledWith(scene);
    });
});

describe('mini-program Android Motion Photo', () => {
    it('stores and shares the original JPEG with the MP4 still embedded', async () => {
        const native = mockNativeVideo();
        const coverCanvas = { width: 1, height: 1, getContext: () => ({}) as CanvasRenderingContext2D };
        const cover = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        const mp4 = new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 109, 112, 52, 50]);
        const coverPath = 'wxfile://tmp/test-cover.jpg';
        const fs = {
            readFile: vi.fn(({ filePath, success }: { filePath: string; success: (result: unknown) => void }) => {
                success({ data: filePath === coverPath ? cover.buffer : mp4.buffer });
            }),
            writeFileSync: vi.fn<(path: string, data: ArrayBuffer) => void>(),
            unlinkSync: vi.fn(),
        };
        const wx = {
            ...native.wx,
            env: { USER_DATA_PATH: 'wxfile://usr' },
            getFileSystemManager: () => fs,
            canvasToTempFilePath: vi.fn(({ success }: { success: (result: unknown) => void }) => success({ tempFilePath: coverPath })),
            shareFileMessage: vi.fn(({ success }: { success: () => void }) => success()),
        };
        configureMiniappRuntime(wx as unknown as MiniappWxApi, { apiBase: 'https://trace.example' });

        expect(canExportMiniappAndroidMotionPhoto()).toBe(true);
        const photo = await exportMiniappAndroidMotionPhoto(track, { ...design, title: '重庆/渝中' }, config, { coverCanvas });
        const [path, raw] = fs.writeFileSync.mock.calls[0];
        const packageBytes = new Uint8Array(raw);
        const boundary = packageBytes.byteLength - mp4.byteLength;
        expect(path).toBe(photo.filePath);
        expect(photo.fileName).toBe('重庆-渝中-motion.jpg');
        expect(packageBytes.slice(0, 2)).toEqual(cover.slice(0, 2));
        expect(packageBytes.slice(boundary - 2, boundary)).toEqual(cover.slice(-2));
        expect(packageBytes.slice(boundary)).toEqual(mp4);
        expect(new TextDecoder().decode(packageBytes)).toContain('Item:Length="20"');
        expect(native.recorder.requestFrame).toHaveBeenCalledTimes(3);
        expect(fs.unlinkSync).toHaveBeenCalledWith(coverPath);
        expect(fs.unlinkSync).toHaveBeenCalledWith(native.tempFilePath);
        await shareMiniappAndroidMotionPhoto(photo);
        expect(wx.shareFileMessage).toHaveBeenCalledWith(expect.objectContaining({ filePath: path, fileName: photo.fileName }));
        removeMiniappAndroidMotionPhoto(photo.filePath);
        expect(fs.unlinkSync).toHaveBeenCalledWith(photo.filePath);
    });
});

describe('mini-program iOS Live Photo', () => {
    it('releases the temporary recording when the completed cover cannot be drawn', async () => {
        const native = mockNativeVideo();
        const coverCanvas = { width: 1, height: 1, getContext: () => null };
        await expect(exportMiniappIosLivePhoto(track, design, config, { coverCanvas })).rejects.toThrow('FRAME_CANVAS_UNAVAILABLE');
        expect(native.unlinkSync).toHaveBeenCalledWith(native.tempFilePath);
        expect(dispose).toHaveBeenCalledWith(scene);
    });

    it('exports and shares a paired JPEG and MOV with signed frame timing', async () => {
        const native = mockNativeVideo();
        const coverCanvas = { width: 1, height: 1, getContext: () => ({}) as CanvasRenderingContext2D };
        const cover = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
        const coverPath = 'wxfile://tmp/live-cover.jpg';
        const { mp4, samples, avcDecoderConfig } = buildRecording();
        expect(readMiniappRecordedAvc(mp4)).toEqual({
            width: 4, height: 6, durationSec: 0.75, timescale: 1000, samples, avcDecoderConfig,
        });
        const fs = {
            readFile: vi.fn(({ filePath, success }: { filePath: string; success: (result: unknown) => void }) => {
                success({ data: filePath === coverPath ? cover.buffer : mp4.buffer });
            }),
            writeFileSync: vi.fn<(path: string, data: ArrayBuffer) => void>(),
            unlinkSync: vi.fn(),
        };
        const wx = {
            ...native.wx,
            env: { USER_DATA_PATH: 'wxfile://usr' },
            getFileSystemManager: () => fs,
            canvasToTempFilePath: vi.fn(({ success }: { success: (result: unknown) => void }) => success({ tempFilePath: coverPath })),
            shareFileMessage: vi.fn(({ success }: { success: () => void }) => success()),
        };
        configureMiniappRuntime(wx as unknown as MiniappWxApi, { apiBase: 'https://trace.example' });

        expect(canExportMiniappIosLivePhoto()).toBe(true);
        const photo = await exportMiniappIosLivePhoto(track, { ...design, title: '重庆渝中', posterRatio: '2:3' }, config, { coverCanvas });
        const [path, raw] = fs.writeFileSync.mock.calls[0];
        expect(path).toBe(photo.filePath);
        expect(photo.fileName).toBe('重庆渝中-2x3-ios-live.zip');
        expect(photo.durationSec).toBe(0.75);
        const entries = unzipSync(new Uint8Array(raw));
        expect(Object.keys(entries).sort()).toEqual(['重庆渝中-2x3-live.jpg', '重庆渝中-2x3-live.mov']);
        const jpg = Buffer.from(entries['重庆渝中-2x3-live.jpg']);
        const mov = Buffer.from(entries['重庆渝中-2x3-live.mov']);
        expect(jpg.includes('Apple iOS\0')).toBe(true);
        expect(jpg.includes(photo.assetId)).toBe(true);
        expect(mov.includes('com.apple.quicktime.content.identifier')).toBe(true);
        expect(mov.includes('com.apple.quicktime.still-image-time')).toBe(true);
        expect(mov.includes(photo.assetId)).toBe(true);
        const composition = mov.indexOf('ctts');
        expect(composition).toBeGreaterThan(0);
        expect(mov[composition + 4]).toBe(1);
        expect(mov.readUInt32BE(composition + 8)).toBe(3);
        expect([0, 1, 2].map(index => mov.readInt32BE(composition + 16 + index * 8))).toEqual([0, 250, -250]);
        expect(native.recorder.requestFrame).toHaveBeenCalledTimes(3);
        expect(fs.unlinkSync).toHaveBeenCalledWith(coverPath);
        expect(fs.unlinkSync).toHaveBeenCalledWith(native.tempFilePath);
        await shareMiniappIosLivePhoto(photo);
        expect(wx.shareFileMessage).toHaveBeenCalledWith(expect.objectContaining({ filePath: path, fileName: photo.fileName }));
        removeMiniappIosLivePhoto(photo.filePath);
        expect(fs.unlinkSync).toHaveBeenCalledWith(photo.filePath);
    });

    it('rejects a chunk offset pointing outside the movie data', () => {
        const bytes = Buffer.from(buildRecording().mp4);
        const chunkOffsets = bytes.indexOf('stco');
        bytes.writeUInt32BE(8, chunkOffsets + 12);
        expect(() => readMiniappRecordedAvc(bytes)).toThrow('MINIAPP_IOS_LIVE_PHOTO_INVALID_MP4');
    });

    it('rejects a sample that extends beyond the recorded data', () => {
        const bytes = Buffer.from(buildRecording().mp4);
        const sampleSizes = bytes.indexOf('stsz');
        bytes.writeUInt32BE(bytes.length, sampleSizes + 16);
        expect(() => readMiniappRecordedAvc(bytes)).toThrow('MINIAPP_IOS_LIVE_PHOTO_INVALID_MP4');
    });

    it('rejects fragmented MP4 recordings', () => {
        const fragment = Buffer.of(0, 0, 0, 8, 0x6d, 0x6f, 0x6f, 0x66);
        const bytes = Buffer.concat([buildRecording().mp4, fragment]);
        expect(() => readMiniappRecordedAvc(bytes)).toThrow('MINIAPP_IOS_LIVE_PHOTO_UNSUPPORTED');
    });

    it('rejects a recording with a music track', () => {
        const bytes = Buffer.from(buildRecording().mp4);
        const trackHeader = bytes.indexOf('trak');
        const track = Buffer.from(bytes.subarray(trackHeader - 4, trackHeader - 4 + bytes.readUInt32BE(trackHeader - 4)));
        track.write('soun', track.indexOf('hdlr') + 12);
        const moovHeader = bytes.indexOf('moov');
        const movieSize = bytes.readUInt32BE(moovHeader - 4);
        const movieEnd = moovHeader - 4 + movieSize;
        bytes.writeUInt32BE(movieSize + track.length, moovHeader - 4);
        const recording = Buffer.concat([bytes.subarray(0, movieEnd), track, bytes.subarray(movieEnd)]);
        expect(() => readMiniappRecordedAvc(recording)).toThrow('MINIAPP_IOS_LIVE_PHOTO_UNSUPPORTED');
    });
});
