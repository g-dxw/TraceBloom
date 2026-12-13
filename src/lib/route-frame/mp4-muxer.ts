/**
 * Minimal, standards-compliant ISO BMFF (MP4) muxer for H.264 (AVC) video-only streams.
 * Designed for WebCodecs VideoEncoder output (both AVCC length-prefixed and Annex-B start-code frames)
 * with fast-start box ordering (ftyp -> moov -> mdat) for instant playback on iOS, Android, and browsers.
 */

export interface Mp4EncodedSample {
    data: Uint8Array;
    /** Duration in timescale ticks (e.g. timescale=90000 -> 3000 ticks per 30fps frame). */
    duration: number;
    isKey: boolean;
    /** Optional presentation time relative to decode time, in the same timescale ticks. */
    compositionOffset?: number;
}

export interface Mp4MuxOptions {
    width: number;
    height: number;
    /** Media timescale (ticks per second); defaults to 90_000. */
    timescale?: number;
    /** Optional AVCDecoderConfigurationRecord (`avcC` box payload) from WebCodecs decoderConfig.description. */
    avcDecoderConfig?: Uint8Array;
    /** Optional cover image bytes (JPEG or PNG) embedded as standard MP4 `moov/udta/meta/ilst/covr` artwork. */
    coverImage?: Uint8Array;
    samples: readonly Mp4EncodedSample[];
}

export interface QuickTimeLiveMovOptions {
    width: number;
    height: number;
    /** Media timescale (ticks per second); defaults to 90_000. */
    timescale?: number;
    /** Optional AVCDecoderConfigurationRecord (`avcC` box payload) from WebCodecs decoderConfig.description. */
    avcDecoderConfig?: Uint8Array;
    /** Uppercase UUID string matching the paired still JPEG's Apple MakerNote tag `0x0011`. */
    assetId: string;
    /** Presentation timestamp (seconds) in the movie timeline where the still cover frame sits. */
    stillImageTimeSec: number;
    samples: readonly Mp4EncodedSample[];
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    let total = 0;
    for (const part of parts) total += part.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.byteLength;
    }
    return out;
}

function ascii(text: string): Uint8Array {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
}

function u16(value: number): Uint8Array {
    const out = new Uint8Array(2);
    out[0] = (value >>> 8) & 0xff;
    out[1] = value & 0xff;
    return out;
}

function u32(value: number): Uint8Array {
    const out = new Uint8Array(4);
    out[0] = (value >>> 24) & 0xff;
    out[1] = (value >>> 16) & 0xff;
    out[2] = (value >>> 8) & 0xff;
    out[3] = value & 0xff;
    return out;
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
    const body = concatBytes(payloads);
    const out = new Uint8Array(8 + body.byteLength);
    out.set(u32(out.byteLength), 0);
    out.set(ascii(type), 4);
    out.set(body, 8);
    return out;
}

function fullBox(type: string, version: number, flags: number, ...payloads: Uint8Array[]): Uint8Array {
    const header = new Uint8Array(4);
    header[0] = version & 0xff;
    header[1] = (flags >>> 16) & 0xff;
    header[2] = (flags >>> 8) & 0xff;
    header[3] = flags & 0xff;
    return box(type, header, ...payloads);
}

/** Verify whether a buffer is a well-formed 4-byte length-prefixed AVCC sample. */
export function isValidAvccPayload(data: Uint8Array): boolean {
    if (data.byteLength < 5) return false;
    let offset = 0;
    let nalCount = 0;
    while (offset < data.byteLength) {
        if (offset + 4 > data.byteLength) return false;
        const nalLength = (
            ((data[offset] << 24) >>> 0)
            | (data[offset + 1] << 16)
            | (data[offset + 2] << 8)
            | data[offset + 3]
        ) >>> 0;
        if (nalLength === 0 || offset + 4 + nalLength > data.byteLength) return false;
        offset += 4 + nalLength;
        nalCount += 1;
    }
    return nalCount > 0 && offset === data.byteLength;
}

