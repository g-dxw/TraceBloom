import { bytesOf, MiniappBlob, MiniappDOMException, MiniappHeaders, MiniappResponse } from './primitives';
import { uint8ArrayToBase64 } from '../../../src/lib/route-frame/track-photos';
import { FRAME_DISPLAY_FONT_FAMILY, FRAME_DISPLAY_FONT_FILE } from '../../../src/lib/route-frame/display-font';

export interface MiniappFileSystem {
    readCompressedFile?(options: {
        filePath: string; compressionAlgorithm: 'br';
        success: (result: { data: ArrayBuffer }) => void; fail: (error: unknown) => void;
    }): void;
    readFile(options: { filePath: string; encoding?: 'base64'; success: (result: { data: string | ArrayBuffer }) => void; fail: (error: unknown) => void }): void;
    writeFileSync(filePath: string, data: string | ArrayBuffer, encoding?: 'base64'): void;
    unlink?(options: { filePath: string; success?: () => void; fail?: () => void }): void;
    unlinkSync?(filePath: string): void;
}
export interface MiniappNativeImage {
    src: string;
    width: number;
    height: number;
    onload: ((...args: unknown[]) => void) | null;
    onerror: ((...args: unknown[]) => void) | null;
}
export interface MiniappCanvas {
    width: number;
    height: number;
    getContext(type: '2d', options?: unknown): CanvasRenderingContext2D | null;
    createImage(): MiniappNativeImage;
}
export interface MiniappWxApi {
    env: { USER_DATA_PATH: string };
    getFileSystemManager(): MiniappFileSystem;
    createOffscreenCanvas(options: { type: '2d'; width: number; height: number }): MiniappCanvas;
    loadFontFace?(options: {
        family: string; source: string; global: boolean; scopes: string[];
        desc: { weight: string; style: string };
        success: () => void; fail: () => void;
    }): void;
    request(options: {
        url: string; method: 'GET' | 'HEAD'; responseType: 'arraybuffer'; dataType: string;
        timeout: number; header: Record<string, string>;
        success: (result: { statusCode: number; data: unknown; header?: Record<string, unknown>; errMsg?: string }) => void;
        fail: (error: { errMsg?: string }) => void;
    }): { abort(): void };
}

let runtime: { wx: MiniappWxApi; apiBase: string; imageCanvas?: MiniappCanvas; fontPromise?: Promise<void> } | undefined;
let temporarySequence = 0;
const blobFiles = new Set<string>();
const patchedContexts = new WeakSet<object>();

/** Scoped to the mini-program bundle; never installs browser shims on globalThis. */
export function configureMiniappRuntime(wxApi: MiniappWxApi, options: { apiBase: string }): void {
    const apiBase = options.apiBase.replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(apiBase)) throw new Error('MINIAPP_INVALID_API_BASE');
    runtime = { wx: wxApi, apiBase };
}
export function getMiniappRuntime() {
    if (!runtime) throw new Error('MINIAPP_RUNTIME_NOT_CONFIGURED');
    return runtime;
}

/** A bundled font keeps exported numerals identical to H5 without a network dependency. */
export async function loadMiniappDisplayFont(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const state = getMiniappRuntime();
    const loadFontFace = state.wx.loadFontFace;
    if (!loadFontFace) return;
    state.fontPromise ??= new Promise<void>(resolve => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            resolve();
        };
        // Unsupported native font implementations must never hold the preview open.
        const timeout = setTimeout(finish, 1500);
        try {
            const fs = state.wx.getFileSystemManager();
            if (!fs.readCompressedFile) { finish(); return; }
            fs.readCompressedFile({
                filePath: `assets/fonts/${FRAME_DISPLAY_FONT_FILE}.br`, compressionAlgorithm: 'br',
                success: ({ data }) => {
                    if (settled) return;
                    if (!data?.byteLength) { finish(); return; }
                    try {
                        const base64 = uint8ArrayToBase64(new Uint8Array(data));
                        loadFontFace.call(state.wx, {
                            family: FRAME_DISPLAY_FONT_FAMILY, source: `url("data:font/ttf;base64,${base64}")`,
                            scopes: ['native', 'webview'], global: true,
                            desc: { weight: '100 900', style: 'normal' }, success: finish, fail: finish,
                        });
                    } catch { finish(); }
                },
                fail: finish,
            });
        } catch { finish(); }
    });
    if (!signal) { await state.fontPromise; return; }
    await new Promise<void>((resolve, reject) => {
        const abort = () => {
            signal.removeEventListener('abort', abort);
            reject(signal.reason ?? new MiniappDOMException('Aborted', 'AbortError'));
        };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) { abort(); return; }
        state.fontPromise!.then(() => {
            signal.removeEventListener('abort', abort);
            if (signal.aborted) abort(); else resolve();
        });
    });
}

