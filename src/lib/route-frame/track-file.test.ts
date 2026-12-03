import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { parseFrameTrack } from './track';
import { readFrameTrackFile } from './track-file';
import { prepareFrameTrack } from './prepare';
import { resolveFrameElevation, smoothFrameElevation } from './terrain';
import { simplifyFrameDisplayTrack } from './display';

const line = '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><LineString><coordinates>118,24,10 118.001,24.001,25</coordinates></LineString></Placemark></kml>';
const file = (source: string, name: string) => new File([source], name);
const tbuluFields = { BeginTime: '1678504837746', EndTime: '1678526237614', TimeUsed: '21399000', PauseTime: '8798799' };
const lineGeometry = '<Placemark><LineString><coordinates>118,24,10 118.001,24.001,25</coordinates></LineString></Placemark>';
const kmlRoot = (content: string) => `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">${content}</kml>`;
const extendedData = (fields: Record<string, string>) => `<ExtendedData>${Object.entries(fields).map(([name, value]) => `<Data name="${name}"><value>${value}</value></Data>`).join('')}</ExtendedData>`;
const tbuluDocument = (fields: Record<string, string> = tbuluFields, geometry = lineGeometry, id = 'TbuluKmlVersion1') => `<Document id="${id}">${extendedData(fields)}${geometry}</Document>`;
async function kmz(files: Record<string, string>, name = 'route.kmz') {
    const archive = new JSZip();
    for (const [path, source] of Object.entries(files)) archive.file(path, source);
    const data = await archive.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    return new File([data], name);
}

describe('KML track import', () => {
    it('preserves nested line segments and Document names while excluding points and polygon boundaries', () => {
        const xml = `<k:kml xmlns:k="http://www.opengis.net/kml/2.2"><k:Document><k:name>山 &amp; 海</k:name><k:Folder>
            <k:Placemark><k:name>Photo marker</k:name><k:Point><k:coordinates>60,50,999</k:coordinates></k:Point></k:Placemark>
            <k:Placemark><k:name>Route</k:name><k:TimeSpan><k:begin>2026-01-01T00:00:00Z</k:begin><k:end>2026-01-01T10:00:00Z</k:end></k:TimeSpan>
                <k:MultiGeometry><k:LineString><k:coordinates>118,24,10 118.001,24,25</k:coordinates></k:LineString>
                <k:MultiGeometry><k:LineString><k:coordinates>120,30,500 120.001,30,520</k:coordinates></k:LineString></k:MultiGeometry>
                <k:Polygon><k:outerBoundaryIs><k:LinearRing><k:coordinates>10,10 20,20 30,30</k:coordinates></k:LinearRing></k:outerBoundaryIs></k:Polygon></k:MultiGeometry>
            </k:Placemark></k:Folder></k:Document></k:kml>`;
        const track = parseFrameTrack(xml, 'route.kml');
        const equivalent = parseFrameTrack('<gpx><trk><trkseg><trkpt lat="24" lon="118"><ele>10</ele></trkpt><trkpt lat="24" lon="118.001"><ele>25</ele></trkpt></trkseg><trkseg><trkpt lat="30" lon="120"><ele>500</ele></trkpt><trkpt lat="30" lon="120.001"><ele>520</ele></trkpt></trkseg></trk></gpx>', 'route.gpx');
        expect(track.name).toBe('山 & 海');
        expect(track.segments).toEqual(equivalent.segments);
        expect(track.pointCount).toBe(4);
        expect(track.distanceKm).toBe(equivalent.distanceKm);
        expect(track.ascentM).toBe(equivalent.ascentM);
        expect(track.minElevation).toBe(10);
        expect(track.maxElevation).toBe(520);
        expect(track.durationSeconds).toBeNull();
        expect(track.elapsedSeconds).toBeNull();
    });

    it('pairs gx coordinates with their original time slots, splitting GPS gaps and MultiTracks', () => {
        const track = parseFrameTrack(`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:g="http://www.google.com/kml/ext/2.2"><Placemark><name>Timed hike</name><g:MultiTrack>
            <g:Track><when>2026-01-01T00:00:00Z</when><when>2026-01-01T00:01:00Z</when><when>2026-01-01T00:02:00Z</when><when>2026-01-01T00:03:00Z</when><when>2026-01-01T00:04:00Z</when>
                <g:coord>0 0</g:coord><g:coord>0.001 0 100</g:coord><g:coord/><g:coord>10 0 200</g:coord><g:coord>10.001 0 210</g:coord></g:Track>
            <g:Track><when>2026-01-01T00:10:00Z</when><when>2026-01-01T00:11:00Z</when><g:coord>20 0 300</g:coord><g:coord>20.001 0 310</g:coord></g:Track>
            </g:MultiTrack></Placemark></kml>`, 'timed.kml');
        expect(track.name).toBe('Timed hike');
        expect(track.segments.map(segment => segment.length)).toEqual([2, 2, 2]);
        expect(track.segments[0][0]).toEqual({ lat: 0, lon: 0, elevation: null, time: Date.parse('2026-01-01T00:00:00Z') });
        expect(track.segments[1][0].time).toBe(Date.parse('2026-01-01T00:03:00Z'));
        expect(track.distanceKm).toBeGreaterThan(0.3);
        expect(track.distanceKm).toBeLessThan(0.4);
        expect(track.durationSeconds).toBe(180);
        expect(track.elapsedSeconds).toBe(180);
        expect(track.durationSource).toBe('calculated');
        expect(track.ascentM).toBeNull();
    });

    it('rejects invalid line coordinates and does not treat standalone markers or NetworkLinks as routes', () => {
        expect(() => parseFrameTrack(line.replace('118,24,10', '118,91,10'), 'bad.kml')).toThrow('FRAME_INVALID_COORDINATE');
        expect(() => parseFrameTrack('<kml><Placemark><Point><coordinates>118,24</coordinates></Point></Placemark><NetworkLink><Link><href>https://example.com/track.kml</href></Link></NetworkLink></kml>', 'markers.kml')).toThrow('FRAME_NO_POINTS');
        expect(() => parseFrameTrack(line.replace('118.001,24.001,25', '118,24,10 '.repeat(50_000)), 'dense.kml')).toThrow('FRAME_POINT_LIMIT');
    });
});

