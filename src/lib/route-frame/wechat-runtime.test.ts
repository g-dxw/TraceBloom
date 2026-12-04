import { afterEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
    configureMiniappRuntime, createMiniappCanvas, MiniappImage, miniappDocument, miniappFetch,
    resolveMiniappRequestUrl, type MiniappCanvas, type MiniappNativeImage, type MiniappWxApi,
} from '../../../miniprogram/src/core/runtime';
import { MiniappAbortController, MiniappBlob, MiniappResponse } from '../../../miniprogram/src/core/primitives';
import { MiniappTextDecoder, MiniappTextEncoder } from '../../../miniprogram/src/core/utf8';
import { createMiniappDesign, prepareMiniappTrack, readMiniappTrackFile, renderMiniappPoster } from '../../../miniprogram/src/core';

const API_BASE = 'https://trace-bloom.example';
const encode = (value: string) => new MiniappTextEncoder().encode(value).buffer as ArrayBuffer;
const GPX = `<?xml version="1.0"?><gpx version="1.1"><trk><name>南川笋人天梯</name><trkseg>
<trkpt lat="29.001" lon="107.001"><ele>1000</ele><time>2026-12-03T01:00:00Z</time></trkpt>
<trkpt lat="29.002" lon="107.002"><ele>1100</ele><time>2026-12-03T01:10:00Z</time></trkpt>
<trkpt lat="29.003" lon="107.003"><ele>1200</ele><time>2026-12-03T01:20:00Z</time></trkpt>
</trkseg></trk></gpx>`;

function nativeFixture(onRequest?: (options: Parameters<MiniappWxApi['request']>[0]) => void) {
    const files = new Map<string, ArrayBuffer>();
    const requests: Array<Parameters<MiniappWxApi['request']>[0]> = [];
    const abort = vi.fn();
    const nativeImages: MiniappNativeImage[] = [];
    const drawImage = vi.fn();
    const putImageData = vi.fn();
    const lineTo = vi.fn();
    const fill = vi.fn();
    const canvases: MiniappCanvas[] = [];
    const fs = {
        readFile: vi.fn((options: Parameters<ReturnType<MiniappWxApi['getFileSystemManager']>['readFile']>[0]) => {
            const data = files.get(options.filePath);
            if (data) options.success({ data }); else options.fail({});
        }),
        writeFileSync: vi.fn(), unlink: vi.fn(),
    };
    const wxApi: MiniappWxApi = {
        env: { USER_DATA_PATH: 'wxfile://usr' },
        getFileSystemManager: () => fs,
        request: options => { requests.push(options); onRequest?.(options); return { abort }; },
        createOffscreenCanvas: options => {
            const properties: Record<string, unknown> = {
                drawImage, putImageData, lineTo, fill,
                createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
                measureText: (text: string) => ({ width: text.length * 1.5 }),
                createLinearGradient: () => ({ addColorStop: vi.fn() }),
                createRadialGradient: () => ({ addColorStop: vi.fn() }),
            };
            const context = new Proxy(properties, { get: (target, key) => {
                if (!(key in target)) target[String(key)] = vi.fn();
                return target[String(key)];
            } }) as unknown as CanvasRenderingContext2D;
            const canvas: MiniappCanvas = {
                width: options.width, height: options.height, getContext: () => context,
                createImage: () => {
                    let source = '';
                    const image: MiniappNativeImage = {
                        width: 80, height: 120, onload: null, onerror: null,
                        get src() { return source; },
                        set src(value: string) { source = value; if (value) queueMicrotask(() => image.onload?.()); },
                    };
                    nativeImages.push(image);
                    return image;
                },
            };
            canvases.push(canvas);
            return canvas;
        },
    };
    configureMiniappRuntime(wxApi, { apiBase: API_BASE });
    return { wxApi, requests, abort, files, fs, canvases, nativeImages, drawImage, putImageData, lineTo, fill };
}

afterEach(() => vi.unstubAllGlobals());

