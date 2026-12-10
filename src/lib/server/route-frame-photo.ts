import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { detectImageMimeFromBytes, is2buluPhotoHost } from '$lib/route-frame/track-photos';

export const ROUTE_FRAME_PHOTO_TIMEOUT_MS = 15_000;
export const ROUTE_FRAME_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const ROUTE_FRAME_PHOTO_MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2048;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_REDIRECT_STORAGE_SUFFIXES = [
    '.2bulu.com',
    '.myhuaweicloud.com',
    '.aliyuncs.com',
    '.myqcloud.com',
    '.qiniucdn.com',
    '.clouddn.com',
];

export type PhotoDnsLookup = (hostname: string) => Promise<ReadonlyArray<{ address: string; family: number }>>;

export interface RouteFramePhotoRequest {
    request: Request;
    url: URL;
    fetch: typeof globalThis.fetch;
    signal?: AbortSignal;
    head?: boolean;
    dnsLookup?: PhotoDnsLookup;
}

function errorResponse(status: number, code: string, head = false): Response {
    return new Response(head ? null : JSON.stringify({ code, message: code }), {
        status,
        headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
        },
    });
}

function parseIpv4Octets(address: string): [number, number, number, number] | null {
    const parts = address.split('.');
    if (parts.length !== 4) return null;
    const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : -1));
    if (nums.some((n) => n < 0 || n > 255)) return null;
    return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateOrReservedIpv4(address: string): boolean {
    const octets = parseIpv4Octets(address);
    if (!octets) return true;
    const [a, b, c] = octets;
    if (a === 0) return true;                                  // 0.0.0.0/8 "this network"
    if (a === 10) return true;                                 // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true;         // 100.64.0.0/10 CGNAT
    if (a === 127) return true;                                // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true;                   // 169.254.0.0/16 link-local / metadata
    if (a === 172 && b >= 16 && b <= 31) return true;          // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
    if (a === 192 && b === 168) return true;                   // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true;      // 198.18.0.0/15 benchmarking
    if (a === 198 && b === 51 && c === 100) return true;       // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true;        // TEST-NET-3
    if (a >= 224) return true;                                 // multicast & reserved
    return false;
}

/** Check whether an IPv4 or IPv6 literal is private, loopback, link-local, or otherwise non-public. */
export function isPrivateOrReservedIp(address: string): boolean {
    const clean = address.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    const family = isIP(clean);
    if (family === 4) return isPrivateOrReservedIpv4(clean);
    if (family !== 6) return true;

    // Unspecified or loopback
    if (clean === '::' || clean === '::1' || /^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(clean)) return true;

    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (clean.startsWith('::ffff:')) {
        const tail = clean.slice('::ffff:'.length);
        if (isIP(tail) === 4) return isPrivateOrReservedIpv4(tail);
        const hexPair = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
        if (hexPair) {
            const hi = parseInt(hexPair[1], 16);
            const lo = parseInt(hexPair[2], 16);
            const mapped = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
            return isPrivateOrReservedIpv4(mapped);
        }
        return true;
    }

    // Expand leading hextet for prefix checks
    const firstHextet = clean.split(':')[0];
    if (firstHextet) {
        const value = parseInt(firstHextet, 16);
        if (!Number.isNaN(value)) {
            if ((value & 0xfe00) === 0xfc00) return true;      // fc00::/7 ULA
            if ((value & 0xffc0) === 0xfe80) return true;      // fe80::/10 link-local
            if ((value & 0xffc0) === 0xfec0) return true;      // fec0::/10 site-local (deprecated)
            if ((value & 0xff00) === 0xff00) return true;      // ff00::/8 multicast
            if (value === 0x2001 && clean.startsWith('2001:db8:')) return true; // documentation
        }
    }
    return false;
}

function isAllowedRedirectHost(hostname: string): boolean {
    const lower = hostname.trim().toLowerCase();
    if (!lower || isIP(lower) !== 0) return false;
    if (is2buluPhotoHost(lower)) return true;
    return ALLOWED_REDIRECT_STORAGE_SUFFIXES.some(
        (suffix) => lower.endsWith(suffix) && lower.length > suffix.length && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(lower),
    );
}

/** Validate and normalize a photo proxy target URL. Initial requests must be strictly *.2bulu.com. */
export function validatePhotoProxyUrl(raw: string, allowStorageRedirectHosts = false): URL | null {
    if (!raw || raw.length > MAX_URL_LENGTH || /[\x00-\x20\x7f\\]/.test(raw)) return null;
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        return null;
    }
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

    const host = parsed.hostname.toLowerCase();
    if (!host || isIP(host) !== 0) return null;

    const hostAllowed = allowStorageRedirectHosts ? isAllowedRedirectHost(host) : is2buluPhotoHost(host);
    if (!hostAllowed) return null;

    // Allow only default ports (80/443).
    if (parsed.port) {
        if (!((parsed.protocol === 'http:' && parsed.port === '80') || (parsed.protocol === 'https:' && parsed.port === '443'))) {
            return null;
        }
    }

    // Upgrade 2bulu http:// links to https://; require https:// for external storage redirect targets.
    if (parsed.protocol === 'http:') {
        if (!is2buluPhotoHost(host)) return null;
        parsed.protocol = 'https:';
        parsed.port = '';
    } else if (parsed.port === '443') {
        parsed.port = '';
    }
    parsed.hash = '';
    return parsed;
}