/** Track bytes never pass through request: only fixed map resources are networked. */
export function resolveMiniappRequestUrl(input: string): string | 'openfreemap-metadata' {
    const { apiBase } = getMiniappRuntime();
    if (input === 'https://tiles.openfreemap.org/planet') return 'openfreemap-metadata';
    const vector = input.match(/^https:\/\/tiles\.openfreemap\.org\/miniapp\/(\d{1,2})\/(\d+)\/(\d+)\.pbf$/);
    if (vector) return `${apiBase}/tools/route-frame/vector/${vector[1]}/${vector[2]}/${vector[3]}`;
    const relative = input.startsWith(`${apiBase}/`) ? input.slice(apiBase.length) : input;
    const path = relative.split('?')[0];
    if (!/^\/(?:tools\/route-frame|route-frame)\//.test(path) || /[\\#\s]/.test(relative)
        || /(?:^|\/)\.{1,2}(?:\/|$)/.test(path) || /%(?:2e|2f|5c)/i.test(path)) {
        throw new TypeError('MINIAPP_REMOTE_REQUEST_BLOCKED');
    }
    return `${apiBase}${relative}`;
}

export const miniappFetch: typeof globalThis.fetch = async (input, init = {}) => {
    const inputUrl = typeof input === 'string' ? input : 'url' in input ? input.url : String(input);
    const url = resolveMiniappRequestUrl(inputUrl);
    const signal = init.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : undefined);
    if (signal?.aborted) throw signal.reason ?? new MiniappDOMException('Aborted', 'AbortError');
    const method = String(init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' || init.body != null) throw new TypeError('MINIAPP_REMOTE_REQUEST_BLOCKED');
    if (url === 'openfreemap-metadata') {
        return new MiniappResponse(JSON.stringify({ tiles: ['https://tiles.openfreemap.org/miniapp/{z}/{x}/{y}.pbf'] }), {
            headers: { 'content-type': 'application/json' },
        }) as unknown as Response;
    }
    const { wx } = getMiniappRuntime();
    return new Promise<Response>((resolve, reject) => {
        let task: { abort(): void } | undefined;
        let settled = false;
        const finish = (error?: unknown, response?: MiniappResponse) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', abort);
            if (error) reject(error); else resolve(response as unknown as Response);
        };
        const abort = () => {
            finish(signal?.reason ?? new MiniappDOMException('Aborted', 'AbortError'));
            task?.abort();
        };
        signal?.addEventListener('abort', abort, { once: true });
        const headers: Record<string, string> = {};
        new MiniappHeaders(init.headers).forEach((value, name) => { headers[name] = value; });
        if (init.cache === 'reload' || init.cache === 'no-store') headers['cache-control'] = 'no-cache';
        try {
            task = wx.request({
                url, method, responseType: 'arraybuffer', dataType: 'other', timeout: 25_000, header: headers,
                success: result => finish(undefined, new MiniappResponse(result.data, { status: result.statusCode, headers: result.header })),
                fail: error => finish(new TypeError(error.errMsg?.includes('timeout') ? 'MINIAPP_REQUEST_TIMEOUT' : 'MINIAPP_REQUEST_FAILED')),
            });
            if (settled && signal?.aborted) task.abort();
        } catch (error) { finish(error); }
    });
};

export function readMiniappFileBytes(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    signal?.throwIfAborted();
    const { wx } = getMiniappRuntime();
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error?: unknown, data?: ArrayBuffer) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener('abort', abort);
            if (error) reject(error); else resolve(data!);
        };
        const abort = () => finish(signal?.reason ?? new MiniappDOMException('Aborted', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        try {
            wx.getFileSystemManager().readFile({ filePath: path,
                success: result => {
                    const bytes = bytesOf(result.data);
                    finish(bytes.byteLength > 20 * 1024 * 1024 ? new Error('FRAME_FILE_LIMIT') : undefined, bytes.buffer as ArrayBuffer);
                },
                fail: () => finish(new Error('MINIAPP_FILE_READ_FAILED')),
            });
        } catch (error) { finish(error); }
    });
}