describe('native UTF-8 and response compatibility', () => {
    it('keeps Chinese and astral characters intact across every chunk boundary', () => {
        const text = '\ufeff南川笋人天梯 · 🏔️';
        const bytes = new MiniappTextEncoder().encode(text);
        const decoder = new MiniappTextDecoder();
        const chunks = [...bytes].map(value => decoder.decode(Uint8Array.of(value), { stream: true }));
        expect(chunks.join('') + decoder.decode()).toBe(text.slice(1));
        expect(new MiniappTextEncoder().encode('\ud800')).toEqual(Uint8Array.of(0xef, 0xbf, 0xbd));
    });

    it('encodes and decodes a near-limit XML string without a growing byte-number array', () => {
        const source = '<gpx>' + 'a'.repeat(20 * 1024 * 1024 - 32) + '南川🏔\ud800</gpx>';
        const bytes = new MiniappTextEncoder().encode(source);
        expect(bytes.byteLength).toBe(Buffer.byteLength(source, 'utf8'));
        expect(new MiniappTextDecoder().decode(bytes)).toBe(source.replace('\ud800', '\ufffd'));
        const first = new Uint8Array([1, 2]);
        const blob = new MiniappBlob([first]);
        first[0] = 9;
        expect(blob.bytes).toEqual(new Uint8Array([1, 2]));
    });

    it('does not swallow invalid UTF-8 and reports truncated final characters', () => {
        const bytes = Uint8Array.of(0xe4, 0xb8);
        const decoder = new MiniappTextDecoder();
        expect(decoder.decode(bytes, { stream: true })).toBe('');
        expect(decoder.decode()).toBe('\ufffd');
        expect(new MiniappTextDecoder().decode(Uint8Array.of(0xe0, 0x80, 0x61))).toBe('\ufffd\ufffda');
        expect(() => new MiniappTextDecoder('utf-8', { fatal: true }).decode(bytes)).toThrow('Invalid UTF-8');
    });

    it('preserves byte size, body headers, HTTP status and one-time response consumption', async () => {
        expect(new MiniappBlob(['南川🏔']).size).toBe(10);
        const response = new MiniappResponse(encode('{"name":"南川"}'), { status: 429, headers: { 'Retry-After': '2' } });
        expect(response.ok).toBe(false);
        expect(response.headers.get('retry-after')).toBe('2');
        expect(await response.clone().json()).toEqual({ name: '南川' });
        expect(await response.json()).toEqual({ name: '南川' });
        await expect(response.arrayBuffer()).rejects.toThrow('already consumed');
    });
});

