import { zlibSync } from 'fflate';
import { getTrackPhotoDisplayLabel, MAX_REMOTE_PHOTO_BYTES } from '../../../src/lib/route-frame/photo-loader';
import {
    detectImageMimeFromBytes, MAX_TRACK_PHOTOS, parseTrackPhotoHttpUrl,
    resolveTrackPhotoRequestUrl, uint8ArrayToBase64,
} from '../../../src/lib/route-frame/track-photos';
import type { FrameTrack, FrameTrackPhoto } from '../../../src/lib/route-frame/types';
import { MiniappAbortController } from './primitives';
import { deleteTemporaryFile, getMiniappRuntime, miniappFetch, type MiniappCanvas, type MiniappNativeImage } from './runtime';

const PHOTO_TIMEOUT_MS = 25_000;
const MAX_RENDER_BYTES = 8 * 1024 * 1024;
const MAX_POSTER_EDGE = 2000;
const THUMBNAIL_EDGE = 360;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
type PhotoMime = NonNullable<ReturnType<typeof detectImageMimeFromBytes>>;
type PhotoCanvas = MiniappCanvas & { toDataURL?(mime: string, quality: number): string };
type PhotoInput = { url: string } | { mime: PhotoMime; base64: string };
type PhotoSource = { mime: PhotoMime; data: ArrayBuffer | string };
let fileSequence = 0;

type GalleryPhoto = { id: string; label: string; searchText: string };

export interface MiniappTrackPhotoGallery {
    readonly photos: ReadonlyArray<GalleryPhoto>;
    loadThumbnail(id: string, signal?: AbortSignal): Promise<string>;
    loadPhoto(id: string, signal?: AbortSignal): Promise<{ dataUrl: string; width: number; height: number }>;
    dispose(): void;
}

function base64ByteLength(base64: string): number {
    return base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
}

function photoInput(photo: FrameTrackPhoto, apiBase: string): PhotoInput | null {
    if (photo.source === 'kmz-embedded') {
        const match = DATA_URL.exec(photo.url);
        if (!match || match[2].length % 4 !== 0 || base64ByteLength(match[2]) > MAX_REMOTE_PHOTO_BYTES) return null;
        return { mime: match[1] as PhotoMime, base64: match[2] };
    }
    const parsed = parseTrackPhotoHttpUrl(photo.url);
    if (!parsed || parsed.port) return null;
    const request = resolveTrackPhotoRequestUrl(parsed.normalized, apiBase);
    return request.viaProxy ? { url: request.url } : null;
}

async function loadPhotoSource(input: PhotoInput, signal: AbortSignal): Promise<PhotoSource> {
    if ('base64' in input) return { mime: input.mime, data: input.base64 };

    let response: Response;
    try {
        response = await miniappFetch(input.url, {
            signal, headers: { accept: 'image/jpeg,image/png,image/webp,image/gif' },
        });
    } catch (error) {
        signal.throwIfAborted();
        throw new Error(String(error).includes('TIMEOUT') ? 'MINIAPP_PHOTO_TIMEOUT' : 'MINIAPP_PHOTO_NETWORK');
    }
    signal.throwIfAborted();
    if (response.status === 413) throw new Error('MINIAPP_PHOTO_LIMIT');
    if (response.status === 504) throw new Error('MINIAPP_PHOTO_TIMEOUT');
    if ([400, 403, 404, 422].includes(response.status)) throw new Error('MINIAPP_PHOTO_FORMAT');
    if (!response.ok) throw new Error('MINIAPP_PHOTO_NETWORK');
    if (Number(response.headers.get('content-length')) > MAX_REMOTE_PHOTO_BYTES) throw new Error('MINIAPP_PHOTO_LIMIT');
    const data = await response.arrayBuffer();
    signal.throwIfAborted();
    if (data.byteLength > MAX_REMOTE_PHOTO_BYTES) throw new Error('MINIAPP_PHOTO_LIMIT');
    const mime = detectImageMimeFromBytes(new Uint8Array(data));
    if (!mime) throw new Error('MINIAPP_PHOTO_FORMAT');
    return { mime, data };
}

