import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSampleTrack, getPosterLayout, parseFrameTrack } from './track';
import { renderFramePoster } from './poster';
import {
    buildTrackWaypointCandidates,
    createInitialTrackWaypoints,
    createWaypointFromTrackWaypoint,
    createWaypointsFromTrack,
    findTrackLowPoint,
    findTrackPeakPoint,
    getAllWaypointScreenGeometries,
    getWaypointScreenGeometry,
    sampleTrackAtProgress,
    snapGeoPointToTrack,
    snapNormalizedPointToTrack,
    sortWaypointsAlongTrack,
} from './waypoints';
import type { FrameDesign, FrameWaypoint } from './types';

afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

function createMockCanvas() {
    const texts: string[] = [];
    const arcs: Array<{ x: number; y: number; r: number }> = [];
    const roundRects: number[] = [];
    const context: Record<string, unknown> = {
        canvas: { width: 1200, height: 1800 },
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
        shadowColor: 'transparent',
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        scale: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        closePath: vi.fn(),
        rect: vi.fn(),
        roundRect: vi.fn(() => { roundRects.push(1); }),
        clip: vi.fn(),
        fillRect: vi.fn(),
        clearRect: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn((x: number, y: number, r: number) => { arcs.push({ x, y, r }); }),
        ellipse: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        drawImage: vi.fn(),
        createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
        createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
        measureText: (value: string) => ({ width: value.length * 4 }),
        fillText: vi.fn((value: string) => { texts.push(value); }),
        strokeText: vi.fn(),
    };
    vi.stubGlobal('document', {
        createElement: () => ({ width: 1200, height: 1800, getContext: () => context }),
    });
    return { context, texts, arcs, roundRects };
}

