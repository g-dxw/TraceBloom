/**
 * Pure-TypeScript Android Motion Photo (single-file .jpg) builder.
 * Embeds standard Google Camera Motion Photo XMP (v2 Container:Directory + v1 MicroVideo fallback)
 * into a cover JPEG and appends the H.264 MP4 stream directly after the JPEG EOI marker.
 * Recognized natively as a Live / Motion Photo on Android (Xiaomi, OPPO, vivo, Samsung, Pixel, Google Photos).
 */

const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';

function encodeUtf8(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

/** Build dual-compatible Motion Photo XMP (Android 11+ GContainer Directory + legacy GCamera MicroVideo). */
export function buildMotionPhotoXmp(mp4ByteLength: number, presentationTimestampUs: number): string {
    const safeLength = Math.max(1, Math.round(mp4ByteLength));
    const safeTimestamp = Math.max(0, Math.round(presentationTimestampUs));
    return [
        '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="TraceBloom">',
        '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
        '    <rdf:Description rdf:about=""',
        '      xmlns:GCamera="http://ns.google.com/photos/1.0/camera/"',
        '      xmlns:Container="http://ns.google.com/photos/1.0/container/"',
        '      xmlns:Item="http://ns.google.com/photos/1.0/container/item/"',
        '      GCamera:MotionPhoto="1"',
        '      GCamera:MotionPhotoVersion="1"',
        `      GCamera:MotionPhotoPresentationTimestampUs="${safeTimestamp}"`,
        '      GCamera:MicroVideo="1"',
        '      GCamera:MicroVideoVersion="1"',
        `      GCamera:MicroVideoOffset="${safeLength}"`,
        `      GCamera:MicroVideoPresentationTimestampUs="${safeTimestamp}">`,
        '      <Container:Directory>',
        '        <rdf:Seq>',
        '          <rdf:li rdf:parseType="Resource">',
        '            <Container:Item',
        '              Item:Mime="image/jpeg"',
        '              Item:Semantic="Primary"',
        '              Item:Length="0"',
        '              Item:Padding="0"/>',
        '          </rdf:li>',
        '          <rdf:li rdf:parseType="Resource">',
        '            <Container:Item',
        '              Item:Mime="video/mp4"',
        '              Item:Semantic="MotionPhoto"',
        `              Item:Length="${safeLength}"`,
        '              Item:Padding="0"/>',
        '          </rdf:li>',
        '        </rdf:Seq>',
        '      </Container:Directory>',
        '    </rdf:Description>',
        '  </rdf:RDF>',
        '</x:xmpmeta>',
    ].join('\n');
}

function buildXmpApp1Segment(xmpXml: string): Uint8Array {
    const headerBytes = encodeUtf8(XMP_HEADER);
    const bodyBytes = encodeUtf8(xmpXml);
    const segmentPayloadLength = 2 + headerBytes.byteLength + bodyBytes.byteLength;
    if (segmentPayloadLength > 0xffff) {
        throw new Error('MOTION_PHOTO_XMP_TOO_LARGE');
    }
    const segment = new Uint8Array(2 + segmentPayloadLength);
    segment[0] = 0xff;
    segment[1] = 0xe1; // APP1
    segment[2] = (segmentPayloadLength >>> 8) & 0xff;
    segment[3] = segmentPayloadLength & 0xff;
    segment.set(headerBytes, 4);
    segment.set(bodyBytes, 4 + headerBytes.byteLength);
    return segment;
}

/**
 * Find the safe insertion offset in a JPEG right after SOI (FF D8) and any leading APP0/JFIF/EXIF headers,
 * so viewers that expect APP0/JFIF immediately after FF D8 stay 100% happy.
 */
function findXmpInsertOffset(jpeg: Uint8Array): number {
    if (jpeg.byteLength < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
        throw new Error('MOTION_PHOTO_INVALID_JPEG');
    }
    let offset = 2;
    while (offset + 4 <= jpeg.byteLength && jpeg[offset] === 0xff) {
        const marker = jpeg[offset + 1];
        // Skip leading APP0 (JFIF) or APP1 (EXIF) segment before inserting our XMP APP1
        if (marker === 0xe0 || marker === 0xe1) {
            const segLen = (jpeg[offset + 2] << 8) | jpeg[offset + 3];
            if (segLen < 2 || offset + 2 + segLen > jpeg.byteLength) break;
            offset += 2 + segLen;
            continue;
        }
        break;
    }
    return offset;
}

/**
 * Combine a cover JPEG and an H.264 MP4 byte stream into a single Android Motion Photo `.jpg`.
 */
export function buildAndroidMotionPhotoJpg(
    coverJpeg: Uint8Array,
    mp4Bytes: Uint8Array,
    presentationTimestampUs = 0,
): Uint8Array {
    if (coverJpeg.byteLength < 4 || coverJpeg[0] !== 0xff || coverJpeg[1] !== 0xd8) {
        throw new Error('MOTION_PHOTO_INVALID_JPEG');
    }
    if (mp4Bytes.byteLength < 16) {
        throw new Error('MOTION_PHOTO_INVALID_MP4');
    }

    const insertAt = findXmpInsertOffset(coverJpeg);
    const xmpSegment = buildXmpApp1Segment(buildMotionPhotoXmp(mp4Bytes.byteLength, presentationTimestampUs));

    const totalBytes = coverJpeg.byteLength + xmpSegment.byteLength + mp4Bytes.byteLength;
    const output = new Uint8Array(totalBytes);
    output.set(coverJpeg.subarray(0, insertAt), 0);
    output.set(xmpSegment, insertAt);
    output.set(coverJpeg.subarray(insertAt), insertAt + xmpSegment.byteLength);
    output.set(mp4Bytes, coverJpeg.byteLength + xmpSegment.byteLength);
    return output;
}
