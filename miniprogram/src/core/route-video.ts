import {
    DEFAULT_ANIMATION_DURATION_SEC,
    DEFAULT_ANIMATION_EXPORT_LONG_EDGE,
    DEFAULT_ANIMATION_FPS,
    DEFAULT_ANIMATION_HOLD_SEC,
    DEFAULT_ANIMATION_PREVIEW_LONG_EDGE,
    disposeFrameAnimationScene,
    drawFrameAnimationFrame,
    getAnimationTotalDuration,
    prepareFrameAnimationScene,
    resolveExportFrameSpec,
    type AnimationExportProgress,
    type FrameAnimationConfig,
    type FrameAnimationScene,
} from '../../../src/lib/route-frame/animation';
import type { FrameDesign, FramePosterOptions, FrameTrack } from '../../../src/lib/route-frame/types';
import { MiniappDOMException } from './primitives';
import { deleteTemporaryFile, loadMiniappDisplayFont } from './runtime';
import {
    writeMiniappAndroidMotionPhoto, writeMiniappIosLivePhoto,
    type MiniappAndroidMotionPhoto, type MiniappIosLivePhoto,
} from './route-video-motion-photo';
import { getNativeVideoApi, recordMiniappCanvasFrames, saveNativeVideo } from './route-video-recorder';

export {
    ANIMATION_DURATION_PRESETS,
    DEFAULT_ANIMATION_DURATION_SEC,
    DEFAULT_ANIMATION_EXPORT_LONG_EDGE,
    DEFAULT_ANIMATION_FPS,
    DEFAULT_ANIMATION_HOLD_SEC,
    DEFAULT_ANIMATION_PREVIEW_LONG_EDGE,
    getAnimationTotalDuration,
} from '../../../src/lib/route-frame/animation';
export {
    canExportMiniappAndroidMotionPhoto, removeMiniappAndroidMotionPhoto, shareMiniappAndroidMotionPhoto,
    canExportMiniappIosLivePhoto, removeMiniappIosLivePhoto, shareMiniappIosLivePhoto,
} from './route-video-motion-photo';
export type { MiniappAndroidMotionPhoto, MiniappIosLivePhoto } from './route-video-motion-photo';
export type { AnimationExportProgress, FrameAnimationConfig } from '../../../src/lib/route-frame/animation';

export interface MiniappRouteAnimationCanvas {
    width: number;
    height: number;
    getContext(type: '2d'): CanvasRenderingContext2D | null;
    requestAnimationFrame?(callback: (timestamp: number) => void): number;
    cancelAnimationFrame?(id: number): void;
}

interface AnimationOptions {
    language?: 'zh' | 'en';
    signal?: AbortSignal;
}

interface VideoOptions extends AnimationOptions {
    onProgress?: (progress: AnimationExportProgress) => void;
}

export interface MiniappRouteAnimation {
    readonly width: number;
    readonly height: number;
    readonly durationSec: number;
    draw(canvas: MiniappRouteAnimationCanvas, progress: number): void;
    play(canvas: MiniappRouteAnimationCanvas, options?: { signal?: AbortSignal; onProgress?: (progress: number) => void }): Promise<void>;
    dispose(): void;
}

export interface MiniappRouteVideo {
    tempFilePath: string;
    width: number;
    height: number;
    durationSec: number;
}