function loadNativeImage(canvas: MiniappCanvas, path: string, signal: AbortSignal): Promise<MiniappNativeImage> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const image = canvas.createImage();
        const clear = () => {
            image.onload = null;
            image.onerror = null;
            signal.removeEventListener('abort', abort);
        };
        const abort = () => {
            clear();
            reject(signal.reason);
            try { image.src = ''; } catch { /* A native decode can already have ended. */ }
        };
        const fail = () => {
            clear();
            reject(new Error('MINIAPP_PHOTO_FORMAT'));
        };
        image.onload = () => { clear(); resolve(image); };
        image.onerror = fail;
        signal.addEventListener('abort', abort, { once: true });
        try { image.src = path; } catch { fail(); }
    });
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, code) => {
    for (let bit = 0; bit < 8; bit++) code = (code >>> 1) ^ (code & 1 ? 0xedb88320 : 0);
    return code;
});

function pngChunk(type: string, data: Uint8Array): Uint8Array {
    const chunk = new Uint8Array(data.byteLength + 12);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.byteLength);
    for (let i = 0; i < 4; i++) chunk[i + 4] = type.charCodeAt(i);
    chunk.set(data, 8);
    let crc = 0xffffffff;
    for (let i = 4; i < chunk.length - 4; i++) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ chunk[i]) & 0xff];
    view.setUint32(chunk.length - 4, crc ^ 0xffffffff);
    return chunk;
}

/** The native OffscreenCanvas contract exposes pixel reads, while toDataURL varies by host. */
function encodeCanvasPng(context: CanvasRenderingContext2D, width: number, height: number): Uint8Array {
    const pixelData = context.getImageData(0, 0, width, height).data;
    const rowBytes = width * 4;
    const rows = new Uint8Array((rowBytes + 1) * height);
    for (let y = 0; y < height; y++) {
        const outputOffset = y * (rowBytes + 1);
        const inputOffset = y * rowBytes;
        // Sub filter improves compression of contiguous pixels and preserves alpha.
        rows[outputOffset] = 1;
        for (let x = 0; x < rowBytes; x++) {
            rows[outputOffset + 1 + x] = pixelData[inputOffset + x] - (x < 4 ? 0 : pixelData[inputOffset + x - 4]);
        }
    }
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header.set([8, 6], 8);
    const parts = [PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', zlibSync(rows, { level: 3 })), pngChunk('IEND', new Uint8Array())];
    const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) { png.set(part, offset); offset += part.length; }
    return png;
}

function rasterizePhoto(canvas: PhotoCanvas, image: MiniappNativeImage, mime: PhotoMime, edge: number) {
    if (!Number.isSafeInteger(image.width) || image.width < 1 || !Number.isSafeInteger(image.height) || image.height < 1) {
        throw new Error('MINIAPP_PHOTO_FORMAT');
    }
    const ratio = Math.min(1, edge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * ratio));
    const height = Math.max(1, Math.round(image.height * ratio));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('MINIAPP_PHOTO_FORMAT');
    context.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);

    try {
        const encoded = canvas.toDataURL?.(mime === 'image/jpeg' ? mime : 'image/png', 0.9);
        const match = encoded && DATA_URL.exec(encoded);
        if (match && match[1] !== 'image/gif' && match[2].length % 4 === 0
            && base64ByteLength(match[2]) <= MAX_RENDER_BYTES) {
            return { mime: match[1] as PhotoMime, data: match[2], width, height };
        }
    } catch { /* Use the native pixel buffer on hosts without a working data URL encoder. */ }

    const png = encodeCanvasPng(context, width, height);
    if (png.byteLength > MAX_RENDER_BYTES) throw new Error('MINIAPP_PHOTO_LIMIT');
    return { mime: 'image/png' as const, data: png.buffer as ArrayBuffer, width, height };
}

function nextPhotoPath(userPath: string, mime: PhotoMime): string {
    const extension = mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length);
    return userPath + '/tracebloom-photo-' + Date.now() + '-' + ++fileSequence + '.' + extension;
}

