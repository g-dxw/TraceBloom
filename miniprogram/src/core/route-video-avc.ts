import { isValidAvccPayload, type Mp4EncodedSample } from '../../../src/lib/route-frame/mp4-muxer';

const MAX_RECORDING_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_SAMPLES = 10_000;
const UINT32_RANGE = 0x1_0000_0000;
const INT32_MIN = -0x8000_0000;
const INT32_MAX = 0x7fff_ffff;
const IDENTITY_MATRIX = [0x1_0000, 0, 0, 0, 0x1_0000, 0, 0, 0, 0x4000_0000];

interface Box {
    kind: string;
    data: number;
    end: number;
}

function invalid(detail: string): never {
    throw new Error('MINIAPP_IOS_LIVE_PHOTO_INVALID_MP4', { cause: detail });
}

function unsupported(detail: string): never {
    throw new Error('MINIAPP_IOS_LIVE_PHOTO_UNSUPPORTED', { cause: detail });
}

class Mp4File {
    private readonly view: DataView;

    constructor(readonly bytes: Uint8Array) {
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    u16(offset: number): number { return this.view.getUint16(offset); }
    u32(offset: number): number { return this.view.getUint32(offset); }
    i32(offset: number): number { return this.view.getInt32(offset); }
    u64(offset: number): number { return this.u32(offset) * UINT32_RANGE + this.u32(offset + 4); }
    i64(offset: number): number { return this.i32(offset) * UINT32_RANGE + this.u32(offset + 4); }

    fourcc(offset: number): string {
        return String.fromCharCode(...this.bytes.subarray(offset, offset + 4));
    }

    boxes(start: number, end: number): Box[] {
        const boxes: Box[] = [];
        let offset = start;
        while (offset < end) {
            if (end - offset < 8 || boxes.length >= MAX_VIDEO_SAMPLES) invalid('box header');
            const shortSize = this.u32(offset);
            const headerSize = shortSize === 1 ? 16 : 8;
            if (end - offset < headerSize) invalid('extended box header');
            const size = shortSize === 1 ? this.u64(offset + 8) : shortSize || end - offset;
            if (!Number.isSafeInteger(size) || size < headerSize || size > end - offset) invalid('box size');
            boxes.push({ kind: this.fourcc(offset + 4), data: offset + headerSize, end: offset + size });
            offset += size;
        }
        return boxes;
    }

    children(box: Box): Box[] {
        return this.boxes(box.data, box.end);
    }

    length(box: Box, minimum: number): void {
        if (box.end - box.data < minimum) invalid(box.kind);
    }

    table(box: Box, stride: number, header = 8): { count: number; start: number } {
        this.length(box, header);
        const count = this.u32(box.data + header - 4);
        if (count > MAX_VIDEO_SAMPLES || box.end - box.data !== header + count * stride) invalid(box.kind);
        return { count, start: box.data + header };
    }

    timedHeader(box: Box): { timescale: number; duration: number } {
        this.length(box, 20);
        const version = this.bytes[box.data];
        if (version !== 0 && version !== 1) unsupported(box.kind + ' version');
        if (version === 1) this.length(box, 32);
        const timescale = this.u32(box.data + (version === 1 ? 20 : 12));
        const duration = version === 1 ? this.u64(box.data + 24) : this.u32(box.data + 16);
        if (!timescale || !Number.isSafeInteger(duration) || duration === 0) invalid(box.kind);
        return { timescale, duration };
    }
}

function optional(boxes: Box[], kind: string): Box | undefined {
    const matches = boxes.filter(box => box.kind === kind);
    if (matches.length > 1) invalid('duplicate ' + kind);
    return matches[0];
}

function required(boxes: Box[], kind: string): Box {
    return optional(boxes, kind) ?? invalid('missing ' + kind);
}

function readSampleDescription(file: Mp4File, box: Box) {
    file.length(box, 8);
    if (file.u32(box.data + 4) !== 1) unsupported('multiple sample descriptions');
    const entries = file.boxes(box.data + 8, box.end);
    if (entries.length !== 1) invalid('sample descriptions');
    const [entry] = entries;
    if (entry.kind !== 'avc1') unsupported('expected AVC video');
    file.length(entry, 78);
    if (file.u16(entry.data + 6) !== 1) unsupported('external sample reference');

    const width = file.u16(entry.data + 24);
    const height = file.u16(entry.data + 26);
    if (width < 2 || height < 2 || width % 2 || height % 2 || Math.max(width, height) > 1280) {
        unsupported('recording dimensions');
    }
    const extensions = file.boxes(entry.data + 78, entry.end);
    const config = required(extensions, 'avcC');
    const avcDecoderConfig = file.bytes.subarray(config.data, config.end);
    if (avcDecoderConfig.byteLength < 7 || avcDecoderConfig[0] !== 1) invalid('AVC configuration');
    if (![66, 77, 88, 100].includes(avcDecoderConfig[1]) || (avcDecoderConfig[4] & 3) !== 3) {
        unsupported('AVC profile or NAL unit length');
    }

    let offset = 6;
    function checkParameterSets(count: number, type: number) {
        if (!count) invalid('missing AVC parameter set');
        for (let index = 0; index < count; index += 1) {
            if (offset + 2 > avcDecoderConfig.length) invalid('short AVC parameter set length');
            const length = (avcDecoderConfig[offset] << 8) + avcDecoderConfig[offset + 1];
            offset += 2;
            if (!length || offset + length > avcDecoderConfig.length || (avcDecoderConfig[offset] & 31) !== type) {
                invalid('AVC parameter set');
            }
            offset += length;
        }
    }
    checkParameterSets(avcDecoderConfig[5] & 31, 7);
    checkParameterSets(avcDecoderConfig[offset++], 8);

    const aspect = optional(extensions, 'pasp');
    if (aspect) {
        file.length(aspect, 8);
        if (file.u32(aspect.data) !== file.u32(aspect.data + 4) || file.u32(aspect.data) === 0) unsupported('non-square pixels');
    }
    if (optional(extensions, 'clap') || optional(extensions, 'sinf')) unsupported('cropped or protected video');
    return { width, height, avcDecoderConfig };
}

function readRunValues(file: Mp4File, box: Box, sampleCount: number, signed: boolean): number[] {
    const { count, start } = file.table(box, 8);
    const values: number[] = [];
    for (let index = 0; index < count; index += 1) {
        const entry = start + index * 8;
        const repetitions = file.u32(entry);
        const value = signed ? file.i32(entry + 4) : file.u32(entry + 4);
        if (!repetitions || values.length + repetitions > sampleCount) invalid(box.kind + ' count');
        for (let item = 0; item < repetitions; item += 1) values.push(value);
    }
    if (values.length !== sampleCount) invalid(box.kind + ' mismatch');
    return values;
}

function readEditStart(file: Mp4File, edit: Box | undefined, movieTimescale: number, expectedDuration: number): number {
    if (!edit) return 0;
    const list = required(file.children(edit), 'elst');
    file.length(list, 8);
    const version = file.bytes[list.data];
    if (version !== 0 && version !== 1) unsupported('edit list version');
    const { count, start } = file.table(list, version === 1 ? 20 : 12);
    if (count !== 1) unsupported('complex video edit list');
    const duration = version === 1 ? file.u64(start) : file.u32(start);
    const mediaStart = version === 1 ? file.i64(start + 8) : file.i32(start + 4);
    const rate = file.u32(start + (version === 1 ? 16 : 8));
    if (!Number.isSafeInteger(mediaStart) || mediaStart < 0 || duration === 0 || rate !== 0x1_0000
        || Math.abs(duration - expectedDuration * movieTimescale) > 1) {
        unsupported('trimmed or scaled video edit');
    }
    return mediaStart;
}

function readSamples(
    file: Mp4File,
    tables: Box[],
    mediaData: Box[],
    movieTimescale: number,
    media: { timescale: number; duration: number },
    edit: Box | undefined,
): Mp4EncodedSample[] {
    if (optional(tables, 'stz2')) unsupported('compact sample sizes');
    const sizeBox = required(tables, 'stsz');
    file.length(sizeBox, 12);
    const uniformSize = file.u32(sizeBox.data + 4);
    const { count: sampleCount, start: sizes } = file.table(sizeBox, uniformSize ? 0 : 4, 12);
    if (!sampleCount) invalid('empty recording');
    const durations = readRunValues(file, required(tables, 'stts'), sampleCount, false);
    if (durations.some(duration => duration === 0)) invalid('zero frame duration');

    const composition = optional(tables, 'ctts');
    const version = composition ? file.bytes[composition.data] : 0;
    if (version !== 0 && version !== 1) unsupported('composition table version');
    const presentation = composition ? readRunValues(file, composition, sampleCount, version === 1) : undefined;
    let decodeTime = 0;
    let firstPresentation = Infinity;
    let endPresentation = 0;
    for (const [index, duration] of durations.entries()) {
        const pts = decodeTime + (presentation?.[index] ?? 0);
        firstPresentation = Math.min(firstPresentation, pts);
        endPresentation = Math.max(endPresentation, pts + duration);
        decodeTime += duration;
    }
    if (decodeTime >= UINT32_RANGE || decodeTime !== media.duration) unsupported('media duration');
    const presentationStart = readEditStart(file, edit, movieTimescale, decodeTime / media.timescale);
    if (firstPresentation !== presentationStart || endPresentation !== presentationStart + decodeTime) unsupported('presentation timeline');

    const sync = optional(tables, 'stss');
    const keyFrames = new Set<number>();
    if (sync) {
        const { count, start } = file.table(sync, 4);
        for (let index = 0; index < count; index += 1) {
            const frame = file.u32(start + index * 4);
            if (frame < 1 || frame > sampleCount || keyFrames.has(frame)) invalid('sync frame index');
            keyFrames.add(frame);
        }
        if (!keyFrames.has(1)) unsupported('first frame is not independently decodable');
    }

    const smallOffsets = optional(tables, 'stco');
    const longOffsets = optional(tables, 'co64');
    if (Boolean(smallOffsets) === Boolean(longOffsets)) invalid('expected one chunk-offset table');
    const offsetStride = smallOffsets ? 4 : 8;
    const { count: chunks, start: offsets } = file.table((smallOffsets ?? longOffsets)!, offsetStride);
    const { count: rules, start: chunkRules } = file.table(required(tables, 'stsc'), 12);
    if (!chunks || chunks > sampleCount || !rules || rules > chunks) invalid('chunk count');

    let previousChunk = 0;
    const chunkLayout = Array.from({ length: rules }, (_, index) => {
        const offset = chunkRules + index * 12;
        const first = file.u32(offset);
        const samples = file.u32(offset + 4);
        if (first <= previousChunk || first > chunks || (!index && first !== 1) || !samples || samples > sampleCount) invalid('chunk layout');
        if (file.u32(offset + 8) !== 1) unsupported('chunk sample description');
        previousChunk = first;
        return { first, samples };
    });

    const samples: Mp4EncodedSample[] = [];
    let rule = 0;
    let previousEnd = 0;
    for (let chunk = 1; chunk <= chunks; chunk += 1) {
        if (chunkLayout[rule + 1]?.first === chunk) rule += 1;
        const position = offsets + (chunk - 1) * offsetStride;
        let sampleOffset = smallOffsets ? file.u32(position) : file.u64(position);
        const region = mediaData.find(box => sampleOffset >= box.data && sampleOffset < box.end);
        if (!region || sampleOffset < previousEnd) invalid('chunk offset outside movie data');
        const samplesInChunk = chunkLayout[rule].samples;
        if (samples.length + samplesInChunk > sampleCount) invalid('chunk sample count');
        for (let index = 0; index < samplesInChunk; index += 1) {
            const frameIndex = samples.length;
            const size = uniformSize || file.u32(sizes + frameIndex * 4);
            const end = sampleOffset + size;
            if (!size || end > region.end) invalid('sample size');
            const data = file.bytes.subarray(sampleOffset, end);
            if (!isValidAvccPayload(data)) invalid('AVC sample payload');
            const compositionOffset = (presentation?.[frameIndex] ?? 0) - presentationStart;
            if (compositionOffset < INT32_MIN || compositionOffset > INT32_MAX) unsupported('composition offset range');
            samples.push({ data, duration: durations[frameIndex], isKey: !sync || keyFrames.has(frameIndex + 1), compositionOffset });
            sampleOffset = end;
        }
        previousEnd = sampleOffset;
    }
    if (samples.length !== sampleCount) invalid('sample count mismatch');
    return samples;
}

/** Extract a self-contained, single-track H.264 recording for the shared Apple MOV muxer. */
export function readMiniappRecordedAvc(bytes: Uint8Array) {
    if (bytes.byteLength > MAX_RECORDING_BYTES) unsupported('recording size limit');
    if (bytes.byteLength < 32) invalid('short file');
    const file = new Mp4File(bytes);
    const top = file.boxes(0, bytes.byteLength);
    if (top.some(box => box.kind === 'moof')) unsupported('fragmented recording');
    required(top, 'ftyp');
    const movie = file.children(required(top, 'moov'));
    const mediaData = top.filter(box => box.kind === 'mdat');
    if (!mediaData.length) invalid('missing movie data');
    const tracks = movie.filter(box => box.kind === 'trak');
    if (tracks.length !== 1 || optional(movie, 'mvex')) unsupported('expected a single unfragmented video track');

    const track = file.children(tracks[0]);
    const media = file.children(required(track, 'mdia'));
    const handler = required(media, 'hdlr');
    file.length(handler, 12);
    if (file.fourcc(handler.data + 8) !== 'vide') unsupported('unexpected media track');
    const header = required(track, 'tkhd');
    file.length(header, 1);
    const trackVersion = bytes[header.data];
    if (trackVersion !== 0 && trackVersion !== 1) unsupported('track header version');
    const matrix = trackVersion === 1 ? 52 : 40;
    file.length(header, matrix + IDENTITY_MATRIX.length * 4);
    if (IDENTITY_MATRIX.some((value, index) => file.u32(header.data + matrix + index * 4) !== value)) unsupported('rotated or scaled video');

    const sampleTable = file.children(required(file.children(required(media, 'minf')), 'stbl'));
    const description = readSampleDescription(file, required(sampleTable, 'stsd'));
    const movieTime = file.timedHeader(required(movie, 'mvhd'));
    const mediaTime = file.timedHeader(required(media, 'mdhd'));
    const samples = readSamples(file, sampleTable, mediaData, movieTime.timescale, mediaTime, optional(track, 'edts'));
    return { ...description, timescale: mediaTime.timescale, durationSec: mediaTime.duration / mediaTime.timescale, samples };
}
