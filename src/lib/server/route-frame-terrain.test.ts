import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let terrain: typeof import('./route-frame-terrain');
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const webp = new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
const params = { provider: 'terrarium', z: '12', x: '3340', y: '1565' };
const metadata = (overrides: Record<string, unknown> = {}) => ({
    tiles: ['https://api.maptiler.com/tiles/terrain-rgb-v2/{z}/{x}/{y}.webp?key=upstream-secret'],
    minzoom: 0, maxzoom: 14, tileSize: 512,
    attribution: '<a href="https://www.maptiler.com">© MapTiler</a> &amp; contributors', ...overrides,
});
const image = (bytes: Uint8Array = png, headers: HeadersInit = { 'content-type': 'image/png' }) => new Response(new Uint8Array(bytes).buffer, { headers });
const fetcher = () => vi.fn<typeof fetch>().mockImplementation(async input => String(input).includes('tiles.json') ? Response.json(metadata()) : image());

/** A complete 256px Terrarium PNG distinguishes restored DEM data from a signature-only corrupt body. */
function measuredPng(): Uint8Array {
    const raw = new Uint8Array(256 * (256 * 3 + 1));
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const offset = y * (256 * 3 + 1) + 1 + x * 3;
        raw[offset] = 128; raw[offset + 1] = 20; raw[offset + 2] = 128;
    }
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, 256); view.setUint32(4, 256); header[8] = 8; header[9] = 2;
    const chunk = (name: string, data: Uint8Array): Uint8Array => {
        const result = new Uint8Array(data.length + 12), chunkView = new DataView(result.buffer);
        chunkView.setUint32(0, data.length);
        result.set([...name].map(character => character.charCodeAt(0)), 4); result.set(data, 8);
        let crc = 0xffffffff;
        for (let index = 4; index < data.length + 8; index++) {
            crc ^= result[index];
            for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1;
        }
        chunkView.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
        return result;
    };
    const chunks = [png.slice(0, 8), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())];
    const bytes = new Uint8Array(chunks.reduce((sum, value) => sum + value.length, 0));
    let offset = 0;
    for (const data of chunks) { bytes.set(data, offset); offset += data.length; }
    return bytes;
}

async function expectFailure(response: Response, status: number, code: string) {
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ code, message: code });
}

