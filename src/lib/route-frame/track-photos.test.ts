import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { createSampleTrack, getPosterLayout, parseFrameTrack } from './track';
import { readFrameTrackFile } from './track-file';
import { computePhotoCoverRect } from './poster';
import { getDifficultyStarBadgeMetrics } from './overlay-hud';
import {
    detectImageMimeFromBytes,
    parseTrackPhotoHttpUrl,
    resolveTrackPhotoRequestUrl,
} from './track-photos';
import {
    clearPhotoSelectionState,
    createInitialTrackPhotoSelection,
    fetchTrackPhotoBlob,
    getTrackPhotoDisplayLabel,
    resetPhotoSelectionOnTrackChange,
    selectLocalPhotoState,
    selectTrackPhotoState,
    TrackPhotoLoadError,
} from './photo-loader';

const MINIMAL_TRACK_SEG = `<trk><name>测试轨迹</name><trkseg>
    <trkpt lat="29.5000" lon="106.5000"><ele>300</ele></trkpt>
    <trkpt lat="29.5010" lon="106.5010"><ele>320</ele></trkpt>
</trkseg></trk>`;

const MINIMAL_PNG_BYTES = Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
);
const MINIMAL_JPEG_BYTES = Uint8Array.of(
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
);

describe('track photo parsing (GPX / KML / KMZ)', () => {
    it('extracts and deduplicates 2bulu GPX waypoint <link> and <desc> photo URLs with metadata', () => {
        const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="2bulu" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>五台山顺朝</name>
    <link href="http://www.2bulu.com"><text>两步路</text></link>
    <link href="https://cdn.example.com/cover.jpg" type="image/jpeg"/>
  </metadata>
  <wpt lat="39.0556500" lon="113.6564120">
    <ele>2528.00</ele>
    <time>2026-07-07T20:34:28.858Z</time>
    <name>起点·鸿门岩</name>
    <desc>https://down-files.2bulu.com/f/d1?downParams=7eZo2EzU0pyghYPmkMFsGQ%3D%3D%0A</desc>
    <link href="https://down-files.2bulu.com/f/d1?downParams=7eZo2EzU0pyghYPmkMFsGQ%3D%3D%0A"><text>媒体文件</text></link>
  </wpt>
  <wpt lat="39.0534250" lon="113.6584080">
    <ele>2548.00</ele>
    <name>日出风景</name>
    <cmt><![CDATA[<p>云海很壮观</p><img src="http://files.2bulu.com/f/d1?downParams=abc%3D%3D&amp;size=large" />]]></cmt>
  </wpt>
  <wpt lat="39.0530000" lon="113.6590000">
    <name>语音备注</name>
    <link href="https://down-files.2bulu.com/f/voice.mp3" type="audio/mpeg"><text>语音</text></link>
  </wpt>
  ${MINIMAL_TRACK_SEG}
</gpx>`;

        const track = parseFrameTrack(gpx, 'wutai.gpx');
        expect(track.photos).toHaveLength(3);
        expect(track.photos?.[0]).toMatchObject({
            url: 'https://cdn.example.com/cover.jpg',
            title: '五台山顺朝',
            source: 'gpx-metadata',
            index: 1,
        });
        expect(track.photos?.[1]).toMatchObject({
            url: 'https://down-files.2bulu.com/f/d1?downParams=7eZo2EzU0pyghYPmkMFsGQ%3D%3D%0A',
            title: '起点·鸿门岩',
            lat: 39.05565,
            lon: 113.656412,
            elevation: 2528,
            source: 'gpx-wpt',
            index: 2,
        });
        // http://files.2bulu.com is upgraded to https:// and &amp; is unescaped to &
        expect(track.photos?.[2]).toMatchObject({
            url: 'https://files.2bulu.com/f/d1?downParams=abc%3D%3D&size=large',
            title: '日出风景',
            caption: '云海很壮观',
            source: 'gpx-wpt',
            index: 3,
        });
    });

    it('extracts photos from GPX <trkpt>, <rtept>, and <extensions> while ignoring invalid URLs', () => {
        const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="24.44" lon="118.05">
    <name>扩展图片</name>
    <extensions>
      <photoUrl>https://img.example.com/trail/ridge.webp?v=1</photoUrl>
      <badLink>javascript:alert(1)</badLink>
      <pageLink>https://www.2bulu.com/track/t-12345.htm</pageLink>
      <media src="https://oss.example.com/view.png" />
    </extensions>
  </wpt>
  <trk><name>Trail</name><trkseg>
    <trkpt lat="24.441" lon="118.051">
      <ele>10</ele>
      <desc>垭口打卡 https://pics.example.com/pass.jpeg)</desc>
    </trkpt>
    <trkpt lat="24.442" lon="118.052"><ele>20</ele></trkpt>
  </trkseg></trk>
  <rte>
    <rtept lat="24.443" lon="118.053">
      <name>补给点</name>
      <link href="https://cdn.example.com/supply.png" />
    </rtept>
  </rte>
</gpx>`;

        const track = parseFrameTrack(gpx, 'ext.gpx');
        expect(track.photos?.map((p) => p.url)).toEqual([
            'https://img.example.com/trail/ridge.webp?v=1',
            'https://oss.example.com/view.png',
            'https://pics.example.com/pass.jpeg',
            'https://cdn.example.com/supply.png',
        ]);
        expect(track.photos?.[2]).toMatchObject({
            caption: '垭口打卡',
            source: 'gpx-trkpt',
        });
        expect(track.photos?.[3]).toMatchObject({
            title: '补给点',
            source: 'gpx-rtept',
        });
    });

    it('extracts 2bulu KML <Placemark> CDATA <img> and <ExtendedData> photos while skipping <Style> icons', () => {
        const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document id="TbuluKmlVersion1">
    <name>南川笋人天梯</name>
    <Style id="TrackStyle_n">
      <IconStyle>
        <Icon><![CDATA[http://files.2bulu.com/f/d1?downParams=ICON_MUST_BE_IGNORED]]></Icon>
      </IconStyle>
    </Style>
    <Folder>
      <Placemark id="realPoint">
        <name><![CDATA[观景台]]></name>
        <styleUrl>#MarkerStylePicture</styleUrl>
        <description><![CDATA[<div><a href="" target="_blank"><img style="height:360px" src="https://down-files.2bulu.com/f/dn1?downParams=JTYE5DSFkd4Y943cJ9GMTqet%2FO%2FHjlU9" /></a></div>]]></description>
        <TimeStamp><when>2023-03-11T03:24:28Z</when></TimeStamp>
        <Point><coordinates>107.16302,28.939411,1236.02</coordinates></Point>
        <ExtendedData>
          <Data name="description"><value>此处建筑往前300米左转上山</value></Data>
        </ExtendedData>
      </Placemark>
      <Placemark>
        <name>音频点</name>
        <styleUrl>#MarkerStyleAudio</styleUrl>
        <description><![CDATA[<a href="https://down-files.2bulu.com/f/d1?downParams=AUDIO">audio</a>]]></description>
      </Placemark>
      <Placemark>
        <name>山顶全景</name>
        <ExtendedData>
          <Data name="bigUrl"><value>https://down-files.2bulu.com/f/dn1?downParams=SECOND_PHOTO</value></Data>
          <Data name="Time"><value>1678505090456</value></Data>
        </ExtendedData>
      </Placemark>
      <Placemark>
        <LineString><coordinates>107.163,28.939,1236 107.164,28.940,1260</coordinates></LineString>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

        const track = parseFrameTrack(kml, 'nanchuan.kml');
        expect(track.photos).toHaveLength(2);
        expect(track.photos?.[0]).toMatchObject({
            url: 'https://down-files.2bulu.com/f/dn1?downParams=JTYE5DSFkd4Y943cJ9GMTqet%2FO%2FHjlU9',
            title: '观景台',
            caption: '此处建筑往前300米左转上山',
            lat: 28.939411,
            lon: 107.16302,
            elevation: 1236.02,
            source: 'kml-placemark',
        });
        expect(track.photos?.[1]).toMatchObject({
            url: 'https://down-files.2bulu.com/f/dn1?downParams=SECOND_PHOTO',
            title: '山顶全景',
            time: 1678505090456,
            source: 'kml-placemark',
        });
    });

    it('hydrates referenced embedded images inside KMZ while ignoring unreferenced attachments', async () => {
        const kml = `<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document><name>KMZ 实景</name>
    <Placemark>
      <name>峡谷入口</name>
      <description><![CDATA[<img src="files/canyon.png" />]]></description>
      <Point><coordinates>118,24,10</coordinates></Point>
    </Placemark>
    <Placemark><LineString><coordinates>118,24,10 118.001,24.001,25</coordinates></LineString></Placemark>
  </Document>
</kml>`;
        const zip = new JSZip();
        zip.file('doc.kml', kml);
        zip.file('files/canyon.png', MINIMAL_PNG_BYTES);
        zip.file('files/unused.jpg', MINIMAL_JPEG_BYTES);
        const bytes = await zip.generateAsync({ type: 'arraybuffer' });
        const track = await readFrameTrackFile(new File([bytes], 'canyon.kmz'));

        expect(track.photos).toHaveLength(1);
        expect(track.photos?.[0]).toMatchObject({
            title: '峡谷入口',
            source: 'kmz-embedded',
        });
        expect(track.photos?.[0].url).toMatch(/^data:image\/png;base64,/);
    });

    it('omits track.photos when no valid images are found', () => {
        const gpx = `<gpx version="1.1">${MINIMAL_TRACK_SEG}</gpx>`;
        const track = parseFrameTrack(gpx, 'plain.gpx');
        expect(track.photos).toBeUndefined();
    });

    it('normalizes URLs, upgrades 2bulu http links, and detects raster signatures', () => {
        expect(parseTrackPhotoHttpUrl('http://files.2bulu.com:80/f/d1?downParams=abc%3D%3D%0A]]')?.normalized)
            .toBe('https://files.2bulu.com/f/d1?downParams=abc%3D%3D%0A');
        expect(parseTrackPhotoHttpUrl('https://user:pass@down-files.2bulu.com/a.jpg')).toBeNull();
        expect(resolveTrackPhotoRequestUrl('https://down-files.2bulu.com/f/d1?downParams=x', '/app')).toEqual({
            url: '/app/tools/route-frame/photo?url=https%3A%2F%2Fdown-files.2bulu.com%2Ff%2Fd1%3FdownParams%3Dx',
            viaProxy: true,
        });
        expect(resolveTrackPhotoRequestUrl('https://cdn.example.com/a.jpg', '')).toEqual({
            url: 'https://cdn.example.com/a.jpg',
            viaProxy: false,
        });
        expect(detectImageMimeFromBytes(MINIMAL_PNG_BYTES)).toBe('image/png');
        expect(detectImageMimeFromBytes(MINIMAL_JPEG_BYTES)).toBe('image/jpeg');
        expect(detectImageMimeFromBytes(new TextEncoder().encode('<html>not image</html>'))).toBeNull();
    });
});

describe('track photo selection state and blob loading', () => {
    it('tracks selection transitions between track photos, local uploads, clear, and track changes', () => {
        let state = createInitialTrackPhotoSelection(24);
        expect(state).toEqual({ selectedPhotoId: null, photoSource: 'none', visibleCount: 24 });

        state = selectTrackPhotoState(state, 'track-photo-2');
        expect(state.selectedPhotoId).toBe('track-photo-2');
        expect(state.photoSource).toBe('track');

        // Switching track clears a previous track photo
        const trackReset = resetPhotoSelectionOnTrackChange(state);
        expect(trackReset.shouldClearPhotoDataUrl).toBe(true);
        expect(trackReset.nextState).toEqual({ selectedPhotoId: null, photoSource: 'none', visibleCount: 24 });

        // Local photo upload clears track highlight and survives track changes
        const localState = selectLocalPhotoState(state);
        expect(localState.selectedPhotoId).toBeNull();
        expect(localState.photoSource).toBe('local');
        const localReset = resetPhotoSelectionOnTrackChange(localState);
        expect(localReset.shouldClearPhotoDataUrl).toBe(false);
        expect(localReset.nextState.photoSource).toBe('local');

        // Clear restores none
        expect(clearPhotoSelectionState(state)).toEqual({ selectedPhotoId: null, photoSource: 'none', visibleCount: 24 });
    });

    it('formats fallback display labels cleanly', () => {
        expect(getTrackPhotoDisplayLabel({ title: '云海', caption: '说明', index: 1 }, '轨迹照片')).toBe('云海');
        expect(getTrackPhotoDisplayLabel({ caption: '山顶合影', index: 2 }, '轨迹照片')).toBe('山顶合影');
        expect(getTrackPhotoDisplayLabel({ index: 3 }, '轨迹照片')).toBe('轨迹照片 #3');
    });

    it('routes 2bulu URLs through the same-origin proxy and surfaces CORS errors for blocked external hosts', async () => {
        const proxyFetch = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(MINIMAL_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } }),
        );
        const blob = await fetchTrackPhotoBlob(
            { url: 'https://down-files.2bulu.com/f/d1?downParams=abc' },
            { basePath: '', fetcher: proxyFetch },
        );
        expect(blob.size).toBe(MINIMAL_PNG_BYTES.byteLength);
        expect(proxyFetch).toHaveBeenCalledWith(
            '/tools/route-frame/photo?url=https%3A%2F%2Fdown-files.2bulu.com%2Ff%2Fd1%3FdownParams%3Dabc',
            expect.objectContaining({ credentials: 'same-origin', mode: 'same-origin' }),
        );

        const corsFailFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(
            fetchTrackPhotoBlob({ url: 'https://blocked.example.com/photo.jpg' }, { fetcher: corsFailFetch }),
        ).rejects.toMatchObject({ name: 'TrackPhotoLoadError', code: 'cors' } satisfies Partial<TrackPhotoLoadError>);
    });
});

