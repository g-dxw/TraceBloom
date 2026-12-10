import { resolveTrackPhotoRequestUrl } from './track-photos';
import type { FrameTrackPhoto } from './types';

export const MAX_REMOTE_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_PHOTO_DIMENSION = 2400;
export const DEFAULT_TRACK_PHOTO_PAGE_SIZE = 24;

export type TrackPhotoLoadErrorCode = 'cors' | 'network' | 'too_large' | 'invalid_image';

export class TrackPhotoLoadError extends Error {
    constructor(public readonly code: TrackPhotoLoadErrorCode) {
        super(code);
        this.name = 'TrackPhotoLoadError';
    }
}

export interface TrackPhotoSelectionState {
    selectedPhotoId: string | null;
    photoSource: 'none' | 'local' | 'track';
    visibleCount: number;
}

export function createInitialTrackPhotoSelection(pageSize = DEFAULT_TRACK_PHOTO_PAGE_SIZE): TrackPhotoSelectionState {
    return {
        selectedPhotoId: null,
        photoSource: 'none',
        visibleCount: pageSize,
    };
}

export function selectTrackPhotoState(
    state: TrackPhotoSelectionState,
    photoId: string,
): TrackPhotoSelectionState {
    return {
        ...state,
        selectedPhotoId: photoId,
        photoSource: 'track',
    };
}

export function selectLocalPhotoState(state: TrackPhotoSelectionState): TrackPhotoSelectionState {
    return {
        ...state,
        selectedPhotoId: null,
        photoSource: 'local',
    };
}

export function clearPhotoSelectionState(state: TrackPhotoSelectionState): TrackPhotoSelectionState {
    return {
        ...state,
        selectedPhotoId: null,
        photoSource: 'none',
    };
}

/** Reset photo selection when importing a new track; keep user-uploaded local photos intact. */
export function resetPhotoSelectionOnTrackChange(
    state: TrackPhotoSelectionState,
    pageSize = DEFAULT_TRACK_PHOTO_PAGE_SIZE,
): { nextState: TrackPhotoSelectionState; shouldClearPhotoDataUrl: boolean } {
    if (state.photoSource === 'track') {
        return {
            nextState: createInitialTrackPhotoSelection(pageSize),
            shouldClearPhotoDataUrl: true,
        };
    }
    return {
        nextState: {
            ...state,
            selectedPhotoId: null,
            visibleCount: pageSize,
        },
        shouldClearPhotoDataUrl: false,
    };
}

export function getTrackPhotoDisplayLabel(photo: Pick<FrameTrackPhoto, 'title' | 'caption' | 'index'>, fallbackPrefix: string): string {
    if (photo.title?.trim()) return photo.title.trim();
    if (photo.caption?.trim()) return photo.caption.trim();
    return `${fallbackPrefix} #${photo.index}`;
}

export function getTrackPhotoTooltip(photo: Pick<FrameTrackPhoto, 'title' | 'caption' | 'index'>, fallbackPrefix: string): string {
    const label = photo.title?.trim() || `${fallbackPrefix} #${photo.index}`;
    const caption = photo.caption?.trim();
    if (caption && caption !== label) return `${label} · ${caption}`;
    return label;
}

function decodeDataUrlToBlob(dataUrl: string): Blob {
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) throw new TrackPhotoLoadError('invalid_image');
    const mime = match[1].toLowerCase();
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
}

/**
 * Fetch a track photo as a Blob so it can be decoded and rasterized onto an untainted canvas.
 * 2bulu media URLs use our same-origin /tools/route-frame/photo proxy; other domains try direct CORS fetch.
 */
