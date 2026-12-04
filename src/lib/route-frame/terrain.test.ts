import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeFrameTerrainPng, decodeTerrariumPng, getFrameTerrainPlan, loadFrameTerrainTile, resolveFrameElevation, smoothFrameElevation } from './terrain';
import { parseFrameTrack } from './track';

function terrainPng(filters = false, height?: number, options: { size?: number; mapbox?: boolean; alpha?: number } = {}): Uint8Array {
    const width = options.size ?? 256, channels = options.alpha === undefined ? 3 : 4;
    const pixels = Array.from({ length: width }, (_, y) => Uint8Array.from({ length: width * channels }, (_, index) => {
        const x = Math.floor(index / channels);
        if (index % channels === 3) return options.alpha!;
        if (height !== undefined) {
            const encoded = options.mapbox ? Math.round((height + 10000) * 10) : Math.round((height + 32768) * 256);
            return index % channels === 0 ? Math.floor(encoded / 65536) : index % channels === 1 ? Math.floor(encoded / 256) % 256 : encoded % 256;
        }
        return index % channels === 0 ? 128 : index % channels === 1 ? (filters ? (x + y) % 256 : 20) : 128;
    }));
    const encoded = new Uint8Array(width * (width * channels + 1));
    for (let y = 0; y < width; y++) {
        const filter = filters ? y % 5 : 0, offset = y * (width * channels + 1);
        encoded[offset] = filter;
        for (let index = 0; index < pixels[y].length; index++) {
            const left = index >= channels ? pixels[y][index - channels] : 0;
            const up = y ? pixels[y - 1][index] : 0;
            const corner = y && index >= channels ? pixels[y - 1][index - channels] : 0;
            let prediction = 0;
            if (filter === 1) prediction = left;
            if (filter === 2) prediction = up;
            if (filter === 3) prediction = Math.floor((left + up) / 2);
            if (filter === 4) {
                const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
                prediction = a <= b && a <= c ? left : b <= c ? up : corner;
            }
            encoded[offset + index + 1] = (pixels[y][index] - prediction + 256) & 255;
        }
    }
    const chunk = (kind: string, data: Uint8Array) => {
        const output = new Uint8Array(data.length + 12);
        new DataView(output.buffer).setUint32(0, data.length);
        output.set([...kind].map((character) => character.charCodeAt(0)), 4);
        output.set(data, 8);
        return output;
    };
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, width); view.setUint32(4, width); header[8] = 8; header[9] = channels === 4 ? 6 : 2;
    const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(encoded)), chunk('IEND', new Uint8Array())];
    const output = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.length; }
    return output;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function trackAt(lat = 24.45, lon = 118.06, heights: Array<number | null> = [10, 20]) {
    return parseFrameTrack(`<gpx><trk><trkseg>${heights.map((height, index) => `<trkpt lat="${lat + index * 0.001}" lon="${lon + index * 0.001}">${height === null ? '' : `<ele>${height}</ele>`}</trkpt>`).join('')}</trkseg></trk></gpx>`, 'route.gpx');
}

describe('Terrarium data decoding', () => {
    it('preserves fractional data values without image colour management', async () => {
        const heights = await decodeTerrariumPng(terrainPng());
        expect(heights).toHaveLength(65536);
        expect(heights[0]).toBe(20.5);
        expect(heights.at(-1)).toBe(20.5);
    });

    it('handles every PNG row filter including Paeth across row boundaries', async () => {
        const heights = await decodeTerrariumPng(terrainPng(true));
        for (const y of [0, 1, 2, 3, 4, 129, 254, 255]) {
            for (const x of [0, 1, 37, 128, 255]) expect(heights[y * 256 + x]).toBe((x + y) % 256 + 0.5);
        }
    });

    it('decodes original RGB bytes when modern browser decompression and cancellation helpers are absent', async () => {
        vi.stubGlobal('DecompressionStream', undefined);
        const decoded = await decodeTerrariumPng(terrainPng(true));
        expect(decoded[129 * 256 + 37]).toBe(166.5);
    });

    it('rejects corrupt zlib data instead of treating damaged bytes as measured elevations', async () => {
        const png = terrainPng();
        // The final IDAT checksum byte precedes that chunk's CRC and the twelve-byte IEND.
        png[png.length - 17] ^= 1;
        await expect(decodeTerrariumPng(png)).rejects.toThrow('FRAME_TERRAIN_PNG');
    });

    it('rejects truncated or unsupported data rather than inventing heights', async () => {
        await expect(decodeTerrariumPng(new Uint8Array(20))).rejects.toThrow('FRAME_TERRAIN_PNG');
        const png = terrainPng();
        await expect(decodeTerrariumPng(png.subarray(0, 60))).rejects.toThrow('FRAME_TERRAIN_PNG');
        png[24] = 16;
        await expect(decodeTerrariumPng(png)).rejects.toThrow('FRAME_TERRAIN_PNG');
    });
});

