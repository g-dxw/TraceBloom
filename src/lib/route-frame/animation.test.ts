import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
    buildTrackStatsTimeline,
    easeInOutCubic,
    ensureEvenDimension,
    evaluateAnimatedStatCatalog,
    evaluateMilestoneReveal,
    evaluateWaypointReveal,
    getAnimationTotalDuration,
    invertEaseInOutCubic,
    resolveExportFrameSpec,
    sliceSegmentsByProgress,
} from './animation';
import {
    buildIosLivePhotoZip,
    generateLivePhotoAssetId,
    injectAppleLivePhotoExif,
} from './ios-live-photo';
import { buildAndroidMotionPhotoJpg, buildMotionPhotoXmp } from './motion-photo';
import {
    annexBToAvccSample,
    buildAvcDecoderConfig,
    isAnnexBPayload,
    muxH264ToMp4,
    muxH264ToQuickTimeLiveMov,
    splitAnnexBNals,
} from './mp4-muxer';
import { getOverlayRouteLayout, resolvePosterAppearance } from './overlay';
import { getFramePalette } from './poster';
import { drawOutdoorOverlayRoute } from './route-overlay';
import type { FrameDesign, FramePoint, FrameTrack } from './types';

function readU32(bytes: Uint8Array, offset: number): number {
    return (
        ((bytes[offset] << 24) >>> 0)
        | (bytes[offset + 1] << 16)
        | (bytes[offset + 2] << 8)
        | bytes[offset + 3]
    ) >>> 0;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
    return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function parseTopLevelBoxes(mp4: Uint8Array): Array<{ type: string; offset: number; size: number }> {
    const boxes: Array<{ type: string; offset: number; size: number }> = [];
    let offset = 0;
    while (offset + 8 <= mp4.byteLength) {
        const size = readU32(mp4, offset);
        const type = readAscii(mp4, offset + 4, 4);
        boxes.push({ type, offset, size });
        if (size < 8) break;
        offset += size;
    }
    return boxes;
}

function findBoxOffset(bytes: Uint8Array, boxType: string): number {
    const target = [
        boxType.charCodeAt(0),
        boxType.charCodeAt(1),
        boxType.charCodeAt(2),
        boxType.charCodeAt(3),
    ];
    for (let i = 4; i + 4 <= bytes.byteLength; i++) {
        if (
            bytes[i] === target[0]
            && bytes[i + 1] === target[1]
            && bytes[i + 2] === target[2]
            && bytes[i + 3] === target[3]
        ) {
            return i - 4;
        }
    }
    return -1;
}

describe('mp4-muxer', () => {
    // Minimal synthetic SPS (NAL type 7), PPS (NAL type 8), and IDR/non-IDR slices
    const fakeSps = Uint8Array.of(0x67, 0x42, 0xc0, 0x1f, 0xd9, 0x01, 0x41, 0xfa);
    const fakePps = Uint8Array.of(0x68, 0xce, 0x38, 0x80);
    const fakeIdr = Uint8Array.of(0x65, 0x88, 0x84, 0x21, 0xa0);
    const fakeSlice = Uint8Array.of(0x41, 0x9a, 0x22, 0x10);

    it('detects and splits Annex-B start codes and builds valid AVCC + avcC', () => {
        const annexB = Uint8Array.of(
            0x00, 0x00, 0x00, 0x01, ...fakeSps,
            0x00, 0x00, 0x01, ...fakePps,
            0x00, 0x00, 0x00, 0x01, ...fakeIdr,
        );
        expect(isAnnexBPayload(annexB)).toBe(true);
        expect(isAnnexBPayload(Uint8Array.of(0x00, 0x00, 0x00, 0x05, 0x65))).toBe(false);

        const nals = splitAnnexBNals(annexB);
        expect(nals).toHaveLength(3);
        expect(nals[0]).toEqual(fakeSps);
        expect(nals[1]).toEqual(fakePps);
        expect(nals[2]).toEqual(fakeIdr);

        const converted = annexBToAvccSample(annexB);
        expect(converted.sps).toHaveLength(1);
        expect(converted.pps).toHaveLength(1);
        expect(readU32(converted.avccData, 0)).toBe(fakeSps.byteLength);

        const avcC = buildAvcDecoderConfig(converted.sps, converted.pps);
        expect(avcC[0]).toBe(1); // configurationVersion
        expect(avcC[1]).toBe(0x42); // Baseline profile
        expect(avcC[3]).toBe(0x1f); // Level 3.1
        expect(avcC[4]).toBe(0xff); // 4-byte NAL length prefix
    });

    it('muxes AVCC samples into a fast-start ftyp -> moov -> mdat MP4 with accurate stco offset', () => {
        const avcC = buildAvcDecoderConfig([fakeSps], [fakePps]);
        const sample1 = Uint8Array.of(0, 0, 0, fakeIdr.byteLength, ...fakeIdr);
        const sample2 = Uint8Array.of(0, 0, 0, fakeSlice.byteLength, ...fakeSlice);

        const mp4 = muxH264ToMp4({
            width: 720,
            height: 1280,
            timescale: 90_000,
            avcDecoderConfig: avcC,
            samples: [
                { data: sample1, duration: 3000, isKey: true },
                { data: sample2, duration: 3000, isKey: false },
            ],
        });

        const topBoxes = parseTopLevelBoxes(mp4);
        expect(topBoxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
        expect(topBoxes.reduce((sum, b) => sum + b.size, 0)).toBe(mp4.byteLength);

        // Verify stco chunk offset points directly to mdat payload (mdat.offset + 8)
        const mdatBox = topBoxes[2];
        const stcoOffset = findBoxOffset(mp4, 'stco');
        expect(stcoOffset).toBeGreaterThan(0);
        const entryCount = readU32(mp4, stcoOffset + 12);
        const chunkOffset = readU32(mp4, stcoOffset + 16);
        expect(entryCount).toBe(1);
        expect(chunkOffset).toBe(mdatBox.offset + 8);

        // Verify payload bytes at chunkOffset match sample1 followed by sample2
        expect(mp4.subarray(chunkOffset, chunkOffset + sample1.byteLength)).toEqual(sample1);
        expect(mp4.subarray(chunkOffset + sample1.byteLength, chunkOffset + sample1.byteLength + sample2.byteLength)).toEqual(sample2);

        // Verify stsz records 2 samples with exact lengths
        const stszOffset = findBoxOffset(mp4, 'stsz');
        expect(readU32(mp4, stszOffset + 16)).toBe(2);
        expect(readU32(mp4, stszOffset + 20)).toBe(sample1.byteLength);
        expect(readU32(mp4, stszOffset + 24)).toBe(sample2.byteLength);

        // Verify avcC is embedded inside moov
        expect(findBoxOffset(mp4, 'avcC')).toBeGreaterThan(0);
    });

    it('supports Annex-B samples without explicit avcDecoderConfig by extracting SPS/PPS', () => {
        const keyFrame = Uint8Array.of(
            0x00, 0x00, 0x00, 0x01, ...fakeSps,
            0x00, 0x00, 0x00, 0x01, ...fakePps,
            0x00, 0x00, 0x00, 0x01, ...fakeIdr,
        );
        const deltaFrame = Uint8Array.of(0x00, 0x00, 0x00, 0x01, ...fakeSlice);

        const mp4 = muxH264ToMp4({
            width: 640,
            height: 640,
            samples: [
                { data: keyFrame, duration: 3000, isKey: true },
                { data: deltaFrame, duration: 3000, isKey: false },
            ],
        });

        const topBoxes = parseTopLevelBoxes(mp4);
        expect(topBoxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
        expect(findBoxOffset(mp4, 'avcC')).toBeGreaterThan(0);
    });

    it('does not misclassify AVCC samples whose first NAL length is 256..511 (00 00 01 xx) as Annex-B', () => {
        const avcC = buildAvcDecoderConfig([fakeSps], [fakePps]);
        // 300-byte NAL payload -> 4-byte AVCC prefix is 00 00 01 2c (starts with 00 00 01!)
        const payload300 = new Uint8Array(300);
        payload300[0] = 0x41;
        payload300.fill(0xab, 1);
        const avccSample300 = new Uint8Array(4 + 300);
        avccSample300[0] = 0x00;
        avccSample300[1] = 0x00;
        avccSample300[2] = 0x01;
        avccSample300[3] = 0x2c;
        avccSample300.set(payload300, 4);

        expect(isAnnexBPayload(avccSample300)).toBe(false);

        const mp4 = muxH264ToMp4({
            width: 640,
            height: 640,
            avcDecoderConfig: avcC,
            samples: [{ data: avccSample300, duration: 3000, isKey: true }],
        });

        const stcoOffset = findBoxOffset(mp4, 'stco');
        const chunkOffset = readU32(mp4, stcoOffset + 16);
        expect(mp4.subarray(chunkOffset, chunkOffset + avccSample300.byteLength)).toEqual(avccSample300);
    });

    it('embeds JPEG cover artwork in moov/udta/meta/ilst/covr while keeping stco exact', () => {
        const avcC = buildAvcDecoderConfig([fakeSps], [fakePps]);
        const sample1 = Uint8Array.of(0, 0, 0, fakeIdr.byteLength, ...fakeIdr);
        const fakeCoverJpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x12, 0x34, 0xff, 0xd9);

        const mp4 = muxH264ToMp4({
            width: 720,
            height: 1280,
            avcDecoderConfig: avcC,
            coverImage: fakeCoverJpeg,
            samples: [{ data: sample1, duration: 3000, isKey: true }],
        });

        const topBoxes = parseTopLevelBoxes(mp4);
        expect(topBoxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
        expect(findBoxOffset(mp4, 'udta')).toBeGreaterThan(0);
        expect(findBoxOffset(mp4, 'covr')).toBeGreaterThan(0);

        const mdatBox = topBoxes[2];
        const stcoOffset = findBoxOffset(mp4, 'stco');
        const chunkOffset = readU32(mp4, stcoOffset + 16);
        expect(chunkOffset).toBe(mdatBox.offset + 8);
        expect(mp4.subarray(chunkOffset, chunkOffset + sample1.byteLength)).toEqual(sample1);
    });

    it('muxes QuickTime MOV with Apple Live Photo content.identifier and still-image-time mebx track', () => {
        const avcC = buildAvcDecoderConfig([fakeSps], [fakePps]);
        const sample1 = Uint8Array.of(0, 0, 0, fakeIdr.byteLength, ...fakeIdr);
        const sample2 = Uint8Array.of(0, 0, 0, fakeSlice.byteLength, ...fakeSlice);
        const assetId = 'A1B2C3D4-E5F6-4789-ABCD-EF0123456789';

        const mov = muxH264ToQuickTimeLiveMov({
            width: 720,
            height: 1280,
            timescale: 90_000,
            avcDecoderConfig: avcC,
            assetId,
            stillImageTimeSec: 1.5,
            samples: [
                { data: sample1, duration: 3000, isKey: true },
                { data: sample2, duration: 3000, isKey: false },
            ],
        });

        const topBoxes = parseTopLevelBoxes(mov);
        expect(topBoxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
        expect(readAscii(mov, 8, 4)).toBe('qt  ');

        const asciiDump = new TextDecoder('latin1').decode(mov);
        expect(asciiDump).toContain('com.apple.quicktime.content.identifier');
        expect(asciiDump).toContain(assetId);
        expect(asciiDump).toContain('mebx');
        expect(asciiDump).toContain('com.apple.quicktime.still-image-time');

        // Verify mdat ends with the 9-byte Apple boxed metadata sample (size=9, keyId=1, sint8=0)
        const mdatTail = mov.subarray(mov.byteLength - 9);
        expect(mdatTail).toEqual(Uint8Array.of(0, 0, 0, 9, 0, 0, 0, 1, 0));
    });

    it('rejects invalid dimensions or empty sample lists', () => {
        expect(() => muxH264ToMp4({ width: 0, height: 100, samples: [] })).toThrow('MP4_INVALID_DIMENSIONS');
        expect(() => muxH264ToMp4({ width: 640, height: 640, samples: [] })).toThrow('MP4_NO_SAMPLES');
    });
});

describe('motion-photo', () => {
    const fakeJpegWithJfif = Uint8Array.of(
        0xff, 0xd8, // SOI
        0xff, 0xe0, 0x00, 0x08, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, // APP0 JFIF (len=8)
        0xff, 0xda, 0x00, 0x04, 0x11, 0x22, // SOS + dummy scan data
        0xff, 0xd9, // EOI
    );
    const fakeMp4 = Uint8Array.of(
        0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, // ftyp box header
        0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
        0x69, 0x73, 0x6f, 0x6d,
    );

    it('builds dual-compatible Motion Photo XMP with exact MP4 length and timestamp', () => {
        const xml = buildMotionPhotoXmp(123456, 2_100_000);
        expect(xml).toContain('GCamera:MotionPhoto="1"');
        expect(xml).toContain('GCamera:MicroVideo="1"');
        expect(xml).toContain('GCamera:MicroVideoOffset="123456"');
        expect(xml).toContain('Item:Length="123456"');
        expect(xml).toContain('GCamera:MotionPhotoPresentationTimestampUs="2100000"');
    });

    it('embeds XMP after JFIF APP0 and appends exact MP4 payload after JPEG EOI', () => {
        const motionJpg = buildAndroidMotionPhotoJpg(fakeJpegWithJfif, fakeMp4, 1_850_000);

        // Starts with JPEG SOI + preserved APP0 JFIF
        expect(motionJpg[0]).toBe(0xff);
        expect(motionJpg[1]).toBe(0xd8);
        expect(motionJpg[2]).toBe(0xff);
        expect(motionJpg[3]).toBe(0xe0);

        // XMP APP1 inserted immediately after APP0 (offset = 2 + 2 + 8 = 12)
        expect(motionJpg[12]).toBe(0xff);
        expect(motionJpg[13]).toBe(0xe1);
        const xmpSegLen = (motionJpg[14] << 8) | motionJpg[15];
        const xmpText = new TextDecoder().decode(motionJpg.subarray(16, 14 + xmpSegLen));
        expect(xmpText).toContain('http://ns.adobe.com/xap/1.0/\0');
        expect(xmpText).toContain(`GCamera:MicroVideoOffset="${fakeMp4.byteLength}"`);
        expect(xmpText).toContain(`Item:Length="${fakeMp4.byteLength}"`);

        // Original JPEG EOI sits directly before the appended MP4
        const mp4Start = motionJpg.byteLength - fakeMp4.byteLength;
        expect(motionJpg[mp4Start - 2]).toBe(0xff);
        expect(motionJpg[mp4Start - 1]).toBe(0xd9);

        // Trailing bytes match the exact MP4 stream
        expect(motionJpg.subarray(mp4Start)).toEqual(fakeMp4);
    });

    it('rejects non-JPEG cover images or invalid MP4 payloads', () => {
        expect(() => buildAndroidMotionPhotoJpg(Uint8Array.of(0x89, 0x50, 0x4e, 0x47), fakeMp4)).toThrow(
            'MOTION_PHOTO_INVALID_JPEG',
        );
        expect(() => buildAndroidMotionPhotoJpg(fakeJpegWithJfif, Uint8Array.of(1, 2, 3))).toThrow(
            'MOTION_PHOTO_INVALID_MP4',
        );
    });
});

describe('ios-live-photo', () => {
    const fakeJpegWithJfif = Uint8Array.of(
        0xff, 0xd8, // SOI
        0xff, 0xe0, 0x00, 0x08, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, // APP0 JFIF
        0xff, 0xda, 0x00, 0x04, 0x11, 0x22, // SOS
        0xff, 0xd9, // EOI
    );

    it('generates uppercase RFC 4122 UUIDs and injects Apple MakerNote 0x0011 EXIF into JPEG', () => {
        const uuid = generateLivePhotoAssetId();
        expect(uuid).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);

        const liveJpg = injectAppleLivePhotoExif(fakeJpegWithJfif, uuid, 854, 1280);
        // Preserves SOI + APP0 JFIF
        expect(liveJpg[0]).toBe(0xff);
        expect(liveJpg[1]).toBe(0xd8);
        expect(liveJpg[2]).toBe(0xff);
        expect(liveJpg[3]).toBe(0xe0);

        // Inserts EXIF APP1 right after APP0 (offset 12) containing Apple iOS MakerNote & UUID
        expect(liveJpg[12]).toBe(0xff);
        expect(liveJpg[13]).toBe(0xe1);
        const headText = new TextDecoder('latin1').decode(liveJpg);
        expect(headText).toContain('Exif\0\0MM');
        expect(headText).toContain('Apple iOS\0');
        expect(headText).toContain(uuid);

        // Preserves trailing JPEG EOI
        expect(liveJpg[liveJpg.byteLength - 2]).toBe(0xff);
        expect(liveJpg[liveJpg.byteLength - 1]).toBe(0xd9);
    });

    it('packages paired .jpg and .mov with UTF-8 CJK base names inside a valid ZIP archive', () => {
        const uuid = '12345678-ABCD-4EF0-9123-456789ABCDEF';
        const fakeMov = new Uint8Array(64);
        fakeMov.set(Uint8Array.of(0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20), 0);

        const pkg = buildIosLivePhotoZip(fakeJpegWithJfif, fakeMov, '厦门·鼓浪屿-2x3', uuid, 854, 1280);
        expect(pkg.zipFileName).toBe('厦门·鼓浪屿-2x3-ios-live.zip');
        expect(pkg.jpgFileName).toBe('厦门·鼓浪屿-2x3-live.jpg');
        expect(pkg.movFileName).toBe('厦门·鼓浪屿-2x3-live.mov');
        // Verify UTF-8 general-purpose bit flag (0x0800) is set on local file header
        expect(pkg.zipBytes[6] | (pkg.zipBytes[7] << 8)).toBe(0x0800);

        const entries = unzipSync(pkg.zipBytes);
        expect(Object.keys(entries).sort()).toEqual(['厦门·鼓浪屿-2x3-live.jpg', '厦门·鼓浪屿-2x3-live.mov']);
        expect(entries['厦门·鼓浪屿-2x3-live.mov']).toEqual(fakeMov);
        expect(new TextDecoder('latin1').decode(entries['厦门·鼓浪屿-2x3-live.jpg'])).toContain(uuid);
    });
});

describe('route animation math & timing', () => {
    const sampleTrack: FramePoint[][] = [[
        { lat: 30.0, lon: 120.0, elevation: 100, time: null },
        { lat: 30.01, lon: 120.0, elevation: 200, time: null },
        { lat: 30.02, lon: 120.0, elevation: 300, time: null },
    ]];

    it('inverts easeInOutCubic accurately across [0, 1]', () => {
        for (const target of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
            const t = invertEaseInOutCubic(target);
            expect(easeInOutCubic(t)).toBeCloseTo(target, 4);
        }
    });

    it('prepends the completed poster as Frame 0 keyframe when prependCoverFrame is enabled', () => {
        const cover = resolveExportFrameSpec(0, 60, 2.0, 30, true);
        expect(cover).toEqual({ elapsedSec: 2.0, isCoverFrame: true, keyFrame: true });

        const animStart = resolveExportFrameSpec(1, 60, 2.0, 30, true);
        expect(animStart).toEqual({ elapsedSec: 0, isCoverFrame: false, keyFrame: true });

        const animSecond = resolveExportFrameSpec(2, 60, 2.0, 30, true);
        expect(animSecond.isCoverFrame).toBe(false);
        expect(animSecond.keyFrame).toBe(false);
        expect(animSecond.elapsedSec).toBeCloseTo(1 / 30, 5);

        const animEnd = resolveExportFrameSpec(60, 60, 2.0, 30, true);
        expect(animEnd).toEqual({ elapsedSec: 2.0, isCoverFrame: false, keyFrame: false });

        // Without cover frame (Motion Photo embedded video), Frame 0 starts cleanly at t=0
        const noCoverStart = resolveExportFrameSpec(0, 60, 2.0, 30, false);
        expect(noCoverStart).toEqual({ elapsedSec: 0, isCoverFrame: false, keyFrame: true });
    });

    it('ensures even H.264 dimensions and computes total duration with hold', () => {
        expect(ensureEvenDimension(721)).toBe(722);
        expect(ensureEvenDimension(1280)).toBe(1280);
        expect(ensureEvenDimension(1)).toBe(2);
        expect(getAnimationTotalDuration({ durationSec: 2, holdSec: 0.45 })).toBeCloseTo(2.45, 5);
    });

    it('slices route segments smoothly by progress with interpolated head point', () => {
        const atZero = sliceSegmentsByProgress(sampleTrack, 0);
        expect(atZero.segments).toEqual([]);
        expect(atZero.headPoint).toEqual(sampleTrack[0][0]);

        const atQuarter = sliceSegmentsByProgress(sampleTrack, 0.25);
        expect(atQuarter.segments).toHaveLength(1);
        expect(atQuarter.segments[0]).toHaveLength(2);
        expect(atQuarter.headPoint?.lat).toBeCloseTo(30.005, 4);
        expect(atQuarter.headPoint?.elevation).toBeCloseTo(150, 1);

        const atEnd = sliceSegmentsByProgress(sampleTrack, 1);
        expect(atEnd.segments[0]).toHaveLength(3);
        expect(atEnd.headPoint).toEqual(sampleTrack[0][2]);
    });

    it('reveals start, intermediate, and end waypoints in track order with pop-in animation', () => {
        const startWp = { kind: 'start' as const, progress: 0 };
        const midWp = { kind: 'peak' as const, progress: 0.5 };
        const endWp = { kind: 'end' as const, progress: 1 };

        // At t=0: start begins immediately; mid and end are hidden
        expect(evaluateWaypointReveal(startWp, 0, 2)).not.toBeNull();
        expect(evaluateWaypointReveal(midWp, 0.9, 2)).toBeNull();
        expect(evaluateWaypointReveal(endWp, 1.8, 2)).toBeNull();

        // At t=1.0 (easeInOutCubic(0.5) = 0.5): mid waypoint triggers
        const midAtTrigger = evaluateWaypointReveal(midWp, 1.0, 2);
        expect(midAtTrigger).not.toBeNull();
        expect(midAtTrigger!.alpha).toBeGreaterThanOrEqual(0);
        expect(midAtTrigger!.scale).toBeGreaterThan(0.5);

        // After pop settles (t=1.3): mid waypoint is fully settled
        const midSettled = evaluateWaypointReveal(midWp, 1.3, 2);
        expect(midSettled?.alpha).toBeCloseTo(1, 5);
        expect(midSettled?.scale).toBeCloseTo(1, 5);
        expect(midSettled?.lineProgress).toBeCloseTo(1, 5);

        // Near end (t=2.2): end waypoint is fully settled
        const endSettled = evaluateWaypointReveal(endWp, 2.2, 2);
        expect(endSettled?.alpha).toBeCloseTo(1, 5);
    });

    it('reveals kilometer milestones progressively along the route during animation', () => {
        // 50% milestone triggers at t=1.0s of a 2s draw (easeInOutCubic(0.5)=0.5)
        expect(evaluateMilestoneReveal(0.5, 0.9, 2, 'milestone')).toBeNull();
        const midTrigger = evaluateMilestoneReveal(0.5, 1.05, 2, 'milestone');
        expect(midTrigger).not.toBeNull();
        expect(midTrigger!.alpha).toBeGreaterThan(0);
        const midSettled = evaluateMilestoneReveal(0.5, 1.35, 2, 'milestone');
        expect(midSettled?.alpha).toBeCloseTo(1, 5);
        expect(midSettled?.scale).toBeCloseTo(1, 5);

        // Verify drawOutdoorOverlayRoute only renders kilometer markers reached by the animated route
        const pts: FramePoint[] = Array.from({ length: 41 }, (_, i) => ({
            lat: 30.0 + i * 0.001, // ~4.45 km straight north
            lon: 120.0,
            elevation: 100 + i * 5,
            time: null,
        }));
        const fullTrack: FrameTrack = {
            name: 'Milestone Test',
            segments: [pts],
            displaySegments: [pts],
            distanceKm: 4.45,
            ascentM: 200,
            durationSeconds: 3600,
            minElevation: 100,
            maxElevation: 300,
            pointCount: pts.length,
            isSample: false,
        };
        const design: FrameDesign = {
            theme: 'midnight',
            size: 'A3',
            finish: 'black',
            relief: 0.5,
            photoDataUrl: null,
            posterRatio: '2:3',
            title: 'Test',
            subtitle: '',
            showStats: true,
            showMap: false,
            routeWidth: 2,
            markerStyle: 'pin-arrows',
            showEndpoints: true,
        };
        const appearance = resolvePosterAppearance(design);
        const layout = getOverlayRouteLayout(fullTrack, 200, 300, appearance.overlay.routeBox);

        const drawnLabelsAt = (elapsedSec: number): string[] => {
            const labels: string[] = [];
            const mockCtx = {
                save() {},
                restore() {},
                beginPath() {},
                closePath() {},
                rect() {},
                clip() {},
                moveTo() {},
                lineTo() {},
                quadraticCurveTo() {},
                arc() {},
                ellipse() {},
                stroke() {},
                fill() {},
                translate() {},
                rotate() {},
                scale() {},
                createLinearGradient: () => ({ addColorStop() {} }),
                fillText(text: string) { labels.push(String(text)); },
                globalAlpha: 1,
                lineWidth: 1,
                lineCap: 'round',
                lineJoin: 'round',
                strokeStyle: '#fff',
                fillStyle: '#fff',
                font: '',
                textAlign: 'center',
                textBaseline: 'middle',
            } as unknown as CanvasRenderingContext2D;

            const sliced = sliceSegmentsByProgress([pts], easeInOutCubic(Math.min(1, elapsedSec / 2)));
            drawOutdoorOverlayRoute(
                mockCtx,
                { ...fullTrack, displaySegments: sliced.segments },
                design,
                layout,
                getFramePalette('midnight'),
                appearance.overlay,
                'zh',
                {
                    fullStart: pts[0],
                    fullEnd: pts[pts.length - 1],
                    milestoneReveal: ({ progress }) => evaluateMilestoneReveal(progress, elapsedSec, 2, 'milestone'),
                    startReveal: evaluateMilestoneReveal(0, elapsedSec, 2, 'start'),
                    endReveal: evaluateMilestoneReveal(1, elapsedSec, 2, 'end'),
                },
            );
            return labels;
        };

        // Early in animation (0.3s -> progress ~1.3%): start badge shown, NO kilometer markers yet
        const earlyLabels = drawnLabelsAt(0.3);
        expect(earlyLabels).toContain('起');
        expect(earlyLabels).not.toContain('1');
        expect(earlyLabels).not.toContain('2');
        expect(earlyLabels).not.toContain('终');

        // Mid animation (1.1s -> progress ~57%): 1km and 2km markers have appeared, 4km & end still hidden
        const midLabels = drawnLabelsAt(1.1);
        expect(midLabels).toContain('1');
        expect(midLabels).toContain('2');
        expect(midLabels).not.toContain('4');
        expect(midLabels).not.toContain('终');

        // End hold (2.3s -> 100%): all milestones + end badge visible
        const endLabels = drawnLabelsAt(2.3);
        expect(endLabels).toContain('起');
        expect(endLabels).toContain('1');
        expect(endLabels).toContain('4');
        expect(endLabels).toContain('终');
    });

    it('animates distance, moving duration, ascent, steps, calories, and elevation along track progression', () => {
        // First half (points 0..10): flat at 100m, fast (20s/step = 200s)
        // Second half (points 10..20): steady climb 100m -> 300m, slower (40s/step = 400s)
        const startMs = Date.UTC(2026, 5, 1, 8, 0, 0);
        const pts: FramePoint[] = [];
        let tMs = startMs;
        for (let i = 0; i <= 20; i++) {
            const ele = i <= 10 ? 100 : 100 + (i - 10) * 20;
            pts.push({
                lat: 30.0 + i * 0.002,
                lon: 120.0,
                elevation: ele,
                time: tMs,
            });
            tMs += i < 10 ? 20_000 : 40_000;
        }

        const track: FrameTrack = {
            name: 'Climb Test',
            segments: [pts],
            measurementSegments: [pts],
            displaySegments: [pts],
            distanceKm: 4.44,
            ascentM: 200,
            durationSeconds: 600,
            minElevation: 100,
            maxElevation: 300,
            pointCount: pts.length,
            isSample: false,
        };

        const timeline = buildTrackStatsTimeline(track, 'zh');

        // Start (progress = 0): zeroed cumulative metrics
        const atStart = evaluateAnimatedStatCatalog(timeline, 0, 'editorial', 'zh');
        expect(atStart.distance.value).toBe('0.00');
        expect(atStart.duration.value).toBe('0:00:00');
        expect(atStart.ascent.value).toBe('0');
        expect(atStart.steps.value).toBe('0');
        expect(atStart.calories.value).toBe('0');
        expect(atStart.maxElevation.value).toBe('100');

        // Halfway (progress = 0.5): after flat fast half -> distance ~2.22, time ~1/3 of 600s (0:03:20), ascent still 0, maxEle 100
        const atMid = evaluateAnimatedStatCatalog(timeline, 0.5, 'editorial', 'zh');
        expect(atMid.distance.value).toBe('2.22');
        expect(atMid.duration.value).toBe('0:03:20');
        expect(atMid.ascent.value).toBe('0');
        expect(atMid.maxElevation.value).toBe('100');
        expect(Number(atMid.steps.value.replace(/,/g, ''))).toBeGreaterThan(0);

        // 75% (halfway up the climb): ascent ~100m, maxElevation ~200m
        const atThreeQuarter = evaluateAnimatedStatCatalog(timeline, 0.75, 'editorial', 'zh');
        expect(Number(atThreeQuarter.ascent.value)).toBeGreaterThanOrEqual(95);
        expect(Number(atThreeQuarter.ascent.value)).toBeLessThanOrEqual(105);
        expect(atThreeQuarter.maxElevation.value).toBe('200');

        // End (progress = 1.0): exact bit-for-bit match with final static poster stats
        const atEnd = evaluateAnimatedStatCatalog(timeline, 1, 'editorial', 'zh');
        expect(atEnd).toEqual(timeline.finalEditorialCatalog);
        expect(atEnd.distance.value).toBe('4.44');
        expect(atEnd.duration.value).toBe('0:10:00');
        expect(atEnd.ascent.value).toBe('200');
        expect(atEnd.maxElevation.value).toBe('300');

        // Overlay variant uses '+' prefix on ascent and matches final overlay catalog at progress=1
        const overlayMid = evaluateAnimatedStatCatalog(timeline, 0.75, 'overlay', 'zh');
        expect(overlayMid.ascent.value).toMatch(/^\+\d+$/);
        expect(evaluateAnimatedStatCatalog(timeline, 1, 'overlay', 'zh')).toEqual(timeline.finalOverlayCatalog);
    });
});