/** Detect Annex-B start codes (`00 00 01` or `00 00 00 01`), avoiding false positives on AVCC lengths 256..511 (`00 00 01 xx`). */
export function isAnnexBPayload(data: Uint8Array): boolean {
    if (isValidAvccPayload(data)) return false;
    if (data.byteLength >= 4 && data[0] === 0 && data[1] === 0 && data[2] === 0 && data[3] === 1) return true;
    if (data.byteLength >= 3 && data[0] === 0 && data[1] === 0 && data[2] === 1) return true;
    return false;
}

/** Split an Annex-B bitstream into raw NAL unit byte slices. */
export function splitAnnexBNals(data: Uint8Array): Uint8Array[] {
    const nals: Uint8Array[] = [];
    const len = data.byteLength;
    let i = 0;

    const findStartCode = (from: number): { pos: number; size: number } | null => {
        for (let p = from; p + 2 < len; p++) {
            if (data[p] === 0 && data[p + 1] === 0) {
                if (data[p + 2] === 1) return { pos: p, size: 3 };
                if (p + 3 < len && data[p + 2] === 0 && data[p + 3] === 1) return { pos: p, size: 4 };
            }
        }
        return null;
    };

    const first = findStartCode(0);
    if (!first) return [];
    i = first.pos + first.size;

    while (i < len) {
        const next = findStartCode(i);
        const end = next ? next.pos : len;
        if (end > i) {
            nals.push(data.subarray(i, end));
        }
        if (!next) break;
        i = next.pos + next.size;
    }
    return nals;
}

/** Convert an Annex-B frame into AVCC 4-byte length-prefixed NAL units, also extracting any SPS/PPS. */
export function annexBToAvccSample(data: Uint8Array): { avccData: Uint8Array; sps: Uint8Array[]; pps: Uint8Array[] } {
    const nals = splitAnnexBNals(data);
    const sps: Uint8Array[] = [];
    const pps: Uint8Array[] = [];
    const chunks: Uint8Array[] = [];
    for (const nal of nals) {
        if (nal.byteLength === 0) continue;
        const nalType = nal[0] & 0x1f;
        if (nalType === 7) sps.push(nal);
        else if (nalType === 8) pps.push(nal);
        chunks.push(u32(nal.byteLength), nal);
    }
    return { avccData: concatBytes(chunks), sps, pps };
}

/** Build an ISO/IEC 14496-15 AVCDecoderConfigurationRecord (`avcC` payload) from SPS and PPS NAL units. */
export function buildAvcDecoderConfig(spsList: readonly Uint8Array[], ppsList: readonly Uint8Array[]): Uint8Array {
    if (!spsList.length || !ppsList.length) {
        throw new Error('MP4_MISSING_AVC_CONFIG');
    }
    const sps0 = spsList[0];
    if (sps0.byteLength < 4) throw new Error('MP4_INVALID_SPS');
    const parts: Uint8Array[] = [
        Uint8Array.of(
            1,           // configurationVersion
            sps0[1],     // AVCProfileIndication
            sps0[2],     // profile_compatibility
            sps0[3],     // AVCLevelIndication
            0xff,        // lengthSizeMinusOne = 3 (4-byte NAL lengths)
            0xe0 | (spsList.length & 0x1f),
        ),
    ];
    for (const sps of spsList) {
        parts.push(u16(sps.byteLength), sps);
    }
    parts.push(Uint8Array.of(ppsList.length & 0xff));
    for (const pps of ppsList) {
        parts.push(u16(pps.byteLength), pps);
    }
    return concatBytes(parts);
}

/** Normalize an AVCC sample or Annex-B sample and resolve the final `avcC` payload. */
function normalizeSamplesAndConfig(
    samples: readonly Mp4EncodedSample[],
    providedConfig?: Uint8Array,
): { normalized: Mp4EncodedSample[]; avcC: Uint8Array } {
    const hasProvidedConfig = Boolean(providedConfig && providedConfig.byteLength >= 7);
    const streamIsAvcc = hasProvidedConfig && samples.every((sample) => isValidAvccPayload(sample.data));

    if (streamIsAvcc && providedConfig) {
        return { normalized: samples.slice(), avcC: providedConfig };
    }

    let extractedSps: Uint8Array[] = [];
    let extractedPps: Uint8Array[] = [];
    const normalized: Mp4EncodedSample[] = samples.map((sample) => {
        if (!isAnnexBPayload(sample.data)) return sample;
        const { avccData, sps, pps } = annexBToAvccSample(sample.data);
        if (!extractedSps.length && sps.length) extractedSps = sps;
        if (!extractedPps.length && pps.length) extractedPps = pps;
        return { ...sample, data: avccData };
    });

    const avcC = hasProvidedConfig && providedConfig
        ? providedConfig
        : buildAvcDecoderConfig(extractedSps, extractedPps);
    return { normalized, avcC };
}

