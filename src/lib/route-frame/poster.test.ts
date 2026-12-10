import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawFrameVectorMap } from './map';
import { drawFrameSatelliteMap } from './satellite';
import { drawFrameContours, drawFrameTerrainLayer } from './contours';
import { createSampleTrack, getFrameLayout, getPosterLayout, parseFrameTrack } from './track';
import { prepareFrameTrack } from './prepare';
import { simplifyFrameDisplayTrack } from './display';
import { FRAME_COMPOSITIONS, getFrameTheme } from './themes';
import { FRAME_POSTER_PRESETS, getFramePosterPixelDimensions } from './canvas';
import { downloadFramePoster, getFrameDisplayElevationProfile, getFrameElevationProfile, getFrameMapLayout, getFramePalette, renderFramePoster, renderFrameTypography, setFramePngResolution } from './poster';
import type { FrameDesign } from './types';

vi.mock('./map', () => ({ drawFrameVectorMap: vi.fn() }));
vi.mock('./satellite', () => ({ drawFrameSatelliteMap: vi.fn() }));
vi.mock('./contours', () => ({ drawFrameContours: vi.fn(), drawFrameTerrainLayer: vi.fn() }));

beforeEach(() => {
    vi.mocked(drawFrameTerrainLayer).mockImplementation(async (_context, _layout, _theme, options) => {
        options?.onStatus?.('loading'); options?.onStatus?.('ready');
        return { status: 'ready', attribution: '© MapTiler © OpenStreetMap contributors' };
    });
    vi.mocked(drawFrameSatelliteMap).mockImplementation(async (_context, _layout, options) => {
        options?.onStatus?.('loading'); options?.onStatus?.('ready');
        return { status: 'ready', attribution: '© 天地图', zoom: 16, tiles: 24 };
    });
    vi.mocked(drawFrameContours).mockImplementation(async (_context, _layout, _theme, _density, options) => {
        options?.onStatus?.('loading'); options?.onStatus?.('ready', 10);
        return { status: 'ready', intervalM: 10, attribution: 'Terrain Tiles (Mapzen, AWS Open Data)' };
    });
    vi.mocked(drawFrameVectorMap).mockImplementation(async (_context, _layout, _theme, options) => {
        options?.onStatus?.('loading'); options?.onStatus?.('ready');
        return { status: 'ready', source: 'bundled', featureCount: 10, featureCounts: { land: 1, water: 1, waterway: 0, building: 6, road: 2, rail: 0 }, attribution: '© OpenStreetMap contributors', zoom: 14, tiles: 4 };
    });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

function canvasFixture(realisticFont = false) {
    const canvases: Array<{ width: number; height: number; getContext: () => ReturnType<typeof makeContext> }> = [];
    const contexts: Array<ReturnType<typeof makeContext>> = [];
    function makeContext() {
        const stack: Array<{ lineWidth: number; strokeStyle: string; globalAlpha: number }> = [];
        const strokeWidths: number[] = [];
        const strokeColors: string[] = [];
        const strokeAlphas: number[] = [], drawImageAlphas: number[] = [], fillRectAlphas: number[] = [], fillAlphas: number[] = [], textAlphas: number[] = [];
        const fillRectComposites: string[] = [];
        const text: Array<{ text: string; x: number; y: number; font: string }> = [];
        const radialStops = vi.fn(), linearStops = vi.fn();
        const context = {
            lineWidth: 1, strokeStyle: '', font: '', textAlign: 'left', globalCompositeOperation: 'source-over', globalAlpha: 1,
            scale: vi.fn(), translate: vi.fn(),
            fillRect: vi.fn((_x: number, _y: number, _width: number, _height: number) => { fillRectAlphas.push(context.globalAlpha); fillRectComposites.push(context.globalCompositeOperation); }),
            clearRect: vi.fn(),
            save: vi.fn(() => { stack.push({ lineWidth: context.lineWidth, strokeStyle: context.strokeStyle, globalAlpha: context.globalAlpha }); }),
            restore: vi.fn(() => { const state = stack.pop(); if (state) Object.assign(context, state); }),
            beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), strokeRect: vi.fn(), closePath: vi.fn(), fill: vi.fn(() => { fillAlphas.push(context.globalAlpha); }),
            moveTo: vi.fn(), lineTo: vi.fn(), drawImage: vi.fn((..._args: unknown[]) => { drawImageAlphas.push(context.globalAlpha); }),
            createRadialGradient: vi.fn(() => ({ addColorStop: radialStops })),
            createLinearGradient: vi.fn((_x0: number, _y0: number, _x1: number, _y1: number) => ({ addColorStop: linearStops })),
            measureText: (value: string): { width: number } => {
                const size = Number(context.font.match(/([\d.]+)px/)?.[1] ?? 1);
                return { width: realisticFont ? [...value].reduce((sum, character) => sum + size * (character >= '\u2e80' ? 1 : character === ' ' ? 0.24 : 0.47), 0) : value.length * 1.5 };
            },
            fillText: vi.fn((value: string, x: number, y: number) => { text.push({ text: value, x, y, font: context.font }); textAlphas.push(context.globalAlpha); }),
            strokeText: vi.fn(),
            stroke: vi.fn(() => { strokeWidths.push(context.lineWidth); strokeColors.push(context.strokeStyle); strokeAlphas.push(context.globalAlpha); }),
            strokeWidths, strokeColors, strokeAlphas, drawImageAlphas, fillRectAlphas, fillRectComposites, fillAlphas, textAlphas, text, radialStops, linearStops,
        };
        return context;
    }
    vi.stubGlobal('document', { createElement: () => {
        const context = makeContext();
        const canvas = { width: 0, height: 0, getContext: () => context };
        canvases.push(canvas); contexts.push(context);
        return canvas;
    } });
    return { canvases, contexts, contextFor: (canvas: HTMLCanvasElement) => canvas.getContext('2d') as unknown as ReturnType<typeof makeContext> };
}

type CanvasContextFixture = ReturnType<typeof canvasFixture>['contexts'][number];

function maskStopAlphas(context: CanvasContextFixture): number[] {
    return context.linearStops.mock.calls.filter(([, color]) => String(color).startsWith('rgba(')).map(([, color]) => Number(String(color).slice(0, -1).split(',').at(-1)));
}

const plainDesign: FrameDesign = {
    title: '2026', subtitle: 'SIMING DISTRICT, CHINA', theme: 'midnight', finish: 'black',
    size: 'A4', relief: 1, routeWidth: 2.4, showStats: false,
    showMap: false, photoDataUrl: null,
};

// Rendering follows shared layout code; sample classic/reference and dark/light themes.
const RENDER_THEMES = ['midnight', 'alpine', 'nordic-frost', 'cyberpunk-neon'] as const;

describe('natural satellite poster background', () => {
    it.each([[undefined, 0.85], [0, 0], [100, 1], [-10, 0], [140, 1], [NaN, 0.85]])('composites opacity %s across the full page without a vector vignette', async (opacity, expectedAlpha) => {
        const fixture = canvasFixture(), track = createSampleTrack();
        const background = fixture.contexts;
        const alphas: number[] = [];
        vi.mocked(drawFrameSatelliteMap).mockImplementation(async (_context, _layout, options) => {
            background[0].drawImage.mockImplementation(() => { alphas.push(background[0].globalAlpha); });
            options?.onStatus?.('loading'); options?.onStatus?.('ready');
            return { status: 'ready', attribution: '© 天地图', zoom: 16, tiles: 24 };
        });
        const onAttribution = vi.fn();
        await renderFramePoster(track, { ...plainDesign, mapStyle: 'satellite', satelliteOpacity: opacity, mapContrast: 100, showMap: true }, { pixelRatio: 7, includeTypography: false, includeRoute: false, onAttribution });
        expect(drawFrameVectorMap).not.toHaveBeenCalled();
        expect(drawFrameSatelliteMap).toHaveBeenCalledExactlyOnceWith(fixture.contexts[1], expect.objectContaining({
            bounds: getFrameMapLayout(getFrameLayout(track, 'A4')).bounds,
            mapRect: { x: 0, y: 0, width: 210, height: 297 },
        }), expect.objectContaining({ pixelRatio: 7 }));
        expect(alphas).toEqual([expectedAlpha]);
        expect(fixture.contexts[1].createRadialGradient).not.toHaveBeenCalled();
        expect(fixture.contexts[0].fillRect.mock.calls).toEqual([[0, 0, 210, 297]]);
        expect(onAttribution).toHaveBeenCalledExactlyOnceWith('© 天地图');
    });

    it('puts only the contrast fades and lettering on the glass while the rear texture stays complete', async () => {
        const track = createSampleTrack();
        let reference: CanvasContextFixture | undefined;
        for (const maskOpacity of [undefined, 100, 50, 0]) {
            const fixture = canvasFixture();
            const design = { ...plainDesign, showMap: true, mapStyle: 'satellite' as const, showStats: true, maskOpacity };
            const rear = fixture.contextFor(await renderFramePoster(track, design, { includeTypography: false, includeRoute: false }));
            const rearMap = fixture.contextFor(rear.drawImage.mock.calls[0][0] as HTMLCanvasElement);
            const glass = fixture.contextFor(await renderFrameTypography(track, design, { attribution: '© 天地图' }));
            expect(rear.createLinearGradient).not.toHaveBeenCalled();
            expect(rearMap.createLinearGradient).not.toHaveBeenCalled();
            expect(rear.fillRect.mock.calls).toEqual([[0, 0, 210, 297]]);
            expect(rear.drawImageAlphas).toEqual([0.85]);
            expect(rear.globalAlpha).toBe(1);
            expect(rear.text).toEqual([]);
            expect(glass.fillRect).toHaveBeenCalledWith(0, 0, 210, 76);
            expect(glass.fillRect).toHaveBeenCalledWith(0, 198, 210, 99);
            expect(glass.drawImage).not.toHaveBeenCalled();
            const strength = (maskOpacity ?? 100) / 100;
            const stops = maskStopAlphas(glass);
            expect(stops).toHaveLength(6);
            for (const [index, alpha] of [0.94, 0.88, 0, 0, 0.9, 0.98].entries()) expect(stops[index]).toBeCloseTo(alpha * 0.85 * strength, 10);
            expect(glass.text.some(item => item.text.includes('© 天地图'))).toBe(true);
            expect(glass.globalAlpha).toBe(1);
            expect([...glass.textAlphas, ...glass.strokeAlphas, ...glass.fillAlphas].every(alpha => alpha === 1)).toBe(true);
            if (reference) {
                expect(glass.text).toEqual(reference.text);
                expect(glass.strokeWidths).toEqual(reference.strokeWidths);
                expect(glass.strokeColors).toEqual(reference.strokeColors);
                expect(glass.moveTo.mock.calls).toEqual(reference.moveTo.mock.calls);
                expect(glass.lineTo.mock.calls).toEqual(reference.lineTo.mock.calls);
                // The elevation chart's own gradient is independent of the text mask.
                expect(glass.linearStops.mock.calls.filter(([, color]) => !String(color).startsWith('rgba('))).toEqual(reference.linearStops.mock.calls.filter(([, color]) => !String(color).startsWith('rgba(')));
                if (maskOpacity === 100) expect(glass.linearStops.mock.calls).toEqual(reference.linearStops.mock.calls);
            } else reference = glass;
        }
    });

    it('keeps the route above imagery with a theme-paper outline and preserves contour controls', async () => {
        const fixture = canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showMap: true, mapStyle: 'satellite', showContours: true, terrainShading: 0 }, { includeTypography: false });
        const rear = fixture.contexts[0], palette = getFramePalette(plainDesign.theme);
        expect(rear.strokeColors).toEqual([palette.paper, palette.route]);
        expect(rear.strokeWidths).toEqual([plainDesign.routeWidth + 0.65, plainDesign.routeWidth]);
        expect(drawFrameContours).toHaveBeenCalledWith(rear, expect.anything(), plainDesign.theme, 3, expect.objectContaining({ terrainShading: 0 }));
    });

    it('does not request imagery for a disabled map or a transparent typography layer', async () => {
        canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, mapStyle: 'satellite' });
        await renderFrameTypography(createSampleTrack(), { ...plainDesign, showMap: true, mapStyle: 'satellite', photoDataUrl: 'unused-photo' });
        expect(drawFrameSatelliteMap).not.toHaveBeenCalled();
        expect(drawFrameVectorMap).not.toHaveBeenCalled();
    });

    it('blocks printing unavailable satellite imagery even at zero opacity', async () => {
        canvasFixture();
        vi.mocked(drawFrameSatelliteMap).mockImplementation(async (_context, _layout, options) => {
            options?.onStatus?.('unavailable');
            return { status: 'unavailable', attribution: '', zoom: 16, tiles: 24 };
        });
        await expect(downloadFramePoster(createSampleTrack(), { ...plainDesign, showMap: true, mapStyle: 'satellite', satelliteOpacity: 0 })).rejects.toThrow('FRAME_MAP_UNAVAILABLE');
    });

    it('does not composite an obsolete satellite result after cancellation', async () => {
        const fixture = canvasFixture(), controller = new AbortController();
        vi.mocked(drawFrameSatelliteMap).mockImplementation(async () => {
            controller.abort();
            return { status: 'ready', attribution: '© 天地图', zoom: 16, tiles: 24 };
        });
        await expect(renderFramePoster(createSampleTrack(), { ...plainDesign, showMap: true, mapStyle: 'satellite' }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.contexts[0].drawImage).not.toHaveBeenCalled();
        expect(fixture.contexts[0].strokeWidths).toHaveLength(0);
    });
});