export function deleteTemporaryFile(path: string) {
    try {
        const fs = getMiniappRuntime().wx.getFileSystemManager();
        if (fs.unlink) fs.unlink({ filePath: path, fail: () => {} });
        else fs.unlinkSync?.(path);
    } catch { /* Native temporary files may already have been released. */ }
}
function writeTemporaryFile(data: string | ArrayBuffer, extension: string, encoding?: 'base64'): string {
    const { wx } = getMiniappRuntime();
    const path = `${wx.env.USER_DATA_PATH}/tracebloom-${Date.now()}-${++temporarySequence}.${extension}`;
    wx.getFileSystemManager().writeFileSync(path, data, encoding);
    return path;
}

/** Native drawImage receives the actual native Image, while shared code sees DOM dimensions. */
export class MiniappImage {
    readonly nativeImage: MiniappNativeImage;
    onload: ((...args: unknown[]) => void) | null = null;
    onerror: ((...args: unknown[]) => void) | null = null;
    private source = '';
    private temporaryPath?: string;
    private generation = 0;
    constructor() {
        const state = getMiniappRuntime();
        state.imageCanvas ??= state.wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
        this.nativeImage = state.imageCanvas.createImage();
    }
    get width() { return this.nativeImage.width; }
    get height() { return this.nativeImage.height; }
    get naturalWidth() { return this.width; }
    get naturalHeight() { return this.height; }
    get src() { return this.source; }
    set src(value: string) {
        this.source = value;
        const generation = ++this.generation;
        if (this.temporaryPath) { deleteTemporaryFile(this.temporaryPath); this.temporaryPath = undefined; }
        if (!value) { this.nativeImage.src = ''; return; }
        const release = () => {
            if (generation !== this.generation) return;
            if (this.temporaryPath) { deleteTemporaryFile(this.temporaryPath); this.temporaryPath = undefined; }
        };
        this.nativeImage.onload = (...args) => { if (generation === this.generation) { release(); this.onload?.(...args); } };
        this.nativeImage.onerror = (...args) => { if (generation === this.generation) { release(); this.onerror?.(...args); } };
        try {
            const match = value.match(/^data:image\/(png|jpeg|webp);base64,([a-z0-9+/=\r\n]+)$/i);
            let path = value;
            if (match) {
                if (match[2].length > 16 * 1024 * 1024) throw new Error('MINIAPP_PHOTO_LIMIT');
                path = this.temporaryPath = writeTemporaryFile(match[2], match[1] === 'jpeg' ? 'jpg' : match[1], 'base64');
            } else if (!blobFiles.has(value)) throw new Error('MINIAPP_IMAGE_SOURCE_BLOCKED');
            this.nativeImage.src = path;
        } catch (error) { release(); this.onerror?.(error); }
    }
}

export function createMiniappCanvas(): HTMLCanvasElement {
    const canvas = getMiniappRuntime().wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    if (!patchedContexts.has(context)) {
        const drawImage = context.drawImage;
        context.drawImage = function (...args: unknown[]) {
            if (args[0] instanceof MiniappImage) args[0] = args[0].nativeImage;
            return Reflect.apply(drawImage, context, args);
        } as CanvasRenderingContext2D['drawImage'];
        patchedContexts.add(context);
    }
    return canvas as unknown as HTMLCanvasElement;
}

export const miniappDocument = {
    createElement(tag: string): HTMLCanvasElement {
        if (tag !== 'canvas') throw new Error('MINIAPP_UNSUPPORTED_ELEMENT');
        return createMiniappCanvas();
    },
};
export const miniappURL = {
    createObjectURL(blob: MiniappBlob): string {
        const extension = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
        const path = writeTemporaryFile(blob.bytes.slice().buffer as ArrayBuffer, extension);
        blobFiles.add(path);
        return path;
    },
    revokeObjectURL(path: string) { if (blobFiles.delete(path)) deleteTemporaryFile(path); },
};