function buildCoverUdta(coverImage?: Uint8Array): Uint8Array | null {
    if (!coverImage || coverImage.byteLength < 8) return null;
    const isJpeg = coverImage[0] === 0xff && coverImage[1] === 0xd8;
    const isPng = coverImage[0] === 0x89 && coverImage[1] === 0x50 && coverImage[2] === 0x4e && coverImage[3] === 0x47;
    if (!isJpeg && !isPng) return null;

    // iTunes/QuickTime/MP4 standard cover art atom: udta -> meta -> (hdlr 'mdir'/'appl' + ilst -> covr -> data)
    const dataType = isJpeg ? 13 : 14; // 13 = JPEG, 14 = PNG
    const dataBox = box('data', u32(dataType), u32(0), coverImage);
    const covrBox = box('covr', dataBox);
    const ilstBox = box('ilst', covrBox);
    const metaHdlr = fullBox(
        'hdlr', 0, 0,
        u32(0),
        ascii('mdir'),
        ascii('appl'),
        new Uint8Array(8),
        new Uint8Array(1),
    );
    const metaBox = fullBox('meta', 0, 0, metaHdlr, ilstBox);
    return box('udta', metaBox);
}

function buildMoov(
    width: number,
    height: number,
    timescale: number,
    avcC: Uint8Array,
    samples: readonly Mp4EncodedSample[],
    mdatDataOffset: number,
    coverImage?: Uint8Array,
): Uint8Array {
    const totalDuration = samples.reduce((sum, s) => sum + Math.max(1, Math.round(s.duration)), 0);

    // Unity 3x3 transformation matrix (fixed-point 16.16 / 2.30)
    const matrix = concatBytes([
        u32(0x00010000), u32(0), u32(0),
        u32(0), u32(0x00010000), u32(0),
        u32(0), u32(0), u32(0x40000000),
    ]);

    const mvhd = fullBox(
        'mvhd', 0, 0,
        u32(0),                // creation_time
        u32(0),                // modification_time
        u32(timescale),        // timescale
        u32(totalDuration),    // duration
        u32(0x00010000),       // rate = 1.0
        u16(0x0100),           // volume = 1.0
        new Uint8Array(10),    // reserved
        matrix,
        new Uint8Array(24),    // pre_defined
        u32(2),                // next_track_ID
    );

    const tkhd = fullBox(
        'tkhd', 0, 0x000003,   // track_enabled | track_in_movie
        u32(0),                // creation_time
        u32(0),                // modification_time
        u32(1),                // track_ID
        u32(0),                // reserved
        u32(totalDuration),    // duration
        new Uint8Array(8),     // reserved
        u16(0),                // layer
        u16(0),                // alternate_group
        u16(0),                // volume (0 for video)
        u16(0),                // reserved
        matrix,
        u32(width << 16),      // width (16.16 fixed)
        u32(height << 16),     // height (16.16 fixed)
    );

    const mdhd = fullBox(
        'mdhd', 0, 0,
        u32(0),
        u32(0),
        u32(timescale),
        u32(totalDuration),
        u16(0x55c4),           // language 'und'
        u16(0),
    );

    const hdlr = fullBox(
        'hdlr', 0, 0,
        u32(0),
        ascii('vide'),
        new Uint8Array(12),
        ascii('TraceBloom Video\0'),
    );

    const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
    const urlBox = fullBox('url ', 0, 1);
    const dref = fullBox('dref', 0, 0, u32(1), urlBox);
    const dinf = box('dinf', dref);

    const compressorName = new Uint8Array(32);
    const avcCBox = box('avcC', avcC);
    const avc1 = box(
        'avc1',
        new Uint8Array(6),     // reserved
        u16(1),                // data_reference_index
        new Uint8Array(16),    // pre_defined & reserved
        u16(width),
        u16(height),
        u32(0x00480000),       // horizresolution = 72 dpi
        u32(0x00480000),       // vertresolution = 72 dpi
        u32(0),                // reserved
        u16(1),                // frame_count
        compressorName,
        u16(0x0018),           // depth = 24
        u16(0xffff),           // pre_defined = -1
        avcCBox,
    );
    const stsd = fullBox('stsd', 0, 0, u32(1), avc1);

    // Run-length encode sample durations for stts
    const sttsRuns: Array<{ count: number; delta: number }> = [];
    for (const sample of samples) {
        const delta = Math.max(1, Math.round(sample.duration));
        const last = sttsRuns[sttsRuns.length - 1];
        if (last && last.delta === delta) last.count += 1;
        else sttsRuns.push({ count: 1, delta });
    }
    const sttsParts: Uint8Array[] = [u32(sttsRuns.length)];
    for (const run of sttsRuns) sttsParts.push(u32(run.count), u32(run.delta));
    const stts = fullBox('stts', 0, 0, ...sttsParts);

    const compositionRuns: Array<{ count: number; offset: number }> = [];
    let hasCompositionOffsets = false;
    let signedCompositionOffsets = false;
    for (const sample of samples) {
        const offset = sample.compositionOffset ?? 0;
        if (!Number.isInteger(offset) || offset < -0x8000_0000 || offset > 0x7fff_ffff) {
            throw new Error('MP4_INVALID_COMPOSITION_OFFSET');
        }
        hasCompositionOffsets ||= offset !== 0;
        signedCompositionOffsets ||= offset < 0;
        const last = compositionRuns[compositionRuns.length - 1];
        if (last?.offset === offset) last.count += 1;
        else compositionRuns.push({ count: 1, offset });
    }
    const ctts = hasCompositionOffsets
        ? [fullBox('ctts', signedCompositionOffsets ? 1 : 0, 0, u32(compositionRuns.length),
            ...compositionRuns.flatMap(run => [u32(run.count), u32(run.offset)]))]
        : [];

    // Sync samples (keyframes) 1-based indices
    const keyIndices: number[] = [];
    for (let i = 0; i < samples.length; i++) {
        if (samples[i].isKey) keyIndices.push(i + 1);
    }
    if (!keyIndices.length && samples.length > 0) keyIndices.push(1);
    const stss = fullBox('stss', 0, 0, u32(keyIndices.length), ...keyIndices.map(u32));

    // All samples in a single contiguous chunk starting at mdatDataOffset
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.byteLength)));
    const stco = fullBox('stco', 0, 0, u32(1), u32(mdatDataOffset));

    const stbl = box('stbl', stsd, stts, ...ctts, stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    const udta = buildCoverUdta(coverImage);
    return udta ? box('moov', mvhd, trak, udta) : box('moov', mvhd, trak);
}