const defaultDnsLookup: PhotoDnsLookup = async (hostname) => {
    return lookup(hostname, { all: true, verbatim: true });
};

async function assertPublicDnsResolution(hostname: string, dnsLookup: PhotoDnsLookup): Promise<boolean> {
    try {
        const records = await dnsLookup(hostname);
        if (!records.length) return false;
        return records.every((record) => !isPrivateOrReservedIp(record.address));
    } catch {
        return false;
    }
}

/**
 * Same-origin bounded raster proxy strictly for 2bulu media URLs (*.2bulu.com).
 * Validates Origin/Sec-Fetch-Site, host allowlist, redirect targets + DNS public IP,
 * byte limit, timeout, and raster image magic bytes.
 */
export async function serveRouteFramePhoto(options: RouteFramePhotoRequest): Promise<Response> {
    const { request, url, head = false, dnsLookup = defaultDnsLookup } = options;
    const signal = options.signal ?? request.signal;

    const origin = request.headers.get('origin');
    if ((origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return errorResponse(403, 'photo_proxy_forbidden', head);
    }

    const targetParam = url.searchParams.get('url')?.trim() ?? '';
    let currentUrl = validatePhotoProxyUrl(targetParam, false);
    if (!currentUrl) {
        return errorResponse(400, 'invalid_photo_url', head);
    }
    if (signal?.aborted) {
        return errorResponse(499, 'photo_request_cancelled', head);
    }

    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    let rejectAbort: () => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
        rejectAbort = () => reject(new Error('Photo proxy request aborted'));
        controller.signal.addEventListener('abort', rejectAbort, { once: true });
    });
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, ROUTE_FRAME_PHOTO_TIMEOUT_MS);

    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
        let upstream: Response | undefined;

        for (let hop = 0; hop <= ROUTE_FRAME_PHOTO_MAX_REDIRECTS; hop++) {
            const dnsSafe = await Promise.race([assertPublicDnsResolution(currentUrl.hostname, dnsLookup), aborted]);
            if (!dnsSafe) {
                return errorResponse(403, 'photo_host_blocked', head);
            }

            const response = await Promise.race([options.fetch(currentUrl, {
                method: 'GET',
                signal: controller.signal,
                redirect: 'manual',
                credentials: 'omit',
                headers: {
                    Accept: 'image/jpeg,image/png,image/webp,image/gif,*/*;q=0.5',
                    'User-Agent': 'TraceBloom',
                },
            }), aborted]);

            if (REDIRECT_STATUSES.has(response.status)) {
                void response.body?.cancel().catch(() => {});
                if (hop >= ROUTE_FRAME_PHOTO_MAX_REDIRECTS) {
                    return errorResponse(502, 'photo_too_many_redirects', head);
                }
                const location = response.headers.get('location')?.trim();
                if (!location) {
                    return errorResponse(502, 'photo_upstream_invalid', head);
                }
                let resolved: string;
                try {
                    resolved = new URL(location, currentUrl).toString();
                } catch {
                    return errorResponse(502, 'photo_redirect_blocked', head);
                }
                const nextUrl = validatePhotoProxyUrl(resolved, true);
                if (!nextUrl) {
                    return errorResponse(403, 'photo_redirect_blocked', head);
                }
                currentUrl = nextUrl;
                continue;
            }

            upstream = response;
            break;
        }

        if (!upstream || upstream.status !== 200 || !upstream.body) {
            void upstream?.body?.cancel().catch(() => {});
            const status = upstream?.status === 404 ? 404 : 502;
            return errorResponse(status, status === 404 ? 'photo_not_found' : 'photo_upstream_invalid', head);
        }

        const declaredLength = Number(upstream.headers.get('content-length'));
        if (Number.isFinite(declaredLength) && declaredLength > ROUTE_FRAME_PHOTO_MAX_BYTES) {
            void upstream.body.cancel().catch(() => {});
            return errorResponse(413, 'photo_too_large', head);
        }

        reader = upstream.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
            const { value, done } = await Promise.race([reader.read(), aborted]);
            if (done) break;
            length += value.byteLength;
            if (length > ROUTE_FRAME_PHOTO_MAX_BYTES) {
                return errorResponse(413, 'photo_too_large', head);
            }
            chunks.push(value);
        }

        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }

        const mime = detectImageMimeFromBytes(bytes);
        if (!mime) {
            return errorResponse(502, 'photo_not_image', head);
        }

        return new Response(head ? null : bytes, {
            status: 200,
            headers: {
                'content-type': mime,
                'content-length': String(bytes.byteLength),
                'cache-control': 'private, max-age=3600',
                'x-content-type-options': 'nosniff',
            },
        });
    } catch {
        return errorResponse(
            timedOut ? 504 : signal?.aborted ? 499 : 502,
            timedOut ? 'photo_upstream_timeout' : signal?.aborted ? 'photo_request_cancelled' : 'photo_upstream_unavailable',
            head,
        );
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