describe('separate front-glass typography', () => {
    it.each(['A4', 'A3'] as const)('draws matching %s title, data graphics and actual credits on a transparent foreground', async (size) => {
        const fixture = canvasFixture(), track = { ...createSampleTrack(), elevationSource: 'file' as const };
        const design = { ...plainDesign, size, showStats: true, showMap: true, showContours: true };
        const onAttribution = vi.fn();
        const poster = await renderFramePoster(track, design, { includeRoute: false, pixelRatio: 7, language: 'en', terrainAttribution: 'Measured DEM source', onAttribution });
        expect(onAttribution).toHaveBeenCalledExactlyOnceWith('© OpenStreetMap contributors · Terrain: Measured DEM source · Contours: Terrain Tiles (Mapzen, AWS Open Data)');
        const foreground = await renderFrameTypography(track, design, { pixelRatio: 7, language: 'en', attribution: onAttribution.mock.calls[0][0] });
        expect([foreground.width, foreground.height]).toEqual([poster.width, poster.height]);
        const full = fixture.contexts[0], front = fixture.contexts[2];
        expect(front.text).toEqual(full.text);
        expect(front.strokeWidths).toEqual(full.strokeWidths);
        expect(front.strokeColors).toEqual(full.strokeColors);
        expect(front.lineTo.mock.calls).toEqual(full.lineTo.mock.calls);
        expect(front.moveTo.mock.calls).toEqual(full.moveTo.mock.calls);
        expect(front.fillRect).not.toHaveBeenCalledWith(0, 0, getFrameLayout(track, size).width, getFrameLayout(track, size).height);
        expect(front.fillRect).toHaveBeenCalledTimes(3); // Local heading/data washes and accent underline.
        const scale = getFrameLayout(track, size).width / 210;
        expect(front.createLinearGradient).toHaveBeenCalledWith(0, 0, 0, 76 * scale);
        expect(front.createLinearGradient).toHaveBeenCalledWith(0, 198 * scale, 0, getFrameLayout(track, size).height);
        expect(front.drawImage).not.toHaveBeenCalled();
        expect(drawFrameVectorMap).toHaveBeenCalledTimes(1);
        expect(drawFrameContours).toHaveBeenCalledTimes(1);
        const withPosterRatio = await renderFrameTypography(track, { ...design, posterRatio: '16:9' }, { pixelRatio: 7, language: 'en', attribution: onAttribution.mock.calls[0][0] });
        expect([withPosterRatio.width, withPosterRatio.height]).toEqual([foreground.width, foreground.height]);
        expect(fixture.contexts[3].text).toEqual(front.text);
    });

    it('leaves no duplicate heading, chart, statistics or credits in the rear surface while independently retaining the route', async () => {
        const fixture = canvasFixture();
        const design = { ...plainDesign, showStats: true, showContours: true };
        const onAttribution = vi.fn();
        await renderFramePoster(createSampleTrack(), design, { includeTypography: false, onAttribution });
        expect(fixture.contexts[0].text).toEqual([]);
        expect(fixture.contexts[0].fill).not.toHaveBeenCalled();
        expect(fixture.contexts[0].fillRect.mock.calls).toEqual([[0, 0, 210, 297]]);
        expect(fixture.contexts[0].strokeWidths).toEqual([plainDesign.routeWidth]);
        expect(onAttribution).toHaveBeenCalledExactlyOnceWith('Contours: Terrain Tiles (Mapzen, AWS Open Data)');
        await renderFramePoster(createSampleTrack(), design, { includeTypography: false, includeRoute: false });
        expect(fixture.contexts[1].text).toEqual([]);
        expect(fixture.contexts[1].strokeWidths).toEqual([]);
        expect(fixture.contexts[1].moveTo).not.toHaveBeenCalled();
    });

    it('does not load maps, DEM, contours or a photo for the transparent foreground', async () => {
        const fixture = canvasFixture(), fetcher = vi.fn();
        vi.stubGlobal('fetch', fetcher);
        await renderFrameTypography(createSampleTrack(), { ...plainDesign, showStats: true, showMap: true, showContours: true, photoDataUrl: 'unused-background' });
        expect(drawFrameVectorMap).not.toHaveBeenCalled(); expect(drawFrameContours).not.toHaveBeenCalled();
        expect(fetcher).not.toHaveBeenCalled();
        expect(fixture.canvases).toHaveLength(1);
        expect(fixture.contexts[0].drawImage).not.toHaveBeenCalled();
        expect(fixture.contexts[0].text.some(item => item.y === 251)).toBe(true);
    });

    it('hides both data graphics and statistics when disabled but retains heading and existing elevation/sample credits', async () => {
        const fixture = canvasFixture(), track = { ...createSampleTrack(), elevationSource: 'terrain' as const };
        await renderFrameTypography(track, plainDesign, { attribution: 'Real terrain', language: 'en' });
        const front = fixture.contexts[0];
        expect(front.text.filter(item => item.y === 36).map(item => item.text).join('')).toBe(plainDesign.title);
        expect(front.text.some(item => item.y === 216 || item.y === 251)).toBe(false);
        expect(front.text.some(item => item.text.includes('Real terrain · Elevation: Terrain Tiles (Mapzen, AWS Open Data)'))).toBe(true);
        expect(front.text.some(item => item.text.includes('Synthetic demo route'))).toBe(track.isSample);
        expect(front.fill).not.toHaveBeenCalled(); expect(front.strokeWidths).toEqual([]);
    });

    it('clamps foreground pixel ratio to the same physical poster size limits', async () => {
        const fixture = canvasFixture();
        for (const [requested, actual] of [[0.25, 1], [7, 7], [32, 16]]) {
            const canvas = await renderFrameTypography(createSampleTrack(), plainDesign, { pixelRatio: requested });
            expect([canvas.width, canvas.height]).toEqual([210 * actual, 297 * actual]);
        }
        expect(fixture.contexts.map(context => context.scale.mock.calls)).toEqual([[[1, 1]], [[7, 7]], [[16, 16]]]);
    });

    it('honors cancellation before canvas creation and while waiting for the shared font', async () => {
        const fixture = canvasFixture(), cancelled = new AbortController(); cancelled.abort();
        await expect(renderFrameTypography(createSampleTrack(), plainDesign, { signal: cancelled.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.canvases).toHaveLength(0);
        let finishLoad = () => {};
        const createElement = vi.fn();
        vi.stubGlobal('document', { fonts: { add: vi.fn() }, createElement });
        vi.stubGlobal('FontFace', class {
            load() { return new Promise(resolve => { finishLoad = () => resolve(this); }); }
        });
        const controller = new AbortController();
        const rendering = renderFrameTypography(createSampleTrack(), plainDesign, { signal: controller.signal });
        controller.abort(); finishLoad();
        await expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
        expect(createElement).not.toHaveBeenCalled();
        expect(drawFrameVectorMap).not.toHaveBeenCalled(); expect(drawFrameContours).not.toHaveBeenCalled();
    });
});

describe('optional geographic contours in the shared poster renderer', () => {
    it.each([0, 50, 100])('protects portrait lettering over layered terrain at mask opacity %s after every geographic layer', async (maskOpacity) => {
        const track = createSampleTrack(), measurements = JSON.stringify(track);
        for (const showMap of [true, false]) for (const theme of ['midnight', 'alpine'] as const) {
            const fixture = canvasFixture();
            const paper = () => fixture.contexts[0];
            vi.mocked(drawFrameTerrainLayer).mockImplementation(async (context, _layout, _theme, options) => {
                // Neither geographic layer may receive the lettering's protection wash.
                expect(paper().fillRect.mock.calls).toHaveLength(1);
                context.strokeStyle = '#measured-terrain'; context.stroke();
                options?.onStatus?.('ready');
                return { status: 'ready', attribution: '© MapTiler' };
            });
            vi.mocked(drawFrameContours).mockImplementation(async (context, _layout, _theme, _density, options) => {
                expect(paper().fillRect.mock.calls).toHaveLength(1);
                context.strokeStyle = '#measured-contours'; context.stroke();
                options?.onStatus?.('ready', 10);
                return { status: 'ready', intervalM: 10, attribution: '© MapTiler' };
            });
            const design: FrameDesign = {
                ...plainDesign, posterRatio: '2:3', theme, showMap, showTerrainOverlay: true,
                terrainStyle: 'layered', terrainShading: 4, showContours: true, maskOpacity,
            };
            const context = fixture.contextFor(await renderFramePoster(track, design));
            const layout = getPosterLayout(track, '2:3', 'classic', false);
            expect(context.fillRect).toHaveBeenCalledWith(0, 0, layout.width, layout.poster!.fadeTopEnd);
            expect(context.fillRect).toHaveBeenCalledWith(0, layout.poster!.fadeBottomStart, layout.width, layout.height - layout.poster!.fadeBottomStart);
            const stops = maskStopAlphas(context);
            expect(stops).toHaveLength(6);
            for (const [index, alpha] of [0.94, 0.88, 0, 0, 0.9, 0.98].entries()) expect(stops[index]).toBeCloseTo(alpha * maskOpacity / 100, 10);

            expect(context.strokeColors).toEqual(['#measured-terrain', '#measured-contours', getFramePalette(theme).route]);
            const [terrainOrder, contourOrder, routeOrder] = context.stroke.mock.invocationCallOrder;
            const [topMaskOrder, bottomMaskOrder] = context.fillRect.mock.invocationCallOrder.slice(1, 3);
            expect(topMaskOrder).toBeGreaterThan(contourOrder);
            expect(bottomMaskOrder).toBeGreaterThan(topMaskOrder);
            expect(routeOrder).toBeGreaterThan(bottomMaskOrder);
            expect(terrainOrder).toBeLessThan(contourOrder);
            expect(context.fillText.mock.invocationCallOrder[0]).toBeGreaterThan(routeOrder);
            expect(context.textAlphas.every(alpha => alpha === 1)).toBe(true);
            expect(context.strokeAlphas).toEqual([1, 1, 1]);
            if (showMap) {
                const map = fixture.contextFor(context.drawImage.mock.calls[0][0] as HTMLCanvasElement);
                expect(map.createLinearGradient).not.toHaveBeenCalled();
                expect(context.drawImageAlphas).toEqual([getFramePalette(theme).mapOpacity]);
            }
        }
        expect(JSON.stringify(track)).toBe(measurements);
    });

    it('leaves the rear layered texture complete and puts terrain-only text protection on the glass', async () => {
        const track = createSampleTrack();
        for (const showMap of [true, false]) {
            const fixture = canvasFixture();
            const design: FrameDesign = { ...plainDesign, showMap, showTerrainOverlay: true, terrainStyle: 'layered', terrainShading: 4, maskOpacity: 50 };
            const rear = fixture.contextFor(await renderFramePoster(track, design, { includeTypography: false, includeRoute: false }));
            const glass = fixture.contextFor(await renderFrameTypography(track, design));
            expect(rear.fillRect.mock.calls).toEqual([[0, 0, 210, 297]]);
            expect(rear.createLinearGradient).not.toHaveBeenCalled();
            expect(rear.text).toEqual([]);
            const stops = maskStopAlphas(glass);
            expect(stops).toHaveLength(6);
            for (const [index, alpha] of [0.94, 0.88, 0, 0, 0.9, 0.98].entries()) expect(stops[index]).toBeCloseTo(alpha * 0.5, 10);
            expect(glass.text.length).toBeGreaterThan(0);
            expect(glass.textAlphas.every(alpha => alpha === 1)).toBe(true);
        }
    });

    it('does not add text protection when both the map and terrain paint are off', async () => {
        const fixture = canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showTerrainOverlay: true, terrainStyle: 'layered', terrainShading: 0 });
        expect(fixture.contexts[0].createLinearGradient).not.toHaveBeenCalled();
        expect(fixture.contexts[0].fillRect.mock.calls).toEqual([[0, 0, 210, 297], [14, 40.5, 22, 1.1]]);
    });

    it('protects photo-backed layered terrain with its original fades while keeping rear photo textures unmasked', async () => {
        vi.stubGlobal('Image', class {
            naturalWidth = 1200; naturalHeight = 1800;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(value: string) { if (value) queueMicrotask(() => this.onload?.()); }
        });
        const track = createSampleTrack();
        for (const maskOpacity of [0, 50, 100]) {
            const fixture = canvasFixture();
            vi.mocked(drawFrameTerrainLayer).mockImplementation(async (context, _layout, _theme, options) => {
                expect(fixture.contexts[0].createLinearGradient).not.toHaveBeenCalled();
                context.strokeStyle = '#measured-terrain'; context.stroke();
                options?.onStatus?.('ready');
                return { status: 'ready', attribution: '© MapTiler' };
            });
            const design: FrameDesign = {
                ...plainDesign, posterRatio: '2:3', photoDataUrl: 'data:image/png;base64,cGhvdG8=',
                photoSaturation: 100, photoOpacity: 40, showTerrainOverlay: true,
                terrainStyle: 'layered', terrainShading: 4, maskOpacity,
            };
            const paper = fixture.contextFor(await renderFramePoster(track, design));
            const stops = maskStopAlphas(paper);
            expect(stops).toHaveLength(6);
            for (const [index, alpha] of [0.9, 0.8, 0, 0, 0.85, 0.96].entries()) expect(stops[index]).toBeCloseTo(alpha * maskOpacity / 100, 10);
            expect(paper.drawImageAlphas).toEqual([0.4]);
            expect(paper.fillRect.mock.invocationCallOrder[1]).toBeGreaterThan(paper.stroke.mock.invocationCallOrder[0]);
            expect(paper.textAlphas.every(alpha => alpha === 1)).toBe(true);

            const rearFixture = canvasFixture();
            vi.mocked(drawFrameTerrainLayer).mockImplementation(async (_context, _layout, _theme, options) => {
                options?.onStatus?.('ready');
                return { status: 'ready', attribution: '© MapTiler' };
            });
            const rear = rearFixture.contextFor(await renderFramePoster(track, design, { includeTypography: false, includeRoute: false }));
            expect(rear.createLinearGradient).not.toHaveBeenCalled();
            expect(rear.drawImageAlphas).toEqual([0.4]);
            expect(rear.text).toEqual([]);
        }
    });

    it('paints the independent terrain overlay without enabling contours or changing track measurements', async () => {
        const fixture = canvasFixture();
        const track = createSampleTrack();
        const before = JSON.stringify(track);
        const onTerrainOverlayStatus = vi.fn();
        vi.mocked(drawFrameTerrainLayer).mockImplementation(async (context, _layout, _theme, options) => {
            expect(fixture.contexts[0].strokeWidths).toHaveLength(0);
            expect(fixture.contexts[0].text).toHaveLength(0);
            context.strokeStyle = '#shade'; context.stroke();
            options?.onStatus?.('ready');
            return { status: 'ready', attribution: '© MapTiler' };
        });
        await renderFramePoster(track, { ...plainDesign, showTerrainOverlay: true, showContours: false, terrainShading: 4, terrainStyle: 'layered', contourDensity: 4 }, { onTerrainOverlayStatus });
        expect(drawFrameTerrainLayer).toHaveBeenCalledWith(fixture.contexts[0], expect.objectContaining({
            bounds: getFrameMapLayout(getFrameLayout(track, 'A4')).bounds,
        }), 'midnight', expect.objectContaining({ terrainShading: 4, terrainStyle: 'layered', contourDensity: 4 }));
        expect(drawFrameContours).not.toHaveBeenCalled();
        expect(onTerrainOverlayStatus).toHaveBeenCalledWith('ready');
        expect(fixture.contexts[0].strokeColors[0]).toBe('#shade');
        expect(fixture.contexts[0].strokeColors.slice(1)).toContain(getFramePalette('midnight').route);
        expect(fixture.contexts[0].text.some(item => item.text.includes('© MapTiler'))).toBe(true);
        expect(JSON.stringify(track)).toBe(before);
    });

    it('keeps the independent overlay and contour controls separate and avoids duplicating their terrain credit', async () => {
        canvasFixture();
        const onAttribution = vi.fn();
        vi.mocked(drawFrameContours).mockResolvedValue({ status: 'ready', intervalM: 10, attribution: '© MapTiler © OpenStreetMap contributors' });
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showTerrainOverlay: true, showContours: true }, { onAttribution });
        expect(drawFrameTerrainLayer).toHaveBeenCalledOnce();
        expect(drawFrameContours).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'midnight', 3, expect.objectContaining({ terrainShading: 0 }));
        expect(onAttribution.mock.calls[0][0].match(/MapTiler/g)).toHaveLength(1);
    });

    it('leaves shading off when only contours are enabled in the editor', async () => {
        canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showTerrainOverlay: false, showContours: true });
        expect(drawFrameTerrainLayer).not.toHaveBeenCalled();
        expect(drawFrameContours).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'midnight', 3, expect.objectContaining({ terrainShading: 0 }));
    });

    it('blocks a download that would silently omit a requested unavailable terrain overlay', async () => {
        canvasFixture();
        vi.mocked(drawFrameTerrainLayer).mockImplementation(async (_context, _layout, _theme, options) => {
            options?.onStatus?.('unavailable');
            return { status: 'unavailable', attribution: '' };
        });
        await expect(downloadFramePoster(createSampleTrack(), { ...plainDesign, showTerrainOverlay: true })).rejects.toThrow('FRAME_TERRAIN_OVERLAY_UNAVAILABLE');
    });

    it('leaves existing designs untouched and does not load terrain when contours are off', async () => {
        canvasFixture();
        const onContourStatus = vi.fn();
        await renderFramePoster(createSampleTrack(), plainDesign, { onContourStatus });
        expect(drawFrameContours).not.toHaveBeenCalled();
        expect(onContourStatus).toHaveBeenCalledExactlyOnceWith('off');
    });

    it('places real contours across the full geographic paper below the route and heading', async () => {
        const fixture = canvasFixture();
        const track = createSampleTrack();
        const onContourStatus = vi.fn();
        vi.mocked(drawFrameContours).mockImplementation(async (context, _layout, _theme, _density, options) => {
            expect(fixture.contexts[0].strokeWidths).toHaveLength(0);
            expect(fixture.contexts[0].text).toHaveLength(0);
            context.strokeStyle = '#contour'; context.stroke();
            options?.onStatus?.('ready', 5);
            return { status: 'ready', intervalM: 5, attribution: 'Terrain Tiles (Mapzen, AWS Open Data)' };
        });
        await renderFramePoster(track, { ...plainDesign, showContours: true, contourDensity: 5, terrainShading: 4 }, { onContourStatus });
        const [, expanded, theme, density] = vi.mocked(drawFrameContours).mock.calls[0];
        expect(expanded.bounds).toEqual(getFrameMapLayout(getFrameLayout(track, 'A4')).bounds);
        expect(expanded.project).toEqual(expect.any(Function));
        expect(theme).toBe('midnight'); expect(density).toBe(5);
        expect(vi.mocked(drawFrameContours).mock.calls[0][4]).toHaveProperty('terrainShading', 4);
        expect(onContourStatus).toHaveBeenCalledWith('ready', 5);
        expect(fixture.contexts[0].strokeColors[0]).toBe('#contour');
        expect(fixture.contexts[0].strokeColors.slice(1)).toContain(getFramePalette('midnight').route);
        expect(fixture.contexts[0].text.some(item => item.text.includes('Contours: Terrain Tiles'))).toBe(true);
    });

    it('keeps contours on the paper texture when the 3D renderer omits the flat route', async () => {
        const fixture = canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showContours: true }, { includeRoute: false });
        expect(drawFrameContours).toHaveBeenCalledExactlyOnceWith(
            fixture.contexts[0], expect.any(Object), 'midnight', 3, expect.objectContaining({ terrainShading: 3 }),
        );
        expect(fixture.contexts[0].strokeWidths).toHaveLength(0);
    });

    it('prevents a print download that would silently omit requested unavailable contours', async () => {
        canvasFixture();
        vi.mocked(drawFrameContours).mockImplementation(async (_context, _layout, _theme, _density, options) => {
            options?.onStatus?.('unavailable');
            return { status: 'unavailable', intervalM: 0, attribution: '' };
        });
        await expect(downloadFramePoster(createSampleTrack(), { ...plainDesign, showContours: true })).rejects.toThrow('FRAME_CONTOURS_UNAVAILABLE');
    });

    it('honours cancellation after terrain loading before drawing an obsolete route', async () => {
        const fixture = canvasFixture();
        const controller = new AbortController();
        vi.mocked(drawFrameContours).mockImplementation(async () => {
            controller.abort();
            return { status: 'ready', intervalM: 10, attribution: '' };
        });
        await expect(renderFramePoster(createSampleTrack(), { ...plainDesign, showContours: true }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.contexts[0].strokeWidths).toHaveLength(0);
    });
});