function finiteOr(value: number | undefined, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeAnimationConfig(config: FrameAnimationConfig): FrameAnimationConfig {
    return {
        ...config,
        durationSec: Math.max(0.5, finiteOr(config.durationSec, DEFAULT_ANIMATION_DURATION_SEC)),
        holdSec: Math.max(0, finiteOr(config.holdSec, DEFAULT_ANIMATION_HOLD_SEC)),
    };
}

function miniappOutputLongEdge(value: number | undefined, fallback: number, cap: number): number {
    return Math.min(cap, Math.max(2, Math.round(finiteOr(value, fallback))));
}

async function prepareMiniappAnimationScene(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    outputLongEdge: number,
    options: AnimationOptions,
) {
    await loadMiniappDisplayFont(options.signal);
    let mapStatus: Parameters<NonNullable<FramePosterOptions['onMapStatus']>>[0] | undefined;
    const scene = await prepareFrameAnimationScene(track, design, {
        language: options.language,
        signal: options.signal,
        outputLongEdge,
        syncElevation: config.syncElevation,
        syncStats: config.syncStats,
        onMapStatus: status => { mapStatus = status; },
    });
    try {
        options.signal?.throwIfAborted();
        if (mapStatus === 'unavailable') throw new Error('MINIAPP_VIDEO_MAP_UNAVAILABLE');
        return scene;
    } catch (error) {
        disposeFrameAnimationScene(scene);
        throw error;
    }
}

function getFrameContext(canvas: MiniappRouteAnimationCanvas, scene: FrameAnimationScene) {
    if (canvas.width !== scene.width) canvas.width = scene.width;
    if (canvas.height !== scene.height) canvas.height = scene.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    return context;
}

function animationAbortError(): Error {
    return new MiniappDOMException('Aborted', 'AbortError');
}

export async function createMiniappRouteAnimation(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: AnimationOptions & { outputLongEdge?: number } = {},
): Promise<MiniappRouteAnimation> {
    const timing = normalizeAnimationConfig(config);
    const durationSec = getAnimationTotalDuration(timing);
    const outputLongEdge = miniappOutputLongEdge(options.outputLongEdge, 720, DEFAULT_ANIMATION_PREVIEW_LONG_EDGE);
    const scene = await prepareMiniappAnimationScene(track, design, timing, outputLongEdge, options);
    let disposed = false;
    let cancelPlayback: (() => void) | undefined;

    const draw = (canvas: MiniappRouteAnimationCanvas, progress: number) => {
        if (disposed) throw new Error('MINIAPP_ANIMATION_DISPOSED');
        const elapsedSec = Math.min(1, Math.max(0, finiteOr(progress, 0))) * durationSec;
        drawFrameAnimationFrame(getFrameContext(canvas, scene), scene, elapsedSec, timing);
    };

    return {
        width: scene.width,
        height: scene.height,
        durationSec,
        draw,
        async play(canvas, { signal, onProgress } = {}) {
            signal?.throwIfAborted();
            if (disposed) throw new Error('MINIAPP_ANIMATION_DISPOSED');
            cancelPlayback?.();
            await new Promise<void>((resolve, reject) => {
                const startedAt = Date.now();
                let cancelScheduledFrame: (() => void) | undefined;
                let settled = false;
                const finish = (error?: unknown) => {
                    if (settled) return;
                    settled = true;
                    cancelScheduledFrame?.();
                    signal?.removeEventListener('abort', abort);
                    cancelPlayback = undefined;
                    if (error !== undefined) reject(error);
                    else resolve();
                };
                const abort = () => finish(signal?.reason ?? animationAbortError());
                cancelPlayback = abort;
                signal?.addEventListener('abort', abort, { once: true });

                const step = () => {
                    if (settled) return;
                    cancelScheduledFrame = undefined;
                    try {
                        const progress = Math.min(1, (Date.now() - startedAt) / (durationSec * 1000));
                        draw(canvas, progress);
                        onProgress?.(progress);
                        if (settled) return;
                        if (progress >= 1) {
                            finish();
                        } else if (canvas.requestAnimationFrame && canvas.cancelAnimationFrame) {
                            const id = canvas.requestAnimationFrame(step);
                            cancelScheduledFrame = () => canvas.cancelAnimationFrame?.(id);
                        } else {
                            const timer = setTimeout(step, 16);
                            cancelScheduledFrame = () => clearTimeout(timer);
                        }
                    } catch (error) {
                        finish(error);
                    }
                };
                step();
            });
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            cancelPlayback?.();
            disposeFrameAnimationScene(scene);
        },
    };
}

export function canExportMiniappRouteVideo(): boolean {
    return Boolean(getNativeVideoApi());
}

async function exportAnimationAsset<T>(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: VideoOptions,
    finish: (result: MiniappRouteVideo, scene: FrameAnimationScene, timing: FrameAnimationConfig) => T | Promise<T>,
): Promise<T> {
    options.signal?.throwIfAborted();
    const api = getNativeVideoApi();
    if (!api) throw new Error('MINIAPP_VIDEO_UNSUPPORTED');
    const fps = Math.min(60, Math.max(1, Math.round(finiteOr(config.fps, DEFAULT_ANIMATION_FPS))));
    const timing = normalizeAnimationConfig({ ...config, fps });
    const durationSec = getAnimationTotalDuration(timing);
    const outputLongEdge = miniappOutputLongEdge(timing.exportLongEdge, DEFAULT_ANIMATION_EXPORT_LONG_EDGE, DEFAULT_ANIMATION_EXPORT_LONG_EDGE);
    const prependCoverFrame = timing.prependCoverFrame !== false;
    const animationFrameCount = Math.max(2, Math.round(durationSec * fps));
    const totalFrames = animationFrameCount + Number(prependCoverFrame);
    const report = (phase: AnimationExportProgress['phase'], completedFrames: number, percent: number) => {
        options.onProgress?.({ phase, completedFrames, totalFrames, percent });
    };
    report('preparing', 0, 0);
    const scene = await prepareMiniappAnimationScene(track, design, timing, outputLongEdge, options);
    try {
        const coverConfig = { ...timing, showHeadPulse: false };
        const result = await recordMiniappCanvasFrames(api, {
            width: scene.width,
            height: scene.height,
            fps,
            totalFrames,
            signal: options.signal,
            drawFrame(context, frameIndex) {
                const frame = resolveExportFrameSpec(frameIndex, animationFrameCount, durationSec, fps, prependCoverFrame);
                const frameConfig = frame.isCoverFrame ? coverConfig : timing;
                drawFrameAnimationFrame(context, scene, frame.elapsedSec, frameConfig);
            },
            onFrame(completedFrames) {
                report('encoding', completedFrames, 5 + Math.floor(90 * completedFrames / totalFrames));
            },
            onPackaging() { report('packaging', totalFrames, 97); },
        });
        const asset = await finish(result, scene, timing);
        report('packaging', totalFrames, 100);
        return asset;
    } finally {
        disposeFrameAnimationScene(scene);
    }
}

export function exportMiniappRouteVideo(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: VideoOptions = {},
): Promise<MiniappRouteVideo> {
    return exportAnimationAsset(track, design, config, options, result => result);
}

function drawCompletedPhotoCover(
    canvas: MiniappRouteAnimationCanvas,
    video: MiniappRouteVideo,
    scene: FrameAnimationScene,
    config: FrameAnimationConfig,
): void {
    try {
        const context = getFrameContext(canvas, scene);
        drawFrameAnimationFrame(context, scene, getAnimationTotalDuration(config), { ...config, showHeadPulse: false });
    } catch (error) {
        deleteTemporaryFile(video.tempFilePath);
        throw error;
    }
}

export function exportMiniappAndroidMotionPhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: VideoOptions & { coverCanvas: MiniappRouteAnimationCanvas },
): Promise<MiniappAndroidMotionPhoto> {
    // A Motion Photo already has a completed JPEG cover.
    const motionConfig = { ...config, prependCoverFrame: config.prependCoverFrame ?? false };
    return exportAnimationAsset(track, design, motionConfig, options, async (video, scene, timing) => {
        drawCompletedPhotoCover(options.coverCanvas, video, scene, timing);
        return writeMiniappAndroidMotionPhoto(video, options.coverCanvas, design.title || track.name, timing, options.signal);
    });
}

export function exportMiniappIosLivePhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: VideoOptions & { coverCanvas: MiniappRouteAnimationCanvas },
): Promise<MiniappIosLivePhoto> {
    // The companion MOV starts at the beginning of the route. Its completed image is paired in the ZIP.
    const liveConfig = { ...config, prependCoverFrame: false };
    return exportAnimationAsset(track, design, liveConfig, options, (video, scene, timing) => {
        drawCompletedPhotoCover(options.coverCanvas, video, scene, timing);
        const format = design.posterRatio?.replace(':', 'x') ?? design.size;
        const title = design.title || track.name || 'TraceBloom';
        const baseName = format ? title + '-' + format : title;
        return writeMiniappIosLivePhoto(video, options.coverCanvas, baseName, timing, options.signal);
    });
}

export async function saveMiniappRouteVideo(tempFilePath: string): Promise<void> {
    return saveNativeVideo(tempFilePath);
}