function boxRawType(typeBytes: Uint8Array, ...payloads: Uint8Array[]): Uint8Array {
    const body = concatBytes(payloads);
    const out = new Uint8Array(8 + body.byteLength);
    out.set(u32(out.byteLength), 0);
    out.set(typeBytes.subarray(0, 4), 4);
    out.set(body, 8);
    return out;
}

function pascalString(text: string): Uint8Array {
    const bytes = ascii(text);
    const out = new Uint8Array(1 + bytes.byteLength);
    out[0] = bytes.byteLength & 0xff;
    out.set(bytes, 1);
    return out;
}

function buildQuickTimeLiveMeta(assetId: string): Uint8Array {
    // QuickTime top-level `moov/meta` is a regular box (no version/flags) containing `hdlr` ('mdta'), `keys`, `ilst`
    const hdlr = fullBox(
        'hdlr', 0, 0,
        u32(0),
        ascii('mdta'),
        new Uint8Array(14),
    );
    const keyEntry = box('mdta', ascii('com.apple.quicktime.content.identifier'));
    const keys = fullBox('keys', 0, 0, u32(1), keyEntry);
    const dataBox = box('data', u32(1) /* UTF-8 */, u32(0), ascii(assetId));
    const itemBox = boxRawType(u32(1), dataBox);
    const ilst = box('ilst', itemBox);
    return box('meta', hdlr, keys, ilst);
}

/**
 * Build Apple's timed metadata track (`mebx` / `com.apple.quicktime.still-image-time`, SInt8 = 0)
 * matching Apple AVFoundation's exact QuickTime atom hierarchy.
 */
