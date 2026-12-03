import { describe, expect, it } from 'vitest';
import { createSampleTrack, frameDistanceMeters, getFrameDisplayDurationSeconds, getFrameLayout, getPosterLayout, parseFrameTrack } from './track';
import { FRAME_POSTER_PRESETS } from './canvas';

function gpx(segments: string[], name = 'Field route') {
    return `<gpx xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${name}</name></metadata><trk>${segments.map((segment) => `<trkseg>${segment}</trkseg>`).join('')}</trk></gpx>`;
}

function pt(lat: number, lon: number, elevation?: number, time?: string) {
    return `<trkpt lat="${lat}" lon="${lon}">${elevation === undefined ? '' : `<ele>${elevation}</ele>`}${time ? `<time>${time}</time>` : ''}</trkpt>`;
}

function tcxPoint(lon: number, time?: string) {
    return `<Trackpoint>${time ? `<Time>${time}</Time>` : ''}<Position><LatitudeDegrees>0</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position><AltitudeMeters>100</AltitudeMeters></Trackpoint>`;
}

function tcxActivity(laps: string, extra = '') {
    return `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Other">${laps}</Activity></Activities>${extra}</TrainingCenterDatabase>`;
}

describe('frame local track parsing', () => {
    it('keeps absent and invalid optional elevation/time unknown, including the first/last positions', () => {
        const route = parseFrameTrack(gpx([pt(0, 0) + '<trkpt lat="0" lon="0.01"><ele>NaN</ele><time>not a date</time></trkpt>']), 'test.gpx');
        expect(route.segments[0][0]).toEqual({ lat: 0, lon: 0, elevation: null, time: null });
        expect(route.segments[0][1].elevation).toBeNull();
        expect(route.segments[0][1].time).toBeNull();
        expect(route.ascentM).toBeNull();
        expect(route.durationSeconds).toBeNull();
        expect(route.elapsedSeconds).toBeNull();
        expect(route.durationSource).toBeUndefined();
        expect(route.minElevation).toBeNull();
    });

    it('treats out-of-range finite file heights as missing before computing canonical elevation totals', () => {
        const route = parseFrameTrack(gpx([pt(0, 0, 100) + pt(0, 0.001, 1e99)]), 'invalid-height.gpx');
        expect(route.segments[0][1].elevation).toBeNull();
        expect(route.ascentM).toBeNull();
        expect(route.minElevation).toBe(100);
        expect(route.maxElevation).toBe(100);
        const boundary = parseFrameTrack(gpx([pt(0, 0, -12_000) + pt(0, 0.001, 10_000)]), 'valid-boundary.gpx');
        expect(boundary.segments[0].map(point => point.elevation)).toEqual([-12_000, 10_000]);
        expect(boundary.ascentM).toBe(22_000);
    });

    it('recognizes namespace-prefixed GPX and route-only files', () => {
        const xml = '<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:rte><g:name>Summit &amp; lake</g:name><g:rtept lat="30" lon="103"/><g:rtept lat="30.1" lon="103.1"/></g:rte></g:gpx>';
        const route = parseFrameTrack(xml, 'test.gpx');
        expect(route.name).toBe('Summit & lake');
        expect(route.segments).toHaveLength(1);
        expect(route.pointCount).toBe(2);
    });

    it('preserves TCX tracks and splits an indoor trackpoint with no position', () => {
        const tcp = (lat: number, lon: number) => `<Trackpoint><Position><LatitudeDegrees>${lat}</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position></Trackpoint>`;
        const xml = `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Courses><Course><Name>TCX course</Name><Track>${tcp(10, 20)}${tcp(10, 20.01)}<Trackpoint><Time>2026-01-01T00:00:00Z</Time></Trackpoint>${tcp(60, 100)}${tcp(60, 100.01)}</Track></Course></Courses></TrainingCenterDatabase>`;
        const route = parseFrameTrack(xml, 'recording.tcx');
        expect(route.name).toBe('TCX course');
        expect(route.segments).toHaveLength(2);
        expect(route.distanceKm).toBeLessThan(2);
    });

    it('uses complete TCX lap summaries while preserving the separately recorded elapsed time', () => {
        const first = `<Lap><DistanceMeters>1200</DistanceMeters><TotalTimeSeconds>55</TotalTimeSeconds><Track>${tcxPoint(0, '2026-01-01T00:00:00Z')}${tcxPoint(0.001, '2026-01-01T00:01:00Z')}</Track></Lap>`;
        const second = `<Lap><DistanceMeters>2300</DistanceMeters><TotalTimeSeconds>75</TotalTimeSeconds><Track>${tcxPoint(10, '2026-01-01T00:10:00Z')}${tcxPoint(10.001, '2026-01-01T00:12:00Z')}</Track></Lap>`;
        const route = parseFrameTrack(tcxActivity(first + second), 'recording.tcx');
        expect(route.segments).toHaveLength(2);
        expect(route.distanceKm).toBe(3.5);
        expect(route.durationSeconds).toBe(130);
        expect(route.elapsedSeconds).toBe(180);
        expect(route.distanceSource).toBe('file');
        expect(route.durationSource).toBe('file');
    });

    it('automatically removes a confirmed final dwell when GPX contains no exercise-time summary', () => {
        const route = parseFrameTrack(gpx([[
            '2026-01-01T00:00:00Z', '2026-01-01T00:00:30Z', '2026-01-01T00:01:00Z',
            '2026-01-01T00:01:30Z', '2026-01-01T00:02:00Z',
        ].map(time => pt(0, 0, 100, time)).join('')]), 'dwell.gpx');

        expect(route.durationSeconds).toBe(0);
        expect(route.durationSource).toBe('calculated');
        expect(route.elapsedSeconds).toBe(120);
    });

    it('uses an explicit whole-file GPX moving-time summary before track summaries or automatic estimates', () => {
        const source = `<gpx><extensions><moving_time unit="seconds">45</moving_time></extensions><trk><extensions><movingTime>30</movingTime></extensions><trkseg>${pt(0, 0, 100, '2026-01-01T00:00:00Z')}${pt(0, 0.001, 100, '2026-01-01T00:01:00Z')}</trkseg></trk></gpx>`;
        const route = parseFrameTrack(source, 'summary.gpx');

        expect(route.durationSeconds).toBe(45);
        expect(route.durationSource).toBe('file');
        expect(route.elapsedSeconds).toBe(60);
    });

    it('preserves a valid zero movement summary in GPX metadata even without recording timestamps', () => {
        const source = `<gpx><metadata><extensions><movingTimeSeconds unit="sec">0</movingTimeSeconds></extensions></metadata><trk><trkseg>${pt(0, 0, 100)}${pt(0, 0.001, 100)}</trkseg></trk></gpx>`;
        const route = parseFrameTrack(source, 'zero-summary.gpx');

        expect(route.durationSeconds).toBe(0);
        expect(route.durationSource).toBe('file');
        expect(route.elapsedSeconds).toBeNull();
    });

    it('automatically estimates GPX movement instead of accepting a summary in unsupported units', () => {
        const source = `<gpx><extensions><moving_time unit="ms">500</moving_time></extensions><trk><trkseg>${pt(0, 0, 100, '2026-01-01T00:00:00Z')}${pt(0, 0.001, 100, '2026-01-01T00:01:00Z')}</trkseg></trk></gpx>`;
        const route = parseFrameTrack(source, 'invalid-summary.gpx');

        expect(route.durationSeconds).toBe(60);
        expect(route.durationSource).toBe('calculated');
    });

    it('sums complete per-track GPX movement summaries without counting the elapsed gap', () => {
        const first = `<trk><extensions><movingTimeSeconds>25</movingTimeSeconds></extensions><trkseg>${pt(0, 0, 100, '2026-01-01T00:00:00Z')}${pt(0, 0.001, 100, '2026-01-01T00:01:00Z')}</trkseg></trk>`;
        const second = `<trk><extensions><movingTime unit="s">15</movingTime></extensions><trkseg>${pt(10, 10, 100, '2026-01-02T00:00:00Z')}${pt(10, 10.001, 100, '2026-01-02T00:01:00Z')}</trkseg></trk>`;
        const route = parseFrameTrack(`<gpx>${first}${second}</gpx>`, 'summaries.gpx');

        expect(route.durationSeconds).toBe(40);
        expect(route.durationSource).toBe('file');
        expect(route.elapsedSeconds).toBe(120);
    });

    it('falls back to an automatic estimate instead of exposing partial GPX track movement summaries', () => {
        const first = `<trk><extensions><movingTime>25</movingTime></extensions><trkseg>${pt(0, 0, 100, '2026-01-01T00:00:00Z')}${pt(0, 0.001, 100, '2026-01-01T00:01:00Z')}</trkseg></trk>`;
        const second = `<trk><trkseg>${pt(10, 10, 100, '2026-01-02T00:00:00Z')}${pt(10, 10.001, 100, '2026-01-02T00:01:00Z')}</trkseg></trk>`;
        const route = parseFrameTrack(`<gpx>${first}${second}</gpx>`, 'partial-summaries.gpx');

        expect(route.durationSeconds).toBe(120);
        expect(route.durationSource).toBe('calculated');
        expect(route.elapsedSeconds).toBe(120);
    });

    it('ignores point-level moving-time extensions and free-text descriptions as activity summaries', () => {
        const source = `<gpx><metadata><desc>moving_time: 20</desc></metadata><trk><trkseg><trkpt lat="0" lon="0"><ele>100</ele><time>2026-01-01T00:00:00Z</time><extensions><moving_time>20</moving_time></extensions></trkpt>${pt(0, 0.001, 100, '2026-01-01T00:01:00Z')}</trkseg></trk></gpx>`;
        const route = parseFrameTrack(source, 'point-extension.gpx');

        expect(route.durationSeconds).toBe(60);
        expect(route.durationSource).toBe('calculated');
    });

    it.each(['', '<DistanceMeters>NaN</DistanceMeters>'])(
        'falls back to all recorded coordinate distances when any lap distance is missing or invalid: %s', (distance) => {
            const first = `<Lap><DistanceMeters>1200</DistanceMeters><TotalTimeSeconds>55</TotalTimeSeconds><Track>${tcxPoint(0, '2026-01-01T00:00:00Z')}${tcxPoint(0.001, '2026-01-01T00:01:00Z')}</Track></Lap>`;
            const second = `<Lap>${distance}<TotalTimeSeconds>75</TotalTimeSeconds><Track>${tcxPoint(10, '2026-01-01T00:10:00Z')}${tcxPoint(10.001, '2026-01-01T00:12:00Z')}</Track></Lap>`;
            const route = parseFrameTrack(tcxActivity(first + second), 'recording.tcx');
            expect(route.distanceKm).toBeCloseTo(0.22238985, 7);
            expect(route.distanceSource).toBe('coordinates');
            expect(route.durationSeconds).toBe(130);
            expect(route.durationSource).toBe('file');
        },
    );

    it.each(['', '<TotalTimeSeconds>-1</TotalTimeSeconds>'])(
        'automatically estimates movement and preserves recorded elapsed time when any lap duration is missing or invalid: %s', (duration) => {
            const first = `<Lap><DistanceMeters>1200</DistanceMeters><TotalTimeSeconds>55</TotalTimeSeconds><Track>${tcxPoint(0, '2026-01-01T00:00:00Z')}${tcxPoint(0.001, '2026-01-01T00:01:00Z')}</Track></Lap>`;
            const second = `<Lap><DistanceMeters>2300</DistanceMeters>${duration}<Track>${tcxPoint(10, '2026-01-01T00:10:00Z')}${tcxPoint(10.001, '2026-01-01T00:12:00Z')}</Track></Lap>`;
            const route = parseFrameTrack(tcxActivity(first + second), 'recording.tcx');
            expect(route.distanceKm).toBe(3.5);
            expect(route.distanceSource).toBe('file');
            expect(route.durationSeconds).toBe(180);
            expect(route.elapsedSeconds).toBe(180);
            expect(route.durationSource).toBe('calculated');
        },
    );

    it('prefers TCX activities over courses and ignores same-named extension tracks and summaries', () => {
        const actual = `<Track>${tcxPoint(0, '2026-01-01T00:00:00Z')}${tcxPoint(0.001, '2026-01-01T00:02:00Z')}</Track>`;
        const foreign = `<Track>${tcxPoint(60)}${tcxPoint(70)}</Track>`;
        const lap = `<Lap>${actual}<Extensions><DistanceMeters>999999</DistanceMeters><TotalTimeSeconds>999999</TotalTimeSeconds>${foreign}</Extensions></Lap>`;
        const course = `<Courses><Course><Name>Unrelated planned course</Name>${foreign}</Course></Courses>`;
        const route = parseFrameTrack(tcxActivity(lap, course), 'recording.tcx');
        expect(route.name).toBe('recording');
        expect(route.segments).toHaveLength(1);
        expect(route.pointCount).toBe(2);
        expect(route.distanceKm).toBeCloseTo(0.11119493, 7);
        expect(route.durationSeconds).toBe(120);
        expect(route.elapsedSeconds).toBe(120);
        expect(route.distanceSource).toBe('coordinates');
        expect(route.durationSource).toBe('calculated');
    });

    it('collects summaries from every activity without counting intervening gaps', () => {
        const lap = (distance: number, duration: number, lon: number) => `<Lap><DistanceMeters>${distance}</DistanceMeters><TotalTimeSeconds>${duration}</TotalTimeSeconds><Track>${tcxPoint(lon)}${tcxPoint(lon + 0.001)}</Track></Lap>`;
        const source = `<TrainingCenterDatabase><Activities><Activity>${lap(1000, 200, 0)}</Activity><Activity>${lap(2000, 400, 10)}</Activity></Activities></TrainingCenterDatabase>`;
        const route = parseFrameTrack(source, 'activities.tcx');
        expect(route.segments).toHaveLength(2);
        expect(route.distanceKm).toBe(3);
        expect(route.durationSeconds).toBe(600);
        expect(route.elapsedSeconds).toBeNull();
    });

    it.each([
        '<!DOCTYPE gpx [<!ENTITY leak SYSTEM "file:///etc/passwd">]><gpx/>',
        '<gpx><trk></gpx>',
    ])('rejects malformed XML or declarations: %s', (xml) => {
        expect(() => parseFrameTrack(xml, 'test.gpx')).toThrow('FRAME_INVALID_XML');
    });

    it.each(['', '91', '1oops'])('rejects an invalid latitude %s without substituting zero', (latitude) => {
        const xml = gpx([`<trkpt lat="${latitude}" lon="1"/>` + pt(1, 1)]);
        expect(() => parseFrameTrack(xml, 'test.gpx')).toThrow('FRAME_INVALID_COORDINATE');
    });

    it('requires at least two track points and rejects foreign XML', () => {
        expect(() => parseFrameTrack(gpx([pt(1, 1)]), 'test.gpx')).toThrow('FRAME_NO_POINTS');
        expect(() => parseFrameTrack('<html/>', 'test.gpx')).toThrow('FRAME_UNSUPPORTED_FORMAT');
    });

    it('enforces the 50,000 point limit', () => {
        expect(() => parseFrameTrack(gpx([pt(1, 1).repeat(50_001)]), 'test.gpx')).toThrow('FRAME_POINT_LIMIT');
    });
});