describe('two-step-route KML activity summaries', () => {
    it('reads milliseconds once for the whole activity while keeping route geometry and statistics independent of photo markers', () => {
        const secondLine = '<Placemark><LineString><coordinates>118.01,24,30 118.011,24.001,35</coordinates></LineString></Placemark>';
        const photo = '<Placemark><TimeStamp><when>2030-01-01T00:00:00Z</when></TimeStamp><Point><coordinates>60,50,999</coordinates></Point></Placemark>';
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ ...tbuluFields, Distance: '999999999' }, `<Folder>${photo}${lineGeometry}${secondLine}</Folder>`, 'tBuLuKmLvErSiOn2')), 'summary.kml');
        const equivalent = parseFrameTrack(kmlRoot(lineGeometry + secondLine), 'plain.kml');
        expect(track.durationSeconds).toBe(12600.201);
        expect(track.durationSource).toBe('file');
        expect(track.elapsedSeconds).toBe(21399);
        expect(track.recordingTimes).toEqual({ start: 1678504837746, end: 1678526237614 });
        expect(track.segments).toEqual(equivalent.segments);
        expect(track.segments).toHaveLength(2);
        expect(track.pointCount).toBe(4);
        expect(track.segments.flat().every(point => point.time === null)).toBe(true);
        expect(track.distanceKm).toBe(equivalent.distanceKm);
        expect(track.distanceSource).toBe('coordinates');
        expect(track.ascentM).toBe(equivalent.ascentM);
    });

    it('preserves an explicitly recorded zero activity timer and pause', () => {
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ BeginTime: '0', EndTime: '0', TimeUsed: '0', PauseTime: '0' })), 'zero.kml');
        expect(track.durationSeconds).toBe(0);
        expect(track.durationSource).toBe('file');
        expect(track.elapsedSeconds).toBe(0);
        expect(track.recordingTimes).toEqual({ start: 0, end: 0 });
    });

    it('accepts a known zero pause without treating a missing pause as zero', () => {
        const unpaused = parseFrameTrack(kmlRoot(tbuluDocument({ TimeUsed: '60000', PauseTime: '0' })), 'unpaused.kml');
        expect(unpaused.durationSeconds).toBe(60);
        expect(unpaused.durationSource).toBe('file');
        const missingPause = parseFrameTrack(kmlRoot(tbuluDocument({ TimeUsed: '60000' })), 'unknown-pause.kml');
        expect(missingPause.durationSeconds).toBeNull();
        expect(missingPause.durationSource).toBeUndefined();
        expect(missingPause.elapsedSeconds).toBe(60);
    });

    it.each(['', '-1', 'NaN', 'Infinity', '21399000.5', '9007199254740992'])('ignores invalid total timer %s without losing valid recording dates', value => {
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ ...tbuluFields, TimeUsed: value })), 'invalid-total.kml');
        expect(track.durationSeconds).toBeNull();
        expect(track.durationSource).toBeUndefined();
        expect(track.elapsedSeconds).toBeNull();
        expect(track.recordingTimes).toEqual({ start: 1678504837746, end: 1678526237614 });
    });

    it.each(['', '-1', 'NaN', 'Infinity', '8798799.5', '21399001', '9007199254740992'])('does not invent movement from invalid pause %s', value => {
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ ...tbuluFields, PauseTime: value })), 'invalid-pause.kml');
        expect(track.durationSeconds).toBeNull();
        expect(track.durationSource).toBeUndefined();
        expect(track.elapsedSeconds).toBe(21399);
    });

    it('does not derive an activity timer from start and end when explicit timer fields are absent', () => {
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ BeginTime: tbuluFields.BeginTime, EndTime: tbuluFields.EndTime })), 'dates-only.kml');
        expect(track.recordingTimes).toEqual({ start: 1678504837746, end: 1678526237614 });
        expect(track.durationSeconds).toBeNull();
        expect(track.elapsedSeconds).toBeNull();
    });

    it.each([
        { BeginTime: '', EndTime: tbuluFields.EndTime },
        { BeginTime: tbuluFields.BeginTime, EndTime: '' },
        { BeginTime: tbuluFields.EndTime, EndTime: tbuluFields.BeginTime },
        { BeginTime: 'NaN', EndTime: tbuluFields.EndTime },
        { BeginTime: '1678504837746.5', EndTime: tbuluFields.EndTime },
        { BeginTime: '8640000000000001', EndTime: '8640000000000001' },
        { BeginTime: '9007199254740992', EndTime: '9007199254740992' },
    ])('rejects incomplete or invalid recording range %o while retaining independent file movement', fields => {
        const track = parseFrameTrack(kmlRoot(tbuluDocument({ ...tbuluFields, ...fields })), 'invalid-dates.kml');
        expect(track.recordingTimes).toBeUndefined();
        expect(track.durationSeconds).toBe(12600.201);
        expect(track.durationSource).toBe('file');
    });

    it.each([
        ['unidentified exporter', kmlRoot(tbuluDocument(tbuluFields, lineGeometry, 'OtherKmlVersion1'))],
        ['missing exporter id', kmlRoot(tbuluDocument().replace(' id="TbuluKmlVersion1"', ''))],
        ['nested document', kmlRoot(`<Folder>${tbuluDocument()}</Folder>`)],
        ['root-level folder', kmlRoot(`${tbuluDocument()}<Folder/>`)],
        ['root-level placemark', kmlRoot(`${tbuluDocument()}${lineGeometry}`)],
        ['two root documents', kmlRoot(`${tbuluDocument()}${tbuluDocument()}`)],
        ['photo-only summary', kmlRoot(`<Document id="TbuluKmlVersion1"><Placemark>${extendedData(tbuluFields)}<Point><coordinates>60,50</coordinates></Point></Placemark>${lineGeometry}</Document>`)],
        ['folder-only summary', kmlRoot(`<Document id="TbuluKmlVersion1"><Folder>${extendedData(tbuluFields)}${lineGeometry}</Folder></Document>`)],
        ['nested value elements', kmlRoot(`<Document id="TbuluKmlVersion1">${extendedData(tbuluFields).replaceAll('<value>', '<wrapper><value>').replaceAll('</value>', '</value></wrapper>')}${lineGeometry}</Document>`)],
    ])('keeps ambiguous or unrelated metadata out of activity statistics: %s', (_label, source) => {
        const track = parseFrameTrack(source, 'scoped.kml');
        expect(track.recordingTimes).toBeUndefined();
        expect(track.durationSeconds).toBeNull();
        expect(track.elapsedSeconds).toBeNull();
        expect(track.durationSource).toBeUndefined();
    });

    it('retains genuine gx timestamps and calculated movement unless a complete file timer is present', () => {
        const timed = '<Placemark><gx:Track><when>2026-01-01T00:00:00Z</when><when>2026-01-01T00:01:00Z</when><gx:coord>118 24 10</gx:coord><gx:coord>118.001 24 25</gx:coord></gx:Track></Placemark>';
        const partial = parseFrameTrack(kmlRoot(tbuluDocument({ BeginTime: tbuluFields.BeginTime, EndTime: tbuluFields.EndTime, TimeUsed: '120000' }, timed)), 'partial.kml');
        expect(partial.durationSeconds).toBe(60);
        expect(partial.durationSource).toBe('calculated');
        expect(partial.elapsedSeconds).toBe(120);
        const complete = parseFrameTrack(kmlRoot(tbuluDocument(tbuluFields, timed)), 'complete.kml');
        expect(complete.durationSeconds).toBe(12600.201);
        expect(complete.durationSource).toBe('file');
        expect(complete.elapsedSeconds).toBe(21399);
        expect(complete.segments).toEqual(partial.segments);
        expect(complete.segments[0][0].time).toBe(Date.parse('2026-01-01T00:00:00Z'));
    });

    it('preserves file timing through local elevation, preparation, smoothing and display simplification', async () => {
        const source = parseFrameTrack(kmlRoot(tbuluDocument()), 'pipeline.kml');
        const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected terrain request'));
        const elevated = await resolveFrameElevation(source, { fetcher });
        const prepared = prepareFrameTrack(elevated);
        const smoothed = smoothFrameElevation(prepared, 'file');
        const display = simplifyFrameDisplayTrack(smoothed);
        expect(fetcher).not.toHaveBeenCalled();
        for (const track of [elevated, prepared, smoothed, display]) {
            expect(track.recordingTimes).toEqual(source.recordingTimes);
            expect(track.durationSeconds).toBe(12600.201);
            expect(track.durationSource).toBe('file');
            expect(track.elapsedSeconds).toBe(21399);
            expect(track.distanceKm).toBe(source.distanceKm);
            expect(track.measurementSegments?.flat().every(point => point.time === null)).toBe(true);
        }
    });
});