describe('mini-program map-only requests', () => {
    it('routes tiles through the configured server and never accepts arbitrary external URLs', async () => {
        const fixture = nativeFixture();
        const metadata = await miniappFetch('https://tiles.openfreemap.org/planet');
        expect(await metadata.json()).toEqual({ tiles: ['https://tiles.openfreemap.org/miniapp/{z}/{x}/{y}.pbf'] });
        expect(fixture.requests).toHaveLength(0);
        const pending = miniappFetch('https://tiles.openfreemap.org/miniapp/12/3333/1444.pbf');
        expect(fixture.requests[0].url).toBe(`${API_BASE}/tools/route-frame/vector/12/3333/1444`);
        fixture.requests[0].success({ statusCode: 200, data: Uint8Array.of(1, 2).buffer });
        expect(new Uint8Array(await (await pending).arrayBuffer())).toEqual(Uint8Array.of(1, 2));
        expect(resolveMiniappRequestUrl('/tools/route-frame/terrain/sources?region=china')).toBe(`${API_BASE}/tools/route-frame/terrain/sources?region=china`);
        for (const url of ['https://attacker.example/tools/route-frame/x', '//attacker.example/x', '/tools/route-frame/../../secrets', '/tools/route-frame/%2e%2e/secrets']) {
            await expect(miniappFetch(url)).rejects.toThrow('MINIAPP_REMOTE_REQUEST_BLOCKED');
        }
        await expect(miniappFetch('/tools/route-frame/x', { method: 'POST', body: 'private track' })).rejects.toThrow('MINIAPP_REMOTE_REQUEST_BLOCKED');
    });

    it('settles cancellation even when native request abort never calls fail', async () => {
        const fixture = nativeFixture();
        const before = new MiniappAbortController();
        before.abort();
        await expect(miniappFetch('/tools/route-frame/terrain/sources', { signal: before.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.requests).toHaveLength(0);
        const during = new MiniappAbortController();
        const pending = miniappFetch('/tools/route-frame/terrain/sources', { signal: during.signal });
        during.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.abort).toHaveBeenCalledOnce();
        fixture.requests[0].success({ statusCode: 200, data: encode('{}') });
    });
});

describe('local track and native canvas bridge', () => {
    // Bundling plus three full-size renders needs headroom on shared CI runners.
    it('loads and extracts local KMZ in a browser bundle with no DOM or browser globals', async () => {
        const root = process.cwd();
        const built = await build({
            absWorkingDir: root,
            entryPoints: ['miniprogram/src/core/index.ts'], bundle: true, write: false,
            platform: 'browser', format: 'cjs', target: ['es2020'],
            inject: [path.join(root, 'miniprogram/src/core/browser-globals.ts')],
            alias: { '$lib': path.join(root, 'src/lib'), '$app/paths': path.join(root, 'miniprogram/src/core/app-paths.ts') },
        });
        const fixture = nativeFixture(options => {
            const resource = new URL(options.url).pathname;
            if (resource === '/tools/route-frame/terrain/sources') {
                options.success({ statusCode: 200, data: encode(JSON.stringify({
                    provider: 'tianditu', encoding: 'tianditu-int16', tileSize: 150, tiling: 'geographic', minZoom: 1, maxZoom: 12,
                    template: '/tools/route-frame/terrain/tianditu/{z}/{x}/{y}', attribution: 'Native DEM fixture',
                })) });
                return;
            }
            if (resource.startsWith('/tools/route-frame/terrain/tianditu/')) {
                const data = new ArrayBuffer(150 * 150 * 2), view = new DataView(data);
                for (let index = 0; index < 150 * 150; index++) view.setInt16(index * 2, 1000 + index % 150 * 2 + Math.floor(index / 150), true);
                options.success({ statusCode: 200, data });
                return;
            }
            try {
                const file = readFileSync(path.join(root, 'static', resource));
                options.success({ statusCode: 200, data: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) });
            } catch { options.success({ statusCode: 404, data: new ArrayBuffer(0) }); }
        });
        const sandbox = { module: { exports: {} }, setTimeout, clearTimeout, ArrayBuffer, Uint8Array, DataView };
        runInNewContext(built.outputFiles[0].text, sandbox);
        const core = sandbox.module.exports as typeof import('../../../miniprogram/src/core');
        core.configureMiniappRuntime(fixture.wxApi, { apiBase: API_BASE });
        const zip = new JSZip();
        zip.file('doc.kml', '<kml><Document><name>小程序中文轨迹</name><Placemark><LineString><coordinates>113,39,2000 113.01,39.01,2200</coordinates></LineString></Placemark></Document></kml>');
        const archive = await zip.generateAsync({ type: 'arraybuffer' });
        fixture.files.set('wxfile://bundle.kmz', archive);
        const track = await core.readMiniappTrackFile({ name: '中文.kmz', path: 'wxfile://bundle.kmz', size: archive.byteLength });
        expect(track.name).toBe('小程序中文轨迹');
        const canvas = await core.renderMiniappPoster(track, { ...core.createMiniappDesign(track), showMap: false, showStats: false });
        expect([canvas.width, canvas.height]).toEqual([1200, 1800]);
        expect(sandbox).not.toHaveProperty('document');
        expect(sandbox).not.toHaveProperty('fetch');
        expect(sandbox).not.toHaveProperty('Blob');
        const map: string[] = [], terrain: string[] = [], contours: string[] = [];
        const failures: string[] = [];
        const sample = core.createSampleTrack();
        await core.renderMiniappPoster(sample, {
            ...core.createMiniappDesign(sample), showStats: false, showTerrainOverlay: true, showContours: true,
        }, {
            onMapStatus: status => map.push(status),
            onTerrainOverlayStatus: status => terrain.push(status),
            onContourStatus: status => contours.push(status),
            onTerrainOverlayFailure: failure => failures.push(failure),
        });
        expect(map).toEqual(['loading', 'ready']);
        expect(terrain, JSON.stringify({ failures, requests: fixture.requests.map(request => request.url) })).toEqual(['loading', 'ready']);
        expect(contours).toEqual(['loading', 'ready']);
        expect(fixture.fill).toHaveBeenCalledWith('evenodd');
        expect(fixture.lineTo.mock.calls.length).toBeGreaterThan(100);
        const terrainPixels = fixture.putImageData.mock.calls.map(args => args[0].data as Uint8ClampedArray);
        expect(terrainPixels.length).toBeGreaterThan(0);
        expect(terrainPixels.some(pixels => pixels.some(value => value > 0))).toBe(true);
        fixture.putImageData.mockClear();
        const layered: string[] = [];
        await core.renderMiniappPoster(sample, {
            ...core.createMiniappDesign(sample), showMap: false, showStats: false,
            showTerrainOverlay: true, terrainStyle: 'layered',
        }, { onTerrainOverlayStatus: status => layered.push(status) });
        expect(layered).toEqual(['loading', 'ready']);
        expect(fixture.putImageData.mock.calls.some(args => (args[0].data as Uint8ClampedArray).some(value => value > 0))).toBe(true);
    }, 20_000);

    it('reads GPX locally and retains recorded elevations, dates and statistics after visual preparation', async () => {
        const fixture = nativeFixture();
        vi.stubGlobal('Blob', MiniappBlob);
        fixture.files.set('wxfile://track.gpx', encode(GPX));
        const track = await readMiniappTrackFile({ name: '南川.gpx', path: 'wxfile://track.gpx', size: encode(GPX).byteLength });
        const statistics = { distanceKm: track.distanceKm, ascentM: track.ascentM, durationSeconds: track.durationSeconds };
        const statuses: string[] = [];
        const prepared = await prepareMiniappTrack(track, { onStatus: status => statuses.push(status) });
        expect(prepared).toMatchObject(statistics);
        expect(prepared.measurementSegments).toEqual(track.segments);
        expect(prepared.elevationSource).toBe('file');
        expect(statuses).toEqual(['elevation', 'preparing', 'ready']);
        expect(fixture.requests).toHaveLength(0);
        const design = createMiniappDesign(prepared);
        expect(design.subtitle).toContain('2026.12.03');
        expect(design.posterRatio).toBe('2:3');
        await expect(readMiniappTrackFile({ name: 'bad.txt', path: 'anything', size: 1 })).rejects.toThrow('FRAME_UNSUPPORTED_FORMAT');
        await expect(readMiniappTrackFile({ name: 'huge.gpx', path: 'anything', size: 21 * 1024 * 1024 })).rejects.toThrow('FRAME_FILE_LIMIT');
        expect(fixture.fs.readFile).toHaveBeenCalledOnce();
    });

    it('opens KMZ with the existing bounded local extractor and Chinese names', async () => {
        const fixture = nativeFixture();
        vi.stubGlobal('Blob', MiniappBlob);
        vi.stubGlobal('TextDecoder', MiniappTextDecoder);
        const zip = new JSZip();
        zip.file('doc.kml', '<kml><Document><name>五台山顺朝🏔</name><Placemark><LineString><coordinates>113,39,2000 113.01,39.01,2200</coordinates></LineString></Placemark></Document></kml>');
        const archive = await zip.generateAsync({ type: 'arraybuffer' });
        fixture.files.set('wxfile://track.kmz', archive);
        const track = await readMiniappTrackFile({ name: '五台山.kmz', path: 'wxfile://track.kmz', size: archive.byteLength });
        expect(track.name).toBe('五台山顺朝🏔');
        expect(track.pointCount).toBe(2);
        expect(track.segments[0].map(point => point.elevation)).toEqual([2000, 2200]);
        expect(fixture.requests).toHaveLength(0);
    });

    it('converts local photo data into native images and cleans its temporary file', async () => {
        const fixture = nativeFixture();
        const canvas = createMiniappCanvas();
        const photo = new MiniappImage();
        const loaded = vi.fn();
        photo.onload = loaded;
        photo.src = 'data:image/png;base64,aGVsbG8=';
        await Promise.resolve();
        expect(loaded).toHaveBeenCalledOnce();
        expect(photo.naturalWidth).toBe(80);
        expect(fixture.fs.writeFileSync.mock.calls[0][0]).toMatch(/^wxfile:\/\/usr\/tracebloom-.*\.png$/);
        expect(fixture.fs.unlink).toHaveBeenCalledOnce();
        canvas.getContext('2d')!.drawImage(photo as unknown as HTMLImageElement, 0, 0);
        expect(fixture.drawImage).toHaveBeenCalledWith(fixture.nativeImages[0], 0, 0);
    });

    it('renders default 1200 by 1800 using native canvases without browser document', async () => {
        const fixture = nativeFixture();
        vi.stubGlobal('document', miniappDocument);
        vi.stubGlobal('FontFace', undefined);
        fixture.files.set('wxfile://track.gpx', encode(GPX));
        const track = await readMiniappTrackFile({ name: '南川.gpx', path: 'wxfile://track.gpx', size: encode(GPX).byteLength });
        const design = { ...createMiniappDesign(track), title: '我的手动标题', subtitle: '我的手动副标题', showMap: false, showStats: false };
        const canvas = await renderMiniappPoster(track, design);
        expect(canvas.width).toBe(1200);
        expect(canvas.height).toBe(1800);
        expect(fixture.canvases).toContain(canvas);
        expect(design.title).toBe('我的手动标题');
        expect(design.subtitle).toBe('我的手动副标题');
        expect(fixture.requests).toHaveLength(0);
    });
});
