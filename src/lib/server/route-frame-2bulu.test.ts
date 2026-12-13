import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest, type ClientRequest } from 'node:http';
import { once } from 'node:events';
import { getRequest } from '@sveltejs/kit/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const privateEnv = vi.hoisted(() => ({} as Record<string, string>));
vi.mock('$env/dynamic/private', () => ({ env: privateEnv }));
import { BuluImportError, create2buluImporter, run2buluHelper as runHelper, serveRouteFrame2bulu } from './route-frame-2bulu';

const link = 'https://www.2bulu.com/track/track_detail.htm?trackId=123';
const track = { gpx: '<gpx><trk/></gpx>', fileName: 'Test.gpx' };
const success = { ok: true, ...track };
const temporaryDirectories: string[] = [];
let helperPath: string | undefined;

function run2buluHelper(url: string, signal?: AbortSignal) {
    return runHelper(url, signal, { scriptPath: helperPath });
}

function event(body: unknown = { url: link }, headers: Record<string, string> = {}, signal?: AbortSignal) {
    const url = new URL('https://tracebloom.test/tools/route-frame/import/2bulu');
    return { url, request: new Request(url, {
        method: 'POST', headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body), signal,
    }) };
}

function helperScript(source: string) {
    const directory = mkdtempSync(join(tmpdir(), 'tracebloom-2bulu-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'helper.cjs');
    writeFileSync(path, source);
    privateEnv.TRACEBLOOM_2BULU_PYTHON = process.execPath;
    helperPath = path;
}

beforeEach(() => { helperPath = undefined; for (const key of Object.keys(privateEnv)) delete privateEnv[key]; });
afterEach(() => {
    vi.useRealTimers();
    for (const path of temporaryDirectories.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('2bulu importer contract', () => {
    it('validates a share URL before running the helper and sanitizes browser file names', async () => {
        const runner = vi.fn().mockResolvedValue({ ...success, fileName: '../a\u0000' });
        const importer = create2buluImporter(runner);
        await expect(importer('https://example.test/')).rejects.toMatchObject({ code: 'invalid_url' });
        expect(runner).not.toHaveBeenCalled();
        expect(await importer(`My track ${link}&utm_source=app`)).toEqual({ ...track, fileName: '.._a_.gpx' });
        expect(runner).toHaveBeenCalledWith(link, undefined);
    });

    it('preserves known helper failure codes and hides malformed or unknown upstream responses', async () => {
        for (const code of ['challenge_required', 'authentication_required', 'not_found', 'missing_dependency', 'too_large']) {
            await expect(create2buluImporter(async () => ({ ok: false, code, message: 'secret details' }))(link)).rejects.toMatchObject({ code, message: code });
        }
        for (const result of [null, {}, { ok: true, fileName: 'a.gpx' }, { ok: false, code: 'secret details' }, { ...success, gpx: '' }]) {
            await expect(create2buluImporter(async () => result)(link)).rejects.toMatchObject({ code: 'upstream_error' });
        }
        await expect(create2buluImporter(async () => ({ ...success, gpx: 'x'.repeat(20 * 1024 * 1024 + 1) }))(link)).rejects.toMatchObject({ code: 'too_large' });
    });

    it('limits concurrent downloads and frees the slot after a failure', async () => {
        let finish!: (value: unknown) => void;
        const runner = vi.fn(() => new Promise(resolve => { finish = resolve; }));
        const importer = create2buluImporter(runner, 1);
        const first = importer(link);
        await expect(importer(link)).rejects.toMatchObject({ code: 'busy' });
        finish({ ok: false, code: 'not_found' });
        await expect(first).rejects.toMatchObject({ code: 'not_found' });
        const second = importer(link);
        finish(success);
        await expect(second).resolves.toEqual(track);
    });
});

describe('2bulu Python process bridge', () => {
    it('sends data through stdin without a shell and reads the complete JSON result', async () => {
        helperScript(`let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{const data=JSON.parse(input);process.stdout.write(JSON.stringify({ok:true,gpx:data.url,fileName:process.env.TRACEBLOOM_2BULU_NODE}));});`);
        await expect(run2buluHelper(link)).resolves.toEqual({ ok: true, gpx: link, fileName: process.execPath });
    });

    it('reports missing dependencies and invalid helper output without exposing stderr', async () => {
        helperPath = '/definitely-missing/tracebloom.py';
        await expect(run2buluHelper(link)).rejects.toMatchObject({ code: 'missing_dependency' });
        helperScript(`process.stderr.write('secret');process.stdout.write('not JSON');`);
        await expect(run2buluHelper(link)).rejects.toMatchObject({ code: 'upstream_error' });
        helperScript(`process.stdout.write(JSON.stringify({ok:false,code:'challenge_required'}));process.exitCode=1;`);
        await expect(run2buluHelper(link)).resolves.toEqual({ ok: false, code: 'challenge_required' });
    });

    it('cancels an in-flight helper when the caller aborts', async () => {
        helperScript(`setInterval(()=>{},1000);`);
        const controller = new AbortController();
        const pending = run2buluHelper(link, controller.signal);
        const rejection = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
        controller.abort();
        await rejection;
        await expect(run2buluHelper(link, controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
    });

    it('terminates helpers at the deadline', async () => {
        helperScript(`setInterval(()=>{},1000);`);
        vi.useFakeTimers();
        const pending = run2buluHelper(link);
        const rejection = expect(pending).rejects.toMatchObject({ code: 'timeout' });
        await vi.advanceTimersByTimeAsync(90_000);
        await rejection;
    });
});

describe('2bulu import HTTP handler', () => {
    it('cancels a waiting importer on a real HTTP disconnect after the request body has ended', async () => {
        let started!: () => void;
        const importing = new Promise<void>(resolve => { started = resolve; });
        let observedAbort!: () => void;
        const aborted = new Promise<void>(resolve => { observedAbort = resolve; });
        let finished!: () => void;
        const handled = new Promise<void>(resolve => { finished = resolve; });
        let uploadEnded = false;
        let importerSignal: AbortSignal | undefined;
        let cleanup: ReturnType<typeof vi.spyOn> | undefined;
        const runner = vi.fn().mockImplementationOnce((_url: string, signal: AbortSignal) => new Promise((_resolve, reject) => {
            importerSignal = signal;
            signal.addEventListener('abort', () => {
                observedAbort();
                reject(new BuluImportError('cancelled'));
            }, { once: true });
            started();
        })).mockResolvedValue(success);
        const importer = create2buluImporter(runner, 1);
        const server = createServer(async (request, response) => {
            try {
                const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
                const fetchRequest = await getRequest({ request, base: origin });
                cleanup = vi.spyOn(request.socket, 'removeListener');
                const bodyEnded = () => { uploadEnded = request.readableEnded; };
                request.once('end', bodyEnded);
                const result = await serveRouteFrame2bulu({
                    request: fetchRequest, url: new URL(fetchRequest.url), platform: { req: request },
                }, importer);
                if (!response.destroyed) {
                    response.writeHead(result.status);
                    response.end(await result.text());
                }
            } finally { finished(); }
        });
        let client: ClientRequest | undefined;
        try {
            server.listen(0, '127.0.0.1');
            await once(server, 'listening');
            const port = (server.address() as { port: number }).port;
            client = httpRequest(`http://127.0.0.1:${port}/tools/route-frame/import/2bulu`, {
                method: 'POST', headers: { 'content-type': 'application/json' },
            });
            client.on('error', () => { /* A destroyed client has no response to consume. */ });
            client.end(JSON.stringify({ url: link }));
            await importing;
            // IncomingMessage's normal end/close is not a disconnected client.
            await new Promise(resolve => setImmediate(resolve));
            expect(uploadEnded).toBe(true);
            expect(importerSignal?.aborted).toBe(false);
            client.destroy();
            await aborted;
            await handled;
            expect(importerSignal?.aborted).toBe(true);
            expect(cleanup).toHaveBeenCalledWith('close', expect.any(Function));
            await expect(importer(link)).resolves.toEqual(track);
        } finally {
            client?.destroy();
            server.closeAllConnections();
            await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        }
    });

    it('returns the browser import contract without caching source data', async () => {
        const importer = vi.fn().mockResolvedValue(track);
        const response = await serveRouteFrame2bulu(event(), importer);
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(await response.json()).toEqual(track);
        expect(importer).toHaveBeenCalledWith(link, expect.any(AbortSignal));
    });

    it('allows a WeChat import only from the project frame with a compatible origin', async () => {
        const importer = vi.fn().mockResolvedValue(track);
        const headers = {
            'sec-fetch-site': 'cross-site', origin: 'https://servicewechat.com',
            referer: 'https://servicewechat.com/wx5fd72b1d3256119b/devtools/page-frame.html',
        };
        const accepted = await serveRouteFrame2bulu(event({ url: link }, headers), importer);
        expect(accepted.status).toBe(200);
        const rejected = await serveRouteFrame2bulu(event({ url: link }, { ...headers, origin: 'https://other.test' }), importer);
        expect(rejected.status).toBe(403);
        expect(importer).toHaveBeenCalledTimes(1);
    });

    it('rejects cross-site, oversized, malformed and non-JSON requests before downloading', async () => {
        const importer = vi.fn();
        const cases = [
            { request: event({ url: link }, { origin: 'https://evil.test' }), status: 403 },
            { request: event({ url: link }, { 'sec-fetch-site': 'cross-site' }), status: 403 },
            { request: event({ url: link }, { 'content-type': 'text/plain' }), status: 415 },
            { request: event({ url: link }, { 'content-length': '8193' }), status: 413 },
            { request: event({ url: 'x'.repeat(8_193) }), status: 413 },
            { request: event('{'), status: 400 },
            { request: event({ url: link, secret: 'ignored' }), status: 400 },
            { request: event({ url: 123 }), status: 400 },
        ];
        for (const testCase of cases) expect((await serveRouteFrame2bulu(testCase.request, importer)).status).toBe(testCase.status);
        expect(importer).not.toHaveBeenCalled();
    });

    it('returns sanitized status codes and a retry interval for a busy importer', async () => {
        for (const [code, status] of [['busy', 429], ['timeout', 504], ['missing_dependency', 503], ['not_found', 404]] as const) {
            const response = await serveRouteFrame2bulu(event(), async () => { throw new BuluImportError(code); });
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ code });
            if (code === 'busy') expect(response.headers.get('retry-after')).toBe('5');
        }
        const response = await serveRouteFrame2bulu(event(), async () => { throw new Error('private source detail'); });
        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ code: 'upstream_error' });
    });
});