describe('frame projection', () => {
    it('loads the recorded Gulangyu statistics and original measurements independently of the drawing path', () => {
        const route = createSampleTrack();
        expect(route.name).toBe('厦门 · 鼓浪屿');
        expect(route.isSample).toBe(true);
        expect(route.rawPointCount).toBe(738);
        expect(route.pointCount).toBe(2289);
        expect(route.segments.flat()).toHaveLength(route.pointCount);
        expect(route.displayPointCount).toBe(611);
        expect(route.displaySegments!.flat()).toHaveLength(route.displayPointCount!);
        expect(route.displayPointCount).toBeLessThan(route.pointCount);
        expect(route.distanceKm).toBeCloseTo(8.27431144261, 8);
        expect(route.distanceSource).toBe('coordinates');
        expect(route.durationSeconds).toBe(13865);
        expect(route.elapsedSeconds).toBe(14126);
        expect(route.durationSource).toBe('calculated');
        expect(route.ascentM).toBeCloseTo(239.54, 6);
        expect(route.elevationSource).toBe('file');
        expect(route.minElevation).toBe(-1.86);
        expect(route.maxElevation).toBe(68.16);
        expect(route.measurementSegments!.flat()).toHaveLength(738);
        expect(route.measurementSegments!.flat().every(point => point.time === null)).toBe(true);
        expect(route.measurementSegments).not.toBe(route.segments);
        for (const point of route.segments.flat()) {
            // Publish the reusable route and activity totals without individual
            // recording timestamps or the source GPX's metadata.
            expect(point.time).toBeNull();
            expect(point.elevation).not.toBeNull();
            expect(Number.isFinite(point.elevation)).toBe(true);
            expect(point.lon).toBeGreaterThan(118.05);
            expect(point.lon).toBeLessThan(118.08);
            expect(point.lat).toBeGreaterThan(24.44);
            expect(point.lat).toBeLessThan(24.46);
        }
        expect(route.displaySegments!.flat().every(point => point.time === null)).toBe(true);
    });

    it('returns independent default route data for every editor and reset', () => {
        const original = createSampleTrack();
        const changed = createSampleTrack();
        changed.name = 'Changed';
        changed.segments[0][0].lat = 0;
        changed.displaySegments![0][0].elevation = 999;
        changed.measurementSegments![0][0].elevation = 999;
        changed.measurementSegments![0].pop();
        changed.segments[0].pop();
        changed.displaySegments![0].pop();
        expect(createSampleTrack()).toEqual(original);
    });

    it.each([
        ['classic', 'A4', [22, 58, 166, 148]],
        ['classic', 'A3', [22, 58, 166, 148]],
        ['summit', 'A4', [24, 70, 162, 140]],
        ['summit', 'A3', [24, 70, 162, 140]],
        ['ridge', 'A4', [24, 80, 162, 136]],
        ['ridge', 'A3', [24, 80, 162, 136]],
    ] as const)('fits every point into the %s %s composition box and aligns map bounds with the same projection', (composition, size, box) => {
        const route = createSampleTrack();
        const layout = getFrameLayout(route, size, composition);
        expect([layout.width, layout.height]).toEqual(size === 'A4' ? [210, 297] : [297, 420]);
        const scale = layout.width / 210;
        const [x, y, width, height] = box;
        expect(layout.mapRect).toEqual({ x: x * scale, y: y * scale, width: width * scale, height: height * scale });
        for (const point of route.segments.flat()) {
            const p = layout.project(point);
            expect(p.x).toBeGreaterThan(layout.mapRect.x);
            expect(p.x).toBeLessThan(layout.mapRect.x + layout.mapRect.width);
            expect(p.y).toBeGreaterThan(layout.mapRect.y);
            expect(p.y).toBeLessThan(layout.mapRect.y + layout.mapRect.height);
        }
        const northWest = layout.project({ lon: layout.bounds.west, lat: layout.bounds.north });
        const southEast = layout.project({ lon: layout.bounds.east, lat: layout.bounds.south });
        expect(northWest.x).toBeCloseTo(layout.mapRect.x, 6);
        expect(northWest.y).toBeCloseTo(layout.mapRect.y, 6);
        expect(southEast.x).toBeCloseTo(layout.mapRect.x + layout.mapRect.width, 6);
        expect(southEast.y).toBeCloseTo(layout.mapRect.y + layout.mapRect.height, 6);
    });

    it('preserves the default layout while explicit composition changes move the route and viewport together', () => {
        const route = createSampleTrack();
        const original = getFrameLayout(route, 'A4');
        const classic = getFrameLayout(route, 'A4', 'classic');
        expect(original.mapRect).toEqual(classic.mapRect);
        expect(original.bounds).toEqual(classic.bounds);
        const point = route.segments[0][0];
        expect(original.project(point)).toEqual(classic.project(point));
        for (const composition of ['summit', 'ridge'] as const) {
            const themed = getFrameLayout(route, 'A4', composition);
            expect(themed.project(point)).not.toEqual(original.project(point));
            expect(themed.bounds).not.toEqual(original.bounds);
            const a3 = getFrameLayout(route, 'A3', composition);
            expect(a3.bounds.west).toBeCloseTo(themed.bounds.west, 8);
            expect(a3.bounds.east).toBeCloseTo(themed.bounds.east, 8);
            expect(a3.bounds.north).toBeCloseTo(themed.bounds.north, 8);
            expect(a3.bounds.south).toBeCloseTo(themed.bounds.south, 8);
            expect(a3.project(point).x / (297 / 210)).toBeCloseTo(themed.project(point).x, 8);
            expect(a3.project(point).y / (297 / 210)).toBeCloseTo(themed.project(point).y, 8);
        }
    });

    it('keeps ratio-based route, chart, statistics and credits within every poster without stretching geography', () => {
        const route = createSampleTrack();
        const worldY = (latitude: number) => (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2;
        for (const { ratio, width, height } of FRAME_POSTER_PRESETS) for (const composition of ['classic', 'summit', 'ridge'] as const) for (const showStats of [false, true]) {
            const layout = getPosterLayout(route, ratio, composition, showStats);
            const { mapRect, poster, bounds } = layout;
            expect(layout.width / layout.height).toBeCloseTo(width / height, 10);
            expect(mapRect.width).toBeGreaterThan(0); expect(mapRect.height).toBeGreaterThan(0);
            expect(mapRect.x).toBeGreaterThan(0); expect(mapRect.y).toBeGreaterThan(0);
            expect(mapRect.x + mapRect.width).toBeLessThan(layout.width);
            expect(mapRect.y + mapRect.height).toBeLessThan(poster!.creditY);
            expect(mapRect.width / ((bounds.east - bounds.west) / 360)).toBeCloseTo(mapRect.height / (worldY(bounds.south) - worldY(bounds.north)), 4);
            if (width >= height) {
                expect(poster!.mode).toBe('split');
                expect(mapRect.x).toBeGreaterThan(poster!.stats.x + poster!.stats.width);
                expect(mapRect.width / layout.width).toBeGreaterThanOrEqual(0.62);
                expect(mapRect.width / layout.width).toBeLessThanOrEqual(0.68);
                expect(poster!.headingWidth).toBeCloseTo(layout.width - poster!.margin * 2, 8);
                expect(poster!.headingMaxLines).toBe(1);
                expect(mapRect.y).toBeGreaterThan(poster!.subtitleY);
                expect(poster!.stats.y).toBeGreaterThan(poster!.subtitleY);
            } else {
                expect(poster!.mode).toBe('stacked');
                expect(mapRect.y).toBeGreaterThan(poster!.subtitleY);
            }
            for (const point of route.segments.flat()) {
                const p = layout.project(point);
                expect(p.x).toBeGreaterThan(mapRect.x); expect(p.x).toBeLessThan(mapRect.x + mapRect.width);
                expect(p.y).toBeGreaterThan(mapRect.y); expect(p.y).toBeLessThan(mapRect.y + mapRect.height);
            }
            if (showStats) {
                const { elevation, stats, creditY } = poster!;
                for (const rect of [elevation, stats]) {
                    expect(rect.x).toBeGreaterThan(0); expect(rect.y).toBeGreaterThan(0);
                    expect(rect.x + rect.width).toBeLessThan(layout.width);
                    expect(rect.y + rect.height).toBeLessThan(creditY);
                }
                expect(elevation.y).toBeGreaterThan(mapRect.y + mapRect.height);
                if (poster!.mode === 'split') {
                    expect(elevation.x).toBeGreaterThanOrEqual(mapRect.x);
                    expect(stats.x + stats.width).toBeLessThan(mapRect.x);
                    expect(stats.x + stats.width).toBeLessThan(elevation.x);
                } else {
                    expect(stats.y).toBeGreaterThan(mapRect.y + mapRect.height);
                    expect(elevation.y + elevation.height).toBeLessThanOrEqual(stats.y);
                }
            } else {
                expect(mapRect.height).toBeGreaterThan(getPosterLayout(route, ratio, composition, true).mapRect.height);
            }
        }
    });

    it('keeps an antimeridian crossing local instead of fitting nearly the whole earth', () => {
        const route = parseFrameTrack(gpx([pt(35, 179.9) + pt(35.01, -179.9)]), 'pacific.gpx');
        const layout = getFrameLayout(route, 'A4');
        expect(layout.bounds.east - layout.bounds.west).toBeLessThan(1);
        expect(route.distanceKm).toBeLessThan(20);
        expect(layout.project(route.segments[0][0]).x).toBeLessThan(layout.project(route.segments[0][1]).x);
    });

    it('uses Mercator y rather than a linear latitude stretch', () => {
        const route = parseFrameTrack(gpx([pt(10, 10) + pt(40, 10) + pt(70, 10)]), 'north.gpx');
        const layout = getFrameLayout(route, 'A4');
        const y = route.segments[0].map((point) => layout.project(point).y);
        expect(y[1] - y[2]).toBeGreaterThan(y[0] - y[1]);
    });

    it('keeps stationary points finite and handles the dateline with the short distance', () => {
        const route = parseFrameTrack(gpx([pt(30, 100) + pt(30, 100)]), 'still.gpx');
        const p = getFrameLayout(route, 'A4').project(route.segments[0][0]);
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        expect(frameDistanceMeters({ lat: 0, lon: 179.99 }, { lat: 0, lon: -179.99 })).toBeCloseTo(2223.9, 0);
    });
});

describe('frame display duration', () => {
    it('shows supplied exercise time without changing the recorded statistics', () => {
        const route = { durationSeconds: 120, elapsedSeconds: 600 };
        expect(getFrameDisplayDurationSeconds(route)).toBe(120);
        expect(route).toEqual({ durationSeconds: 120, elapsedSeconds: 600 });
    });

    it('preserves a valid zero exercise time separately from recorded elapsed time', () => {
        expect(getFrameDisplayDurationSeconds({ durationSeconds: 0, elapsedSeconds: 600 })).toBe(0);
    });

    it.each([null, NaN])('does not replace unknown or invalid exercise time with elapsed time (%s)', (durationSeconds) => {
        expect(getFrameDisplayDurationSeconds({ durationSeconds, elapsedSeconds: 600 })).toBeNull();
    });

});
