import { parse2buluTrackLink } from '../../../src/lib/route-frame/2bulu-link';
import { getFrameJourneyAnchor, type FrameJourneyLocation } from '../../../src/lib/route-frame/journey';
import { readFrameTrackFile } from '../../../src/lib/route-frame/track-file';
import type { FrameTrack } from '../../../src/lib/route-frame/types';
import { MiniappDOMException } from './primitives';
import { getMiniappRuntime } from './runtime';
import { MiniappTextEncoder } from './utf8';

interface ServiceRequestOptions {
    url: string; method: 'GET' | 'POST'; timeout: number; dataType: 'json'; responseType: 'text';
    header: Record<string, string>; data?: { url: string };
    success(result: { statusCode: number; data: unknown }): void;
    fail(error: { errMsg?: string }): void;
}
interface ServiceRequestApi { request(options: ServiceRequestOptions): { abort(): void } }
interface ServiceResponse { status: number; body: unknown }
const IMPORT_CODES = new Set([
    'invalid_url', 'challenge_required', 'authentication_required', 'not_found', 'upstream_error',
    'missing_dependency', 'timeout', 'busy', 'too_large', 'cancelled',
]);

function record(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** These two explicit service operations never send local files or a full track. */
function requestService(options: {
    operation: 'link' | 'location'; query?: string; link?: string; signal?: AbortSignal;
}): Promise<ServiceResponse> {
    const { signal } = options;
    signal?.throwIfAborted();
    const { wx, apiBase } = getMiniappRuntime();
    const timeoutMs = options.operation === 'link' ? 100_000 : 10_000;
    const path = options.operation === 'link' ? '/import/2bulu' : `/location?${options.query ?? ''}`;
    // Separate from the read-only tile adapter: the only POST body is a validated public URL.
    const service = wx as unknown as ServiceRequestApi;
    return new Promise((resolve, reject) => {
        let settled = false;
        let task: { abort(): void } | undefined;
        const finish = (error?: unknown, result?: ServiceResponse) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            if (error) reject(error); else resolve(result!);
        };
        const abort = () => {
            finish(signal?.reason ?? new MiniappDOMException('Aborted', 'AbortError'));
            task?.abort();
        };
        const timer = setTimeout(() => {
            finish(new Error('timeout'));
            task?.abort();
        }, timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        try {
            task = service.request({
                url: `${apiBase}/tools/route-frame${path}`,
                method: options.operation === 'link' ? 'POST' : 'GET',
                ...(options.operation === 'link' ? { data: { url: options.link! } } : {}),
                timeout: timeoutMs, dataType: 'json', responseType: 'text',
                header: { 'content-type': 'application/json', accept: 'application/json' },
                success: result => {
                    if (settled) return;
                    try {
                        const body = typeof result.data === 'string' ? JSON.parse(result.data) as unknown : result.data;
                        finish(undefined, { status: result.statusCode, body });
                    } catch { finish(new Error('upstream_error')); }
                },
                fail: error => finish(new Error(error.errMsg?.includes('timeout') ? 'timeout' : 'upstream_error')),
            });
            // Cancellation may occur synchronously inside a host request implementation.
            if (signal?.aborted) task.abort();
        } catch (error) { finish(error); }
    });
}

export async function importMiniappTrackLink(text: string, signal?: AbortSignal): Promise<FrameTrack> {
    signal?.throwIfAborted();
    const url = parse2buluTrackLink(text);
    if (!url) throw new Error('invalid_url');
    const { status, body } = await requestService({ operation: 'link', link: url, signal });
    signal?.throwIfAborted();
    if (status < 200 || status >= 300) {
        throw new Error(record(body) && typeof body.code === 'string' && IMPORT_CODES.has(body.code) ? body.code : 'upstream_error');
    }
    if (!record(body) || typeof body.gpx !== 'string' || typeof body.fileName !== 'string'
        || !body.gpx.trim() || !body.fileName.trim()) throw new Error('upstream_error');
    // Size, XML parsing and the recorded point limit match local/H5 file imports.
    if (body.gpx.length > 20 * 1024 * 1024) throw new Error('FRAME_FILE_LIMIT');
    const bytes = new MiniappTextEncoder().encode(body.gpx);
    const source = body.gpx;
    return readFrameTrackFile({
        name: body.fileName, size: bytes.byteLength,
        text: async () => source, arrayBuffer: async () => bytes.buffer as ArrayBuffer,
    } as File, signal);
}

export async function resolveMiniappJourneyLocation(track: FrameTrack, language: 'zh' | 'en', signal?: AbortSignal): Promise<FrameJourneyLocation | null> {
    signal?.throwIfAborted();
    if (track.isSample) return null;
    const anchor = getFrameJourneyAnchor(track);
    if (!anchor) return null;
    const query = `lat=${encodeURIComponent(anchor.lat.toFixed(3))}&lon=${encodeURIComponent(anchor.lon.toFixed(3))}&language=${language === 'en' ? 'en' : 'zh'}`;
    try {
        const { status, body } = await requestService({ operation: 'location', query, signal });
        signal?.throwIfAborted();
        if (status < 200 || status >= 300 || !record(body)) return null;
        const location: FrameJourneyLocation = {};
        for (const field of ['country', 'province', 'city'] as const) {
            const value = body[field];
            if (typeof value === 'string' && value.trim()) location[field] = value.trim().slice(0, 120);
        }
        return Object.keys(location).length ? location : null;
    } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        return null;
    }
}