describe('photo cover framing and draggable difficulty badge geometry', () => {
    it('computes bounded cover-fit pan rectangles for widescreen and portrait photos without leaving blank edges', () => {
        // Widescreen 16:9 photo on 2:3 portrait poster (200x300)
        const centered = computePhotoCoverRect(1600, 900, 200, 300, 0, 0);
        expect(centered.height).toBeCloseTo(300, 3);
        expect(centered.width).toBeCloseTo(533.333, 2);
        expect(centered.overflowX).toBeCloseTo(333.333, 2);
        expect(centered.overflowY).toBe(0);
        expect(centered.x).toBeCloseTo(-166.667, 2);

        // Full right drag (+1) aligns photo left edge to x = 0; full left drag (-1) aligns right edge to layout width
        const rightDrag = computePhotoCoverRect(1600, 900, 200, 300, 1.5, 0);
        expect(rightDrag.x).toBeCloseTo(0, 5);
        const leftDrag = computePhotoCoverRect(1600, 900, 200, 300, -1.5, 0);
        expect(leftDrag.x + leftDrag.width).toBeCloseTo(200, 5);

        // Tall portrait photo on 16:9 landscape poster (320x180) pans vertically
        const tallTop = computePhotoCoverRect(900, 1600, 320, 180, 0, 1);
        expect(tallTop.overflowX).toBe(0);
        expect(tallTop.overflowY).toBeGreaterThan(0);
        expect(tallTop.y).toBeCloseTo(0, 5);
    });

    it('repositions and clamps difficulty star badge metrics in both editorial and overlay modes', () => {
        const track = createSampleTrack();
        const layout = getPosterLayout(track, '2:3', 'classic', true, 'stacked');

        const defaultEditorial = getDifficultyStarBadgeMetrics(track, layout, { variant: 'editorial', language: 'zh' });
        expect(defaultEditorial.leftX).toBeGreaterThan(layout.width * 0.5);
        expect(defaultEditorial.topY).toBeLessThan(layout.height * 0.25);

        const moved = getDifficultyStarBadgeMetrics(track, layout, {
            variant: 'editorial',
            language: 'zh',
            position: { x: 0.15, y: 0.5 },
        });
        expect(moved.leftX).toBeCloseTo(layout.width * 0.15, 2);
        expect(moved.topY).toBeCloseTo(layout.height * 0.5, 2);

        // Out-of-bounds drag clamps safely inside poster edges
        const clamped = getDifficultyStarBadgeMetrics(track, layout, {
            variant: 'overlay',
            language: 'zh',
            position: { x: 2, y: -1 },
        });
        expect(clamped.leftX + clamped.width).toBeLessThan(layout.width);
        expect(clamped.topY).toBeGreaterThan(0);
    });
});
