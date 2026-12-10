/**
 * Pure-TypeScript Apple iOS Live Photo builder.
 *
 * An iOS Live Photo is a paired still image (.jpg) + QuickTime movie (.mov) sharing:
 * 1. The same base filename (e.g. `route-live.jpg` + `route-live.mov`).
 * 2. The exact same uppercase UUID in:
 *    - Still JPEG: EXIF APP1 -> ExifIFD -> Apple MakerNote (`Apple iOS\0\0\x01MM`) tag `0x0011` (17).
 *    - Companion MOV: `moov/meta` key `com.apple.quicktime.content.identifier` (mdta UTF-8),
 *      plus a timed `mebx` metadata track carrying `com.apple.quicktime.still-image-time` (SInt8).
 */

function encodeAscii(text: string): Uint8Array {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
}

function u16be(value: number): Uint8Array {
    return Uint8Array.of((value >>> 8) & 0xff, value & 0xff);
}

function u32be(value: number): Uint8Array {
    return Uint8Array.of(
        (value >>> 24) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 8) & 0xff,
        value & 0xff,
    );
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

function ifdEntry(tag: number, type: number, count: number, valueOrOffset: number): Uint8Array {
    return concatBytes([u16be(tag), u16be(type), u32be(count), u32be(valueOrOffset)]);
}

/** Generate a standard uppercase RFC 4122 UUID v4 for Apple Live Photo pairing. */
export function generateLivePhotoAssetId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID().toUpperCase();
    }
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Build the Apple iOS MakerNote binary payload containing tag `0x0011` (`AssetIdentifier` / tag 17).
 * Exact structure verified against Apple ImageIO (`kCGImagePropertyMakerAppleDictionary`).
 */
export function buildAppleLivePhotoMakerNote(assetId: string): Uint8Array {
    const cleanId = assetId.trim();
    if (!cleanId) throw new Error('IOS_LIVE_PHOTO_INVALID_ASSET_ID');

    const uuidBytes = encodeAscii(`${cleanId}\0`);
    // Header (14B): "Apple iOS\0" (10B) + version 0x0001 (2B) + byte order "MM" (2B)
    // IFD (18B): entryCount=1 (2B) + 1 entry (12B) + nextIfd=0 (4B) -> UUID starts at MakerNote offset 32 (0x20)
    const header = concatBytes([
        encodeAscii('Apple iOS\0'),
        u16be(1),
        encodeAscii('MM'),
    ]);
    const dataOffset = header.byteLength + 2 + 12 + 4; // 32
    const ifd = concatBytes([
        u16be(1),
        ifdEntry(0x0011, 2 /* ASCII */, uuidBytes.byteLength, dataOffset),
        u32be(0),
    ]);
    return concatBytes([header, ifd, uuidBytes]);
}

/** Build a minimal standards-compliant EXIF APP1 (`FF E1`) segment carrying Apple MakerNote tag `0x0011`. */
export function buildAppleLivePhotoExifSegment(assetId: string, width?: number, height?: number): Uint8Array {
    const makerNote = buildAppleLivePhotoMakerNote(assetId);
    const hasDims = Boolean(width && height && Number.isFinite(width) && Number.isFinite(height));

    // TIFF Header (8B): "MM", 0x002A, IFD0 offset = 8
    // IFD0 (18B): count=1 (2B) + ExifIFD pointer 0x8769 (12B) + next=0 (4B) -> ExifIFD starts at TIFF offset 26
    const exifIfdOffset = 8 + 2 + 12 + 4; // 26
    const exifEntryCount = hasDims ? 3 : 1;
    // MakerNote data starts immediately after ExifIFD (count 2B + entries * 12B + next 4B)
    const makerNoteOffset = exifIfdOffset + 2 + exifEntryCount * 12 + 4;

    const exifEntries: Uint8Array[] = [
        ifdEntry(0x927c, 7 /* UNDEFINED */, makerNote.byteLength, makerNoteOffset),
    ];
    if (hasDims && width && height) {
        exifEntries.push(
            ifdEntry(0xa002, 4 /* LONG */, 1, Math.round(width)),
            ifdEntry(0xa003, 4 /* LONG */, 1, Math.round(height)),
        );
    }

    const tiffBody = concatBytes([
        encodeAscii('MM'),
        u16be(42),
        u32be(8),
        // IFD0
        u16be(1),
        ifdEntry(0x8769, 4 /* LONG */, 1, exifIfdOffset),
        u32be(0),
        // ExifIFD
        u16be(exifEntryCount),
        ...exifEntries,
        u32be(0),
        // MakerNote payload
        makerNote,
    ]);

    const exifPrefix = encodeAscii('Exif\0\0');
    const payloadLength = 2 + exifPrefix.byteLength + tiffBody.byteLength;
    if (payloadLength > 0xffff) {
        throw new Error('IOS_LIVE_PHOTO_EXIF_TOO_LARGE');
    }
    return concatBytes([
        Uint8Array.of(0xff, 0xe1),
        u16be(payloadLength),
        exifPrefix,
        tiffBody,
    ]);
}