describe('frame poster geometry and geographic composition', () => {
    it('draws the reduced route while retaining the full path projection and elevation samples', async () => {
        const points = Array.from({ length: 201 }, (_value, index) => `<trkpt lat="29.56" lon="${106.55 + index * 0.00001}"><ele>${100 + index / 2}</ele></trkpt>`).join('');
        const source = parseFrameTrack(`<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`, 'dense.gpx');
        const reduced = simplifyFrameDisplayTrack(source);
        expect(reduced.displayPointCount).toBe(2);
        expect(getFrameElevationProfile(reduced)).toEqual(getFrameElevationProfile(source));
        expect(getFrameDisplayElevationProfile(reduced)).toEqual(getFrameDisplayElevationProfile(source));
        const layout = getFrameLayout(source, 'A4');
        expect(getFrameLayout(reduced, 'A4').bounds).toEqual(layout.bounds);

        const fixture = canvasFixture();
        await renderFramePoster(reduced, plainDesign);
        const first = layout.project(source.segments[0][0]);
        const last = layout.project(source.segments[0].at(-1)!);
        expect(fixture.contexts[0].moveTo.mock.calls).toEqual([[first.x, first.y]]);
        expect(fixture.contexts[0].lineTo.mock.calls).toEqual([[last.x, last.y]]);
    });

    it('renders an unchanged elevation chart and statistics after reducing route draw points', async () => {
        const source = prepareFrameTrack(parseFrameTrack(`<gpx><trk><trkseg>${Array.from({ length: 101 }, (_value, index) => `<trkpt lat="0" lon="${index * 0.0001}"><ele>${100 + Math.sin(index / 9) * 30}</ele></trkpt>`).join('')}</trkseg></trk></gpx>`, 'ridge.gpx'));
        const reduced = simplifyFrameDisplayTrack(source);
        expect(reduced.displayPointCount).toBeLessThan(source.pointCount / 2);
        const fixture = canvasFixture();
        await renderFramePoster(source, { ...plainDesign, showStats: true }, { includeRoute: false });
        await renderFramePoster(reduced, { ...plainDesign, showStats: true }, { includeRoute: false });
        expect(fixture.contexts[1].lineTo.mock.calls).toEqual(fixture.contexts[0].lineTo.mock.calls);
        expect(fixture.contexts[1].moveTo.mock.calls).toEqual(fixture.contexts[0].moveTo.mock.calls);
        expect(fixture.contexts[1].text).toEqual(fixture.contexts[0].text);
    });

    it.each(['A4', 'A3'] as const)('extends the map over %s paper without shifting the route projection', (size) => {
        const layout = getFrameLayout(createSampleTrack(), size);
        const expanded = getFrameMapLayout(layout);
        expect(expanded.mapRect).toEqual({ x: 0, y: 0, width: layout.width, height: layout.height });
        expect(expanded.project).toBe(layout.project);
        expect(expanded.bounds.west).toBeLessThan(layout.bounds.west);
        expect(expanded.bounds.north).toBeGreaterThan(layout.bounds.north);
        expect(expanded.bounds.east).toBeGreaterThan(layout.bounds.east);
        expect(expanded.bounds.south).toBeLessThan(layout.bounds.south);
        const northWest = expanded.project({ lon: expanded.bounds.west, lat: expanded.bounds.north });
        const southEast = expanded.project({ lon: expanded.bounds.east, lat: expanded.bounds.south });
        expect(northWest.x).toBeCloseTo(0, 6); expect(northWest.y).toBeCloseTo(0, 6);
        expect(southEast.x).toBeCloseTo(layout.width, 6); expect(southEast.y).toBeCloseTo(layout.height, 6);
    });

    it('never joins the elevation chart across segment boundaries or missing heights', () => {
        const xml = '<gpx><trk><trkseg><trkpt lat="1" lon="1"><ele>10</ele></trkpt><trkpt lat="1" lon="1.01"/><trkpt lat="1" lon="1.02"><ele>30</ele></trkpt><trkpt lat="1" lon="1.03"><ele>40</ele></trkpt></trkseg><trkseg><trkpt lat="50" lon="100"><ele>80</ele></trkpt><trkpt lat="50" lon="100.01"><ele>90</ele></trkpt></trkseg></trk></gpx>';
        const route = parseFrameTrack(xml, 'gaps.gpx');
        const profile = getFrameElevationProfile(route);
        expect(profile.map((point) => point.start)).toEqual([true, true, false, true, false]);
        // Canonical GPX statistics and drawing geometry use slightly different Earth radii.
        expect(profile.at(-1)!.distanceKm).toBeCloseTo(route.distanceKm, 4);
        expect(profile[3].distanceKm).toBe(profile[2].distanceKm);
    });

    it('charts original recording heights and distances after the drawing path has been resampled', () => {
        const source = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="0" lon="0"><ele>100</ele></trkpt><trkpt lat="0" lon="0.0004"><ele>200</ele></trkpt><trkpt lat="0" lon="0.0008"><ele>100</ele></trkpt></trkseg></trk></gpx>', 'summit.gpx');
        const prepared = prepareFrameTrack(source);
        expect(prepared.segments[0].length).toBeGreaterThan(source.segments[0].length);
        expect(getFrameElevationProfile(prepared)).toEqual(getFrameElevationProfile(source));
        expect(getFrameElevationProfile(prepared).map(point => point.elevation)).toEqual([100, 200, 100]);
        expect(prepared.ascentM).toBe(100);
        expect(prepared.maxElevation).toBe(200);
    });

    it('smooths only the display profile without bridging missing heights or independent segments', () => {
        const xml = '<gpx><trk><trkseg><trkpt lat="0" lon="0"><ele>0</ele></trkpt><trkpt lat="0" lon="0.00002"><ele>100</ele></trkpt><trkpt lat="0" lon="0.00004"><ele>0</ele></trkpt><trkpt lat="0" lon="0.00006"/><trkpt lat="0" lon="0.00008"><ele>50</ele></trkpt><trkpt lat="0" lon="0.0001"><ele>50</ele></trkpt></trkseg><trkseg><trkpt lat="20" lon="100"><ele>200</ele></trkpt><trkpt lat="20" lon="100.00002"><ele>200</ele></trkpt></trkseg></trk></gpx>';
        const track = { ...parseFrameTrack(xml, 'gaps.gpx'), samplingStepM: 2 };
        const snapshot = JSON.stringify(track);
        const raw = getFrameElevationProfile(track);
        const display = getFrameDisplayElevationProfile(track);
        expect(display.map(({ distanceKm, start }) => ({ distanceKm, start }))).toEqual(raw.map(({ distanceKm, start }) => ({ distanceKm, start })));
        expect(display[1].elevation).toBeLessThan(10);
        expect(display.slice(3, 5).every((sample) => Math.abs(sample.elevation - 50) < 1e-9)).toBe(true);
        expect(display.slice(5).every((sample) => Math.abs(sample.elevation - 200) < 1e-9)).toBe(true);
        expect(JSON.stringify(track)).toBe(snapshot);
        expect(getFrameElevationProfile(track)[1].elevation).toBe(100);
    });

    it('normalizes the drawn curve to display heights while retaining the original range label', async () => {
        const route = { ...parseFrameTrack('<gpx><trk><trkseg><trkpt lat="0" lon="0"><ele>0</ele></trkpt><trkpt lat="0" lon="0.00002"><ele>48</ele></trkpt><trkpt lat="0" lon="0.00004"><ele>0</ele></trkpt></trkseg></trk></gpx>', 'heights.gpx'), samplingStepM: 2 };
        const snapshot = JSON.stringify(route);
        const fixture = canvasFixture();
        await renderFramePoster(route, { ...plainDesign, showStats: true }, { includeRoute: false });
        const context = fixture.contexts[0];
        const curveHeights = context.lineTo.mock.calls.filter(([, y]) => y >= 218 && y < 236).map(([, y]) => y);
        expect(Math.max(...curveHeights)).toBeCloseTo(234.56, 6);
        expect(context.text.filter((item) => item.y === 216).map((item) => item.text).join('')).toBe('ELEVATION0–48 M');
        expect(JSON.stringify(route)).toBe(snapshot);
    });

    it('smooths a complete loop periodically and retains its duplicate closing sample', () => {
        const source = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="0" lon="0"><ele>100</ele></trkpt><trkpt lat="0" lon="0.01"><ele>0</ele></trkpt><trkpt lat="0.01" lon="0.01"><ele>0</ele></trkpt><trkpt lat="0.01" lon="0"><ele>0</ele></trkpt><trkpt lat="0" lon="0"><ele>100</ele></trkpt></trkseg></trk></gpx>', 'loop.gpx');
        const display = getFrameDisplayElevationProfile({ ...source, samplingStepM: 20 });
        expect(display).toHaveLength(5);
        expect(display[0].elevation).toBe(display.at(-1)!.elevation);
        expect(display.slice(0, -1).every((sample) => sample.elevation > 24 && sample.elevation < 26)).toBe(true);
    });

    it('keeps dense unprepared display profiles bounded and finite', () => {
        const source = createSampleTrack();
        const points = Array.from({ length: 50000 }, (_value, index) => ({ lat: 0, lon: index * 1e-10, time: null, elevation: index % 100 }));
        const display = getFrameDisplayElevationProfile({ ...source, segments: [points], measurementSegments: undefined, pointCount: points.length, minElevation: 0, maxElevation: 99 });
        expect(display).toHaveLength(50000);
        expect(display.every((sample) => Number.isFinite(sample.elevation))).toBe(true);
        expect(display[0].distanceKm).toBe(0);
        expect(display.at(-1)!.distanceKm).toBeGreaterThan(0);
    });

    it('uses the same physical route width on both paper sizes', async () => {
        for (const size of ['A4', 'A3'] as const) {
            const fixture = canvasFixture();
            await renderFramePoster(createSampleTrack(), { ...plainDesign, size });
            expect(fixture.contexts[0].strokeWidths).toEqual([2.4]);
        }
    });

    it.each(RENDER_THEMES)('retains the same heading and statistics positions in the %s palette', async (theme) => {
        const fixture = canvasFixture();
        await renderFramePoster(createSampleTrack(), { ...plainDesign, title: '山野之间', subtitle: 'OUR TRAIL', theme, showStats: true });
        const { text, fillRect } = fixture.contexts[0];
        expect(text.filter((item) => item.y === 36).map((item) => item.text).join('')).toBe('山野之间');
        expect(text.filter((item) => item.y === 48.89).map((item) => item.text).join('')).toBe('OUR TRAIL');
        expect(text.some((item) => item.y === 54 || item.y === 65)).toBe(false);
        expect(fillRect).toHaveBeenCalledWith(14, 40.5, 22, 1.1);
        expect(fillRect).not.toHaveBeenCalledWith(0, 0, 210, 60);
        expect(text.filter((item) => item.y === 251).map((item) => item.text).join('')).toBe('DISTANCETIMEPACEELEV GAIN');
    });

    it.each(FRAME_COMPOSITIONS)('keeps route geometry, map bounds and measurements unchanged across palettes in %s composition', async (composition) => {
        const track = createSampleTrack();
        const original = structuredClone(track);
        const fixture = canvasFixture();
        for (const theme of RENDER_THEMES) {
            await renderFramePoster(track, { ...plainDesign, composition, theme, showMap: true, showStats: true });
        }
        const paperContexts = fixture.contexts.filter((_context, index) => index % 2 === 0);
        const reference = paperContexts[0];
        for (const [index, context] of paperContexts.entries()) {
            expect(context.moveTo.mock.calls).toEqual(reference.moveTo.mock.calls);
            expect(context.lineTo.mock.calls).toEqual(reference.lineTo.mock.calls);
            expect(context.text).toEqual(reference.text);
            expect(context.strokeWidths).toEqual(reference.strokeWidths);
            expect(context.strokeColors[0]).toBe(getFrameTheme(RENDER_THEMES[index]).palette.route);
        }
        const bounds = vi.mocked(drawFrameVectorMap).mock.calls.map(([, layout]) => layout.bounds);
        expect(bounds).toHaveLength(RENDER_THEMES.length);
        expect(bounds.every((value) => JSON.stringify(value) === JSON.stringify(bounds[0]))).toBe(true);
        expect(track).toEqual(original);
    });

    it('keeps the map full-width with vertical text washes and a complete rear terrain texture', async () => {
        const fixture = canvasFixture();
        const track = createSampleTrack();
        const statuses: string[] = [];
        const design = { ...plainDesign, showMap: true, showStats: true, mapContrast: 85 };
        await renderFramePoster(track, design, { includeRoute: false, onMapStatus: (status) => statuses.push(status) });
        expect(statuses).toEqual(['loading', 'ready']);
        expect(drawFrameVectorMap).toHaveBeenCalledOnce();
        expect(vi.mocked(drawFrameVectorMap).mock.calls[0][3]?.mapContrast).toBe(85);
        expect(fixture.contexts[0].drawImage).toHaveBeenCalledOnce();
        const map = fixture.contexts[1];
        expect(map.createRadialGradient).not.toHaveBeenCalled();
        expect(map.translate).not.toHaveBeenCalled();
        expect(map.createLinearGradient).not.toHaveBeenCalled();
        expect(map.fillRect).not.toHaveBeenCalled();
        expect(fixture.contexts[0].createLinearGradient.mock.calls.slice(0, 2)).toEqual([[0, 0, 0, 76], [0, 198, 0, 297]]);
        expect(fixture.contexts[0].fillRect).toHaveBeenCalledWith(0, 0, 210, 76);
        expect(fixture.contexts[0].fillRect).toHaveBeenCalledWith(0, 198, 210, 99);

        await renderFramePoster(track, design, { includeTypography: false, includeRoute: false });
        expect(fixture.contexts[3].createLinearGradient).not.toHaveBeenCalled();
        expect(fixture.contexts[3].createRadialGradient).not.toHaveBeenCalled();
        expect(fixture.contexts[3].fillRect).not.toHaveBeenCalled();

        await renderFramePoster(track, { ...design, posterRatio: '3:4' }, { includeRoute: false });
        const portrait = getPosterLayout(track, '3:4', 'classic', true);
        expect(fixture.contexts[5].createLinearGradient).not.toHaveBeenCalled();
        expect(fixture.contexts[4].createLinearGradient.mock.calls.slice(0, 2)).toEqual([
            [0, 0, 0, portrait.poster!.fadeTopEnd],
            [0, portrait.poster!.fadeBottomStart, 0, portrait.height],
        ]);

        await renderFramePoster(track, { ...design, posterRatio: '1:1' }, { includeRoute: false });
        expect(fixture.contexts[7].createLinearGradient).not.toHaveBeenCalled();
        const square = getPosterLayout(track, '1:1', 'classic', true);
        expect(fixture.contexts[6].fillRect).not.toHaveBeenCalledWith(0, 0, square.mapRect.x, square.height);
        expect(fixture.contexts[6].createLinearGradient.mock.calls.every(([x0, , x1]) => x0 === x1)).toBe(true);
        const wash = fixture.contexts[8];
        expect(wash.createRadialGradient).not.toHaveBeenCalled();
        expect(wash.createLinearGradient).toHaveBeenCalledWith(0, 0, square.width, 0);
        expect(wash.createLinearGradient).toHaveBeenCalledWith(0, 0, square.poster!.leftFadeEnd, 0);
        expect(wash.clearRect).toHaveBeenCalledOnce();
        expect(fixture.contexts[6].drawImage).toHaveBeenCalledTimes(3); // Map plus separate heading/sidebar washes.
        expect(fixture.contexts[6].fillRect).toHaveBeenCalledWith(0, square.poster!.fadeBottomStart, square.width, square.height - square.poster!.fadeBottomStart);

        const references = new Map<string, { paper: CanvasContextFixture; map: CanvasContextFixture; wash?: CanvasContextFixture }>();
        let glassReference: CanvasContextFixture | undefined;
        for (const maskOpacity of [undefined, 100, 50, 0]) {
            const strength = (maskOpacity ?? 100) / 100;
            for (const posterRatio of ['3:4', '1:1'] as const) {
                const maskedFixture = canvasFixture();
                const paper = maskedFixture.contextFor(await renderFramePoster(track, { ...design, posterRatio, maskOpacity }));
                const map = maskedFixture.contextFor(paper.drawImage.mock.calls[0][0] as HTMLCanvasElement);
                const reference = references.get(posterRatio);
                let splitWash: CanvasContextFixture | undefined;
                if (posterRatio === '3:4') {
                    expect(map.createLinearGradient).not.toHaveBeenCalled();
                    const stops = maskStopAlphas(paper);
                    expect(stops).toHaveLength(6);
                    for (const [index, alpha] of [0.94, 0.88, 0, 0, 0.9, 0.98].entries()) expect(stops[index]).toBeCloseTo(alpha * strength, 10);
                    expect(paper.drawImageAlphas).toEqual([getFramePalette(design.theme).mapOpacity]);
                } else {
                    splitWash = maskedFixture.contextFor(paper.drawImage.mock.calls[1][0] as HTMLCanvasElement);
                    expect(map.createLinearGradient).not.toHaveBeenCalled();
                    expect(splitWash.fillRectComposites).toEqual(['source-over', 'destination-in', 'source-over', 'destination-in']);
                    expect(splitWash.fillRectAlphas).toEqual([1, 1, 1, 1]);
                    // Scale the two completed washes once, after destination-in.
                    expect(paper.drawImageAlphas).toEqual([getFramePalette(design.theme).mapOpacity, strength, strength]);
                    expect(paper.fillRectAlphas).toEqual([1, strength, 1]); // Paper, footer wash, then unchanged heading underline.
                    expect(maskStopAlphas(paper)).toEqual([0, 0.9, 0.98]);
                    if (reference?.wash) expect(splitWash.linearStops.mock.calls).toEqual(reference.wash.linearStops.mock.calls);
                }
                expect(paper.globalAlpha).toBe(1);
                expect(map.globalAlpha).toBe(1);
                expect([...paper.textAlphas, ...paper.strokeAlphas, ...paper.fillAlphas].every(alpha => alpha === 1)).toBe(true);
                if (reference) {
                    expect(paper.text).toEqual(reference.paper.text);
                    expect(paper.moveTo.mock.calls).toEqual(reference.paper.moveTo.mock.calls);
                    expect(paper.lineTo.mock.calls).toEqual(reference.paper.lineTo.mock.calls);
                    expect(paper.strokeWidths).toEqual(reference.paper.strokeWidths);
                    expect(paper.strokeColors).toEqual(reference.paper.strokeColors);
                    const chartStops = paper.linearStops.mock.calls.filter(([, color]) => !String(color).startsWith('rgba('));
                    const referenceChartStops = reference.paper.linearStops.mock.calls.filter(([, color]) => !String(color).startsWith('rgba('));
                    expect(chartStops).toEqual(referenceChartStops);
                    if (maskOpacity === 100) {
                        expect(paper.linearStops.mock.calls).toEqual(reference.paper.linearStops.mock.calls);
                        expect(map.linearStops.mock.calls).toEqual(reference.map.linearStops.mock.calls);
                        expect(paper.drawImageAlphas).toEqual(reference.paper.drawImageAlphas);
                        expect(paper.fillRectAlphas).toEqual(reference.paper.fillRectAlphas);
                    }
                } else references.set(posterRatio, { paper, map, wash: splitWash });
            }

            const glassFixture = canvasFixture();
            const glassDesign = { ...design, maskOpacity };
            const rear = glassFixture.contextFor(await renderFramePoster(track, glassDesign, { includeTypography: false, includeRoute: false }));
            const rearMap = glassFixture.contextFor(rear.drawImage.mock.calls[0][0] as HTMLCanvasElement);
            const glass = glassFixture.contextFor(await renderFrameTypography(track, glassDesign));
            expect(rear.text).toEqual([]);
            expect(rear.fillRect.mock.calls).toEqual([[0, 0, 210, 297]]);
            expect(rearMap.createLinearGradient).not.toHaveBeenCalled();
            expect(rearMap.fillRect).not.toHaveBeenCalled();
            expect(rear.drawImageAlphas).toEqual([getFramePalette(design.theme).mapOpacity]);
            expect(rear.globalAlpha).toBe(1);
            const stops = maskStopAlphas(glass);
            expect(stops).toHaveLength(6);
            for (const [index, alpha] of [0.94, 0.88, 0, 0, 0.9, 0.98].entries()) expect(stops[index]).toBeCloseTo(alpha * strength, 10);
            expect(glass.globalAlpha).toBe(1);
            expect([...glass.textAlphas, ...glass.strokeAlphas, ...glass.fillAlphas].every(alpha => alpha === 1)).toBe(true);
            if (glassReference) {
                expect(glass.text).toEqual(glassReference.text);
                expect(glass.strokeWidths).toEqual(glassReference.strokeWidths);
                expect(glass.lineTo.mock.calls).toEqual(glassReference.lineTo.mock.calls);
                if (maskOpacity === 100) expect(glass.linearStops.mock.calls).toEqual(glassReference.linearStops.mock.calls);
            } else glassReference = glass;
        }
    });

    it('keeps an unavailable map off the preview and prevents a mapless download', async () => {
        vi.mocked(drawFrameVectorMap).mockImplementation(async (_context, _layout, _theme, options) => {
            options?.onStatus?.('loading'); options?.onStatus?.('unavailable');
            return { status: 'unavailable', source: 'openfreemap', featureCount: 0, featureCounts: { land: 0, water: 0, waterway: 0, building: 0, road: 0, rail: 0 }, attribution: '', zoom: 14, tiles: 4 };
        });
        const fixture = canvasFixture();
        const statuses: string[] = [];
        await renderFramePoster(createSampleTrack(), { ...plainDesign, showMap: true }, { includeRoute: false, onMapStatus: (status) => statuses.push(status) });
        expect(statuses).toEqual(['loading', 'unavailable']);
        expect(fixture.contexts[0].drawImage).not.toHaveBeenCalled();
        await expect(downloadFramePoster(createSampleTrack(), { ...plainDesign, showMap: true })).rejects.toThrow('FRAME_MAP_UNAVAILABLE');
    });

    it('renders four activity columns from recorded heights and automatic exercise duration', async () => {
        const route = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="24" lon="118"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt><trkpt lat="24.01" lon="118.01"><ele>35</ele><time>2026-01-01T00:02:00Z</time></trkpt></trkseg></trk></gpx>', 'recording.gpx');
        expect(route.durationSeconds).toBe(120);
        expect(route.durationSource).toBe('calculated');
        const fixture = canvasFixture();
        await renderFramePoster(route, { ...plainDesign, showStats: true });
        const { text, fill, linearStops } = fixture.contexts[0];
        expect(text.filter((item) => item.y === 251).map((item) => item.text).join('')).toBe('DISTANCETIMEPACEELEV GAIN');
        expect(text.some((item) => item.text === '0:02:00')).toBe(true);
        expect(text.some((item) => item.text === '25' && item.y === 263.4)).toBe(true);
        expect(text.filter((item) => item.y === 36).every((item) => item.font.includes('TraceBloom Frame Display'))).toBe(true);
        expect(fill).toHaveBeenCalledOnce();
        expect(linearStops).toHaveBeenCalledWith(0, '#F45B1F4D');
        expect(linearStops).toHaveBeenCalledWith(1, '#F45B1F00');
        const original = structuredClone(route);
        for (const posterRatio of [undefined, '1:1', '16:9'] as const) {
            const chinese = canvasFixture();
            await renderFramePoster(route, { ...plainDesign, posterRatio, showStats: true }, { language: 'zh' });
            const text = chinese.contexts[0].text.map(item => item.text).join('');
            for (const label of ['距离', '运动时长', '配速', '累计爬升', '海拔']) expect(text).toContain(label);
            for (const label of ['DISTANCE', 'TIME', 'PACE', 'ELEV GAIN', 'ELEVATION']) expect(text).not.toContain(label);
            for (const value of ['0:02:00', '25', 'KM', 'M', '/KM']) expect(chinese.contexts[0].text.some(item => item.text === value)).toBe(true);
        }
        const glass = canvasFixture();
        await renderFrameTypography(route, { ...plainDesign, showStats: true }, { language: 'zh' });
        expect(glass.contexts[0].text.filter(item => item.y === 251).map(item => item.text).join('')).toBe('距离运动时长配速累计爬升');
        expect(route).toEqual(original);
    });

    it('keeps the elevation curve inside its width when device distance differs from coordinates and preserves an unknown tail', async () => {
        for (const lastHeight of ['<ele>40</ele>', '']) {
            const route = parseFrameTrack(`<gpx><trk><trkseg><trkpt lat="0" lon="0"><ele>10</ele></trkpt><trkpt lat="0" lon="0.01"><ele>20</ele></trkpt><trkpt lat="0" lon="0.02">${lastHeight}</trkpt></trkseg></trk></gpx>`, 'drift.gpx');
            const fixture = canvasFixture();
            await renderFramePoster({ ...route, distanceKm: route.distanceKm / 2 }, { ...plainDesign, showStats: true }, { includeRoute: false });
            const curvePoints = fixture.contexts[0].lineTo.mock.calls.filter(([, y]) => y >= 218 && y <= 236);
            expect(curvePoints.length).toBeGreaterThan(0);
            expect(Math.max(...curvePoints.map(([x]) => x))).toBeCloseTo(lastHeight ? 196 : 105, 6);
        }
    });

    it('displays an explicit zero exercise duration without inventing a zero pace', async () => {
        const route = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/></trkseg></trk></gpx>', 'untimed.gpx');
        const fixture = canvasFixture();
        await renderFramePoster({ ...route, durationSeconds: 0, elapsedSeconds: 0 }, { ...plainDesign, showStats: true });
        const values = fixture.contexts[0].text.filter((item) => item.y === 263.4).map((item) => item.text);
        expect(values.filter((value) => value === '—')).toHaveLength(2);
        expect(values).toContain('0:00:00');
        expect(values).not.toContain('0:00');
    });

    it('leaves unrecorded times, pace and elevation unknown on an imported route', async () => {
        const route = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.01"/></trkseg></trk></gpx>', 'unknown-measurements.gpx');
        const fixture = canvasFixture();
        await renderFramePoster(route, { ...plainDesign, showStats: true });
        const context = fixture.contexts[0];
        expect(context.text.filter((item) => item.text === '—' && item.y === 263.4)).toHaveLength(3);
        expect(context.fill).not.toHaveBeenCalled();
    });

    it('retains physical paper dimensions and scales ratio exports to the chosen pixel dimensions at 300 dpi', async () => {
        expect(getFramePosterPixelDimensions('16:9', 1000, 'width')).toEqual({ width: 1000, height: 563 });
        expect(getFramePosterPixelDimensions('16:9', 1000, 'height')).toEqual({ width: 1778, height: 1000 });
        expect(getFramePosterPixelDimensions('3:4', 1000, 'width')).toEqual({ width: 1000, height: 1333 });
        expect(getFramePosterPixelDimensions('1:1', 1080)).toEqual({ width: 1080, height: 1080 });
        expect(getFramePosterPixelDimensions('2:3')).toEqual({ width: 1200, height: 1800 });
        expect(getFramePosterPixelDimensions('3:4', NaN)).toEqual({ width: 1350, height: 1800 });
        expect(getFramePosterPixelDimensions('3:4', Infinity)).toEqual({ width: 1350, height: 1800 });
        expect(getFramePosterPixelDimensions('3:4', -1)).toEqual({ width: 450, height: 600 });
        expect(getFramePosterPixelDimensions('3:4', 100000)).toEqual({ width: 4500, height: 6000 });
        for (const size of ['A4', 'A3'] as const) {
            const fixture = canvasFixture();
            await renderFramePoster(createSampleTrack(), { ...plainDesign, size }, { pixelRatio: 300 / 25.4, outputLongEdge: 1080 });
            expect([fixture.canvases[0].width, fixture.canvases[0].height]).toEqual(size === 'A4' ? [2480, 3508] : [3508, 4961]);
        }
        for (const { ratio, pixelWidth, pixelHeight } of FRAME_POSTER_PRESETS) {
            const fixture = canvasFixture();
            await renderFramePoster(createSampleTrack(), { ...plainDesign, posterRatio: ratio }, { pixelRatio: 300 / 25.4 });
            expect([fixture.canvases[0].width, fixture.canvases[0].height]).toEqual([pixelWidth, pixelHeight]);
            expect(getFramePosterPixelDimensions(ratio, 3600)).toEqual({ width: pixelWidth, height: pixelHeight });
            for (const outputLongEdge of [600, 1080, 2400, 6000]) {
                const customFixture = canvasFixture();
                const expected = getFramePosterPixelDimensions(ratio, outputLongEdge);
                await renderFramePoster(createSampleTrack(), { ...plainDesign, posterRatio: ratio }, { outputLongEdge });
                expect([customFixture.canvases[0].width, customFixture.canvases[0].height]).toEqual([expected.width, expected.height]);
            }
        }
    });

    it('draws adaptive text and satellite fades inside each composition while maps and contours share its route projection', async () => {
        const track = createSampleTrack();
        for (const { ratio } of FRAME_POSTER_PRESETS) for (const composition of FRAME_COMPOSITIONS) for (const showStats of [false, true]) {
            const fixture = canvasFixture(true);
            const layout = getPosterLayout(track, ratio, composition, showStats);
            const title = composition === 'classic' ? '厦门鼓浪屿' : composition === 'summit' ? '山海同行穿越森林峡谷抵达风中的群峰' : 'WALKING THE COASTLINE THROUGH FORESTS AND MOUNTAINS';
            const design = { ...plainDesign, title, subtitle: 'SIMING DISTRICT, XIAMEN · A JOURNEY ALONG THE SEA', posterRatio: ratio, composition, showStats, showMap: true, mapStyle: 'satellite' as const, showContours: true };
            await renderFramePoster(track, design, { pixelRatio: 3 });
            const context = fixture.contexts[0];
            expect(context.scale.mock.calls).toEqual([[3, 3]]);
            expect(context.text.length).toBeGreaterThan(0);
            for (const item of context.text) {
                expect(item.x).toBeGreaterThanOrEqual(0); expect(item.x).toBeLessThanOrEqual(layout.width);
                expect(item.y).toBeGreaterThan(0); expect(item.y).toBeLessThan(layout.height);
            }
            for (const [x, y, width, height] of context.fillRect.mock.calls) {
                expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
                expect(width).toBeGreaterThan(0); expect(height).toBeGreaterThan(0);
                expect(x + width).toBeLessThanOrEqual(layout.width + 1e-8);
                expect(y + height).toBeLessThanOrEqual(layout.height + 1e-8);
            }
            const expectedBounds = getFrameMapLayout(layout).bounds;
            expect(vi.mocked(drawFrameSatelliteMap).mock.lastCall?.[1].bounds).toEqual(expectedBounds);
            expect(vi.mocked(drawFrameContours).mock.lastCall?.[1].bounds).toEqual(expectedBounds);
            const renderedText = context.text.map(item => item.text).join('');
            expect(renderedText.includes('DISTANCE')).toBe(showStats);
            const poster = layout.poster!;
            const chartGradient = context.createLinearGradient.mock.calls.some(([, top, , bottom]) => top === poster.elevation.y && bottom === poster.elevation.y + poster.elevation.height);
            expect(chartGradient).toBe(showStats);
            if (poster.mode === 'split') {
                const titleEntries = context.text.filter(item => Math.abs(item.y - poster.headingY) < 1e-8);
                const titleRows = [...new Set(titleEntries.map(item => item.y))];
                expect(titleRows).toEqual([poster.headingY]);
                for (const item of titleEntries) expect(item.x).toBeLessThan(poster.margin + poster.headingWidth);
                const underline = context.fillRect.mock.calls.find(([x, , width, height]) => x === poster.margin && width === 22 * poster.scale && height === 1.1 * poster.scale)!;
                expect(underline[1] - Math.max(...titleRows)).toBeCloseTo(4.5 * poster.scale, 8);
                expect(context.fillRect.mock.calls.some(([x, y, width, height]) => x === 0 && y === 0 && width < layout.width && height === layout.height)).toBe(false);
                expect(context.createLinearGradient.mock.calls.every(([x0, , x1]) => x0 === x1)).toBe(true);
                expect(context.fillRect).toHaveBeenCalledWith(0, poster.fadeBottomStart, layout.width, layout.height - poster.fadeBottomStart);
                if (showStats) {
                    const labels = ['DISTANCE', 'TIME', 'PACE', 'ELEV GAIN'].map(label => context.text.find((_, index) => context.text.slice(index, index + label.length).map(item => item.text).join('') === label)!);
                    expect(labels.every(item => item?.x === poster.stats.x)).toBe(true);
                    expect(labels[0].y).toBeGreaterThan(underline[1] + 10 * poster.scale);
                    for (let index = 0; index < labels.length; index++) {
                        expect(labels[index].y).toBeGreaterThan(poster.stats.y);
                        expect(labels[index].y).toBeLessThan(poster.stats.y + poster.stats.height);
                        if (index) expect(labels[index].y - labels[index - 1].y).toBeCloseTo(21 * poster.scale, 8);
                    }
                }
            }
        }
    });

    it('blends map and photo layers together using their independent opacity sliders', async () => {
        vi.stubGlobal('Image', class {
            naturalWidth = 1200; naturalHeight = 1800;
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(value: string) { if (value) queueMicrotask(() => this.onload?.()); }
        });
        const fixture = canvasFixture();
        const design: FrameDesign = {
            ...plainDesign,
            posterRatio: '2:3',
            showMap: true,
            mapStyle: 'vector',
            mapOpacity: 70,
            photoDataUrl: 'data:image/png;base64,cGhvdG8=',
            photoSaturation: 100,
            photoOpacity: 45,
        };
        const context = fixture.contextFor(await renderFramePoster(createSampleTrack(), design, { includeTypography: false, includeRoute: false }));
        expect(drawFrameVectorMap).toHaveBeenCalledTimes(1);
        expect(context.drawImageAlphas).toEqual([0.7, 0.45]);
    });
});

