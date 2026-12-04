import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

export const ROUTE_FRAME_TERRAIN_TIMEOUT_MS = 20_000;
export const ROUTE_FRAME_TERRAIN_MAX_BYTES = 2_000_000;
export const ROUTE_FRAME_TERRAIN_CACHE_BYTES = 32 * 1024 * 1024;
export const ROUTE_FRAME_TERRAIN_METADATA_TTL_MS = 24 * 60 * 60 * 1000;
export const ROUTE_FRAME_TERRAIN_FAILURE_TTL_MS = 60_000;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_CACHE_ENTRIES = 256;
const MAX_INFLIGHT_TILES = 64;
const MAPTILER_ORIGIN = 'https://api.maptiler.com';
const TERRARIUM_TEMPLATE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TERRARIUM_ATTRIBUTION = 'Terrain Tiles (Mapzen, AWS Open Data; USGS, NOAA)';
const TIANDITU_TILE_SIZE = 150;
const TIANDITU_TILE_BYTES = TIANDITU_TILE_SIZE ** 2 * 2;

type TerrainProvider = 'maptiler' | 'terrarium' | 'tianditu';
interface TerrainSource {
    provider: TerrainProvider;
    encoding: 'mapbox-rgb' | 'terrarium' | 'tianditu-int16';
    tileSize: 150 | 256 | 512;
    tiling?: 'geographic';
    minZoom: number;
    maxZoom: number;
    attribution: string;
    template: string;
}
interface TerrainConfiguration {
    fetch: typeof globalThis.fetch;
    privateKey?: string;
    publicKey?: string;
    tiandituPrivateKey?: string;
    tiandituPublicKey?: string;
    region?: 'china';
    base?: string;
    signal?: AbortSignal;
    head?: boolean;
    retry?: boolean;
}
interface TerrainRequest extends TerrainConfiguration {
    params: { provider?: string; z?: string; x?: string; y?: string };
}
interface TileEntry { bytes: Uint8Array<ArrayBuffer>; contentType: string; expiresAt: number }
interface MetadataEntry { source: TerrainSource; expiresAt: number }

const metadataCache = new Map<string, MetadataEntry>();
const metadataInflight = new Map<string, Promise<TerrainSource>>();
const tileCache = new Map<string, TileEntry>();
const tileInflight = new Map<string, Promise<TileEntry>>();
const tileLatestWrites = new Map<string, symbol>();
let tileCacheBytes = 0;

class TerrainFailure extends Error {
    constructor(readonly code: string, readonly status = 502) { super(code); }
}

const configuredKey = (configuration: TerrainConfiguration) => configuration.privateKey?.trim() || configuration.publicKey?.trim();
const tiandituKey = (configuration: TerrainConfiguration) => configuration.tiandituPrivateKey?.trim() || configuration.tiandituPublicKey?.trim();
const keyScope = (key: string) => createHash('sha256').update(key).digest('hex');
const terrariumSource = (): TerrainSource => ({
    provider: 'terrarium', encoding: 'terrarium', tileSize: 256, minZoom: 0, maxZoom: 15,
    attribution: TERRARIUM_ATTRIBUTION, template: TERRARIUM_TEMPLATE,
});
const tiandituSource = (): TerrainSource => ({
    provider: 'tianditu', encoding: 'tianditu-int16', tileSize: TIANDITU_TILE_SIZE, tiling: 'geographic', minZoom: 1, maxZoom: 12,
    attribution: '© 天地图', template: '',
});