function isExifApp1(jpeg: Uint8Array, offset: number, segLen: number): boolean {
    if (segLen < 8 || offset + 10 > jpeg.byteLength) return false;
    return (
        jpeg[offset + 4] === 0x45 // E
        && jpeg[offset + 5] === 0x78 // x
        && jpeg[offset + 6] === 0x69 // i
        && jpeg[offset + 7] === 0x66 // f
        && jpeg[offset + 8] === 0x00
        && jpeg[offset + 9] === 0x00
    );
}

/**
 * Inject Apple Live Photo EXIF (`MakerNote 0x0011 = assetId`) into a JPEG,
 * preserving any leading APP0/JFIF header and replacing any stale EXIF APP1 block.
 */
export function injectAppleLivePhotoExif(
    coverJpeg: Uint8Array,
    assetId: string,
    width?: number,
    height?: number,
): Uint8Array {
    if (coverJpeg.byteLength < 4 || coverJpeg[0] !== 0xff || coverJpeg[1] !== 0xd8) {
        throw new Error('IOS_LIVE_PHOTO_INVALID_JPEG');
    }

    const exifSegment = buildAppleLivePhotoExifSegment(assetId, width, height);
    const parts: Uint8Array[] = [coverJpeg.subarray(0, 2)]; // SOI (FF D8)

    let offset = 2;
    let inserted = false;
    while (offset + 4 <= coverJpeg.byteLength && coverJpeg[offset] === 0xff) {
        const marker = coverJpeg[offset + 1];
        // Stop scanning at SOS (0xDA) or EOI (0xD9) or non-segment markers
        if (marker === 0xda || marker === 0xd9) break;
        const segLen = (coverJpeg[offset + 2] << 8) | coverJpeg[offset + 3];
        if (segLen < 2 || offset + 2 + segLen > coverJpeg.byteLength) break;

        if (marker === 0xe0) {
            // Preserve leading APP0/JFIF segment right after SOI
            parts.push(coverJpeg.subarray(offset, offset + 2 + segLen));
            offset += 2 + segLen;
            continue;
        }
        if (marker === 0xe1 && isExifApp1(coverJpeg, offset, segLen)) {
            // Replace existing EXIF APP1 cleanly
            if (!inserted) {
                parts.push(exifSegment);
                inserted = true;
            }
            offset += 2 + segLen;
            continue;
        }
        break;
    }

    if (!inserted) {
        parts.push(exifSegment);
    }
    parts.push(coverJpeg.subarray(offset));
    return concatBytes(parts);
}

export interface IosLivePhotoPackage {
    zipBytes: Uint8Array;
    jpgBytes: Uint8Array;
    movBytes: Uint8Array;
    assetId: string;
    jpgFileName: string;
    movFileName: string;
    zipFileName: string;
}

function u16le(value: number): Uint8Array {
    return Uint8Array.of(value & 0xff, (value >>> 8) & 0xff);
}