function buildStillImageMetadataTrack(
    totalDuration: number,
    timescale: number,
    stillStartTicks: number,
    stillDurationTicks: number,
    metaSampleOffset: number,
    metaSampleSize: number,
): Uint8Array {
    const matrix = concatBytes([
        u32(0x00010000), u32(0), u32(0),
        u32(0), u32(0x00010000), u32(0),
        u32(0), u32(0), u32(0x40000000),
    ]);

    const tkhd = fullBox(
        'tkhd', 0, 0x00000f,
        u32(0),
        u32(0),
        u32(2),                // track_ID = 2
        u32(0),
        u32(totalDuration),
        new Uint8Array(8),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        matrix,
        u32(0),
        u32(0),
    );

    // Edit list positions the timed metadata sample at `stillStartTicks` for `stillDurationTicks`
    const elstEntries: Uint8Array[] = [];
    if (stillStartTicks > 0) {
        elstEntries.push(
            u32(stillStartTicks),
            u32(0xffffffff), // empty edit (-1)
            u32(0x00010000), // media_rate = 1.0
        );
    }
    elstEntries.push(
        u32(stillDurationTicks),
        u32(0),          // media_time = 0
        u32(0x00010000), // media_rate = 1.0
    );
    const elstCount = stillStartTicks > 0 ? 2 : 1;
    const elst = fullBox('elst', 0, 0, u32(elstCount), ...elstEntries);
    const edts = box('edts', elst);

    const mdhd = fullBox(
        'mdhd', 0, 0,
        u32(0),
        u32(0),
        u32(timescale),
        u32(stillDurationTicks),
        u16(0x55c4),
        u16(0),
    );

    const mediaHdlr = fullBox(
        'hdlr', 0, 0,
        ascii('mhlr'),
        ascii('meta'),
        ascii('appl'),
        u32(1),
        u32(0),
        pascalString('Core Media Metadata'),
    );

    const gmin = fullBox(
        'gmin', 0, 0,
        u16(0x0040),
        u16(0x8000), u16(0x8000), u16(0x8000),
        u16(0),
        u16(0),
    );
    const gmhd = box('gmhd', gmin);

    const dataHdlr = fullBox(
        'hdlr', 0, 0,
        ascii('dhlr'),
        ascii('alis'),
        ascii('appl'),
        u32(0),
        u32(0),
        pascalString('Core Media Data Handler'),
    );
    const alisBox = fullBox('alis', 0, 1);
    const dref = fullBox('dref', 0, 0, u32(1), alisBox);
    const dinf = box('dinf', dref);

    // Boxed metadata sample entry (`mebx`) declaring local key 1 = mdta/com.apple.quicktime.still-image-time (SInt8 = 65)
    const keyd = box('keyd', ascii('mdta'), ascii('com.apple.quicktime.still-image-time'));
    const dtyp = box('dtyp', u32(0), u32(65)); // 65 (0x41) = kCMMetadataBaseDataType_SInt8
    const localKeyBox = boxRawType(u32(1), keyd, dtyp);
    const mebxKeys = box('keys', localKeyBox);
    const mebx = box('mebx', new Uint8Array(6), u16(1), mebxKeys);
    const stsd = fullBox('stsd', 0, 0, u32(1), mebx);

    const stts = fullBox('stts', 0, 0, u32(1), u32(1), u32(stillDurationTicks));
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(metaSampleSize), u32(1));
    const stco = fullBox('stco', 0, 0, u32(1), u32(metaSampleOffset));

    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', gmhd, dataHdlr, dinf, stbl);
    const mdia = box('mdia', mdhd, mediaHdlr, minf);
    return box('trak', tkhd, edts, mdia);
}

/**
 * Mux H.264 video samples into a QuickTime `.mov` with Apple Live Photo metadata:
 * - `ftyp = qt  `
 * - `moov/meta`: `com.apple.quicktime.content.identifier` = `assetId`
 * - Timed `mebx` metadata track: `com.apple.quicktime.still-image-time` (SInt8 = 0) at `stillImageTimeSec`
 */
