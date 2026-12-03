import type JSZip from 'jszip';
import { parseFrameTrack } from './track';
import type { FrameTrack } from './types';

const MAX_FILE_BYTES = 20 * 1024 * 1024;

// JSZip exposes this streaming API at runtime but omits it from JSZipObject's
// bundled type. Bound decompression before assembling the XML string.
type StreamedZipEntry = JSZip.JSZipObject & {
    internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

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

/** Read local tracks; KMZ attachments and NetworkLinks are never fetched. */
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
    return parseFrameTrack(source, file.name);
}
