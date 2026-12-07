import { describe, expect, it } from 'vitest';
import { initializeCanvas, readPsd } from 'ag-psd';
import { trimRgbaImageData, type FramePosterBlueprintMetadata, type FramePosterRenderedGroup } from './poster';
import {
    buildBlueprintXmp,
    extractBlueprintMetadataFromXmp,
    serializeFramePosterPsd,
} from './psd-export';

function makeSolidRgba(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
    }
    return data;
}

describe('trimRgbaImageData', () => {
    it('returns null for fully transparent buffers', () => {
        const empty = new Uint8ClampedArray(16 * 16 * 4);
        expect(trimRgbaImageData(empty, 16, 16)).toBeNull();
    });

    it('crops tightly to non-transparent pixels while preserving RGBA data', () => {
        const width = 10;
        const height = 8;
        const data = new Uint8ClampedArray(width * height * 4);
        // Set pixels at (3, 2) and (5, 4)
        const p1 = (2 * width + 3) * 4;
        data.set([255, 10, 20, 255], p1);
        const p2 = (4 * width + 5) * 4;
        data.set([30, 40, 255, 128], p2);

        const trimmed = trimRgbaImageData(data, width, height);
        expect(trimmed).not.toBeNull();
        expect(trimmed?.left).toBe(3);
        expect(trimmed?.top).toBe(2);
        expect(trimmed?.width).toBe(3);
        expect(trimmed?.height).toBe(3);
        expect(Array.from(trimmed!.data.subarray(0, 4))).toEqual([255, 10, 20, 255]);
        const bottomRight = ((2 * 3) + 2) * 4;
        expect(Array.from(trimmed!.data.subarray(bottomRight, bottomRight + 4))).toEqual([30, 40, 255, 128]);
    });
});

describe('PSD blueprint XMP and binary serialization', () => {
    const sampleBlueprint: FramePosterBlueprintMetadata = {
        generator: 'TraceBloom',
        version: 1,
        exportedAt: '2026-12-06T16:00:00.000Z',
        title: '南山十二峰 <经典穿越> & "彩林"',
        subtitle: '中国 · 重庆市 · 2026.12.06',
        canvas: {
            width: 32,
            height: 48,
            dpi: 300,
            posterRatio: '2:3',
            typographyStyle: 'editorial',
            theme: 'alpine',
            language: 'zh',
        },
        bounds: {
            north: 29.58,
            south: 29.51,
            east: 106.66,
            west: 106.59,
        },
        stats: {
            distanceKm: 20.401,
            ascentM: 1899,
            durationSeconds: 27480,
            minElevation: 210,
            maxElevation: 681,
            elevationSource: 'file',
        },
        waypoints: [
            {
                index: 1,
                id: 'wp-start',
                kind: 'start',
                name: '涂山地铁站1号口',
                lat: 29.57,
                lon: 106.64,
                elevation: 230,
                progress: 0,
                distanceKm: 0,
                anchorPx: { x: 24, y: 6 },
                labelPx: { x: 12, y: 4, width: 10, height: 4 },
            },
            {
                index: 2,
                id: 'wp-1',
                kind: 'custom',
                name: '无双崖',
                lat: 29.56,
                lon: 106.63,
                elevation: 520,
                progress: 0.25,
                distanceKm: 4.2,
                anchorPx: { x: 20, y: 14 },
                labelPx: { x: 22, y: 12, width: 8, height: 4 },
            },
        ],
        layers: [
            { group: '01_Background', name: 'Paper', left: 0, top: 0, width: 32, height: 48, opacity: 1 },
            { group: '01_Background', name: 'Map_Satellite', left: 0, top: 0, width: 32, height: 48, opacity: 0.85 },
            { group: '03_Route', name: 'Track_Path', left: 8, top: 6, width: 16, height: 34, opacity: 1 },
            { group: '04_Waypoints', name: 'WP_01_涂山地铁站1号口', left: 12, top: 4, width: 14, height: 6, opacity: 1 },
            { group: '05_Typography', name: 'Title', left: 2, top: 2, width: 20, height: 6, opacity: 1 },
        ],
    };

    it('round-trips blueprint metadata through XMP escaping cleanly', () => {
        const xmp = buildBlueprintXmp(sampleBlueprint);
        expect(xmp).toContain('xmlns:tracebloom=');
        const restored = extractBlueprintMetadataFromXmp(xmp);
        expect(restored).toEqual(sampleBlueprint);
    });

    it('writes a valid multi-group 300 dpi PSD readable back with ag-psd', async () => {
        const groups: FramePosterRenderedGroup[] = [
            {
                name: '01_Background',
                layers: [
                    { name: 'Paper', left: 0, top: 0, width: 32, height: 48, opacity: 1, data: makeSolidRgba(32, 48, 245, 242, 234) },
                    { name: 'Map_Satellite', left: 0, top: 0, width: 32, height: 48, opacity: 0.85, data: makeSolidRgba(32, 48, 90, 120, 88) },
                ],
            },
            {
                name: '03_Route',
                layers: [
                    { name: 'Track_Path', left: 8, top: 6, width: 16, height: 34, opacity: 1, data: makeSolidRgba(16, 34, 224, 92, 42) },
                ],
            },
            {
                name: '04_Waypoints',
                layers: [
                    { name: 'WP_01_涂山地铁站1号口', left: 12, top: 4, width: 14, height: 6, opacity: 1, data: makeSolidRgba(14, 6, 55, 198, 61) },
                ],
            },
            {
                name: '05_Typography',
                layers: [
                    { name: 'Title', left: 2, top: 2, width: 20, height: 6, opacity: 1, data: makeSolidRgba(20, 6, 24, 28, 34) },
                ],
            },
        ];

        const bytes = await serializeFramePosterPsd({
            width: 32,
            height: 48,
            groups,
            blueprint: sampleBlueprint,
            compositeImageData: { width: 32, height: 48, data: makeSolidRgba(32, 48, 245, 242, 234) },
        });

        // Standard PSD header signature '8BPS'
        expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('8BPS');

        initializeCanvas(
            () => { throw new Error('unexpected canvas call'); },
            (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as unknown as ImageData,
        );
        const parsed = readPsd(bytes, { useImageData: true, skipThumbnail: true });
        expect(parsed.width).toBe(32);
        expect(parsed.height).toBe(48);
        expect(parsed.imageResources?.resolutionInfo?.horizontalResolution).toBe(300);
        expect(parsed.imageResources?.resolutionInfo?.verticalResolution).toBe(300);

        // Verify group hierarchy and bottom-to-top ordering
        expect(parsed.children?.map((group) => group.name)).toEqual([
            '01_Background',
            '03_Route',
            '04_Waypoints',
            '05_Typography',
        ]);

        const bgLayers = parsed.children?.[0]?.children ?? [];
        expect(bgLayers.map((layer) => layer.name)).toEqual(['Paper', 'Map_Satellite']);
        expect(bgLayers[1]?.opacity).toBeCloseTo(0.85, 1);

        const wpLayer = parsed.children?.[2]?.children?.[0];
        expect(wpLayer?.name).toBe('WP_01_涂山地铁站1号口');
        expect([wpLayer?.left, wpLayer?.top, wpLayer?.right, wpLayer?.bottom]).toEqual([12, 4, 26, 10]);

        const embeddedBlueprint = extractBlueprintMetadataFromXmp(parsed.imageResources?.xmpMetadata);
        expect(embeddedBlueprint).toEqual(sampleBlueprint);
    });
});