export function muxH264ToQuickTimeLiveMov(options: QuickTimeLiveMovOptions): Uint8Array {
    const { width, height, timescale = 90_000, samples, assetId } = options;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
        throw new Error('MP4_INVALID_DIMENSIONS');
    }
    if (!samples.length) {
        throw new Error('MP4_NO_SAMPLES');
    }
    const cleanAssetId = assetId.trim();
    if (!cleanAssetId) {
        throw new Error('MOV_MISSING_ASSET_ID');
    }

    const { normalized, avcC } = normalizeSamplesAndConfig(samples, options.avcDecoderConfig);
    const totalDuration = normalized.reduce((sum, s) => sum + Math.max(1, Math.round(s.duration)), 0);
    const stillStartTicks = Math.min(
        Math.max(0, Math.round(options.stillImageTimeSec * timescale)),
        Math.max(0, totalDuration - 1),
    );
    const stillDurationTicks = Math.max(1, totalDuration - stillStartTicks);

    // 9-byte Apple boxed metadata sample: size(9) + localKeyId(1) + SInt8(0)
    const metaSamplePayload = concatBytes([u32(9), u32(1), Uint8Array.of(0)]);
    const totalVideoBytes = normalized.reduce((sum, s) => sum + s.data.byteLength, 0);

    const ftyp = box('ftyp', ascii('qt  '), u32(0), ascii('qt  '));
    const liveMeta = buildQuickTimeLiveMeta(cleanAssetId);

    const buildLiveMoov = (videoOffset: number, metaOffset: number): Uint8Array => {
        // Build base video moov (mvhd + video trak), then bump mvhd next_track_ID to 3 and append metadata trak + moov/meta
        const baseMoov = buildMoov(width, height, timescale, avcC, normalized, videoOffset);
        // baseMoov = [8B moov header][mvhd][video trak]
        const mvhdSize = (
            ((baseMoov[8] << 24) >>> 0)
            | (baseMoov[9] << 16)
            | (baseMoov[10] << 8)
            | baseMoov[11]
        ) >>> 0;
        const mvhd = baseMoov.slice(8, 8 + mvhdSize);
        // Set mvhd next_track_ID (last 4 bytes) to 3
        mvhd.set(u32(3), mvhd.byteLength - 4);
        const videoTrak = baseMoov.subarray(8 + mvhdSize);
        const metaTrak = buildStillImageMetadataTrack(
            totalDuration,
            timescale,
            stillStartTicks,
            stillDurationTicks,
            metaOffset,
            metaSamplePayload.byteLength,
        );
        return box('moov', mvhd, videoTrak, metaTrak, liveMeta);
    };

    const draftMoov = buildLiveMoov(0, 0);
    const videoPayloadOffset = ftyp.byteLength + draftMoov.byteLength + 8;
    const metaPayloadOffset = videoPayloadOffset + totalVideoBytes;
    const moov = buildLiveMoov(videoPayloadOffset, metaPayloadOffset);
    const mdat = box('mdat', ...normalized.map((s) => s.data), metaSamplePayload);

    return concatBytes([ftyp, moov, mdat]);
}

/** Mux H.264 encoded video samples into a fast-start MP4 file (`ftyp` + `moov` + `mdat`). */
export function muxH264ToMp4(options: Mp4MuxOptions): Uint8Array {
    const { width, height, timescale = 90_000, samples } = options;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
        throw new Error('MP4_INVALID_DIMENSIONS');
    }
    if (!samples.length) {
        throw new Error('MP4_NO_SAMPLES');
    }

    const { normalized, avcC } = normalizeSamplesAndConfig(samples, options.avcDecoderConfig);

    const ftyp = box(
        'ftyp',
        ascii('isom'),
        u32(0x00000200),
        ascii('isom'),
        ascii('iso2'),
        ascii('avc1'),
        ascii('mp41'),
    );

    // Two-pass moov build so stco carries the exact byte offset of mdat payload (ftyp + moov + 8)
    const draftMoov = buildMoov(width, height, timescale, avcC, normalized, 0, options.coverImage);
    const mdatPayloadOffset = ftyp.byteLength + draftMoov.byteLength + 8;
    const moov = buildMoov(width, height, timescale, avcC, normalized, mdatPayloadOffset, options.coverImage);
    const mdat = box('mdat', ...normalized.map((s) => s.data));

    return concatBytes([ftyp, moov, mdat]);
}
