import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

// OpenFreeMap's supported wildcard stays current without pinning a release date.
const TILE_ORIGIN = 'https://tiles.openfreemap.org';
const TILE_TEMPLATE = `${TILE_ORIGIN}/planet/latest/{z}/{x}/{y}.pbf`;
export const ROUTE_FRAME_VECTOR_TIMEOUT_MS = 20_000;
export const ROUTE_FRAME_VECTOR_MAX_BYTES = 2 * 1024 * 1024;
export const ROUTE_FRAME_VECTOR_CACHE_BYTES = 32 * 1024 * 1024;
export const ROUTE_FRAME_VECTOR_CACHE_TTL_MS = 60 * 60 * 1000;
export const ROUTE_FRAME_VECTOR_MAX_INFLIGHT = 64;
const MAX_CACHE_ENTRIES = 256;
const VECTOR_TYPES = new Set(['application/vnd.mapbox-vector-tile', 'application/x-protobuf', 'application/protobuf']);

interface VectorRequest {
    params: { z?: string; x?: string; y?: string };
    fetch: typeof globalThis.fetch;
    signal?: AbortSignal;
    head?: boolean;
}
interface TileEntry { bytes: Uint8Array<ArrayBuffer>; expiresAt: number }
const tileCache = new Map<string, TileEntry>();
const tileInflight = new Map<string, Promise<TileEntry>>();
let cachedBytes = 0;

class VectorFailure extends Error {
    constructor(readonly code: string, readonly status = 502) { super(code); }
}

function coordinates(params: VectorRequest['params']): { z: number; x: number; y: number } | undefined {
    if (![params.z, params.x, params.y].every(value => typeof value === 'string' && /^(?:0|[1-9]\d{0,4})$/.test(value))) return;
    const z = Number(params.z), x = Number(params.x), y = Number(params.y);
    // Shared poster rendering requests only the source's native levels 0–14.
    if (z > 14 || x >= 2 ** z || y >= 2 ** z) return;
    return { z, x, y };
}

