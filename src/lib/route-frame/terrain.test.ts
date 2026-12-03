import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { decodeTerrariumPng, getFrameTerrainPlan, resolveFrameElevation, smoothFrameElevation } from './terrain';
import { parseFrameTrack } from './track';

function terrainPng(filters = false, height?: number): Uint8Array {
    const width = 256, channels = 3;
    const pixels = Array.from({ length: 256 }, (_, y) => Uint8Array.from({ length: width * channels }, (_, index) => {
        const x = Math.floor(index / channels);
        if (height !== undefined) {
            const encoded = Math.round((height + 32768) * 256);
            return index % channels === 0 ? Math.floor(encoded / 65536) : index % channels === 1 ? Math.floor(encoded / 256) % 256 : encoded % 256;
        }
        return index % channels === 0 ? 128 : index % channels === 1 ? (filters ? (x + y) % 256 : 20) : 128;
    }));
    const encoded = new Uint8Array(256 * (width * channels + 1));
    for (let y = 0; y < 256; y++) {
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
    view.setUint32(0, 256); view.setUint32(4, 256); header[8] = 8; header[9] = 2;
    const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(encoded)), chunk('IEND', new Uint8Array())];
    const output = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
    let offset = 0;
    for (const part of parts) { output.set(part, offset); offset += part.length; }
    return output;
}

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

    it('rejects truncated or unsupported data rather than inventing heights', async () => {
        await expect(decodeTerrariumPng(new Uint8Array(20))).rejects.toThrow('FRAME_TERRAIN_PNG');
        const png = terrainPng();
        await expect(decodeTerrariumPng(png.subarray(0, 60))).rejects.toThrow('FRAME_TERRAIN_PNG');
        png[24] = 16;
        await expect(decodeTerrariumPng(png)).rejects.toThrow('FRAME_TERRAIN_PNG');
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