export async function fetchTrackPhotoBlob(
    photo: Pick<FrameTrackPhoto, 'url'>,
    options: { basePath?: string; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<Blob> {
    const { basePath = '', signal, fetcher = fetch } = options;
    signal?.throwIfAborted();

    if (/^data:image\//i.test(photo.url)) {
        const blob = decodeDataUrlToBlob(photo.url);
        if (blob.size > MAX_REMOTE_PHOTO_BYTES) throw new TrackPhotoLoadError('too_large');
        return blob;
    }

    const { url, viaProxy } = resolveTrackPhotoRequestUrl(photo.url, basePath);
    let response: Response;
    try {
        response = await fetcher(url, {
            method: 'GET',
            signal,
            credentials: viaProxy ? 'same-origin' : 'omit',
            mode: viaProxy ? 'same-origin' : 'cors',
        });
    } catch (error) {
        if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
            throw error;
        }
        throw new TrackPhotoLoadError(viaProxy ? 'network' : 'cors');
    }

    if (!response.ok) {
        if (response.status === 413) throw new TrackPhotoLoadError('too_large');
        if (response.status === 400 || response.status === 404 || response.status === 422) {
            throw new TrackPhotoLoadError('invalid_image');
        }
        throw new TrackPhotoLoadError('network');
    }

    const blob = await response.blob();
    signal?.throwIfAborted();
    if (blob.size <= 0) throw new TrackPhotoLoadError('invalid_image');
    if (blob.size > MAX_REMOTE_PHOTO_BYTES) throw new TrackPhotoLoadError('too_large');
    return blob;
}

function loadImageElementFromBlob(blob: Blob, signal?: AbortSignal): Promise<HTMLImageElement> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(blob);
        const img = new Image();
        const cleanup = () => {
            img.onload = null;
            img.onerror = null;
            signal?.removeEventListener('abort', abort);
            URL.revokeObjectURL(objectUrl);
        };
        const abort = () => {
            cleanup();
            reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        img.onload = () => {
            cleanup();
            resolve(img);
        };
        img.onerror = () => {
            cleanup();
            reject(new TrackPhotoLoadError('invalid_image'));
        };
        signal?.addEventListener('abort', abort, { once: true });
        img.src = objectUrl;
    });
}

export interface RasterizedPhotoResult {
    dataUrl: string;
    width: number;
    height: number;
}

/**
 * Decode any supported photo Blob (JPEG/PNG/WebP/GIF) and draw to a bounded offscreen canvas,
 * returning a clean data URL and raster dimensions compatible with poster.ts and untainted export.
 */
export async function rasterizePhotoBlob(blob: Blob, signal?: AbortSignal): Promise<RasterizedPhotoResult> {
    signal?.throwIfAborted();
    const outputMime = blob.type === 'image/png' || blob.type === 'image/webp' ? 'image/png' : 'image/jpeg';

    let bitmap: ImageBitmap | undefined;
    try {
        if (typeof createImageBitmap === 'function') {
            try {
                bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
            } catch {
                bitmap = undefined;
            }
        }
        signal?.throwIfAborted();

        if (bitmap) {
            const ratio = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
            canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
            const context = canvas.getContext('2d');
            if (!context) throw new TrackPhotoLoadError('invalid_image');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            return {
                dataUrl: canvas.toDataURL(outputMime, 0.92),
                width: canvas.width,
                height: canvas.height,
            };
        }

        const image = await loadImageElementFromBlob(blob, signal);
        signal?.throwIfAborted();
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (!width || !height) throw new TrackPhotoLoadError('invalid_image');
        const ratio = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        const context = canvas.getContext('2d');
        if (!context) throw new TrackPhotoLoadError('invalid_image');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return {
            dataUrl: canvas.toDataURL(outputMime, 0.92),
            width: canvas.width,
            height: canvas.height,
        };
    } finally {
        bitmap?.close();
    }
}

export async function rasterizePhotoBlobToDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
    return (await rasterizePhotoBlob(blob, signal)).dataUrl;
}

/** End-to-end helper: fetch a track photo safely and convert it into an export-safe data URL with dimensions. */
export async function loadTrackPhoto(
    photo: Pick<FrameTrackPhoto, 'url'>,
    options: { basePath?: string; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<RasterizedPhotoResult> {
    const blob = await fetchTrackPhotoBlob(photo, options);
    return rasterizePhotoBlob(blob, options.signal);
}

/** End-to-end helper: fetch a track photo safely and convert it into an export-safe data URL. */
export async function loadTrackPhotoAsDataUrl(
    photo: Pick<FrameTrackPhoto, 'url'>,
    options: { basePath?: string; signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<string> {
    return (await loadTrackPhoto(photo, options)).dataUrl;
}