beforeEach(async () => {
    vi.resetModules();
    terrain = await import('./route-frame-terrain');
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('same-origin route-frame terrain sources', () => {
    it('selects domestic geographic terrain without contacting overseas metadata or exposing keys', async () => {
        const fetch = fetcher();
        const response = await terrain.serveRouteFrameTerrainSources({
            fetch, base: '/trace', region: 'china', privateKey: 'maptiler-secret',
            tiandituPrivateKey: ' private-tdt-secret ', tiandituPublicKey: 'public-tdt-secret',
        });
        const payload = await response.json();
        expect(payload).toEqual({
            provider: 'tianditu', configuredProvider: 'tianditu', encoding: 'tianditu-int16',
            tileSize: 150, tiling: 'geographic', minZoom: 1, maxZoom: 12, attribution: '© 天地图',
            template: '/trace/tools/route-frame/terrain/tianditu/{z}/{x}/{y}',
        });
        expect(JSON.stringify(payload)).not.toMatch(/secret|tk=|tianditu\.gov/);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('keeps global selection independent of the domestic key and falls back when it is absent', async () => {
        const fetch = fetcher();
        expect(await (await terrain.serveRouteFrameTerrainSources({ fetch, tiandituPrivateKey: 'tdt-secret' })).json()).toMatchObject({ provider: 'terrarium' });
        expect(await (await terrain.serveRouteFrameTerrainSources({ fetch, region: 'china', privateKey: 'maptiler-secret', tiandituPrivateKey: ' ' })).json()).toMatchObject({ provider: 'maptiler' });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('uses the keyless source without any upstream request and honours the app base', async () => {
        const fetch = fetcher();
        const response = await terrain.serveRouteFrameTerrainSources({ fetch, base: '/trace', privateKey: ' ', publicKey: '' });
        expect(await response.json()).toEqual({
            provider: 'terrarium', configuredProvider: 'terrarium', encoding: 'terrarium', tileSize: 256,
            minZoom: 0, maxZoom: 15, attribution: 'Terrain Tiles (Mapzen, AWS Open Data; USGS, NOAA)',
            template: '/trace/tools/route-frame/terrain/terrarium/{z}/{x}/{y}',
        });
        expect(fetch).not.toHaveBeenCalled();
    });

    it('keeps private/public credentials and all authenticated upstream templates out of the response', async () => {
        const fetch = fetcher();
        const response = await terrain.serveRouteFrameTerrainSources({ fetch, privateKey: ' private-secret ', publicKey: 'public-secret' });
        const payload = await response.json();
        expect(payload).toMatchObject({ provider: 'maptiler', configuredProvider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 512, minZoom: 0, maxZoom: 14 });
        expect(payload.attribution).toBe('© MapTiler & contributors');
        expect(payload.template).toBe('/tools/route-frame/terrain/maptiler/{z}/{x}/{y}');
        expect(JSON.stringify(payload)).not.toMatch(/private-secret|public-secret|upstream-secret|key=|api\.maptiler/);
        expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('key')).toBe('private-secret');
        expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
        expect(response.headers.get('cache-control')).toBe('no-store');
    });

    it('supports the existing public key when the private key is blank', async () => {
        const fetch = fetcher();
        await terrain.serveRouteFrameTerrainSources({ fetch, privateKey: ' ', publicKey: ' public-secret ' });
        expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('key')).toBe('public-secret');
    });

    it('reuses successful metadata for 24 hours and preserves it on explicit retry', async () => {
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0);
        const fetch = fetcher(), configuration = { fetch, privateKey: 'fixture-secret' };
        await terrain.serveRouteFrameTerrainSources(configuration);
        vi.setSystemTime(60_001);
        await terrain.serveRouteFrameTerrainSources(configuration);
        await terrain.serveRouteFrameTerrainSources({ ...configuration, retry: true });
        vi.setSystemTime(terrain.ROUTE_FRAME_TERRAIN_METADATA_TTL_MS - 1);
        await terrain.serveRouteFrameTerrainSources(configuration);
        expect(fetch).toHaveBeenCalledOnce();
        vi.setSystemTime(terrain.ROUTE_FRAME_TERRAIN_METADATA_TTL_MS + 1);
        await terrain.serveRouteFrameTerrainSources(configuration);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('caches metadata failure for only 60 seconds and permits an explicit retry to recover', async () => {
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0);
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response('private error', { status: 503 }))
            .mockImplementation(async () => Response.json(metadata()));
        const configuration = { fetch, privateKey: 'fixture-secret' };
        expect(await (await terrain.serveRouteFrameTerrainSources(configuration)).json()).toMatchObject({ provider: 'terrarium', configuredProvider: 'maptiler' });
        vi.setSystemTime(59_999);
        await terrain.serveRouteFrameTerrainSources(configuration);
        expect(fetch).toHaveBeenCalledOnce();
        expect(await (await terrain.serveRouteFrameTerrainSources({ ...configuration, retry: true })).json()).toMatchObject({ provider: 'maptiler' });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('expires a metadata failure without requiring manual retry', async () => {
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0);
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(null, { status: 403 }))
            .mockImplementation(async () => Response.json(metadata()));
        await terrain.serveRouteFrameTerrainSources({ fetch, privateKey: 'fixture-secret' });
        vi.setSystemTime(60_001);
        expect(await (await terrain.serveRouteFrameTerrainSources({ fetch, privateKey: 'fixture-secret' })).json()).toMatchObject({ provider: 'maptiler' });
    });

    it.each([
        { tiles: ['https://evil.test/{z}/{x}/{y}'] },
        { tiles: ['https://api.maptiler.com/other/{z}/{x}/{y}'] },
        { tiles: ['http://api.maptiler.com/tiles/terrain-rgb-v2/{z}/{x}/{y}'] },
        { maxzoom: 16 }, { tileSize: 1024 }, { minzoom: -1 },
    ])('rejects metadata that would widen the upstream allowlist or data limits: %j', async overrides => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(metadata(overrides)));
        const response = await terrain.serveRouteFrameTerrainSources({ fetch, privateKey: 'fixture-secret' });
        expect(await response.json()).toMatchObject({ provider: 'terrarium' });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('shares metadata requests while allowing one consumer to disconnect independently', async () => {
        let resolve!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(done => { resolve = done; }));
        const controller = new AbortController();
        const first = terrain.serveRouteFrameTerrainSources({ fetch, privateKey: 'fixture-secret', signal: controller.signal });
        const second = terrain.serveRouteFrameTerrainSources({ fetch, privateKey: 'fixture-secret' });
        controller.abort();
        await expectFailure(await first, 499, 'terrain_request_cancelled');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
        resolve(Response.json(metadata()));
        expect(await (await second).json()).toMatchObject({ provider: 'maptiler' });
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe('domestic Tianditu geographic DEM proxy', () => {
    const domesticParams = { provider: 'tianditu', z: '12', x: '3340', y: '580' };
    const heights = (first = -120, last = 3050) => {
        const bytes = Buffer.alloc(150 * 150 * 2);
        for (let index = 0; index < 150 * 150; index++) bytes.writeInt16LE(Math.round(first + (last - first) * index / (150 * 150 - 1)), index * 2);
        bytes.writeInt16LE(0, 2);
        return bytes;
    };
    const upstream = (data = heights()) => image(deflateSync(data), { 'content-type': 'image/tile;charset=UTF-8' });

    it('decodes all 150×150 signed little-endian samples, including valid sea level, and caches safe raw data', async () => {
        const raw = heights(), fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => upstream(raw));
        const request = { fetch, params: domesticParams, tiandituPrivateKey: ' private-secret ', tiandituPublicKey: 'public-secret' };
        const response = await terrain.serveRouteFrameTerrain(request);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('application/octet-stream');
        expect(response.headers.get('content-length')).toBe('45000');
        expect(response.headers.get('x-terrain-provider')).toBe('tianditu');
        expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(raw));
        const url = new URL(String(fetch.mock.calls[0][0]));
        expect(url.hostname).toMatch(/^t[0-7]\.tianditu\.gov\.cn$/);
        expect(url.pathname).toBe('/mapservice/swdx');
        expect(Object.fromEntries(url.searchParams)).toEqual({ T: 'elv_c', x: '3340', y: '580', l: '12', tk: 'private-secret' });
        expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
        expect(new Uint8Array(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer())).toEqual(new Uint8Array(raw));
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('accepts the legacy public key only when the private key is empty and isolates cached keys', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => upstream());
        const request = { fetch, params: domesticParams, tiandituPrivateKey: ' ', tiandituPublicKey: ' public-secret ' };
        expect((await terrain.serveRouteFrameTerrain(request)).status).toBe(200);
        expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get('tk')).toBe('public-secret');
        expect((await terrain.serveRouteFrameTerrain({ ...request, tiandituPrivateKey: 'changed-secret' })).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each([
        { z: '0', x: '0', y: '0' }, { z: '13' }, { z: '14' }, { x: '4096' }, { y: '2048' },
        { z: '1', x: '0', y: '1' }, { z: '01' }, { x: '-1' }, { y: '../580' },
    ])('rejects coordinates outside the geographic matrix or supported API levels: %j', async coordinates => {
        const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ fetch, params: { ...domesticParams, ...coordinates }, tiandituPrivateKey: 'secret' }), 400, 'invalid_terrain_coordinates');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('requires a dedicated Tianditu key before network access', async () => {
        const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ fetch, params: domesticParams, privateKey: 'maptiler-key' }), 503, 'terrain_not_configured');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['empty', 'truncated', 'checksum', 'small', 'large', 'invalid-height', 'auth-json', 'auth-json-binary'])('rejects %s without caching upstream bytes or exposing authentication details', async kind => {
        const raw = heights();
        let body: Uint8Array = deflateSync(raw);
        let type = 'image/tile';
        if (kind === 'empty') body = new Uint8Array();
        if (kind === 'truncated') body = body.subarray(0, body.length - 5);
        if (kind === 'checksum') { body = body.slice(); body[body.length - 1] ^= 1; }
        if (kind === 'small') body = deflateSync(raw.subarray(0, raw.length - 2));
        if (kind === 'large') body = deflateSync(Buffer.alloc(45002));
        if (kind === 'invalid-height') { raw.writeInt16LE(-32768, 100); body = deflateSync(raw); }
        if (kind.startsWith('auth-json')) {
            body = new TextEncoder().encode('{"code":301008,"msg":"IP不匹配 private-secret"}');
            type = kind === 'auth-json' ? 'application/json' : 'application/octet-stream';
        }
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => image(body, { 'content-type': type }));
        const request = { fetch, params: domesticParams, tiandituPrivateKey: 'private-secret' };
        await expectFailure(await terrain.serveRouteFrameTerrain(request), 502, 'terrain_upstream_invalid');
        await expectFailure(await terrain.serveRouteFrameTerrain(request), 502, 'terrain_upstream_invalid');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('replaces cached DEM on explicit retry and serves a bodyless HEAD from the decoded cache', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(upstream(heights(100, 200)))
            .mockImplementation(async () => upstream(heights(300, 400)));
        const request = { fetch, params: domesticParams, tiandituPrivateKey: 'secret' };
        const initial = await terrain.serveRouteFrameTerrain(request);
        expect(new DataView(await initial.arrayBuffer()).getInt16(0, true)).toBe(100);
        const refreshed = await terrain.serveRouteFrameTerrain({ ...request, retry: true });
        expect(refreshed.headers.get('cache-control')).toBe('no-store');
        expect(new DataView(await refreshed.arrayBuffer()).getInt16(0, true)).toBe(300);
        expect(new DataView(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer()).getInt16(0, true)).toBe(300);
        const head = await terrain.serveRouteFrameTerrain({ ...request, head: true });
        expect(head.status).toBe(200); expect(await head.text()).toBe('');
        expect(head.headers.get('content-length')).toBe('45000');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('shares one upstream task while one consumer disconnects', async () => {
        let resolve!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(done => { resolve = done; }));
        const controller = new AbortController(), request = { fetch, params: domesticParams, tiandituPrivateKey: 'secret' };
        const first = terrain.serveRouteFrameTerrain({ ...request, signal: controller.signal });
        const second = terrain.serveRouteFrameTerrain(request);
        controller.abort();
        await expectFailure(await first, 499, 'terrain_request_cancelled');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
        resolve(upstream());
        expect((await second).status).toBe(200);
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe('bounded terrain tile proxy', () => {
    it.each(['', '__proto__', 'https://evil.test', 'aws'])('rejects provider %s without a network request', async provider => {
        const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ params: { ...params, provider }, fetch }), 400, 'invalid_terrain_provider');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([{ z: '16' }, { z: '-1' }, { z: '01' }, { x: '4096' }, { y: '4096' }, { x: '../1' }, { y: '1.0' }, { x: '1e2' }, { x: undefined }])('rejects malformed XYZ %j before contacting an upstream', async coordinates => {
        const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ params: { ...params, ...coordinates }, fetch }), 400, 'invalid_terrain_coordinates');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('uses a fixed AWS source and caches only validated bytes with safe browser headers', async () => {
        const fetch = fetcher();
        const first = await terrain.serveRouteFrameTerrain({ params, fetch });
        const second = await terrain.serveRouteFrameTerrain({ params, fetch });
        expect(first.status).toBe(200); expect(second.status).toBe(200);
        expect(new Uint8Array(await first.arrayBuffer())).toEqual(png);
        expect(new Uint8Array(await second.arrayBuffer())).toEqual(png);
        expect(String(fetch.mock.calls[0][0])).toBe('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/3340/1565.png');
        expect(fetch).toHaveBeenCalledOnce();
        expect(first.headers.get('cache-control')).toBe('public, max-age=86400');
        expect(first.headers.get('content-type')).toBe('image/png');
        expect(first.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('refreshes a signature-valid corrupt cached tile and stores the restored data under its normal key', async () => {
        const corrupt = png.slice(0, 8), healthy = measuredPng();
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(image(corrupt))
            .mockImplementation(async () => image(healthy));
        const request = { params, fetch };
        expect(new Uint8Array(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer())).toEqual(corrupt);
        expect(new Uint8Array(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer())).toEqual(corrupt);
        expect(fetch).toHaveBeenCalledOnce();

        const refreshed = await terrain.serveRouteFrameTerrain({ ...request, retry: true });
        expect(refreshed.status).toBe(200);
        expect(refreshed.headers.get('cache-control')).toBe('no-store');
        expect(new Uint8Array(await refreshed.arrayBuffer())).toEqual(healthy);
        expect(String(fetch.mock.calls[1][0])).toBe('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/3340/1565.png');

        const normal = await terrain.serveRouteFrameTerrain(request);
        expect(normal.headers.get('cache-control')).toBe('public, max-age=86400');
        expect(new Uint8Array(await normal.arrayBuffer())).toEqual(healthy);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('shares forced refreshes independently of the normal cached response and a disconnected consumer', async () => {
        let resolveRefresh!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(image())
            .mockImplementation(() => new Promise(resolve => { resolveRefresh = resolve; }));
        const request = { params, fetch }, controller = new AbortController();
        await terrain.serveRouteFrameTerrain(request);
        const first = terrain.serveRouteFrameTerrain({ ...request, retry: true, signal: controller.signal });
        const second = terrain.serveRouteFrameTerrain({ ...request, retry: true });
        expect(fetch).toHaveBeenCalledTimes(2);
        expect((await terrain.serveRouteFrameTerrain(request)).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
        controller.abort();
        await expectFailure(await first, 499, 'terrain_request_cancelled');
        expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(false);
        resolveRefresh(image());
        const refreshed = await second;
        expect(refreshed.status).toBe(200);
        expect(refreshed.headers.get('cache-control')).toBe('no-store');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each([false, true])('keeps the newer forced result when an older normal task finishes last=%s', async normalFinishesLast => {
        const complete: Array<(response: Response) => void> = [];
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(resolve => { complete.push(resolve); }));
        const request = { params, fetch }, healthy = measuredPng();
        const normal = terrain.serveRouteFrameTerrain(request);
        const refresh = terrain.serveRouteFrameTerrain({ ...request, retry: true });
        expect(fetch).toHaveBeenCalledTimes(2);
        if (normalFinishesLast) {
            complete[1](image(healthy)); await refresh;
            complete[0](image()); await normal;
        } else {
            complete[0](image()); await normal;
            complete[1](image(healthy)); await refresh;
        }
        expect(new Uint8Array(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer())).toEqual(healthy);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('does not retain a failed forced task and lets the next refresh restore the normal cached tile', async () => {
        const healthy = measuredPng();
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(image())
            .mockResolvedValueOnce(new Response('private upstream error', { status: 503 }))
            .mockImplementation(async () => image(healthy));
        const request = { params, fetch };
        await terrain.serveRouteFrameTerrain(request);
        await expectFailure(await terrain.serveRouteFrameTerrain({ ...request, retry: true }), 502, 'terrain_upstream_invalid');
        const refreshed = await terrain.serveRouteFrameTerrain({ ...request, retry: true });
        expect(refreshed.status).toBe(200);
        expect(refreshed.headers.get('cache-control')).toBe('no-store');
        expect(new Uint8Array(await (await terrain.serveRouteFrameTerrain(request)).arrayBuffer())).toEqual(healthy);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('validates MapTiler metadata before using its fixed data endpoint and private credential', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async input => String(input).includes('tiles.json') ? Response.json(metadata()) : image(webp, { 'content-type': 'image/webp', 'set-cookie': 'private=value' }));
        const response = await terrain.serveRouteFrameTerrain({ params: { ...params, provider: 'maptiler' }, fetch, privateKey: 'fixture-secret' });
        expect(response.status).toBe(200);
        const upstream = new URL(String(fetch.mock.calls[1][0]));
        expect(upstream.origin).toBe('https://api.maptiler.com');
        expect(upstream.pathname).toBe('/tiles/terrain-rgb-v2/12/3340/1565.webp');
        expect(upstream.searchParams.get('key')).toBe('fixture-secret');
        expect(response.headers.has('set-cookie')).toBe(false);
        expect([...response.headers.values()].join(' ')).not.toContain('fixture-secret');
    });

    it('does not expose unconfigured MapTiler tiles or silently replace their provider', async () => {
        const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ params: { ...params, provider: 'maptiler' }, fetch }), 503, 'terrain_not_configured');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('serves an already validated tile even when its source metadata has expired and the upstream is unavailable', async () => {
        vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0);
        const fetch = fetcher(), configuration = { fetch, privateKey: 'fixture-secret' };
        await terrain.serveRouteFrameTerrainSources(configuration);
        vi.setSystemTime(1000);
        const request = { ...configuration, params: { ...params, provider: 'maptiler' } };
        expect((await terrain.serveRouteFrameTerrain(request)).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
        fetch.mockRejectedValue(new Error('fixture-secret upstream unavailable'));
        vi.setSystemTime(terrain.ROUTE_FRAME_TERRAIN_METADATA_TTL_MS + 1);
        expect((await terrain.serveRouteFrameTerrain(request)).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('shares the entire MapTiler miss task before metadata resolves, independently of its first consumer', async () => {
        let resolveMetadata!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(input => String(input).includes('tiles.json')
            ? new Promise(done => { resolveMetadata = done; }) : Promise.resolve(image()));
        const request = { params: { ...params, provider: 'maptiler' }, fetch, privateKey: 'fixture-secret' };
        const controller = new AbortController();
        const first = terrain.serveRouteFrameTerrain({ ...request, signal: controller.signal });
        const second = terrain.serveRouteFrameTerrain(request);
        controller.abort();
        await expectFailure(await first, 499, 'terrain_request_cancelled');
        resolveMetadata(Response.json(metadata()));
        expect((await second).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2); // One metadata request and one shared tile.
    });

    it('shares one upstream request across consumers and keeps its successful result after a disconnect', async () => {
        let resolve!: (response: Response) => void;
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(done => { resolve = done; }));
        const controller = new AbortController();
        const first = terrain.serveRouteFrameTerrain({ params, fetch, signal: controller.signal });
        const second = terrain.serveRouteFrameTerrain({ params, fetch });
        controller.abort();
        await expectFailure(await first, 499, 'terrain_request_cancelled');
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
        resolve(image());
        expect((await second).status).toBe(200);
        expect((await terrain.serveRouteFrameTerrain({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('does not start work for an already disconnected consumer', async () => {
        const controller = new AbortController(); controller.abort(); const fetch = fetcher();
        await expectFailure(await terrain.serveRouteFrameTerrain({ params, fetch, signal: controller.signal }), 499, 'terrain_request_cancelled');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['text/html', 'application/json', 'image/svg+xml', 'image/jpeg'])('rejects %s and does not cache the failed request', async contentType => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(image(png, { 'content-type': contentType })).mockImplementation(async () => image());
        await expectFailure(await terrain.serveRouteFrameTerrain({ params, fetch }), 502, 'terrain_upstream_invalid');
        expect((await terrain.serveRouteFrameTerrain({ params, fetch })).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('rejects an error payload disguised as a DEM image without forwarding its contents', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('fixture-secret raw provider error', { headers: { 'content-type': 'image/png' } }));
        await expectFailure(await terrain.serveRouteFrameTerrain({ params, fetch }), 502, 'terrain_upstream_invalid');
    });

    it('bounds declared and streamed response sizes and cancels rejected bodies', async () => {
        for (const declared of [true, false]) {
            const cancel = vi.fn();
            const body = new ReadableStream<Uint8Array>({
                start(controller) { if (!declared) controller.enqueue(new Uint8Array(terrain.ROUTE_FRAME_TERRAIN_MAX_BYTES + 1)); }, cancel,
            });
            const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(body, { headers: { 'content-type': 'image/png', ...(declared ? { 'content-length': String(terrain.ROUTE_FRAME_TERRAIN_MAX_BYTES + 1) } : {}) } }));
            await expectFailure(await terrain.serveRouteFrameTerrain({ params, fetch }), 502, 'terrain_upstream_invalid');
            expect(cancel).toHaveBeenCalledOnce();
        }
    });

    it('preserves an upstream rate-limit status without caching or forwarding secrets', async () => {
        const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('private response fixture-secret', { status: 429 }));
        await expectFailure(await terrain.serveRouteFrameTerrain({ params, fetch }), 429, 'terrain_upstream_rate_limited');
    });

    it('bounds both an ignored-abort fetch and a stalled body with sanitized timeout responses', async () => {
        vi.useFakeTimers();
        for (const stalledBody of [false, true]) {
            const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => stalledBody
                ? Promise.resolve(new Response(new ReadableStream<Uint8Array>(), { headers: { 'content-type': 'image/png' } }))
                : new Promise(() => {}));
            const pending = terrain.serveRouteFrameTerrain({ params, fetch });
            await vi.advanceTimersByTimeAsync(terrain.ROUTE_FRAME_TERRAIN_TIMEOUT_MS);
            await expectFailure(await pending, 504, 'terrain_upstream_timeout');
            expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
        }
    });

    it('evicts the least recently used tiles when the in-memory byte budget is reached', async () => {
        const bytes = new Uint8Array(terrain.ROUTE_FRAME_TERRAIN_MAX_BYTES); bytes.set(png);
        const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => image(bytes));
        const at = (x: number) => ({ ...params, z: '10', x: String(x), y: '423' });
        for (let x = 0; x < 16; x++) expect((await terrain.serveRouteFrameTerrain({ params: at(x), fetch })).status).toBe(200);
        await terrain.serveRouteFrameTerrain({ params: at(0), fetch });
        await terrain.serveRouteFrameTerrain({ params: at(16), fetch });
        await terrain.serveRouteFrameTerrain({ params: at(0), fetch });
        expect(fetch).toHaveBeenCalledTimes(17);
        await terrain.serveRouteFrameTerrain({ params: at(1), fetch });
        expect(fetch).toHaveBeenCalledTimes(18);
    });

    it('provides HEAD without a body for both success and failure', async () => {
        const fetch = fetcher();
        const success = await terrain.serveRouteFrameTerrain({ params, fetch, head: true });
        expect(success.status).toBe(200); expect(await success.text()).toBe('');
        expect(success.headers.get('content-length')).toBe(String(png.length));
        const failure = await terrain.serveRouteFrameTerrain({ params: { ...params, provider: 'unknown' }, fetch, head: true });
        expect(failure.status).toBe(400); expect(await failure.text()).toBe('');
        expect(await (await terrain.serveRouteFrameTerrainSources({ fetch, head: true })).text()).toBe('');
    });
});