describe('local KML and KMZ files', () => {
    it('accepts uppercase file extensions and nested KML names, using the outer filename as fallback', async () => {
        const plain = await readFrameTrackFile(file(line, '山海.KML'));
        const archived = await readFrameTrackFile(await kmz({ 'route/track.KML': line }, '山海.KMZ'));
        expect(plain.name).toBe('山海');
        expect(archived).toEqual(plain);
        expect(archived.segments[0][0]).toEqual({ lon: 118, lat: 24, elevation: 10, time: null });
    });

    it('prefers doc.kml over other KML files and ignores embedded attachments', async () => {
        const track = await readFrameTrackFile(await kmz({
            '000-other.kml': line.replace('118,24,10', '118,91,10'),
            'doc.kml': line.replace('<Placemark>', '<Document><name>海岸徒步</name><Placemark>').replace('</kml>', '</Document></kml>'),
            'images/photo.jpg': 'unrelated attachment',
        }));
        expect(track.name).toBe('海岸徒步');
        expect(track.pointCount).toBe(2);
        expect(track.elevationSource).toBe('file');
    });

    it('uses the same activity summary rules for a local KMZ archive', async () => {
        const source = kmlRoot(tbuluDocument());
        const plain = await readFrameTrackFile(file(source, 'activity.kml'));
        const archived = await readFrameTrackFile(await kmz({ 'doc.kml': source }, 'activity.kmz'));
        expect(archived).toEqual(plain);
        expect(archived.durationSeconds).toBe(12600.201);
        expect(archived.recordingTimes).toEqual({ start: 1678504837746, end: 1678526237614 });
    });

    it('reports corrupt and KML-free archives, and honours cancellation', async () => {
        await expect(readFrameTrackFile(file('not a ZIP', 'broken.kmz'))).rejects.toThrow('FRAME_INVALID_ARCHIVE');
        await expect(readFrameTrackFile(await kmz({ 'readme.txt': 'no track' }))).rejects.toThrow('FRAME_KML_NOT_FOUND');
        const controller = new AbortController();
        controller.abort();
        await expect(readFrameTrackFile(file(line, 'route.kml'), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('stops KMZ decompression when the extracted KML exceeds the existing 20 MB limit', async () => {
        const archive = await kmz({ 'doc.kml': ' '.repeat(20 * 1024 * 1024 + 1) });
        expect(archive.size).toBeLessThan(100_000);
        await expect(readFrameTrackFile(archive)).rejects.toThrow('FRAME_FILE_LIMIT');
    });
});