function failureResponse(error: unknown, head = false): Response {
    const failure = error instanceof VectorFailure ? error : new VectorFailure('vector_upstream_unavailable');
    return new Response(head ? null : JSON.stringify({ code: failure.code, message: failure.code }), {
        status: failure.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
}

/** Cancel only this consumer; other posters can still finish the shared tile. */
function consume<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return pending;
    if (signal.aborted) return Promise.reject(new VectorFailure('vector_request_cancelled', 499));
    return new Promise((resolve, reject) => {
        const cancel = () => reject(new VectorFailure('vector_request_cancelled', 499));
        signal.addEventListener('abort', cancel, { once: true });
        pending.then(
            value => { signal.removeEventListener('abort', cancel); resolve(value); },
            error => { signal.removeEventListener('abort', cancel); reject(error); },
        );
    });
}

function cacheTile(key: string, entry: TileEntry): void {
    const previous = tileCache.get(key);
    if (previous) { tileCache.delete(key); cachedBytes -= previous.bytes.byteLength; }
    tileCache.set(key, entry);
    cachedBytes += entry.bytes.byteLength;
    while (cachedBytes > ROUTE_FRAME_VECTOR_CACHE_BYTES || tileCache.size > MAX_CACHE_ENTRIES) {
        const oldest = tileCache.keys().next().value!;
        cachedBytes -= tileCache.get(oldest)!.bytes.byteLength;
        tileCache.delete(oldest);
    }
}

function cachedTile(key: string): TileEntry | undefined {
    const entry = tileCache.get(key);
    if (!entry) return;
    tileCache.delete(key);
    if (entry.expiresAt <= Date.now()) { cachedBytes -= entry.bytes.byteLength; return; }
    tileCache.set(key, entry);
    return entry;
}

/** Check protobuf boundaries before the vector decoder's lazy feature reads. */
function validVectorTile(bytes: Uint8Array): boolean {
    try {
        if (!bytes.length) return false;
        const reader = new PbfReader(bytes);
        let featureCount = 0;
        const uint = (end: number) => {
            const start = reader.pos;
            const value = reader.readVarint();
            if (reader.pos > end || reader.pos - start > 5 || !Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error();
            return value;
        };
        const geometry = (end: number) => {
            while (reader.pos < end) {
                const command = uint(end), count = command >>> 3, operation = command & 7;
                if (!count) throw new Error();
                if (operation === 1 || operation === 2) {
                    // Each coordinate pair needs at least two varints. This also
                    // bounds work before accepting any command's repeat count.
                    if (count > (end - reader.pos) / 2) throw new Error();
                    for (let i = 0; i < count * 2; i++) uint(end);
                } else if (operation !== 7 || count !== 1) throw new Error();
            }
        };
        const message = (end: number, kind: 'tile' | 'layer' | 'feature' | 'value') => {
            while (reader.pos < end) {
                const key = uint(end), field = key >>> 3, wire = key & 7;
                if (!field) throw new Error();
                if (wire === 0) { reader.readVarint(); }
                else if (wire === 1) reader.pos += 8;
                else if (wire === 5) reader.pos += 4;
                else if (wire === 2) {
                    const length = uint(end), next = reader.pos + length;
                    if (next > end) throw new Error();
                    if (kind === 'tile' && field === 3) message(next, 'layer');
                    else if (kind === 'layer' && field === 2) {
                        if (++featureCount > 100_000) throw new Error();
                        message(next, 'feature');
                    } else if (kind === 'layer' && field === 4) message(next, 'value');
                    else if (kind === 'feature' && field === 4) geometry(next);
                    else if (kind === 'feature' && field === 2) {
                        let count = 0;
                        while (reader.pos < next) { uint(next); count++; }
                        if (count % 2) throw new Error();
                    } else reader.pos = next;
                    if (reader.pos !== next) throw new Error();
                } else throw new Error();
                if (reader.pos > end) throw new Error();
            }
            if (reader.pos !== end) throw new Error();
        };
        message(bytes.length, 'tile');
        const tile = new VectorTile(new PbfReader(bytes));
        const layers = Object.values(tile.layers);
        return layers.length > 0 && layers.every(layer => layer.name.length > 0 &&
            (layer.version === 1 || layer.version === 2) && Number.isInteger(layer.extent) && layer.extent > 0 && layer.extent <= 65_536);
    } catch { return false; }
}

/** Header and body deadlines also apply when a fetch implementation ignores abort. */
async function readTile(url: string, fetcher: typeof fetch): Promise<TileEntry> {
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new VectorFailure('vector_upstream_timeout', 504));
        }, ROUTE_FRAME_VECTOR_TIMEOUT_MS);
    });
    const race = <T>(pending: Promise<T>) => Promise.race([pending, timedOut]);
    try {
        const response = await race(fetcher(url, {
            signal: controller.signal, redirect: 'error', credentials: 'omit',
            headers: { Accept: [...VECTOR_TYPES].join(','), 'User-Agent': 'TraceBloom' },
        }).then(response => {
            if (controller.signal.aborted) void response.body?.cancel().catch(() => {});
            return response;
        }));
        const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
        const lengthHeader = response.headers.get('content-length');
        const declaredLength = lengthHeader === null ? undefined : Number(lengthHeader);
        if (response.status !== 200 || !VECTOR_TYPES.has(contentType) || !response.body ||
            (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 1 || declaredLength > ROUTE_FRAME_VECTOR_MAX_BYTES))) {
            void response.body?.cancel().catch(() => {});
            if (response.status === 429) throw new VectorFailure('vector_upstream_rate_limited', 429);
            throw new VectorFailure('vector_upstream_invalid');
        }
        reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
            const { value, done } = await race(reader.read());
            if (done) break;
            length += value.byteLength;
            if (length > ROUTE_FRAME_VECTOR_MAX_BYTES) throw new VectorFailure('vector_upstream_invalid');
            chunks.push(value);
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        if (!validVectorTile(bytes)) throw new VectorFailure('vector_upstream_invalid');
        return { bytes, expiresAt: Date.now() + ROUTE_FRAME_VECTOR_CACHE_TTL_MS };
    } finally {
        clearTimeout(timer);
        controller.abort();
        if (reader) {
            void reader.cancel().catch(() => {});
            reader.releaseLock();
        }
    }
}

/** Fixed OpenFreeMap source and validated XYZ: never an arbitrary URL proxy. */
export async function serveRouteFrameVector(request: VectorRequest): Promise<Response> {
    try {
        const tile = coordinates(request.params);
        if (!tile) throw new VectorFailure('invalid_vector_coordinates', 400);
        if (request.signal?.aborted) throw new VectorFailure('vector_request_cancelled', 499);
        const key = `${tile.z}/${tile.x}/${tile.y}`;
        let entry = cachedTile(key);
        if (!entry) {
            let pending = tileInflight.get(key);
            if (!pending) {
                if (tileInflight.size >= ROUTE_FRAME_VECTOR_MAX_INFLIGHT) throw new VectorFailure('vector_upstream_busy', 503);
                const url = TILE_TEMPLATE.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
                pending = readTile(url, request.fetch)
                    .then(result => { cacheTile(key, result); return result; })
                    .finally(() => { tileInflight.delete(key); });
                tileInflight.set(key, pending);
            }
            entry = await consume(pending, request.signal);
        }
        return new Response(request.head ? null : entry.bytes.slice().buffer, {
            headers: {
                'content-type': 'application/vnd.mapbox-vector-tile', 'content-length': String(entry.bytes.byteLength),
                'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff',
            },
        });
    } catch (error) { return failureResponse(error, request.head); }
}
