import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    computeOverlayMaxSpeedKmh,
    computeOverlayMetrics,
    createOverlayOptions,
    elevationColorAt,
    estimateOverlayCaloriesKcal,
    estimateOverlayDifficulty,
    estimateOverlaySteps,
    extractOverlayMilestones,
    getOverlayElevationGradientCss,
    getOverlayHudDragBounds,
    getOverlayRouteDragBounds,
    hasGeographicBackground,
    HUD_GEO_LOCKED_ROUTE_BOX,
    isOutdoorOverlayDesign,
    OVERLAY_ELEVATION_PALETTE_IDS,
    resolveOverlayOptions,
    resolvePosterAppearance,
} from './overlay';
import { renderFramePoster } from './poster';
import { createSampleTrack } from './track';
import type { FrameDesign, FramePoint, FrameTrack } from './types';

afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function makeTimedTrack(lengthKm = 4.5, durationMinutes = 90): FrameTrack {
    const count = 90;
    const startMs = Date.UTC(2026, 9, 18, 2, 21, 0);
    const segments: FramePoint[][] = [
        Array.from({ length: count }, (_, index) => {
            const t = index / (count - 1);
            return {
                lat: 29.1 + t * (lengthKm / 111),
                lon: 106.2 + Math.sin(t * Math.PI * 2) * 0.004,
                elevation: 500 + Math.sin(t * Math.PI) * 300,
                time: startMs + Math.round(t * durationMinutes * 60 * 1000),
            };
        }),
    ];
    return {
        name: '红岩硐寨群环线',
        segments,
        measurementSegments: segments,
        displaySegments: segments,
        distanceKm: lengthKm,
        ascentM: 310,
        durationSeconds: durationMinutes * 60,
        elapsedSeconds: durationMinutes * 60,
        minElevation: 500,
        maxElevation: 800,
        pointCount: count,
        isSample: false,
        elevationSource: 'file',
    };
}

function createMockCanvasEnvironment(pixelLuminance = 220) {
    const contexts: Array<Record<string, unknown>> = [];
    const makeContext = () => {
        const texts: string[] = [];
        const arcs: Array<{ x: number; y: number; r: number }> = [];
        const quadraticCurves: number[] = [];
        const linearGradients: number[] = [];
        const radialGradients: number[] = [];
        const strokeWidths: number[] = [];
        const strokeStyles: string[] = [];
        const context: Record<string, unknown> = {
            canvas: { width: 1200, height: 1600 },
            lineWidth: 1,
            strokeStyle: '',
            fillStyle: '',
            font: '',
            textAlign: 'left',
            textBaseline: 'alphabetic',
            lineCap: 'butt',
            lineJoin: 'miter',
            globalAlpha: 1,
            globalCompositeOperation: 'source-over',
            scale: vi.fn(),
            translate: vi.fn(),
            rotate: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            beginPath: vi.fn(),
            closePath: vi.fn(),
            rect: vi.fn(),
            roundRect: vi.fn(),
            clip: vi.fn(),
            fillRect: vi.fn(),
            clearRect: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            quadraticCurveTo: vi.fn((...args: number[]) => { quadraticCurves.push(args.length); }),
            arc: vi.fn((x: number, y: number, r: number) => { arcs.push({ x, y, r }); }),
            ellipse: vi.fn(),
            fill: vi.fn(),
            stroke: vi.fn(() => { strokeWidths.push(Number(context.lineWidth)); strokeStyles.push(String(context.strokeStyle)); }),
            drawImage: vi.fn(),
            createLinearGradient: vi.fn(() => {
                linearGradients.push(1);
                return { addColorStop: vi.fn() };
            }),
            createRadialGradient: vi.fn(() => {
                radialGradients.push(1);
                return { addColorStop: vi.fn() };
            }),
            measureText: (value: string) => ({ width: value.length * 4 }),
            fillText: vi.fn((value: string) => { texts.push(value); }),
            strokeText: vi.fn(),
            getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
                const data = new Uint8ClampedArray(w * h * 4);
                for (let i = 0; i < data.length; i += 4) {
                    data[i] = pixelLuminance;
                    data[i + 1] = pixelLuminance;
                    data[i + 2] = pixelLuminance;
                    data[i + 3] = 255;
                }
                return { data };
            }),
            texts,
            arcs,
            quadraticCurves,
            linearGradients,
            radialGradients,
            strokeWidths,
            strokeStyles,
        };
        return context;
    };
    vi.stubGlobal('document', {
        createElement: () => {
            const context = makeContext();
            const canvas = { width: 1200, height: 1600, getContext: () => context };
            context.canvas = canvas;
            contexts.push(context);
            return canvas;
        },
    });
    return { contexts };
}