/** Keep source URLs inside the gallery and invalidate every request when its track is replaced. */
export function createMiniappTrackPhotoGallery(
    track: Pick<FrameTrack, 'photos'>,
    fallbackLabel = '轨迹照片',
): MiniappTrackPhotoGallery {
    const { wx, apiBase } = getMiniappRuntime();
    const inputs = new Map<string, PhotoInput>();
    const thumbnails = new Map<string, string>();
    const photos: GalleryPhoto[] = [];
    const lifetime = new MiniappAbortController();
    for (const photo of (track.photos ?? []).slice(0, MAX_TRACK_PHOTOS)) {
        const input = photoInput(photo, apiBase);
        if (!input || inputs.has(photo.id)) continue;
        inputs.set(photo.id, input);
        const label = getTrackPhotoDisplayLabel(photo, fallbackLabel);
        const searchText = `${label} ${photo.caption ?? ''} #${photo.index}`.toLowerCase();
        photos.push({ id: photo.id, label, searchText });
    }

    function write(path: string, data: PhotoSource['data']) {
        wx.getFileSystemManager().writeFileSync(path, data, typeof data === 'string' ? 'base64' : undefined);
    }

    async function load(id: string, thumbnail: boolean, caller?: AbortSignal) {
        caller?.throwIfAborted();
        lifetime.signal.throwIfAborted();
        const input = inputs.get(id);
        if (!input) throw new Error('MINIAPP_PHOTO_FORMAT');
        const operation = new MiniappAbortController();
        const { signal } = operation;
        const abortCaller = () => operation.abort(caller?.reason);
        const abortLifetime = () => operation.abort(lifetime.signal.reason);
        caller?.addEventListener('abort', abortCaller, { once: true });
        lifetime.signal.addEventListener('abort', abortLifetime, { once: true });
        const timeout = setTimeout(() => operation.abort(new Error('MINIAPP_PHOTO_TIMEOUT')), PHOTO_TIMEOUT_MS);
        let sourcePath: string | undefined;
        try {
            const source = await loadPhotoSource(input, signal);
            signal.throwIfAborted();
            sourcePath = nextPhotoPath(wx.env.USER_DATA_PATH, source.mime);
            write(sourcePath, source.data);
            const canvas = wx.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
            const image = await loadNativeImage(canvas, sourcePath, signal);
            signal.throwIfAborted();
            const edge = thumbnail ? THUMBNAIL_EDGE : MAX_POSTER_EDGE;
            const sourceBytes = typeof source.data === 'string' ? base64ByteLength(source.data) : source.data.byteLength;
            if (!thumbnail && source.mime !== 'image/gif' && sourceBytes <= MAX_RENDER_BYTES
                && image.width > 0 && image.height > 0 && Math.max(image.width, image.height) <= edge) {
                return { ...source, width: image.width, height: image.height };
            }
            return rasterizePhoto(canvas, image, source.mime, edge);
        } finally {
            clearTimeout(timeout);
            caller?.removeEventListener('abort', abortCaller);
            lifetime.signal.removeEventListener('abort', abortLifetime);
            if (sourcePath) deleteTemporaryFile(sourcePath);
        }
    }

    return {
        photos,
        async loadThumbnail(id, signal) {
            signal?.throwIfAborted();
            lifetime.signal.throwIfAborted();
            const cached = thumbnails.get(id);
            if (cached) return cached;
            const photo = await load(id, true, signal);
            signal?.throwIfAborted();
            lifetime.signal.throwIfAborted();
            const concurrentlyLoaded = thumbnails.get(id);
            if (concurrentlyLoaded) return concurrentlyLoaded;
            const path = nextPhotoPath(wx.env.USER_DATA_PATH, photo.mime);
            try { write(path, photo.data); } catch (error) { deleteTemporaryFile(path); throw error; }
            thumbnails.set(id, path);
            return path;
        },
        async loadPhoto(id, signal) {
            const { mime, data, width, height } = await load(id, false, signal);
            signal?.throwIfAborted();
            lifetime.signal.throwIfAborted();
            const base64 = typeof data === 'string' ? data : uint8ArrayToBase64(new Uint8Array(data));
            return { dataUrl: 'data:' + mime + ';base64,' + base64, width, height };
        },
        dispose() {
            lifetime.abort();
            for (const path of thumbnails.values()) deleteTemporaryFile(path);
            thumbnails.clear();
            inputs.clear();
        },
    };
}
