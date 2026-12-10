import { DOMParser } from '@xmldom/xmldom';
import type JSZip from 'jszip';
import { parseFrameTrack } from './track';
import {
    detectImageMimeFromBytes,
    extractKmlTrackPhotos,
    MAX_TRACK_PHOTOS,
    uint8ArrayToBase64,
    type EmbeddedKmzImageRef,
} from './track-photos';
import type { FrameTrack, FrameTrackPhoto } from './types';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_KMZ_EMBEDDED_IMAGES = 30;
const MAX_KMZ_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_KMZ_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;

// JSZip exposes this streaming API at runtime but omits it from JSZipObject's
// bundled type. Bound decompression before assembling the XML string.
type StreamedZipEntry = JSZip.JSZipObject & {
    internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

function readBoundedBytes(entry: JSZip.JSZipObject, maxBytes: number, signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const stream = (entry as StreamedZipEntry).internalStream('uint8array');
        const chunks: Uint8Array[] = [];
        let size = 0;
        let finished = false;
        const cleanup = () => signal?.removeEventListener('abort', abort);
        const fail = (error: unknown) => {
            if (finished) return;
            finished = true;
            stream.pause();
            cleanup();
            reject(error);
        };
        const abort = () => fail(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        stream.on('data', (chunk) => {
            if (finished) { stream.pause(); return; }
            size += chunk.byteLength;
            if (size > maxBytes) {
                fail(new Error('FRAME_FILE_LIMIT'));
                return;
            }
            chunks.push(chunk);
        });
        stream.on('error', () => fail(new Error('FRAME_INVALID_ARCHIVE')));
        stream.on('end', () => {
            if (finished) return;
            finished = true;
            cleanup();
            const merged = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) {
                merged.set(chunk, offset);
                offset += chunk.byteLength;
            }
            resolve(merged);
        });
        stream.resume();
    });
}

function readKmlEntry(entry: JSZip.JSZipObject, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const stream = (entry as StreamedZipEntry).internalStream('uint8array');
        const decoder = new TextDecoder();
        const chunks: string[] = [];
        let size = 0;
        let finished = false;
        const cleanup = () => signal?.removeEventListener('abort', abort);
        const fail = (error: unknown) => {
            if (finished) return;
            finished = true;
            stream.pause();
            cleanup();
            reject(error);
        };
        const abort = () => fail(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        stream.on('data', (chunk) => {
            if (finished) { stream.pause(); return; }
            size += chunk.byteLength;
            if (size > MAX_FILE_BYTES) {
                fail(new Error('FRAME_FILE_LIMIT'));
                return;
            }
            chunks.push(decoder.decode(chunk, { stream: true }));
        });
        stream.on('error', () => fail(new Error('FRAME_INVALID_ARCHIVE')));
        stream.on('end', () => {
            if (finished) return;
            finished = true;
            cleanup();
            chunks.push(decoder.decode());
            resolve(chunks.join(''));
        });
        stream.resume();
    });
}

function findKmzEntry(archive: JSZip, kmlDir: string, refPath: string): JSZip.JSZipObject | undefined {
    const candidates = kmlDir ? [`${kmlDir}/${refPath}`, refPath] : [refPath];
    for (const candidate of candidates) {
        const direct = archive.files[candidate];
        if (direct && !direct.dir) return direct;
    }
    const lowered = new Set(candidates.map((item) => item.toLowerCase()));
    return Object.values(archive.files).find((entry) => !entry.dir && lowered.has(entry.name.toLowerCase()));
}