function failureResponse(error: unknown, head = false): Response {
    const failure = error instanceof TerrainFailure ? error : new TerrainFailure('terrain_upstream_unavailable');
    return new Response(head ? null : JSON.stringify({ code: failure.code, message: failure.code }), {
        status: failure.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
}

/** Consumer cancellation never owns the shared upstream request. */
function consume<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return pending;
    if (signal.aborted) return Promise.reject(new TerrainFailure('terrain_request_cancelled', 499));
    return new Promise((resolve, reject) => {
        const cancel = () => reject(new TerrainFailure('terrain_request_cancelled', 499));
        signal.addEventListener('abort', cancel, { once: true });
        pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
}

/** Bound headers and streaming bodies even when an upstream ignores AbortSignal. */
async function readUpstream(url: string, fetcher: typeof fetch, maxBytes: number, types: ReadonlySet<string>): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string }> {
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new TerrainFailure('terrain_upstream_timeout', 504));
        }, ROUTE_FRAME_TERRAIN_TIMEOUT_MS);
    });
    const race = <T>(pending: Promise<T>) => Promise.race([pending, timedOut]);
    try {
        const response = await race(fetcher(url, {
            signal: controller.signal, redirect: 'error', credentials: 'omit',
            headers: { Accept: [...types].join(','), 'User-Agent': 'TraceBloom' },
        }).then(response => {
            if (controller.signal.aborted) void response.body?.cancel().catch(() => {});
            return response;
        }));
        const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
        const lengthHeader = response.headers.get('content-length');
        const declaredLength = lengthHeader === null ? undefined : Number(lengthHeader);
        if (response.status !== 200 || !types.has(contentType) || !response.body ||
            (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 1 || declaredLength > maxBytes))) {
            void response.body?.cancel().catch(() => {});
            if (response.status === 429) throw new TerrainFailure('terrain_upstream_rate_limited', 429);
            throw new TerrainFailure('terrain_upstream_invalid');
        }
        reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
            const { value, done } = await race(reader.read());
            if (done) break;
            length += value.byteLength;
            if (length > maxBytes) throw new TerrainFailure('terrain_upstream_invalid');
            chunks.push(value);
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        return { bytes, contentType };
    } catch (error) {
        if (error instanceof TerrainFailure) throw error;
        throw new TerrainFailure(controller.signal.aborted ? 'terrain_upstream_timeout' : 'terrain_upstream_unavailable', controller.signal.aborted ? 504 : 502);
    } finally {
        clearTimeout(timer!);
        controller.abort();
        if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock(); }
    }
}

