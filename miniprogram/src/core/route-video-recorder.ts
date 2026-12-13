import { MiniappDOMException } from './primitives';
import { deleteTemporaryFile, getMiniappRuntime, type MiniappCanvas } from './runtime';

interface NativeRecorder {
    on?(event: 'start' | 'stop', callback: (result?: unknown) => void): void;
    off?(event: 'start' | 'stop', callback: (result?: unknown) => void): void;
    start(): PromiseLike<unknown> | void;
    requestFrame(callback: () => void): PromiseLike<unknown> | void;
    stop(): PromiseLike<unknown> | void;
    destroy(): PromiseLike<unknown> | void;
}

interface WebGLCanvas {
    width: number;
    height: number;
    getContext(type: 'webgl'): WebGLRenderingContext | null;
}

interface NativeVideoInfo {
    width: number;
    height: number;
    duration: number;
    type?: string;
}

interface NativeVideoApi {
    createOffscreenCanvas(options: { type: 'webgl'; width: number; height: number }): WebGLCanvas;
    createOffscreenCanvas(options: { type: '2d'; width: number; height: number }): MiniappCanvas;
    createMediaRecorder(canvas: WebGLCanvas, options: {
        width: number;
        height: number;
        duration: number;
        fps: number;
        gop: number;
        videoBitsPerSecond: number;
    }): NativeRecorder;
    getVideoInfo(options: {
        src: string;
        success: (result: NativeVideoInfo) => void;
        fail: (error: unknown) => void;
    }): void;
    saveVideoToPhotosAlbum?(options: {
        filePath: string;
        success: () => void;
        fail: (error: unknown) => void;
    }): void;
}

const NATIVE_TIMEOUT_MS = 15_000;

function requireRuntimeVideoApi(): Partial<NativeVideoApi> {
    return getMiniappRuntime().wx as unknown as Partial<NativeVideoApi>;
}

export function getNativeVideoApi(): NativeVideoApi | undefined {
    try {
        const api = requireRuntimeVideoApi();
        if (typeof api.createOffscreenCanvas === 'function'
            && typeof api.createMediaRecorder === 'function'
            && typeof api.getVideoInfo === 'function') return api as NativeVideoApi;
    } catch {
        // The app may query support before its native runtime is configured.
    }
}

function abortReason(signal?: AbortSignal): unknown {
    return signal?.reason ?? new MiniappDOMException('Aborted', 'AbortError');
}

export function runNativeVideoOperation<T>(
    label: string,
    signal: AbortSignal | undefined,
    run: (resolve: (value: T) => void, reject: (error: unknown) => void, isPending: () => boolean) => void,
    timeoutMs = NATIVE_TIMEOUT_MS,
): Promise<T> {
    return new Promise((resolve, reject) => {
        let pending = true;
        const finish = (complete: () => void) => {
            if (!pending) return;
            pending = false;
            clearTimeout(timeout);
            signal?.removeEventListener('abort', abort);
            complete();
        };
        const fail = (error: unknown) => finish(() => reject(error));
        const abort = () => fail(abortReason(signal));
        const timeout = setTimeout(() => fail(new Error(label)), timeoutMs);
        if (signal?.aborted) {
            abort();
            return;
        }
        signal?.addEventListener('abort', abort, { once: true });
        try {
            run(value => finish(() => resolve(value)), fail, () => pending);
        } catch (error) {
            fail(error);
        }
    });
}

function readStopPath(value: unknown): string | undefined {
    if (!value || typeof value !== 'object' || !('tempFilePath' in value)) return;
    if (typeof value.tempFilePath === 'string' && value.tempFilePath.trim()) return value.tempFilePath;
}

async function startRecorder(recorder: NativeRecorder, signal?: AbortSignal): Promise<void> {
    let onStart: (() => void) | undefined;
    try {
        await runNativeVideoOperation<void>('MINIAPP_VIDEO_START_TIMEOUT', signal, (resolve, reject) => {
            onStart = () => resolve();
            recorder.on?.('start', onStart);
            recorder.start()?.then(onStart, reject);
        });
    } finally {
        if (onStart) recorder.off?.('start', onStart);
    }
}

function captureFrame(recorder: NativeRecorder, draw: () => void, signal?: AbortSignal): Promise<void> {
    return runNativeVideoOperation<void>('MINIAPP_VIDEO_FRAME_TIMEOUT', signal, (resolve, reject, isPending) => {
        let drawn = false;
        let requested = false;
        let captured = false;
        const finish = () => {
            if (requested && drawn && captured) resolve();
        };
        const request = recorder.requestFrame(() => {
            if (!isPending()) return;
            try {
                draw();
                drawn = true;
                finish();
            } catch (error) {
                reject(error);
            }
        });
        requested = true;
        if (request) {
            request.then(() => { captured = true; finish(); }, reject);
        } else {
            captured = true;
            finish();
        }
    });
}

async function stopRecorder(recorder: NativeRecorder, signal?: AbortSignal): Promise<string> {
    let onStop: ((value?: unknown) => void) | undefined;
    try {
        return await runNativeVideoOperation<string>('MINIAPP_VIDEO_STOP_TIMEOUT', signal, (resolve, reject) => {
            onStop = value => {
                const path = readStopPath(value);
                if (path) resolve(path);
            };
            recorder.on?.('stop', onStop);
            recorder.stop()?.then(onStop, reject);
        });
    } finally {
        if (onStop) recorder.off?.('stop', onStop);
    }
}