describe('outdoor photo-overlay helpers', () => {
    it('applies outdoor-overlay only to flat ratio posters', () => {
        expect(isOutdoorOverlayDesign({ posterStyle: 'outdoor-overlay', posterRatio: '3:4' })).toBe(true);
        expect(isOutdoorOverlayDesign({ posterStyle: 'outdoor-overlay', posterRatio: undefined })).toBe(false);
        expect(isOutdoorOverlayDesign({ posterStyle: 'editorial', posterRatio: '3:4' })).toBe(false);
    });

    it('clamps overlay coordinates and defaults presets cleanly', () => {
        const resolved = resolveOverlayOptions({
            preset: 'sky-corner',
            routeBox: { x: 2, y: -1, scale: 5 },
            hudPosition: { x: -2, y: 3, scale: 0.1 },
            weatherText: '  晴 15°C  ',
        });
        expect(resolved.preset).toBe('sky-corner');
        expect(resolved.markerStyle).toBe('pin-arrows');
        expect(resolved.showTitle).toBe(false);
        expect(resolved.routeBox).toEqual({ x: 0.94, y: 0.06, scale: 0.95 });
        expect(resolved.hudPosition).toEqual({ x: 0.02, y: 0.82, scale: 0.65 });
        expect(resolved.weatherText).toBe('晴 15°C');
    });

    it('interpolates elevation colors smoothly across every elevation palette', () => {
        expect(elevationColorAt(0)).toBe('rgb(0,255,0)');
        expect(elevationColorAt(1)).toBe('rgb(255,0,0)');
        expect(elevationColorAt(0, 'alpine-glacier')).toBe('rgb(29,155,240)');
        expect(elevationColorAt(1, 'sunset-ember')).toBe('rgb(253,224,71)');
        expect(elevationColorAt(0, 'neon-pulse')).toBe('rgb(0,240,255)');
        for (const paletteId of OVERLAY_ELEVATION_PALETTE_IDS) {
            expect(elevationColorAt(0.5, paletteId)).toMatch(/^rgb\(\d+,\d+,\d+\)$/);
            expect(getOverlayElevationGradientCss(paletteId)).toContain('linear-gradient(90deg,');
        }
    });

    it('auto-calculates difficulty, calories, steps, and respects selectable visibleStats', () => {
        const track = makeTimedTrack(13.01, 417);
        const hillyTrack = { ...track, ascentM: 775 };
        // Verify intensity formula across all 5 tiers:
        // 路线强度 = (里程/10 + 爬升/1000 + 下降/1000) * (负重/10) * (1 + 平均海拔/5500)
        // 负重 = 4 + (里程/10)*0.5 + (爬升/1000)*0.5
        const leisure = estimateOverlayDifficulty({ distanceKm: 8.27, ascentM: 240, descentM: 240, avgElevationM: 25 });
        expect(leisure.score).toBeCloseTo(0.6, 2);
        expect(leisure.level).toBe(1);

        const beginner = estimateOverlayDifficulty({ distanceKm: 15, ascentM: 900, descentM: 900, avgElevationM: 1000 });
        expect(beginner.score).toBeCloseTo(2.03, 2);
        expect(beginner.level).toBe(2);

        const moderate = estimateOverlayDifficulty({ distanceKm: 22, ascentM: 1500, descentM: 1500, avgElevationM: 2200 });
        expect(moderate.score).toBeCloseTo(4.26, 2);
        expect(moderate.level).toBe(3);

        const hard = estimateOverlayDifficulty({ distanceKm: 28, ascentM: 1800, descentM: 1800, avgElevationM: 2800 });
        expect(hard.score).toBeCloseTo(6.08, 2);
        expect(hard.level).toBe(4);

        const extreme = estimateOverlayDifficulty({ distanceKm: 35, ascentM: 2200, descentM: 2200, avgElevationM: 3500 });
        expect(extreme.score).toBeCloseTo(8.86, 2);
        expect(extreme.level).toBe(5);

        // Timed track computes descent and average elevation from actual segment points
        const hillyEstimate = estimateOverlayDifficulty(hillyTrack);
        expect(hillyEstimate.level).toBe(1);
        expect(hillyEstimate.avgElevationM).toBeGreaterThan(600);
        expect(hillyEstimate.descentM).toBeGreaterThan(250);

        const calories = estimateOverlayCaloriesKcal(hillyTrack);
        expect(calories).not.toBeNull();
        expect(calories!).toBeGreaterThan(1200);
        expect(calories!).toBeLessThan(2200);

        const untimedCalories = estimateOverlayCaloriesKcal({ distanceKm: 13.01, ascentM: 775, durationSeconds: null, elapsedSeconds: null });
        expect(untimedCalories).toBeGreaterThan(900);

        const steps = estimateOverlaySteps(hillyTrack);
        expect(steps).not.toBeNull();
        expect(steps!).toBeGreaterThan(18_000);
        expect(steps!).toBeLessThan(28_000);

        expect(computeOverlayMaxSpeedKmh(track)).toBeGreaterThan(1);

        const loopMetrics = computeOverlayMetrics(hillyTrack, resolveOverlayOptions(createOverlayOptions('scenic-loop')), 'zh');
        expect(loopMetrics.distanceText).toBe('13.01');
        expect(loopMetrics.distanceUnit).toBe('KM');
        expect(loopMetrics.stats.map((item) => item.id)).toEqual([
            'duration', 'ascent', 'avgSpeed', 'pace', 'calories', 'steps',
        ]);

        const customOptions = resolveOverlayOptions({
            preset: 'sky-corner',
            weatherText: '晴 15°C',
            visibleStats: ['duration', 'ascent', 'calories', 'steps', 'maxElevation', 'maxSpeed', 'minElevation'],
        });
        expect(customOptions.visibleStats).toHaveLength(6);
        const customMetrics = computeOverlayMetrics(hillyTrack, customOptions, 'zh');
        expect(customMetrics.weatherText).toBe('晴 15°C');
        expect(customMetrics.stats.map((item) => item.id)).toEqual([
            'duration', 'ascent', 'calories', 'steps', 'maxElevation', 'maxSpeed',
        ]);
        expect(customMetrics.difficulty).toMatchObject({ level: 1, stars: '★' });
    });

    it('extracts 1 km milestones along a route and skips points too close to the finish', () => {
        const track = makeTimedTrack(4.52, 156);
        const milestones = extractOverlayMilestones(track);
        expect(milestones.map((item) => item.km)).toEqual([1, 2, 3, 4]);
    });

    it('returns bounded normalized drag rectangles for HUD and route', () => {
        const track = createSampleTrack();
        const options = resolveOverlayOptions(createOverlayOptions('scenic-loop'));
        const routeRect = getOverlayRouteDragBounds(track, 210, 280, options.routeBox);
        const hudRect = getOverlayHudDragBounds(210, 280, options, true, true, true);
        for (const rect of [routeRect, hudRect]) {
            expect(rect.x).toBeGreaterThanOrEqual(0);
            expect(rect.y).toBeGreaterThanOrEqual(0);
            expect(rect.x + rect.width).toBeLessThanOrEqual(1);
            expect(rect.y + rect.height).toBeLessThanOrEqual(1);
        }
    });

    it('renders outdoor-overlay poster with circle markers and with pin-arrows markers', async () => {
        const track = makeTimedTrack(4.52, 156);
        const baseDesign: FrameDesign = {
            title: '江津红岩硐寨群环线',
            subtitle: '',
            theme: 'alpine',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            posterStyle: 'outdoor-overlay',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
        };

        const circleEnv = createMockCanvasEnvironment(230);
        await renderFramePoster(track, {
            ...baseDesign,
            showDifficulty: true,
            overlay: {
                preset: 'scenic-loop',
                markerStyle: 'circle',
                weatherText: '晴 15°C',
                visibleStats: ['duration', 'ascent', 'avgSpeed', 'calories', 'steps', 'maxElevation'],
            },
        }, { language: 'zh', outputLongEdge: 1200 });

        const circleCtx = circleEnv.contexts[0];
        const circleTexts = circleCtx.texts as string[];
        expect(circleTexts).toContain('江津红岩硐寨群环线');
        expect(circleTexts).toContain('4.52');
        expect(circleTexts).toContain('KM');
        expect(circleTexts).toContain('晴 15°C');
        expect(circleTexts).toContain('KCAL');
        expect(circleTexts.some((item) => item.includes('路线难度'))).toBe(true);
        expect(circleTexts).toContain('起');
        expect(circleTexts).toContain('终');
        expect(circleTexts).toContain('1');
        expect((circleCtx.quadraticCurves as number[]).length).toBe(0);
        expect((circleCtx.linearGradients as number[]).length).toBeGreaterThan(1);
        expect(circleCtx.strokeWidths as number[]).toContain(baseDesign.routeWidth);

        const pinEnv = createMockCanvasEnvironment(30);
        await renderFramePoster(track, {
            ...baseDesign,
            overlay: {
                preset: 'sky-corner',
                markerStyle: 'pin-arrows',
                showTitle: false,
            },
        }, { language: 'zh', outputLongEdge: 1200 });

        const pinCtx = pinEnv.contexts[0];
        const pinTexts = pinCtx.texts as string[];
        expect(pinTexts).not.toContain('江津红岩硐寨群环线');
        expect(pinTexts).toContain('4.52');
        expect(pinTexts).toContain('1');
        expect((pinCtx.quadraticCurves as number[]).length).toBeGreaterThan(0);
        expect((pinCtx.radialGradients as number[]).length).toBe(2);

        const noMaskEnv = createMockCanvasEnvironment(220);
        await renderFramePoster(track, {
            ...baseDesign,
            maskOpacity: 0,
            overlay: { preset: 'scenic-loop' },
        }, { language: 'zh', outputLongEdge: 1200 });
        expect((noMaskEnv.contexts[0].radialGradients as number[]).length).toBe(0);
    });

    it('renders shared visibleStats and optional top-right star difficulty across both modes', async () => {
        const track = makeTimedTrack(13.01, 417);
        const editorialEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '红岩环线',
            subtitle: '2026.10.18',
            theme: 'alpine',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            posterStyle: 'editorial',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showDifficulty: true,
            visibleStats: ['distance', 'duration', 'ascent', 'calories', 'steps', 'maxElevation'],
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });

        const editorialText = (editorialEnv.contexts[0].texts as string[]).join('');
        expect(editorialText).toContain('运动时长');
        expect(editorialText).toContain('消耗热量');
        expect(editorialText).toContain('步数');
        expect(editorialText).toContain('路线难度');

        // Manual difficulty star override replaces the auto-calculated tier label
        const manualDiffEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '红岩环线',
            subtitle: '2026.10.18',
            theme: 'alpine',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            posterStyle: 'editorial',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showDifficulty: true,
            difficultyLevel: 4,
            visibleStats: ['distance', 'duration'],
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });
        expect((manualDiffEnv.contexts[0].texts as string[]).join('')).toContain('路线难度 · 大强度');

        const hiddenEditorialEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '红岩环线',
            subtitle: '2026.10.18',
            theme: 'alpine',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            posterStyle: 'editorial',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showDifficulty: false,
            visibleStats: ['distance', 'duration', 'ascent'],
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });
        expect((hiddenEditorialEnv.contexts[0].texts as string[]).join('')).not.toContain('路线难度');

        const overlayEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '红岩环线',
            subtitle: '',
            theme: 'alpine',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            posterStyle: 'outdoor-overlay',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showDifficulty: true,
            visibleStats: ['distance', 'duration', 'calories', 'steps'],
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });

        const overlayTexts = overlayEnv.contexts[0].texts as string[];
        expect(overlayTexts).toContain('运动时长');
        expect(overlayTexts).toContain('消耗热量');
        expect(overlayTexts).toContain('步数');
        expect(overlayTexts.some((item) => item.includes('路线难度'))).toBe(true);
    });

    it('decouples typography layout, map+photo blending, custom route colour, and text effects cleanly', async () => {
        const track = makeTimedTrack(4.52, 156);
        expect(hasGeographicBackground({ showMap: true, photoDataUrl: null, showTerrainOverlay: false, showContours: false })).toBe(true);
        // Map + photo can now blend together, so an active map keeps the route geographically aligned.
        expect(hasGeographicBackground({ showMap: true, photoDataUrl: 'data:image/png;base64,abc', showTerrainOverlay: false, showContours: false })).toBe(true);
        expect(hasGeographicBackground({ showMap: false, photoDataUrl: 'data:image/png;base64,abc', showTerrainOverlay: false, showContours: false })).toBe(false);
        expect(hasGeographicBackground({ showMap: false, photoDataUrl: 'data:image/png;base64,abc', showTerrainOverlay: false, showContours: true })).toBe(true);

        const geoHud = resolvePosterAppearance({
            title: 'Test', subtitle: '', theme: 'blueprint', finish: 'black', size: 'A4',
            posterRatio: '3:4', typographyLayout: 'hud', routeColorMode: 'theme',
            relief: 1, routeWidth: 1.6, showStats: true, showMap: true, photoDataUrl: null,
            routeBox: { x: 0.74, y: 0.33, scale: 0.44 },
        });
        expect(geoHud.geoLocked).toBe(true);
        expect(geoHud.typographyLayout).toBe('hud');
        expect(geoHud.overlay.routeBox).toEqual(HUD_GEO_LOCKED_ROUTE_BOX);
        expect(geoHud.overlay.showElevationLegend).toBe(false);

        // Explicit split (side-by-side) layout on a portrait poster + custom solid route colour + text stroke
        const splitEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '画册侧栏',
            subtitle: '2026.10.18',
            theme: 'atlas',
            finish: 'black',
            size: 'A4',
            posterRatio: '2:3',
            typographyLayout: 'split',
            routeColorMode: 'custom',
            routeColor: '#22C55E',
            textEffect: 'stroke',
            textEffectStrength: 75,
            relief: 1,
            routeWidth: 1.8,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });

        const splitCtx = splitEnv.contexts[0];
        expect(splitCtx.strokeText).toHaveBeenCalled();
        expect(splitCtx.strokeStyles as string[]).toContain('#22C55E');

        // Explicit stacked layout on a landscape poster + soft text shadow
        const stackedWideEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '宽屏上下',
            subtitle: '2026.10.18',
            theme: 'midnight',
            finish: 'black',
            size: 'A4',
            posterRatio: '16:9',
            typographyLayout: 'stacked',
            routeColorMode: 'theme',
            textEffect: 'shadow',
            textEffectStrength: 80,
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });
        expect((stackedWideEnv.contexts[0].texts as string[]).join('')).toContain('宽屏上下');

        // Editorial typography combined with elevation gradient + teardrop pins + endpoints
        const comboEnv = createMockCanvasEnvironment(240);
        await renderFramePoster(track, {
            title: '蓝图海拔',
            subtitle: '2026.10.18',
            theme: 'blueprint',
            finish: 'black',
            size: 'A4',
            posterRatio: '3:4',
            typographyStyle: 'editorial',
            routeColorMode: 'elevation',
            elevationPalette: 'alpine-glacier',
            markerStyle: 'pin-arrows',
            showEndpoints: true,
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
        }, { language: 'zh', outputLongEdge: 1200 });

        const comboCtx = comboEnv.contexts[0];
        const comboTexts = comboCtx.texts as string[];
        expect(comboTexts).toContain('起');
        expect(comboTexts).toContain('终');
        expect((comboCtx.quadraticCurves as number[]).length).toBeGreaterThan(0);
        expect((comboCtx.linearGradients as number[]).length).toBeGreaterThan(1);
    });
});