async function hydrateKmzEmbeddedPhotos(
    archive: JSZip,
    kmlEntryName: string,
    source: string,
    existingPhotos: readonly FrameTrackPhoto[] | undefined,
    signal?: AbortSignal,
): Promise<FrameTrackPhoto[] | undefined> {
    let refs: EmbeddedKmzImageRef[] = [];
    try {
        const doc = new DOMParser({ onError: () => { throw new Error('Invalid XML'); } })
            .parseFromString(source.replace(/^\uFEFF/, ''), 'application/xml');
        if (doc.documentElement?.localName === 'kml') {
            refs = extractKmlTrackPhotos(doc.documentElement).embeddedRefs;
        }
    } catch {
        return existingPhotos ? [...existingPhotos] : undefined;
    }
    if (!refs.length) return existingPhotos ? [...existingPhotos] : undefined;

    const kmlDir = kmlEntryName.includes('/') ? kmlEntryName.slice(0, kmlEntryName.lastIndexOf('/')) : '';
    const merged: FrameTrackPhoto[] = existingPhotos ? [...existingPhotos] : [];
    let totalBytes = 0;
    let embeddedCount = 0;

    for (const ref of refs) {
        signal?.throwIfAborted();
        if (embeddedCount >= MAX_KMZ_EMBEDDED_IMAGES || merged.length >= MAX_TRACK_PHOTOS) break;
        const imageEntry = findKmzEntry(archive, kmlDir, ref.path);
        if (!imageEntry) continue;
        const remainingBudget = Math.min(MAX_KMZ_SINGLE_IMAGE_BYTES, MAX_KMZ_TOTAL_IMAGE_BYTES - totalBytes);
        if (remainingBudget < 12) break;
        try {
            const bytes = await readBoundedBytes(imageEntry, remainingBudget, signal);
            const mime = detectImageMimeFromBytes(bytes);
            if (!mime) continue;
            totalBytes += bytes.byteLength;
            embeddedCount += 1;
            const index = merged.length + 1;
            merged.push({
                id: `track-photo-${index}`,
                url: `data:${mime};base64,${uint8ArrayToBase64(bytes)}`,
                index,
                source: 'kmz-embedded',
                ...(ref.title ? { title: ref.title } : {}),
                ...(ref.caption && ref.caption !== ref.title ? { caption: ref.caption } : {}),
                ...(ref.time != null ? { time: ref.time } : {}),
                ...(ref.lat !== undefined ? { lat: ref.lat } : {}),
                ...(ref.lon !== undefined ? { lon: ref.lon } : {}),
                ...(ref.elevation != null ? { elevation: ref.elevation } : {}),
            });
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') throw error;
            // Skip oversized or corrupt embedded photos without failing the track import.
        }
    }

    return merged.length ? merged : undefined;
}

/** Read local tracks; NetworkLinks are never fetched and only referenced KMZ images are hydrated. */
export async function readFrameTrackFile(file: File, signal?: AbortSignal): Promise<FrameTrack> {
    signal?.throwIfAborted();
    if (!/\.(?:gpx|tcx|kml|kmz)$/i.test(file.name)) throw new Error('FRAME_UNSUPPORTED_FORMAT');
    if (file.size > MAX_FILE_BYTES) throw new Error('FRAME_FILE_LIMIT');
    if (!/\.kmz$/i.test(file.name)) {
        const source = await file.text();
        signal?.throwIfAborted();
        return parseFrameTrack(source, file.name);
    }

    const data = await file.arrayBuffer();
    signal?.throwIfAborted();
    // Keep ZIP code out of the normal GPX/TCX/KML import path.
    const { default: Zip } = await import('jszip');
    signal?.throwIfAborted();
    let archive: JSZip;
    try {
        archive = await Zip.loadAsync(data);
    } catch {
        throw new Error('FRAME_INVALID_ARCHIVE');
    }
    signal?.throwIfAborted();
    const entries = Object.values(archive.files).filter((entry) => !entry.dir && /\.kml$/i.test(entry.name));
    // Match VoyageTrack's doc.kml preference, with a deterministic fallback for
    // exporters that use another filename or put their KML in a folder.
    entries.sort((a, b) => a.name.split('/').length - b.name.split('/').length
        || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const entry = entries.find((item) => item.name.toLowerCase() === 'doc.kml') ?? entries[0];
    if (!entry) throw new Error('FRAME_KML_NOT_FOUND');
    const source = await readKmlEntry(entry, signal);
    signal?.throwIfAborted();
    const parsed = parseFrameTrack(source, file.name);
    const photos = await hydrateKmzEmbeddedPhotos(archive, entry.name, source, parsed.photos, signal);
    return photos ? { ...parsed, photos } : parsed;
}
