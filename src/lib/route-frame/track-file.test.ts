import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { parseFrameTrack } from './track';
import { readFrameTrackFile } from './track-file';

const line = '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><LineString><coordinates>118,24,10 118.001,24.001,25</coordinates></LineString></Placemark></kml>';
const file = (source: string, name: string) => new File([source], name);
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