describe('render-only Terrain RGB data', () => {
    it.each([256, 512] as const)('decodes Mapbox RGB at %ipx while preserving negative and fractional metres', async (tileSize) => {
        const heights = await decodeFrameTerrainPng(terrainPng(true, -123.4, { size: tileSize, mapbox: true }), {
            encoding: 'mapbox-rgb', tileSize,
        });
        expect(heights).toHaveLength(tileSize * tileSize);
        expect(heights[0]).toBeCloseTo(-123.4, 3);
        expect(heights.at(-1)).toBeCloseTo(-123.4, 3);
    });

    it('treats transparent RGB samples as NoData and accepts a one-pixel buffered tile', async () => {
        const missing = await decodeFrameTerrainPng(terrainPng(false, 100, { size: 512, mapbox: true, alpha: 0 }), {
            encoding: 'mapbox-rgb', tileSize: 512,
        });
        expect(missing.every(Number.isNaN)).toBe(true);
        const buffered = await decodeFrameTerrainPng(terrainPng(false, 12.3, { size: 514, mapbox: true }), {
            encoding: 'mapbox-rgb', tileSize: 512,
        });
        expect(buffered).toHaveLength(512 * 512);
        expect(buffered[0]).toBeCloseTo(12.3, 3);
        await expect(decodeTerrariumPng(terrainPng(false, 12.3, { size: 512 }))).rejects.toThrow('FRAME_TERRAIN_PNG');
    });

    it('decodes native WebP RGB without scaling or colour conversion and releases temporary pixels', async () => {
        const bytes = Uint8Array.from([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
        const image = { width: 512, height: 512, close: vi.fn() };
        const data = new Uint8ClampedArray(512 * 512 * 4);
        for (let offset = 0; offset < data.length; offset += 4) data.set([1, 142, 247, 255], offset);
        data[3] = 0;
        const paint = { imageSmoothingEnabled: true, drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
        const canvas = { width: 0, height: 0, getContext: vi.fn(() => paint) };
        const decode = vi.fn(async () => image);
        vi.stubGlobal('createImageBitmap', decode);
        vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
        const fetcher = vi.fn(async () => new Response(bytes.slice().buffer));
        const options = { fetcher, encoding: 'mapbox-rgb' as const, tileSize: 512 as const };
        const result = await loadFrameTerrainTile('https://terrain.test/native.webp', options);
        expect(result).toHaveLength(512 * 512);
        expect(result[0]).toBeNaN();
        expect(result[1]).toBeCloseTo(213.5, 3);
        expect(decode).toHaveBeenCalledWith(expect.any(Blob), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        expect(paint.drawImage).toHaveBeenCalledWith(image, 0, 0);
        expect(paint.getImageData).toHaveBeenCalledWith(0, 0, 512, 512);
        expect(paint.imageSmoothingEnabled).toBe(false);
        expect(image.close).toHaveBeenCalledOnce();
        expect(canvas).toMatchObject({ width: 0, height: 0 });
        data[3] = 255;
        const recovered = await loadFrameTerrainTile('https://terrain.test/native.webp', options);
        expect(recovered).not.toBe(result);
        expect(await loadFrameTerrainTile('https://terrain.test/native.webp', options)).toBe(recovered);
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('separates caches by RGB encoding and expected tile size', async () => {
        const png = terrainPng(false, 20.5);
        const fetcher = vi.fn(async () => new Response(png.slice().buffer));
        const url = 'https://terrain.test/encoding.png';
        const original = await loadFrameTerrainTile(url, { fetcher });
        const different = await loadFrameTerrainTile(url, { fetcher, encoding: 'mapbox-rgb' });
        expect(original[0]).toBe(20.5);
        expect(different[0]).not.toBe(20.5);
        await expect(loadFrameTerrainTile(url, { fetcher, tileSize: 512 })).rejects.toThrow('FRAME_TERRAIN_PNG');
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it.each([undefined, vi.fn(async () => { throw new Error('Unsupported decoder options'); })])('falls back to an object URL when bitmap decoding is unavailable (%s)', async (bitmap) => {
        const bytes = new Uint8Array(22);
        bytes.set([82, 73, 70, 70, 14, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 1, 0, 0, 0, 47, 0]);
        const data = new Uint8ClampedArray(256 * 256 * 4);
        for (let offset = 0; offset < data.length; offset += 4) data.set([1, 142, 247, 255], offset);
        const paint = { imageSmoothingEnabled: true, drawImage: vi.fn(), getImageData: vi.fn(() => ({ data })) };
        const canvas = { width: 0, height: 0, getContext: vi.fn(() => paint) };
        const revoke = vi.fn(), create = vi.fn(() => 'blob:terrain-test');
        const images: Array<{ src: string }> = [];
        class TerrainImage {
            naturalWidth = 256; naturalHeight = 256;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            private current = '';
            constructor() { images.push(this); }
            get src() { return this.current; }
            set src(value: string) { this.current = value; if (value) queueMicrotask(() => this.onload?.()); }
        }
        vi.stubGlobal('createImageBitmap', bitmap);
        vi.stubGlobal('Image', TerrainImage);
        vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke });
        vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
        const heights = await loadFrameTerrainTile(`https://terrain.test/image-fallback-${bitmap ? 'rejected' : 'absent'}.webp`, {
            encoding: 'mapbox-rgb', fetcher: async () => new Response(bytes.slice().buffer),
        });
        expect(heights[0]).toBeCloseTo(213.5, 3);
        expect(paint.drawImage).toHaveBeenCalledWith(images[0], 0, 0);
        expect(paint.imageSmoothingEnabled).toBe(false);
        expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:terrain-test');
        expect(images[0].src).toBe('');
        expect(canvas).toMatchObject({ width: 0, height: 0 });
    });

    it('rejects profiled or lossy WebP when the raw bitmap path is unavailable', async () => {
        vi.stubGlobal('createImageBitmap', undefined);
        const bytes = new Uint8Array(22);
        bytes.set([82, 73, 70, 70, 14, 0, 0, 0, 87, 69, 66, 80, 73, 67, 67, 80, 1, 0, 0, 0, 0, 0]);
        const image = vi.fn(); vi.stubGlobal('Image', image);
        await expect(loadFrameTerrainTile('https://terrain.test/profiled-fallback.webp', {
            encoding: 'mapbox-rgb', fetcher: async () => new Response(bytes.slice().buffer),
        })).rejects.toThrow('FRAME_TERRAIN_IMAGE');
        expect(image).not.toHaveBeenCalled();
    });
});

describe('shared terrain tile requests', () => {
    it('shares an in-flight tile and lets one cancelled consumer leave without poisoning another', async () => {
        const controller = new AbortController();
        const png = terrainPng();
        let finish!: (value: Response) => void;
        const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
        const url = 'https://terrain.test/shared-cancellation.png';
        const cancelled = loadFrameTerrainTile(url, { signal: controller.signal, fetcher });
        const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
        const retained = loadFrameTerrainTile(url, { fetcher });
        await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
        controller.abort(); await rejection;
        expect((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].signal?.aborted).toBe(false);
        finish(new Response(png.slice().buffer));
        const heights = await retained;
        expect(heights[0]).toBe(20.5);
        expect(await loadFrameTerrainTile(url, { fetcher })).toBe(heights);
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it('keeps a finite in-flight task reusable after every current consumer has cancelled', async () => {
        const controller = new AbortController();
        const png = terrainPng();
        let finish!: (value: Response) => void;
        const fetcher = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
        const url = 'https://terrain.test/reuse-without-consumers.png';
        const old = loadFrameTerrainTile(url, { signal: controller.signal, fetcher });
        const rejection = expect(old).rejects.toMatchObject({ name: 'AbortError' });
        await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
        controller.abort(); await rejection;
        const next = loadFrameTerrainTile(url, { fetcher });
        finish(new Response(png.slice().buffer));
        expect((await next)[0]).toBe(20.5);
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it('removes rejected decode tasks so a later valid response can recover', async () => {
        const png = terrainPng();
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(12).buffer))
            .mockImplementation(async () => new Response(png.slice().buffer));
        const url = 'https://terrain.test/recover-after-decode.png';
        await expect(loadFrameTerrainTile(url, { fetcher })).rejects.toThrow('FRAME_TERRAIN_PNG');
        expect((await loadFrameTerrainTile(url, { fetcher }))[0]).toBe(20.5);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(fetcher.mock.calls[0][0]).toBe(url);
        expect(fetcher.mock.calls[1]).toEqual([`${url}?retry=1`, expect.objectContaining({ cache: 'reload' })]);
    });

    it('does not retain NoData tiles so an explicit retry can receive restored measurements', async () => {
        const absent = terrainPng(false, 100, { mapbox: true, alpha: 0 });
        const valid = terrainPng(false, 12.3, { mapbox: true });
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(absent.slice().buffer))
            .mockImplementation(async () => new Response(valid.slice().buffer));
        const url = 'https://terrain.test/recover-nodata.png';
        const options = { fetcher, encoding: 'mapbox-rgb' as const };
        expect((await loadFrameTerrainTile(url, options)).every(Number.isNaN)).toBe(true);
        const restored = await loadFrameTerrainTile(url, options);
        expect(restored[0]).toBeCloseTo(12.3, 3);
        expect(await loadFrameTerrainTile(url, options)).toBe(restored);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(fetcher.mock.calls[0][0]).toBe(url);
        expect(fetcher.mock.calls[1]).toEqual([`${url}?retry=1`, expect.objectContaining({ cache: 'reload' })]);
    });

    it('refreshes only the damaged canonical tile while preserving existing source parameters', async () => {
        const png = terrainPng(), healthyUrl = '/trace/tools/route-frame/terrain/terrarium/9/1/2';
        const damagedUrl = '/trace/tools/route-frame/terrain/terrarium/9/2/2?fixture=a%20b&retry=0#terrain';
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(png.slice().buffer))
            .mockResolvedValueOnce(new Response(new Uint8Array(12).buffer))
            .mockImplementation(async () => new Response(png.slice().buffer));
        const healthy = await loadFrameTerrainTile(healthyUrl, { fetcher });
        await expect(loadFrameTerrainTile(damagedUrl, { fetcher })).rejects.toThrow('FRAME_TERRAIN_PNG');
        expect(await loadFrameTerrainTile(healthyUrl, { fetcher })).toBe(healthy);
        const restored = await loadFrameTerrainTile(damagedUrl, { fetcher });
        expect(fetcher.mock.calls[2]).toEqual([
            '/trace/tools/route-frame/terrain/terrarium/9/2/2?fixture=a%20b&retry=1#terrain',
            expect.objectContaining({ cache: 'reload' }),
        ]);
        expect(await loadFrameTerrainTile(damagedUrl, { fetcher })).toBe(restored);
        expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it('replaces stale canonical browser bytes after a forced tile has left the decoded LRU', async () => {
        const png = terrainPng(), url = '/trace/tools/route-frame/terrain/terrarium/10/301/6';
        let canonicalBrowserCacheIsValid = false;
        const fetcher = vi.fn(async (request: RequestInfo | URL, options?: RequestInit) => {
            const forced = String(request).endsWith('?retry=1');
            if (!forced && options?.cache === 'reload') canonicalBrowserCacheIsValid = true;
            return new Response(forced || canonicalBrowserCacheIsValid ? png.slice().buffer : new Uint8Array(12).buffer);
        });
        await expect(loadFrameTerrainTile(url, { fetcher })).rejects.toThrow('FRAME_TERRAIN_PNG');
        const forced = await loadFrameTerrainTile(url, { fetcher });
        expect(canonicalBrowserCacheIsValid).toBe(false);
        expect(await loadFrameTerrainTile(url, { fetcher })).toBe(forced);
        const healthyFetcher = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => new Response(png.slice().buffer));
        const evict = async (start: number) => {
            for (let index = start; index < start + 128; index++) await loadFrameTerrainTile(`/trace/tools/route-frame/terrain/terrarium/11/${index}/6`, { fetcher: healthyFetcher });
        };
        await evict(0);
        const canonical = await loadFrameTerrainTile(url, { fetcher });
        expect(canonical[0]).toBe(20.5);
        expect(canonicalBrowserCacheIsValid).toBe(true);
        expect(fetcher.mock.calls[2]).toEqual([url, expect.objectContaining({ cache: 'reload' })]);
        await evict(128);
        expect((await loadFrameTerrainTile(url, { fetcher }))[0]).toBe(20.5);
        expect(fetcher.mock.calls[3][0]).toBe(url);
        expect(fetcher.mock.calls[3][1]).not.toHaveProperty('cache');
        expect(fetcher).toHaveBeenCalledTimes(4);
        expect(healthyFetcher.mock.calls.every(call => !(call[1] as RequestInit | undefined)?.cache)).toBe(true);
    });

    it('does not mark cancellations as broken bytes requiring a forced refresh', async () => {
        const png = terrainPng(), url = '/trace/tools/route-frame/terrain/terrarium/9/3/2';
        const fetcher = vi.fn().mockRejectedValueOnce({ name: 'AbortError' })
            .mockImplementation(async () => new Response(png.slice().buffer));
        await expect(loadFrameTerrainTile(url, { fetcher })).rejects.toMatchObject({ name: 'AbortError' });
        expect((await loadFrameTerrainTile(url, { fetcher }))[0]).toBe(20.5);
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(fetcher.mock.calls[1][0]).toBe(url);
        expect(fetcher.mock.calls[1][1]).not.toHaveProperty('cache');
    });

    it('keeps a failed forced refresh within the existing two-attempt boundary', async () => {
        vi.useFakeTimers();
        const url = '/trace/tools/route-frame/terrain/terrarium/9/4/2';
        const fetcher = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(12).buffer))
            .mockImplementation(async () => new Response(null, { status: 503 }));
        await expect(loadFrameTerrainTile(url, { fetcher })).rejects.toThrow('FRAME_TERRAIN_PNG');
        const forced = loadFrameTerrainTile(url, { fetcher });
        const rejection = expect(forced).rejects.toMatchObject({ message: 'FRAME_TERRAIN_HTTP', status: 503 });
        await vi.advanceTimersByTimeAsync(60_000);
        await rejection;
        expect(fetcher).toHaveBeenCalledTimes(3);
        for (const call of fetcher.mock.calls.slice(1)) expect(call).toEqual([`${url}?retry=1`, expect.objectContaining({ cache: 'reload' })]);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('bounds remembered failed URLs and retains the most recent refresh candidates', async () => {
        const fetcher = vi.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => new Response(new Uint8Array(12).buffer));
        const tileUrl = (index: number) => `/trace/tools/route-frame/terrain/terrarium/10/${index}/5`;
        for (let index = 0; index < 300; index++) await expect(loadFrameTerrainTile(tileUrl(index), { fetcher })).rejects.toThrow('FRAME_TERRAIN_PNG');
        const png = terrainPng();
        fetcher.mockImplementation(async () => new Response(png.slice().buffer));
        await loadFrameTerrainTile(tileUrl(0), { fetcher });
        await loadFrameTerrainTile(tileUrl(299), { fetcher });
        expect(fetcher.mock.calls.at(-2)?.[0]).toBe(tileUrl(0));
        expect(fetcher.mock.calls.at(-2)?.[1]).not.toHaveProperty('cache');
        expect(fetcher.mock.calls.at(-1)).toEqual([`${tileUrl(299)}?retry=1`, expect.objectContaining({ cache: 'reload' })]);
    });

    it('bounds the cache by bytes and refreshes recently used small tiles', async () => {
        const png = terrainPng();
        const fetcher = vi.fn(async () => new Response(png.slice().buffer));
        const tile = (index: number) => loadFrameTerrainTile(`https://terrain.test/byte-lru/${index}.png`, { fetcher });
        const first = await tile(0);
        for (let index = 1; index < 128; index++) await tile(index);
        // 128 small Float32 tiles occupy the same 32 MiB as 32 large tiles.
        expect(await tile(0)).toBe(first);
        await tile(128);
        expect(await tile(0)).toBe(first);
        await tile(1);
        expect(fetcher).toHaveBeenCalledTimes(130);
    });

    it('bounds a stalled bitmap decode and closes a late bitmap without caching stale data', async () => {
        vi.useFakeTimers();
        const bytes = Uint8Array.from([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80]);
        let decoded!: (value: ImageBitmap) => void;
        vi.stubGlobal('createImageBitmap', vi.fn(() => new Promise<ImageBitmap>(resolve => { decoded = resolve; })));
        const fetcher = vi.fn(async () => new Response(bytes.slice().buffer));
        const url = 'https://terrain.test/late-bitmap.webp';
        const task = loadFrameTerrainTile(url, { fetcher, encoding: 'mapbox-rgb' });
        const rejection = expect(task).rejects.toMatchObject({ name: 'TimeoutError' });
        await vi.advanceTimersByTimeAsync(45_000);
        await rejection;
        const bitmap = { width: 256, height: 256, close: vi.fn() };
        decoded(bitmap as unknown as ImageBitmap);
        await vi.advanceTimersByTimeAsync(0);
        expect(bitmap.close).toHaveBeenCalledOnce();
        const png = terrainPng(false, 12.3, { mapbox: true });
        const recovery = vi.fn(async () => new Response(png.slice().buffer));
        expect((await loadFrameTerrainTile(url, { fetcher: recovery, encoding: 'mapbox-rgb' }))[0]).toBeCloseTo(12.3, 3);
        expect(recovery).toHaveBeenCalledOnce();
    });
});

describe('terrain coverage and derived elevations', () => {
    it('keeps presentation filtering separate from canonical file elevations and statistics', () => {
        const track = trackAt(24.45, 118.06, [0, 100]);
        track.samplingStepM = 2;
        const result = smoothFrameElevation(track, 'file');
        expect(result.segments[0][0].elevation).toBeCloseTo(46.002976, 4);
        expect(result.segments[0][1].elevation).toBeCloseTo(53.997024, 4);
        expect(result).toMatchObject({ ascentM: 100, minElevation: 0, maxElevation: 100 });
        expect(result.measurementSegments).toBe(track.segments);
        expect(track.segments[0].map(point => point.elevation)).toEqual([0, 100]);
        const again = smoothFrameElevation(result, 'file');
        expect(again.measurementSegments).toBe(track.segments);
        expect(again).toMatchObject({ ascentM: 100, minElevation: 0, maxElevation: 100 });
    });

    it('does not replace canonical summaries or unknown totals during explicit presentation filtering', () => {
        const track = trackAt();
        const summary = { ...track, ascentM: 456.7, minElevation: -5, maxElevation: 999 };
        expect(smoothFrameElevation(summary, 'file')).toMatchObject({ ascentM: 456.7, minElevation: -5, maxElevation: 999 });
        expect(smoothFrameElevation({ ...track, ascentM: null, minElevation: null, maxElevation: null }, 'file'))
            .toMatchObject({ ascentM: null, minElevation: null, maxElevation: null });
    });

    it('limits requests and handles the date line as a short continuous interval', () => {
        const route = trackAt(10, 179.999);
        route.segments[0][1].lon = -179.999;
        const plan = getFrameTerrainPlan(route);
        expect(plan.zoom).toBe(15);
        expect(plan.tiles.length).toBeLessThanOrEqual(4);
        expect(plan.tiles.every(tile => /^\/tools\/route-frame\/terrain\/terrarium\/\d+\/\d+\/\d+$/.test(tile.url))).toBe(true);
        expect(plan.unwrap(-179.999) - plan.unwrap(179.999)).toBeCloseTo(0.002);
        route.segments[0][0] = { lat: -70, lon: -120, elevation: 10, time: null };
        route.segments[0][1] = { lat: 70, lon: 100, elevation: 20, time: null };
        expect(getFrameTerrainPlan(route).tiles.length).toBeLessThanOrEqual(30);
    });

    it('keeps source segment statistics and unknown data during explicit presentation filtering', () => {
        const track = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="1" lon="1"><ele>10</ele></trkpt><trkpt lat="1" lon="1.001"><ele>15</ele></trkpt></trkseg><trkseg><trkpt lat="50" lon="50"><ele>500</ele></trkpt><trkpt lat="50" lon="50.001"><ele>505</ele></trkpt></trkseg></trk></gpx>', 'segments.gpx');
        const result = smoothFrameElevation(track, 'file');
        expect(result.ascentM).toBe(10);
        expect(result.measurementSegments).toBe(track.segments);
        const missing = trackAt(1, 1, [10, null, 20]);
        expect(smoothFrameElevation(missing, 'file').ascentM).toBeNull();
        expect(smoothFrameElevation(trackAt(1, 1, [null, null]), 'file'))
            .toMatchObject({ minElevation: null, maxElevation: null, ascentM: null, elevationSource: 'none' });
    });

    it.each([
        [0, 100],
        [100, 200, 100],
        Array.from({ length: 21 }, (_, index) => index <= 10 ? 100 + index * 10 : 300 - index * 10),
    ])('preserves a recorded 100 m climb without requesting or smoothing DEM (%j)', async (...heights) => {
        const track = trackAt(29.56, 106.55, heights);
        const fetcher = vi.fn(async () => new Response('', { status: 503 }));
        const result = await resolveFrameElevation(track, { fetcher });
        expect(fetcher).not.toHaveBeenCalled();
        expect(result).toMatchObject({ ascentM: 100, minElevation: Math.min(...heights), maxElevation: Math.max(...heights), elevationSource: 'file' });
        expect(result.segments).toBe(track.segments);
        expect(result.measurementSegments).toBe(track.segments);
        expect(result.segments[0].map(point => point.elevation)).toEqual(heights);
    });

    it('preserves complete file summaries, including a deliberately unknown ascent', async () => {
        const track = { ...trackAt(), ascentM: null, minElevation: -5, maxElevation: 999 };
        const fetcher = vi.fn();
        expect(await resolveFrameElevation(track, { fetcher })).toMatchObject({ ascentM: null, minElevation: -5, maxElevation: 999, elevationSource: 'file' });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('preserves partial source elevations and unknown ascent when terrain is unavailable, with no file body', async () => {
        const fetcher = vi.fn(async () => new Response('', { status: 503 }));
        const route = trackAt(29.56, 106.55, [10, null, 100]);
        const result = await resolveFrameElevation(route, { fetcher });
        expect(result).toMatchObject({ elevationSource: 'file', durationSeconds: null, ascentM: null, minElevation: 10, maxElevation: 100 });
        expect(result.segments).toBe(route.segments);
        expect(result.measurementSegments).toBe(route.segments);
        expect(result.segments[0].map(point => point.elevation)).toEqual([10, null, 100]);
        expect(fetcher.mock.calls.length).toBeGreaterThan(0);
        expect(fetcher.mock.calls.every((args: unknown[]) => args.length === 2 && !(args[1] as RequestInit).body)).toBe(true);
    });

    it('bilinearly samples decoded DEM for wholly missing elevations and labels estimated statistics', async () => {
        const png = terrainPng();
        const fetcher = vi.fn(async () => new Response(png.slice().buffer, { status: 200 }));
        const result = await resolveFrameElevation(trackAt(30.5, 104.0, [null, null]), { fetcher });
        expect(result.elevationSource).toBe('terrain');
        expect(result.minElevation).toBeCloseTo(20.5);
        expect(result.maxElevation).toBeCloseTo(20.5);
        expect(result.ascentM).toBe(0);
        expect(result.segments).toBe(result.measurementSegments);
        expect(result.segments.flat().every(point => Number.isFinite(point.elevation))).toBe(true);
        expect(fetcher.mock.calls.length).toBeGreaterThan(0);
    });

    it('resolves absent elevations without depending on modern AbortSignal static helpers', async () => {
        vi.stubGlobal('AbortSignal', Object.assign(class {}, { any: undefined, timeout: undefined }));
        vi.stubGlobal('DecompressionStream', undefined);
        const png = terrainPng();
        const fetcher = vi.fn(async () => new Response(png.slice().buffer));
        const result = await resolveFrameElevation(trackAt(33.61, 107.83, [null, null]), { fetcher });
        expect(result.elevationSource).toBe('terrain');
        expect(result.minElevation).toBe(20.5);
        expect(fetcher).toHaveBeenCalled();
        expect(fetcher.mock.calls.every(call => String((call as unknown as [string])[0]).startsWith('/tools/route-frame/terrain/terrarium/'))).toBe(true);
    });

    it('fills only missing source elevations and reports the mixed source without changing recorded points', async () => {
        const route = trackAt(30.6, 104, [10, null, 20]);
        const original = structuredClone(route);
        const png = terrainPng();
        const fetcher = vi.fn(async () => new Response(png.slice().buffer, { status: 200 }));
        const result = await resolveFrameElevation(route, { fetcher });
        expect(route).toEqual(original);
        expect(result.segments[0].map(point => point.elevation)).toEqual([10, 20.5, 20]);
        expect(result).toMatchObject({ elevationSource: 'mixed', ascentM: 10.5, minElevation: 10, maxElevation: 20.5 });
        expect(result.distanceKm).toBe(route.distanceKm);
        expect(result.durationSeconds).toBe(route.durationSeconds);
        expect(result.segments).toBe(result.measurementSegments);
        const noMoreFetches = vi.fn();
        expect((await resolveFrameElevation(result, { fetcher: noMoreFetches })).elevationSource).toBe('mixed');
        expect(noMoreFetches).not.toHaveBeenCalled();
    });

    it('never adds a climb across independent segments when DEM completes their missing measurements', async () => {
        const route = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="31" lon="104"><ele>10</ele></trkpt><trkpt lat="31.001" lon="104.001"/></trkseg><trkseg><trkpt lat="31.002" lon="104.002"><ele>500</ele></trkpt><trkpt lat="31.003" lon="104.003"/></trkseg></trk></gpx>', 'segments.gpx');
        const png = terrainPng();
        const result = await resolveFrameElevation(route, { fetcher: async () => new Response(png.slice().buffer, { status: 200 }) });
        expect(result.segments).toHaveLength(2);
        expect(result).toMatchObject({ ascentM: 10.5, minElevation: 10, maxElevation: 500, elevationSource: 'mixed' });
    });

    it('does not use simplified presentation points as the source for missing elevation statistics', async () => {
        const route = trackAt(30.7, 104, [10, null, 20]);
        const measurements = route.segments;
        const visual = { ...route, segments: [[measurements[0][0], measurements[0][2]]], pointCount: 2, measurementSegments: measurements };
        const png = terrainPng();
        const result = await resolveFrameElevation(visual, { fetcher: async () => new Response(png.slice().buffer, { status: 200 }) });
        expect(result.segments[0]).toHaveLength(3);
        expect(result.pointCount).toBe(3);
        expect(result.ascentM).toBe(10.5);
        expect(result.measurementSegments?.[0][1].elevation).toBe(20.5);
    });

    it('retains unknown totals and missing heights if DEM decoding cannot complete the source', async () => {
        const route = trackAt(30.8, 104, [null, null]);
        const fetcher = vi.fn(async () => new Response(new Uint8Array(20).buffer, { status: 200 }));
        expect(await resolveFrameElevation(route, { fetcher }))
            .toMatchObject({ ascentM: null, minElevation: null, maxElevation: null, elevationSource: 'none', segments: route.segments });
    });

    it('does not manufacture a complete statistic from partial tile coverage', async () => {
        const route = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="31.3" lon="104"><ele>50</ele></trkpt><trkpt lat="31.3" lon="104.02"/><trkpt lat="31.3" lon="104.04"/></trkseg></trk></gpx>', 'incomplete-tiles.gpx');
        const png = terrainPng();
        let requests = 0;
        const fetcher = vi.fn(async () => ++requests === 1 ? new Response(png.slice().buffer, { status: 200 }) : new Response('', { status: 503 }));
        const result = await resolveFrameElevation(route, { fetcher });
        expect(fetcher.mock.calls.length).toBeGreaterThan(1);
        expect(result).toMatchObject({ ascentM: null, minElevation: 50, maxElevation: 50, elevationSource: 'file' });
        expect(result.segments[0].map(point => point.elevation)).toEqual([50, null, null]);
    });

    it('rejects DEM NoData heights instead of generating enormous climbs', async () => {
        const route = trackAt(31.4, 104, [10, null, 20]);
        const png = terrainPng(false, -32768);
        const result = await resolveFrameElevation(route, { fetcher: async () => new Response(png.slice().buffer, { status: 200 }) });
        expect(result).toMatchObject({ ascentM: null, minElevation: 10, maxElevation: 20, elevationSource: 'file' });
        expect(result.segments[0].map(point => point.elevation)).toEqual([10, null, 20]);
        expect(result.segments.flat().every(point => point.elevation === null || Number.isFinite(point.elevation))).toBe(true);
    });

    it('propagates cancellation instead of applying a stale fallback', async () => {
        const controller = new AbortController(); controller.abort();
        const fetcher = vi.fn();
        await expect(resolveFrameElevation(trackAt(), { signal: controller.signal, fetcher })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('propagates cancellation while loading partial elevations without mutating recorded data', async () => {
        const controller = new AbortController();
        const route = trackAt(30.9, 104, [10, null]);
        const fetcher = vi.fn(async () => { controller.abort(); throw new DOMException('Aborted', 'AbortError'); });
        await expect(resolveFrameElevation(route, { signal: controller.signal, fetcher })).rejects.toMatchObject({ name: 'AbortError' });
        expect(route.segments[0].map(point => point.elevation)).toEqual([10, null]);
        expect(route.ascentM).toBeNull();
    });
});