describe('PNG print metadata', () => {
    const onePixelPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGZQAAAAASUVORK5CYII=';

    it('adds a single 300 dpi pHYs chunk without changing pixel size and is idempotent', async () => {
        const raw = new Blob([Buffer.from(onePixelPng, 'base64')], { type: 'image/png' });
        const png = await setFramePngResolution(raw);
        const again = await setFramePngResolution(png);
        const bytes = new Uint8Array(await png.arrayBuffer());
        const view = new DataView(bytes.buffer);
        expect(view.getUint32(16)).toBe(1);
        expect(view.getUint32(20)).toBe(1);
        const chunks: string[] = [];
        for (let offset = 8; offset + 12 <= bytes.length;) {
            const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
            chunks.push(type);
            if (type === 'pHYs') {
                expect(view.getUint32(offset + 8)).toBe(11811);
                expect(view.getUint32(offset + 12)).toBe(11811);
                expect(bytes[offset + 16]).toBe(1);
            }
            offset += view.getUint32(offset) + 12;
        }
        expect(chunks.filter((type) => type === 'pHYs')).toHaveLength(1);
        expect(chunks.indexOf('pHYs')).toBeLessThan(chunks.indexOf('IDAT'));
        expect(new Uint8Array(await again.arrayBuffer())).toEqual(bytes);
    });

    it('matches map landmark label opacity to design.mapOpacity and hides them at 0%', async () => {
        const track = createSampleTrack();
        const layout = getPosterLayout(track, '2:3', 'classic', false);
        const landmarkPoint = { x: layout.mapRect.x + layout.mapRect.width * 0.2, y: layout.mapRect.y + layout.mapRect.height * 0.5 };
        vi.mocked(drawFrameVectorMap).mockImplementation(async (_context, _layout, _theme, options) => {
            options?.onStatus?.('loading'); options?.onStatus?.('ready');
            return {
                status: 'ready',
                source: 'bundled',
                featureCount: 10,
                featureCounts: { land: 1, water: 1, waterway: 0, building: 6, road: 2, rail: 0 },
                attribution: '© OpenStreetMap contributors',
                zoom: 14,
                tiles: 4,
                landmarks: [{
                    point: landmarkPoint,
                    names: { local: '日光岩', zh: '日光岩', en: 'Sunlight Rock' },
                    category: 'attractions',
                    priority: 10,
                }],
            };
        });

        const baseLandmarkDesign: FrameDesign = {
            ...plainDesign,
            posterRatio: '2:3',
            showMap: true,
            mapStyle: 'vector',
            showMapLandmarks: true,
            mapLandmarkCategories: ['attractions'],
        };

        const midFixture = canvasFixture(true);
        const midCanvas = await renderFramePoster(track, { ...baseLandmarkDesign, mapOpacity: 35 }, { language: 'zh' });
        const midCtx = midFixture.contextFor(midCanvas);
        const landmarkIdx = midCtx.text.findIndex((entry) => entry.text === '日光岩');
        expect(landmarkIdx).toBeGreaterThanOrEqual(0);
        expect(midCtx.textAlphas[landmarkIdx]).toBeCloseTo(0.35, 5);
        expect(midCtx.globalAlpha).toBe(1);

        const zeroFixture = canvasFixture(true);
        const zeroCanvas = await renderFramePoster(track, { ...baseLandmarkDesign, mapOpacity: 0 }, { language: 'zh' });
        const zeroCtx = zeroFixture.contextFor(zeroCanvas);
        expect(zeroCtx.text.some((entry) => entry.text === '日光岩')).toBe(false);
    });

    it('rejects non-PNG data and incomplete chunks', async () => {
        await expect(setFramePngResolution(new Blob(['not a PNG']))).rejects.toThrow('FRAME_EXPORT_FAILED');
        const bytes = Buffer.from(onePixelPng, 'base64');
        await expect(setFramePngResolution(new Blob([bytes.subarray(0, -2)]))).rejects.toThrow('FRAME_EXPORT_FAILED');
    });
});
