import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { env } from '$env/dynamic/private';
import { json, type RequestEvent } from '@sveltejs/kit';
import { parse2buluTrackLink } from '$lib/route-frame/2bulu-link';

const MAX_REQUEST_BYTES = 8_192;
const MAX_GPX_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 24 * 1024 * 1024;
const HELPER_TIMEOUT_MS = 90_000;
const FAILURE_STATUS = {
    invalid_url: 400, challenge_required: 422, authentication_required: 422,
    not_found: 404, upstream_error: 502, missing_dependency: 503,
    timeout: 504, busy: 429, too_large: 413, cancelled: 499,
} as const;

export type BuluImportErrorCode = keyof typeof FAILURE_STATUS;
export interface BuluTrackImport { gpx: string; fileName: string }
type HelperRunner = (url: string, signal?: AbortSignal) => Promise<unknown>;

export class BuluImportError extends Error {
    constructor(public readonly code: BuluImportErrorCode) { super(code); }
}

function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseHelperResult(result: unknown): BuluTrackImport {
    if (!record(result)) throw new BuluImportError('upstream_error');
    if (result.ok === false) {
        const code = typeof result.code === 'string' && Object.hasOwn(FAILURE_STATUS, result.code)
            ? result.code as BuluImportErrorCode : 'upstream_error';
        throw new BuluImportError(code);
    }
    if (result.ok !== true || typeof result.gpx !== 'string' || typeof result.fileName !== 'string'
        || !result.gpx.trim() || !result.fileName.trim()) throw new BuluImportError('upstream_error');
    if (Buffer.byteLength(result.gpx) > MAX_GPX_BYTES) throw new BuluImportError('too_large');
    // This is a file name for a browser File, never an executable or filesystem path.
    const fileName = result.fileName.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 180);
    return { gpx: result.gpx, fileName: /\.gpx$/i.test(fileName) ? fileName : `${fileName}.gpx` };
}

/** Each request has an isolated requests.Session; no cookies or track data are persisted. */
export function run2buluHelper(url: string, signal?: AbortSignal, options: { scriptPath?: string } = {}): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(new BuluImportError('cancelled'));
    const venvPython = resolve(process.cwd(), '.venv-2bulu/bin/python3');
    const python = env.TRACEBLOOM_2BULU_PYTHON || (existsSync(venvPython) ? venvPython : 'python3');
    const script = options.scriptPath || resolve(process.cwd(), 'scripts/2bulu/import_track.py');
    if (!existsSync(script)) return Promise.reject(new BuluImportError('missing_dependency'));
    return new Promise((accept, reject) => {
        const processGroup = process.platform !== 'win32';
        const child = spawn(python, [script], {
            stdio: ['pipe', 'pipe', 'pipe'], shell: false, detached: processGroup,
            env: {
                ...process.env, PYTHONUNBUFFERED: '1',
                TRACEBLOOM_2BULU_NODE: env.TRACEBLOOM_2BULU_NODE || process.execPath,
                ...(env.TRACEBLOOM_2BULU_PROXY ? { TRACEBLOOM_2BULU_PROXY: env.TRACEBLOOM_2BULU_PROXY } : {}),
            },
        });
        let outputBytes = 0;
        const chunks: Buffer[] = [];
        let settled = false;
        const terminate = () => {
            try {
                if (processGroup && child.pid) process.kill(-child.pid, 'SIGKILL');
                else child.kill('SIGKILL');
            } catch { /* The helper may already have exited. */ }
        };
        const finish = (error?: BuluImportError, result?: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            if (error) { terminate(); reject(error); }
            else accept(result);
        };
        const abort = () => finish(new BuluImportError('cancelled'));
        const timer = setTimeout(() => finish(new BuluImportError('timeout')), HELPER_TIMEOUT_MS);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        child.on('error', () => finish(new BuluImportError('missing_dependency')));
        child.stdin.on('error', () => { /* Exit/error events provide a sanitized failure. */ });
        child.stdout.on('data', (chunk: Buffer) => {
            outputBytes += chunk.byteLength;
            if (outputBytes > MAX_OUTPUT_BYTES) finish(new BuluImportError('too_large'));
            else chunks.push(chunk);
        });
        // Drain without logging upstream details, cookies, or challenge credentials.
        child.stderr.resume();
        child.on('close', (exitCode) => {
            if (settled) return;
            try {
                const result: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                if (exitCode !== 0 && (!record(result) || result.ok !== false)) finish(new BuluImportError('upstream_error'));
                else finish(undefined, result);
            }
            catch { finish(new BuluImportError('upstream_error')); }
        });
        child.stdin.end(JSON.stringify({ url }));
    });
}

export function create2buluImporter(runner: HelperRunner = run2buluHelper, maxConcurrent = 2) {
    let active = 0;
    return async (input: string, signal?: AbortSignal): Promise<BuluTrackImport> => {
        const url = parse2buluTrackLink(input);
        if (!url) throw new BuluImportError('invalid_url');
        if (signal?.aborted) throw new BuluImportError('cancelled');
        if (active >= maxConcurrent) throw new BuluImportError('busy');
        active++;
        try { return parseHelperResult(await runner(url, signal)); }
        finally { active--; }
    };
}

export const import2buluTrack = create2buluImporter();

async function readBody(request: Request): Promise<unknown> {
    if (Number(request.headers.get('content-length')) > MAX_REQUEST_BYTES) throw new BuluImportError('too_large');
    const reader = request.body?.getReader();
    if (!reader) throw new BuluImportError('invalid_url');
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_REQUEST_BYTES) { await reader.cancel(); throw new BuluImportError('too_large'); }
            chunks.push(value);
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
        if (error instanceof BuluImportError) throw error;
        throw new BuluImportError('invalid_url');
    } finally { reader.releaseLock(); }
}

export async function serveRouteFrame2bulu(
    event: Pick<RequestEvent, 'request' | 'url'> & { platform?: unknown },
    importer = import2buluTrack,
): Promise<Response> {
    const headers = { 'cache-control': 'private, no-store' };
    const origin = event.request.headers.get('origin');
    if ((origin && origin !== event.url.origin) || event.request.headers.get('sec-fetch-site') === 'cross-site') {
        return json({ code: 'invalid_url' }, { status: 403, headers });
    }
    if (!event.request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
        return json({ code: 'invalid_url' }, { status: 415, headers });
    }
    // adapter-node exposes the IncomingMessage as platform.req. Its Fetch
    // Request signal only covers an interrupted upload, so also observe the
    // socket while waiting for the helper after the JSON body has ended.
    const socket = record(event.platform) && event.platform.req instanceof IncomingMessage
        ? event.platform.req.socket : undefined;
    const disconnected = new AbortController();
    const disconnect = () => disconnected.abort(new DOMException('Client disconnected', 'AbortError'));
    socket?.once('close', disconnect);
    if (socket?.destroyed) disconnect();
    const signal = socket ? AbortSignal.any([event.request.signal, disconnected.signal]) : event.request.signal;
    try {
        const body = await readBody(event.request);
        if (!record(body) || typeof body.url !== 'string' || Object.keys(body).some(key => key !== 'url')) {
            throw new BuluImportError('invalid_url');
        }
        const result = await importer(body.url, signal);
        return json(result, { headers });
    } catch (error) {
        const code = error instanceof BuluImportError ? error.code : 'upstream_error';
        return json({ code }, {
            status: FAILURE_STATUS[code],
            headers: code === 'busy' ? { ...headers, 'retry-after': '5' } : headers,
        });
    } finally { socket?.removeListener('close', disconnect); }
}