async function destroyRecorder(recorder: NativeRecorder): Promise<void> {
    try {
        await runNativeVideoOperation<void>('MINIAPP_VIDEO_DESTROY_TIMEOUT', undefined, (resolve, reject) => {
            const destroyed = recorder.destroy();
            if (destroyed) destroyed.then(() => resolve(), reject);
            else resolve();
        }, 1500);
    } catch {
        // Releasing the canvases remains possible after a native destroy failure.
    }
}

const VERTEX_SOURCE = [
    'attribute vec2 position;',
    'varying vec2 uv;',
    'void main() {',
    '    uv = vec2(0.5 + position.x * 0.5, 0.5 - position.y * 0.5);',
    '    gl_Position = vec4(position, 0.0, 1.0);',
    '}',
].join('\n');
const FRAGMENT_SOURCE = [
    'precision mediump float;',
    'uniform sampler2D frame;',
    'varying vec2 uv;',
    'void main() { gl_FragColor = texture2D(frame, uv); }',
].join('\n');

function compileShader(gl: WebGLRenderingContext, kind: number, source: string): WebGLShader {
    const shader = gl.createShader(kind);
    if (!shader) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
    }
    return shader;
}

function createFrameTexture(gl: WebGLRenderingContext, width: number, height: number) {
    let vertex: WebGLShader | undefined;
    let fragment: WebGLShader | undefined;
    const program = gl.createProgram();
    const vertices = gl.createBuffer();
    const texture = gl.createTexture();
    const dispose = () => {
        gl.deleteTexture(texture);
        gl.deleteBuffer(vertices);
        gl.deleteProgram(program);
        if (vertex) gl.deleteShader(vertex);
        if (fragment) gl.deleteShader(fragment);
    };
    try {
        if (!program || !vertices || !texture) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
        vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
        fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
        gl.useProgram(program);

        gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, 'position');
        if (position < 0) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.uniform1i(gl.getUniformLocation(program, 'frame'), 0);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.viewport(0, 0, width, height);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
    } catch (error) {
        dispose();
        throw error;
    }
    return {
        upload(data: Uint8ClampedArray) {
            const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.flush();
            if (gl.getError() !== gl.NO_ERROR) throw new Error('MINIAPP_VIDEO_FRAME_FAILED');
        },
        dispose,
    };
}

export async function recordMiniappCanvasFrames(api: NativeVideoApi, options: {
    width: number;
    height: number;
    fps: number;
    totalFrames: number;
    signal?: AbortSignal;
    drawFrame(context: CanvasRenderingContext2D, frameIndex: number): void;
    onFrame(completedFrames: number): void;
    onPackaging(): void;
}): Promise<{ tempFilePath: string; width: number; height: number; durationSec: number }> {
    const { signal, width, height, fps, totalFrames } = options;
    signal?.throwIfAborted();
    let rasterCanvas: MiniappCanvas | undefined;
    let recorderCanvas: WebGLCanvas | undefined;
    let frameTexture: ReturnType<typeof createFrameTexture> | undefined;
    let recorder: NativeRecorder | undefined;
    try {
        rasterCanvas = api.createOffscreenCanvas({ type: '2d', width, height });
        const context = rasterCanvas.getContext('2d');
        if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
        recorderCanvas = api.createOffscreenCanvas({ type: 'webgl', width, height });
        const gl = recorderCanvas.getContext('webgl');
        if (!gl) throw new Error('MINIAPP_VIDEO_WEBGL_UNAVAILABLE');
        frameTexture = createFrameTexture(gl, width, height);
        const texture = frameTexture;

        recorder = api.createMediaRecorder(recorderCanvas, {
            width,
            height,
            // Allow slow devices time to submit every frame before the safety stop.
            duration: Math.min(7200, Math.max(30, Math.ceil(totalFrames / fps) + 15)),
            fps,
            gop: fps,
            videoBitsPerSecond: 3000,
        });
        await startRecorder(recorder, signal);
        for (let frame = 0; frame < totalFrames; frame += 1) {
            await captureFrame(recorder, () => {
                options.drawFrame(context, frame);
                texture.upload(context.getImageData(0, 0, width, height).data);
            }, signal);
            options.onFrame(frame + 1);
        }
        options.onPackaging();
        const tempFilePath = await stopRecorder(recorder, signal);
        try {
            const info = await runNativeVideoOperation<NativeVideoInfo>('MINIAPP_VIDEO_VALIDATE_TIMEOUT', signal, (success, fail) => {
                api.getVideoInfo({ src: tempFilePath, success, fail });
            });
            if (info.width !== width || info.height !== height || !Number.isFinite(info.duration) || info.duration <= 0
                || (info.type && !/^(?:video\/)?mp4$/i.test(info.type))) {
                throw new Error('MINIAPP_VIDEO_INVALID_FILE');
            }
            return { tempFilePath, width, height, durationSec: info.duration };
        } catch (error) {
            deleteTemporaryFile(tempFilePath);
            throw error;
        }
    } finally {
        if (recorder) await destroyRecorder(recorder);
        frameTexture?.dispose();
        if (rasterCanvas) {
            rasterCanvas.width = 0;
            rasterCanvas.height = 0;
        }
        if (recorderCanvas) {
            recorderCanvas.width = 0;
            recorderCanvas.height = 0;
        }
    }
}

export async function saveNativeVideo(tempFilePath: string): Promise<void> {
    const api = requireRuntimeVideoApi();
    const save = api.saveVideoToPhotosAlbum;
    if (typeof save !== 'function') throw new Error('MINIAPP_VIDEO_ALBUM_UNSUPPORTED');
    await runNativeVideoOperation<void>('MINIAPP_VIDEO_SAVE_TIMEOUT', undefined, (success, fail) => {
        save.call(api, { filePath: tempFilePath, success: () => success(), fail });
    }, 60_000);
}