function parseMetadata(bytes: Uint8Array, key: string): TerrainSource {
    const metadata = JSON.parse(new TextDecoder().decode(bytes));
    const template = metadata?.tiles?.[0];
    const match = typeof template === 'string' ? /^https:\/\/api\.maptiler\.com\/tiles\/terrain-rgb-v2\/\{z\}\/\{x\}\/\{y\}(\.(?:webp|png))?(?:\?[^#]*)?$/.exec(template) : null;
    const minZoom = metadata.minzoom ?? 0, maxZoom = metadata.maxzoom;
    const tileSize = metadata.tileSize ?? metadata.tilesize ?? 512;
    if (!match || ![256, 512].includes(tileSize) || !Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || minZoom > maxZoom || maxZoom > 15) {
        throw new TerrainFailure('terrain_upstream_invalid');
    }
    const attribution = typeof metadata.attribution === 'string'
        ? metadata.attribution.replace(/<[^>]*>/g, '').replace(/&copy;|&#169;/g, '©').replace(/&amp;/g, '&')
            .replaceAll(key, '').replaceAll(encodeURIComponent(key), '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 512)
        : '';
    return {
        provider: 'maptiler', encoding: 'mapbox-rgb', tileSize, minZoom, maxZoom,
        attribution: attribution || '© MapTiler © OpenStreetMap contributors',
        template: `${MAPTILER_ORIGIN}/tiles/terrain-rgb-v2/{z}/{x}/{y}${match[1] ?? ''}?key=${encodeURIComponent(key)}`,
    };
}

async function sourceFor(configuration: TerrainConfiguration): Promise<TerrainSource> {
    const key = configuredKey(configuration);
    if (!key) return terrariumSource();
    const scope = keyScope(key), cached = metadataCache.get(scope);
    if (cached && cached.expiresAt > Date.now() && !(configuration.retry && cached.source.provider === 'terrarium')) return cached.source;
    let pending = metadataInflight.get(scope);
    if (!pending) {
        pending = (async () => {
            let source: TerrainSource;
            try {
                const result = await readUpstream(`${MAPTILER_ORIGIN}/tiles/terrain-rgb-v2/tiles.json?key=${encodeURIComponent(key)}`, configuration.fetch, MAX_METADATA_BYTES, new Set(['application/json']));
                source = parseMetadata(result.bytes, key);
            } catch { source = terrariumSource(); }
            metadataCache.delete(scope);
            metadataCache.set(scope, { source, expiresAt: Date.now() + (source.provider === 'maptiler' ? ROUTE_FRAME_TERRAIN_METADATA_TTL_MS : ROUTE_FRAME_TERRAIN_FAILURE_TTL_MS) });
            while (metadataCache.size > 4) metadataCache.delete(metadataCache.keys().next().value!);
            return source;
        })().finally(() => metadataInflight.delete(scope));
        metadataInflight.set(scope, pending);
    }
    return consume(pending, configuration.signal);
}

/** Public source metadata contains only same-origin templates and attribution. */
export async function serveRouteFrameTerrainSources(configuration: TerrainConfiguration): Promise<Response> {
    try {
        if (configuration.signal?.aborted) throw new TerrainFailure('terrain_request_cancelled', 499);
        const domestic = configuration.region === 'china' && Boolean(tiandituKey(configuration));
        const source = domestic ? tiandituSource() : await sourceFor(configuration);
        const payload = {
            ...source,
            template: `${configuration.base ?? ''}/tools/route-frame/terrain/${source.provider}/{z}/{x}/{y}`,
            configuredProvider: domestic ? 'tianditu' : configuredKey(configuration) ? 'maptiler' : 'terrarium',
        };
        return new Response(configuration.head ? null : JSON.stringify(payload), {
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
        });
    } catch (error) { return failureResponse(error, configuration.head); }
}

function coordinates(params: TerrainRequest['params'], provider: TerrainProvider): { z: number; x: number; y: number } | undefined {
    if (![params.z, params.x, params.y].every(value => typeof value === 'string' && /^(?:0|[1-9]\d{0,4})$/.test(value))) return;
    const z = Number(params.z), x = Number(params.x), y = Number(params.y);
    if (provider === 'tianditu') {
        // Tianditu's API level is one above Cesium's geographic tile level.
        // Its 2:1 matrix has square degree tiles and includes both edge samples.
        if (z < 1 || z > 12 || x >= 2 ** z || y >= 2 ** (z - 1)) return;
    } else if (z > 15 || x >= 2 ** z || y >= 2 ** z) return;
    return { z, x, y };
}

function cachedTile(key: string): TileEntry | undefined {
    const entry = tileCache.get(key);
    if (!entry) return;
    tileCache.delete(key);
    if (entry.expiresAt <= Date.now()) { tileCacheBytes -= entry.bytes.byteLength; return; }
    tileCache.set(key, entry);
    return entry;
}

function cacheTile(key: string, entry: TileEntry): void {
    const previous = tileCache.get(key);
    if (previous) { tileCache.delete(key); tileCacheBytes -= previous.bytes.byteLength; }
    tileCache.set(key, entry); tileCacheBytes += entry.bytes.byteLength;
    while (tileCacheBytes > ROUTE_FRAME_TERRAIN_CACHE_BYTES || tileCache.size > MAX_CACHE_ENTRIES) {
        const oldest = tileCache.keys().next().value!;
        tileCacheBytes -= tileCache.get(oldest)!.bytes.byteLength;
        tileCache.delete(oldest);
    }
}

function validSignature(bytes: Uint8Array, type: string): boolean {
    if (type === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
}

/** Node's bounded zlib decoder also verifies the upstream Adler checksum. */
function decodeTianditu(bytes: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; contentType: string } {
    try {
        const decoded = inflateSync(bytes, { maxOutputLength: TIANDITU_TILE_BYTES });
        if (decoded.byteLength !== TIANDITU_TILE_BYTES) throw new Error();
        for (let offset = 0; offset < decoded.byteLength; offset += 2) {
            const height = decoded.readInt16LE(offset);
            if (height < -12_000 || height > 10_000) throw new Error();
        }
        return { bytes: new Uint8Array(decoded), contentType: 'application/octet-stream' };
    } catch { throw new TerrainFailure('terrain_upstream_invalid'); }
}

/** Fixed providers and validated XYZ only: this endpoint is never an arbitrary URL proxy. */
export async function serveRouteFrameTerrain(request: TerrainRequest): Promise<Response> {
    try {
        const provider = request.params.provider;
        if (provider !== 'maptiler' && provider !== 'terrarium' && provider !== 'tianditu') throw new TerrainFailure('invalid_terrain_provider', 400);
        const tile = coordinates(request.params, provider);
        if (!tile) throw new TerrainFailure('invalid_terrain_coordinates', 400);
        if (request.signal?.aborted) throw new TerrainFailure('terrain_request_cancelled', 499);
        const key = provider === 'tianditu' ? tiandituKey(request) : configuredKey(request);
        if (provider !== 'terrarium' && !key) throw new TerrainFailure('terrain_not_configured', 503);
        const cacheKey = `${provider}/${provider !== 'terrarium' ? keyScope(key!) : ''}/${tile.z}/${tile.x}/${tile.y}`;
        const taskKey = `${cacheKey}/${request.retry ? 'retry' : 'normal'}`;
        let entry = request.retry ? undefined : cachedTile(cacheKey);
        if (!entry) {
            let pending = tileInflight.get(taskKey);
            if (!pending) {
                if (tileInflight.size >= MAX_INFLIGHT_TILES) throw new TerrainFailure('terrain_upstream_busy', 503);
                const writeToken = Symbol();
                tileLatestWrites.set(cacheKey, writeToken);
                // Completed data and existing tasks never depend on metadata
                // refresh. The complete miss task also outlives one consumer.
                pending = (async () => {
                    if (provider === 'tianditu') {
                        const shard = (tile.x + tile.y) % 8;
                        const url = new URL('/mapservice/swdx', `https://t${shard}.tianditu.gov.cn`);
                        url.search = new URLSearchParams({ T: 'elv_c', x: String(tile.x), y: String(tile.y), l: String(tile.z), tk: key! }).toString();
                        const result = await readUpstream(url.href, request.fetch, ROUTE_FRAME_TERRAIN_MAX_BYTES, new Set(['image/tile', 'application/octet-stream']));
                        return decodeTianditu(result.bytes);
                    }
                    const source = provider === 'terrarium' ? terrariumSource() : await sourceFor({ ...request, signal: undefined });
                    if (source.provider !== provider) throw new TerrainFailure('terrain_source_unavailable', 503);
                    if (tile.z < source.minZoom || tile.z > source.maxZoom) throw new TerrainFailure('invalid_terrain_coordinates', 400);
                    const url = source.template.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
                    return readUpstream(url, request.fetch, ROUTE_FRAME_TERRAIN_MAX_BYTES, new Set(provider === 'terrarium' ? ['image/png'] : ['image/png', 'image/webp']));
                })()
                    .then(result => {
                        if (provider !== 'tianditu' && !validSignature(result.bytes, result.contentType)) throw new TerrainFailure('terrain_upstream_invalid');
                        const resultEntry = { ...result, expiresAt: Date.now() + ROUTE_FRAME_TERRAIN_METADATA_TTL_MS };
                        // An older normal request must not overwrite a completed
                        // forced refresh, even if its upstream responds last.
                        if (tileLatestWrites.get(cacheKey) === writeToken) cacheTile(cacheKey, resultEntry);
                        return resultEntry;
                    }).finally(() => {
                        tileInflight.delete(taskKey);
                        if (tileLatestWrites.get(cacheKey) === writeToken) tileLatestWrites.delete(cacheKey);
                    });
                tileInflight.set(taskKey, pending);
            }
            entry = await consume(pending, request.signal);
        }
        return new Response(request.head ? null : entry.bytes.slice().buffer, {
            headers: {
                'content-type': entry.contentType, 'content-length': String(entry.bytes.byteLength),
                'cache-control': request.retry ? 'no-store' : 'public, max-age=86400', 'x-content-type-options': 'nosniff',
                'x-terrain-provider': provider,
            },
        });
    } catch (error) { return failureResponse(error, request.head); }
}