describe('track-anchored waypoints', () => {
    it('extracts GPX <wpt> and KML <Point> waypoints without altering route statistics or point counts', () => {
        const gpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="24.4455" lon="118.0675"><ele>92</ele><name>日光岩</name></wpt>
  <trk><name>鼓浪屿测试</name><trkseg>
    <trkpt lat="24.4440" lon="118.0660"><ele>10</ele></trkpt>
    <trkpt lat="24.4455" lon="118.0675"><ele>92</ele></trkpt>
    <trkpt lat="24.4470" lon="118.0690"><ele>15</ele></trkpt>
  </trkseg></trk>
</gpx>`;
        const gpxTrack = parseFrameTrack(gpx, 'test.gpx');
        expect(gpxTrack.pointCount).toBe(3);
        expect(gpxTrack.waypoints).toEqual([{ name: '日光岩', lat: 24.4455, lon: 118.0675, elevation: 92 }]);

        const kml = `<?xml version="1.0"?>
<kml xmlns="http://www.opengis.net/kml/2.0"><Document>
  <name>山野测试</name>
  <Placemark><name>主线</name><LineString><coordinates>106.50,29.50,300 106.51,29.51,600</coordinates></LineString></Placemark>
  <Placemark><name>山顶观景台</name><Point><coordinates>106.51,29.51,600</coordinates></Point></Placemark>
</Document></kml>`;
        const kmlTrack = parseFrameTrack(kml, 'test.kml');
        expect(kmlTrack.pointCount).toBe(2);
        expect(kmlTrack.waypoints).toEqual([{ name: '山顶观景台', lat: 29.51, lon: 106.51, elevation: 600 }]);
    });

    it('snaps off-route clicks and geographic waypoints strictly onto the route polyline', () => {
        const track = createSampleTrack();
        const layout = getPosterLayout(track, '2:3', 'classic', true, 'stacked');

        const mid = sampleTrackAtProgress(track, 0.5);
        expect(mid.progress).toBeCloseTo(0.5, 2);
        expect(mid.distanceKm).toBeGreaterThan(0);

        const peak = findTrackPeakPoint(track);
        expect(peak).not.toBeNull();
        expect(peak!.elevation).toBeGreaterThan(50);

        // Even a click far in the corner snaps directly onto a projected point on the route.
        const snapped = snapNormalizedPointToTrack(track, layout, 0.05, 0.05);
        expect(snapped.anchorNormX).toBeGreaterThan(0.05);
        expect(snapped.anchorNormY).toBeGreaterThan(0.05);
        expect(snapped.progress).toBeGreaterThanOrEqual(0);
        expect(snapped.progress).toBeLessThanOrEqual(1);

        const geoSnap = snapGeoPointToTrack(track, mid.lat + 0.01, mid.lon - 0.01);
        expect(geoSnap.progress).toBeGreaterThanOrEqual(0);
        expect(geoSnap.progress).toBeLessThanOrEqual(1);
    });

    it('builds non-overlapping screen geometry and renders waypoint callouts onto the poster canvas', async () => {
        const track = createSampleTrack();
        const layout = getPosterLayout(track, '2:3', 'classic', true, 'stacked');
        const peak = findTrackPeakPoint(track)!;
        const trackWithWpt = {
            ...track,
            waypoints: [{ name: '日光岩', lat: peak.lat, lon: peak.lon, elevation: peak.elevation }],
        };
        const waypoints: FrameWaypoint[] = createWaypointsFromTrack(trackWithWpt, layout);
        expect(waypoints).toHaveLength(1);

        const geo = getWaypointScreenGeometry(waypoints[0], layout);
        expect(geo.labelBounds.x).toBeGreaterThanOrEqual(0);
        expect(geo.labelBounds.y).toBeGreaterThanOrEqual(0);
        expect(geo.labelBounds.x + geo.labelBounds.width).toBeLessThanOrEqual(1);
        expect(geo.labelBounds.y + geo.labelBounds.height).toBeLessThanOrEqual(1);

        const design: FrameDesign = {
            title: '厦门 · 鼓浪屿',
            subtitle: '2026.06.22',
            theme: 'midnight',
            finish: 'black',
            size: 'A4',
            posterRatio: '2:3',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
            showWaypoints: true,
            waypoints,
        };

        const rendered = createMockCanvas();
        await renderFramePoster(track, design, { language: 'zh', outputLongEdge: 1200 });
        expect(rendered.texts).toContain('日光岩');
        expect(rendered.roundRects.length).toBeGreaterThan(0);
        expect(rendered.arcs.length).toBeGreaterThanOrEqual(3);

        // Hiding waypoints omits them cleanly
        const hidden = createMockCanvas();
        await renderFramePoster(track, { ...design, showWaypoints: false }, { language: 'zh', outputLongEdge: 1200 });
        expect(hidden.texts).not.toContain('日光岩');
    });

    it('creates default start + end + peak waypoints, renders green/red endpoint circles, and adds labels when named', async () => {
        const track = createSampleTrack();
        const layout = getPosterLayout(track, '2:3', 'classic', true, 'stacked');
        const low = findTrackLowPoint(track);
        expect(low).not.toBeNull();

        const defaults = createInitialTrackWaypoints(track, layout, 'zh');
        expect(defaults.map((item) => item.kind)).toEqual(['start', 'peak', 'end']);
        expect(defaults[0].name).toBe('');
        expect(defaults[1].name).toBe('最高点');
        expect(defaults[2].name).toBe('');

        const geos = getAllWaypointScreenGeometries(defaults, layout, 1.6);
        expect(geos[0].hasLabel).toBe(false);
        expect(geos[1].hasLabel).toBe(true);
        expect(geos[2].hasLabel).toBe(false);
        expect(geos[0].draggableAnchor).toBe(false);

        const defaultRender = createMockCanvas();
        await renderFramePoster(track, {
            title: '鼓浪屿',
            subtitle: '',
            theme: 'midnight',
            finish: 'black',
            size: 'A4',
            posterRatio: '2:3',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
            showWaypoints: true,
            waypoints: defaults,
        }, { language: 'zh', outputLongEdge: 1200 });
        expect(defaultRender.texts).toContain('起');
        expect(defaultRender.texts).toContain('终');
        expect(defaultRender.texts).toContain('最高点');
        // Only peak has a pill box by default (fill + stroke = 2 roundRect calls); start & end are clean green/red circles
        expect(defaultRender.roundRects.length).toBe(2);

        // Naming start pulls out a callout pill for it
        const namedStart = defaults.map((item) => item.kind === 'start' ? { ...item, name: '钢琴码头' } : item);
        const namedRender = createMockCanvas();
        await renderFramePoster(track, {
            title: '鼓浪屿',
            subtitle: '',
            theme: 'midnight',
            finish: 'black',
            size: 'A4',
            posterRatio: '2:3',
            relief: 1,
            routeWidth: 1.6,
            showStats: true,
            showMap: false,
            photoDataUrl: null,
            showWaypoints: true,
            waypoints: namedStart,
        }, { language: 'zh', outputLongEdge: 1200 });
        expect(namedRender.texts).toContain('钢琴码头');
        expect(namedRender.roundRects.length).toBe(4);
    });

    it('keeps embedded file waypoints opt-in on import, deduplicates overlapping duplicates, and sorts picker candidates along the route', () => {
        const gpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="39.0900" lon="113.6600"><ele>3061</ele><name>北台顶</name></wpt>
  <wpt lat="39.0431" lon="113.6606"><ele>2764</ele><name>风景</name></wpt>
  <wpt lat="39.04311" lon="113.66061"><ele>2764</ele><name>风景</name></wpt>
  <wpt lat="39.0431" lon="113.6606"><ele>2764</ele><name>东台·望海寺</name></wpt>
  <trk><name>五台山测试</name><trkseg>
    <trkpt lat="39.0400" lon="113.6600"><ele>2528</ele></trkpt>
    <trkpt lat="39.0431" lon="113.6606"><ele>2764</ele></trkpt>
    <trkpt lat="39.0900" lon="113.6600"><ele>3061</ele></trkpt>
  </trkseg></trk>
</gpx>`;
        const parsed = parseFrameTrack(gpx, 'wutai.gpx');
        // Exact/near-identical duplicate "风景" is collapsed, while distinct names at the same spot remain.
        expect(parsed.waypoints?.map((w) => w.name)).toEqual(['北台顶', '风景', '东台·望海寺']);

        const layout = getPosterLayout(parsed, '2:3', 'classic', true, 'stacked');
        // Default import only adds start + peak + end sorted along the track; file waypoints are NOT auto-dumped onto the canvas.
        const initial = createInitialTrackWaypoints(parsed, layout, 'zh');
        expect(initial.map((w) => w.kind)).toEqual(['start', 'peak', 'end']);
        expect(initial.some((w) => w.source === 'file')).toBe(false);

        // Candidates for the picker are sorted along the route from start to finish.
        const candidates = buildTrackWaypointCandidates(parsed);
        expect(candidates).toHaveLength(3);
        expect(candidates[2].raw.name).toBe('北台顶');
        expect(candidates[0].progress).toBeLessThan(candidates[2].progress);

        const picked = createWaypointFromTrackWaypoint(parsed, layout, candidates[2].raw, [], candidates[2].key, candidates[2].snapped);
        expect(picked.name).toBe('北台顶');
        expect(picked.source).toBe('file');
        expect(picked.fileKey).toBe(candidates[2].key);
        expect(picked.elevation).toBe(3061);
    });

    it('sorts waypoints strictly along track progress with start first and end last regardless of insertion order', () => {
        const make = (id: string, kind: FrameWaypoint['kind'], progress: number): FrameWaypoint => ({
            id, kind, name: id, lat: 0, lon: 0, elevation: null, progress, labelOffsetX: 0, labelOffsetY: 0,
        });
        const sorted = sortWaypointsAlongTrack([
            make('end', 'end', 1),
            make('late', 'custom', 0.8),
            make('peak', 'peak', 0.55),
            make('early', 'custom', 0.2),
            make('start', 'start', 0),
        ]);
        expect(sorted.map((w) => w.id)).toEqual(['start', 'early', 'peak', 'late', 'end']);
    });
});
