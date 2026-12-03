import { subtle } from 'node:crypto';
import { parseRouteFrameImageryCoordinates } from '$lib/util/public_tool_route';
import { FRAME_IMAGERY_PROVIDERS, isFrameImageryProviderId, type FrameImageryProvider } from '$lib/route-frame/imagery-providers';

const TILE_HOST = 'https://t0.tianditu.gov.cn';
export const ROUTE_FRAME_IMAGERY_TIMEOUT_MS = 12_000;
export const ROUTE_FRAME_IMAGERY_MAX_BYTES = 2 * 1024 * 1024;
// The provider's verified missing-coverage PNG is mislabeled image/jpg; no imagery is bundled.
export const ROUTE_FRAME_IMAGERY_COVERAGE_PLACEHOLDER_SHA256 = '4b399ee12503d2278b244fcb0f3804d0c6c8bb42391c2621a53937b97acc494a';
const RASTER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type ImageryRequest = {
    params: { z?: string; x?: string; y?: string };
    fetch: typeof globalThis.fetch;
    privateKey?: string;
    publicKey?: string;
    arcgisKey?: string;
    provider?: string | null;
    signal?: AbortSignal;
    head?: boolean;
};

type ImageryConfiguration = Pick<ImageryRequest, 'privateKey' | 'publicKey' | 'arcgisKey'>;

export function getConfiguredFrameImageryProviders(configuration: ImageryConfiguration): FrameImageryProvider[] {
    return [
        ...((configuration.privateKey?.trim() || configuration.publicKey?.trim()) ? [FRAME_IMAGERY_PROVIDERS.tianditu] : []),
        ...(configuration.arcgisKey?.trim() ? [FRAME_IMAGERY_PROVIDERS.esri] : []),
        FRAME_IMAGERY_PROVIDERS.eox,
    ];
}

export function serveRouteFrameImagerySources(configuration: ImageryConfiguration, head = false): Response {
    return new Response(head ? null : JSON.stringify({ providers: getConfiguredFrameImageryProviders(configuration) }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
}

function unavailable(status: number, code: string, head = false): Response {
    return new Response(head ? null : JSON.stringify({ code, message: code }), {
        status,
        headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
        },
    });
}

function hasImageSignature(bytes: Uint8Array, type: string): boolean {
    if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (type === 'image/png') {
        return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => bytes[i] === value);
    }
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
}

/** Allowlisted raster proxy: never forwards instance credentials or raw upstream errors. */
export async function serveRouteFrameImagery(request: ImageryRequest): Promise<Response> {
    const { head = false, signal } = request;
    const tile = parseRouteFrameImageryCoordinates(request.params.z, request.params.x, request.params.y);
    if (!tile) return unavailable(400, 'invalid_imagery_coordinates', head);
    const providerId = request.provider ?? 'tianditu';
    if (!isFrameImageryProviderId(providerId)) return unavailable(400, 'invalid_imagery_provider', head);
    const provider = FRAME_IMAGERY_PROVIDERS[providerId];
    if (tile.z > provider.maxZoom) return unavailable(422, 'imagery_outside_coverage', head);
    const key = providerId === 'esri' ? request.arcgisKey?.trim() : request.privateKey?.trim() || request.publicKey?.trim();
    if (providerId !== 'eox' && !key) return unavailable(503, 'imagery_not_configured', head);
    if (signal?.aborted) return unavailable(499, 'imagery_request_cancelled', head);

    let url: URL;
    if (providerId === 'tianditu') {
        url = new URL('/img_w/wmts', TILE_HOST);
        url.search = new URLSearchParams({
            SERVICE: 'WMTS', REQUEST: 'GetTile', VERSION: '1.0.0', LAYER: 'img',
            STYLE: 'default', TILEMATRIXSET: 'w', FORMAT: 'tiles',
            TILEMATRIX: String(tile.z), TILEROW: String(tile.y), TILECOL: String(tile.x), tk: key!,
        }).toString();
    } else if (providerId === 'esri') {
        url = new URL(`/arcgis/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`, 'https://ibasemaps-api.arcgis.com');
        url.searchParams.set('token', key!);
    } else {
        // The provider's WMTS capabilities identify this canonical layer as the
        // fixed 2016 CC BY 4.0 mosaic. Newer year layers use a different license.
        url = new URL(`/wmts/1.0.0/s2cloudless_3857/default/g/${tile.z}/${tile.y}/${tile.x}.jpg`, 'https://tiles.maps.eox.at');
    }

    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    let rejectAbort: () => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
        rejectAbort = () => reject(new Error('Imagery request aborted'));
        controller.signal.addEventListener('abort', rejectAbort, { once: true });
    });
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, ROUTE_FRAME_IMAGERY_TIMEOUT_MS);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
        const upstream = await Promise.race([request.fetch(url, {
            signal: controller.signal,
            redirect: 'error',
            credentials: 'omit',
            headers: { Accept: 'image/jpeg,image/png,image/webp', 'User-Agent': 'TraceBloom' },
        }), aborted]);
        const upstreamType = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
        const contentType = upstreamType === 'image/jpg' ? 'image/jpeg' : upstreamType;
        const declaredLength = Number(upstream.headers.get('content-length'));
        if (upstream.status !== 200 || !RASTER_TYPES.has(contentType) ||
            declaredLength > ROUTE_FRAME_IMAGERY_MAX_BYTES || !upstream.body) {
            void upstream.body?.cancel().catch(() => {});
            return unavailable(502, 'imagery_upstream_invalid', head);
        }

        reader = upstream.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
            const { value, done } = await Promise.race([reader.read(), aborted]);
            if (done) break;
            length += value.byteLength;
            if (length > ROUTE_FRAME_IMAGERY_MAX_BYTES) {
                return unavailable(502, 'imagery_upstream_invalid', head);
            }
            chunks.push(value);
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }
        if (providerId === 'tianditu' && bytes.byteLength === 4769) {
            const digest = await Promise.race([subtle.digest('SHA-256', bytes), aborted]);
            const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
            if (fingerprint === ROUTE_FRAME_IMAGERY_COVERAGE_PLACEHOLDER_SHA256) {
                return unavailable(422, 'imagery_outside_coverage', head);
            }
        }
        if (!hasImageSignature(bytes, contentType)) return unavailable(502, 'imagery_upstream_invalid', head);
        return new Response(head ? null : bytes, {
            headers: {
                'content-type': contentType,
                'content-length': String(bytes.byteLength),
                'cache-control': 'public, max-age=86400',
                'x-content-type-options': 'nosniff',
                'x-imagery-provider': provider.id,
                'x-imagery-attribution': encodeURIComponent(provider.attribution),
            },
        });
    } catch {
        return unavailable(timedOut ? 504 : signal?.aborted ? 499 : 502,
            timedOut ? 'imagery_upstream_timeout' : signal?.aborted ? 'imagery_request_cancelled' : 'imagery_upstream_unavailable', head);
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        controller.signal.removeEventListener('abort', rejectAbort);
        if (reader) {
            void reader.cancel().catch(() => {});
            reader.releaseLock();
        }
    }
}