function u32le(value: number): Uint8Array {
    return Uint8Array.of(
        value & 0xff,
        (value >>> 8) & 0xff,
        (value >>> 16) & 0xff,
        (value >>> 24) & 0xff,
    );
}

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(data: Uint8Array): number {
    let crc = 0xffffffff;
    for (let i = 0; i < data.byteLength; i++) {
        crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function currentDosDateTime(): { dosTime: number; dosDate: number } {
    const now = new Date();
    const year = Math.min(2107, Math.max(1980, now.getFullYear()));
    const dosTime = ((now.getHours() & 0x1f) << 11)
        | ((now.getMinutes() & 0x3f) << 5)
        | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9)
        | (((now.getMonth() + 1) & 0x0f) << 5)
        | (now.getDate() & 0x1f);
    return { dosTime, dosDate };
}

/** Build a standards-compliant uncompressed (STORE) ZIP with UTF-8 filename flag (0x0800) for macOS/iOS/Windows. */
function buildUtf8StoreZip(entries: ReadonlyArray<{ name: string; data: Uint8Array }>): Uint8Array {
    const encoder = new TextEncoder();
    const { dosTime, dosDate } = currentDosDateTime();
    const localParts: Uint8Array[] = [];
    const centralParts: Uint8Array[] = [];
    let localOffset = 0;

    for (const entry of entries) {
        const nameBytes = encoder.encode(entry.name);
        const checksum = crc32(entry.data);
        const size = entry.data.byteLength;
        const utf8Flag = 0x0800;

        const localHeader = concatBytes([
            u32le(0x04034b50), // Local file header signature
            u16le(20),         // Version needed (2.0)
            u16le(utf8Flag),   // UTF-8 filename encoding
            u16le(0),          // Compression method: STORE
            u16le(dosTime),
            u16le(dosDate),
            u32le(checksum),
            u32le(size),
            u32le(size),
            u16le(nameBytes.byteLength),
            u16le(0),          // Extra field length
            nameBytes,
        ]);
        localParts.push(localHeader, entry.data);

        const centralHeader = concatBytes([
            u32le(0x02014b50), // Central directory header signature
            u16le(0x0314),     // Version made by: UNIX (3) + ZIP 2.0 (20) so BSD unzip preserves UTF-8
            u16le(20),         // Version needed
            u16le(utf8Flag),   // UTF-8 filename encoding
            u16le(0),          // Compression method: STORE
            u16le(dosTime),
            u16le(dosDate),
            u32le(checksum),
            u32le(size),
            u32le(size),
            u16le(nameBytes.byteLength),
            u16le(0),          // Extra field length
            u16le(0),          // Comment length
            u16le(0),          // Disk number start
            u16le(0),          // Internal file attributes
            u32le(0x81a40000), // External file attributes: regular file 0644
            u32le(localOffset),
            nameBytes,
        ]);
        centralParts.push(centralHeader);
        localOffset += localHeader.byteLength + size;
    }

    const centralDir = concatBytes(centralParts);
    const eocd = concatBytes([
        u32le(0x06054b50), // End of central directory signature
        u16le(0),          // Disk number
        u16le(0),          // Start disk
        u16le(entries.length),
        u16le(entries.length),
        u32le(centralDir.byteLength),
        u32le(localOffset),
        u16le(0),          // Comment length
    ]);

    return concatBytes([...localParts, centralDir, eocd]);
}

/**
 * Package a paired iOS Live Photo (`<baseName>-live.jpg` + `<baseName>-live.mov`) into an uncompressed ZIP bundle
 * so iOS / macOS users can unzip and AirDrop or import both files directly into Apple Photos.
 */
export function buildIosLivePhotoZip(
    coverJpeg: Uint8Array,
    movBytes: Uint8Array,
    baseName: string,
    assetId: string,
    width?: number,
    height?: number,
): IosLivePhotoPackage {
    if (movBytes.byteLength < 32) {
        throw new Error('IOS_LIVE_PHOTO_INVALID_MOV');
    }
    const cleanBase = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().slice(0, 80) || 'route';
    const jpgBytes = injectAppleLivePhotoExif(coverJpeg, assetId, width, height);
    const jpgFileName = `${cleanBase}-live.jpg`;
    const movFileName = `${cleanBase}-live.mov`;
    const zipFileName = `${cleanBase}-ios-live.zip`;

    // Use STORE (uncompressed) with UTF-8 flag (0x0800) so CJK filenames extract cleanly on macOS, iOS Files, and Windows.
    const zipBytes = buildUtf8StoreZip([
        { name: jpgFileName, data: jpgBytes },
        { name: movFileName, data: movBytes },
    ]);

    return {
        zipBytes,
        jpgBytes,
        movBytes,
        assetId,
        jpgFileName,
        movFileName,
        zipFileName,
    };
}
