import type { Element as XmlElement } from '@xmldom/xmldom';
import type { FrameTrackPhoto, FrameTrackPhotoSource } from './types';

export const MAX_TRACK_PHOTOS = 200;
const MAX_URL_LENGTH = 2048;

const IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|webp|gif|bmp|avif)(?:[?#]|$)/i;
const NON_IMAGE_EXTENSION_RE = /\.(?:mp3|m4a|wav|aac|amr|ogg|flac|mp4|mov|m4v|avi|mkv|webm|3gp|gpx|kml|kmz|tcx|fit|html?|php|asp|jsp|pdf|zip|rar|7z|txt|xml|json|js|css|svg)(?:[?#]|$)/i;
const NON_IMAGE_MIME_RE = /^(?:audio|video|text|application)\//i;
const IMAGE_MIME_RE = /^image\/(?:jpe?g|png|webp|gif|bmp|avif)/i;
const IMAGE_QUERY_HINT_RE = /(?:^|[?&])(?:x-image-process|x-oss-process|imageView2|imageMogr2)=/i;
const CLOUD_IMAGE_HOST_RE = /(?:^|\.)(?:aliyuncs\.com|myhuaweicloud\.com|myqcloud\.com|qiniucdn\.com|clouddn\.com|cos\.[^.]+\.myqcloud\.com)$/i;
const TWOBULU_MEDIA_PATH_RE = /^\/(?:f\/(?:d1|dn1|download|file|img|pic)|files?\/|pic\/|img\/|photo\/|upload\/|media\/|common\/file)/i;
const MAP_ICON_URL_RE = /^https?:\/\/maps\.google\.com\/mapfiles\/kml\//i;
const MEDIA_TEXT_HINT_RE = /^(?:媒体文件|图片|照片|photo|image|picture)$/i;
const EXTENDED_IMAGE_KEY_RE = /(?:pic|img|image|photo|media|file|big|center|thumb|origin|commn).*url|^(?:url|src|href|photo|image|pic)$/i;
const EXTENDED_NON_IMAGE_STYLE_RE = /audio|voice|video|music|sound/i;

export interface ParsedHttpUrl {
    scheme: 'http' | 'https';
    host: string;
    port: string;
    pathAndQuery: string;
    normalized: string;
    canonicalKey: string;
}

export interface TrackPhotoExtractionResult {
    photos: FrameTrackPhoto[];
    /** Relative paths referenced via <img src="..."> in KML, for optional KMZ hydration. */
    embeddedRefs: EmbeddedKmzImageRef[];
}

export interface EmbeddedKmzImageRef {
    path: string;
    title?: string;
    caption?: string;
    time?: number | null;
    lat?: number;
    lon?: number;
    elevation?: number | null;
}

interface RawPhotoCandidate {
    rawUrl: string;
    fromImgTag: boolean;
    mimeType?: string;
    linkText?: string;
    fieldName?: string;
    title?: string;
    caption?: string;
    time?: number | null;
    lat?: number;
    lon?: number;
    elevation?: number | null;
    source: FrameTrackPhotoSource;
}

function xmlChildren(element: XmlElement, name?: string): XmlElement[] {
    const result: XmlElement[] = [];
    for (let node = element.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 1) {
            const el = node as XmlElement;
            if (!name || el.localName === name) result.push(el);
        }
    }
    return result;
}

function xmlChild(element: XmlElement, name: string): XmlElement | undefined {
    return xmlChildren(element, name)[0];
}

function xmlText(element: XmlElement | undefined): string {
    return element?.textContent?.trim() ?? '';
}

function parseFiniteNumber(value: string | null | undefined): number | null {
    if (!value?.trim()) return null;
    const trimmed = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
}

function parseIsoTimestamp(value: string): number | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
        const ms = Date.parse(trimmed);
        return Number.isFinite(ms) ? ms : null;
    }
    return null;
}

function parseEpochMs(value: string): number | null {
    const num = parseFiniteNumber(value);
    if (num === null || !Number.isSafeInteger(num) || num < 946_684_800_000 || num > 4_102_444_800_000) {
        return null;
    }
    return num;
}

export function decodeHtmlEntities(input: string): string {
    return input
        .replace(/&amp;/gi, '&')
        .replace(/&#0*38;/g, '&')
        .replace(/&#x0*26;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*34;/g, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

/** Check whether a hostname belongs to 2bulu (e.g. down-files.2bulu.com, files.2bulu.com). */
export function is2buluPhotoHost(host: string): boolean {
    const lower = host.trim().toLowerCase();
    return lower === '2bulu.com' || (lower.endsWith('.2bulu.com') && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(lower));
}

/**
 * Clean, validate, and normalize an HTTP(S) photo URL without relying on DOM URL globals
 * so the same parser runs in browsers, Node, and WeChat miniapp bundles.
 */
export function parseTrackPhotoHttpUrl(raw: string): ParsedHttpUrl | null {
    if (!raw || raw.length > MAX_URL_LENGTH * 2) return null;
    let cleaned = decodeHtmlEntities(raw).trim();
    // Strip wrapping quotes, angle brackets, or CDATA tail markers.
    cleaned = cleaned.replace(/^["'<(\[]+/, '').replace(/(?:\]\]>|\]\]|["'>),;.!?\s])+$/g, '');
    if (!cleaned || cleaned.length > MAX_URL_LENGTH) return null;
    if (/[\x00-\x20\x7f\\]/.test(cleaned)) return null;

    const match = cleaned.match(/^(https?):\/\/([^/?#]+)(\/[^#]*)?(?:#.*)?$/i);
    if (!match) return null;

    let scheme = match[1].toLowerCase() as 'http' | 'https';
    const authority = match[2];
    const pathAndQuery = match[3] || '/';
    // Reject embedded credentials (`user:pass@host`) or malformed authorities.
    if (authority.includes('@')) return null;

    const hostPortMatch = authority.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/i);
    if (!hostPortMatch) return null;
    const host = hostPortMatch[1].toLowerCase();
    let port = hostPortMatch[2] ?? '';
    if (!host || host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;

    // Upgrade 2bulu media links from http:// to https:// (verified 301-upgraded upstream).
    if (scheme === 'http' && is2buluPhotoHost(host)) {
        scheme = 'https';
        if (port === '80') port = '';
    }
    if ((scheme === 'http' && port === '80') || (scheme === 'https' && port === '443')) {
        port = '';
    }
    if (port && port !== '80' && port !== '443') {
        // Keep custom ports only for valid numeric ranges (e.g. local dev/test fixtures).
        const portNum = Number(port);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
    }

    const hostWithPort = port ? `${host}:${port}` : host;
    const normalized = `${scheme}://${hostWithPort}${pathAndQuery}`;
    const canonicalKey = `${hostWithPort}${pathAndQuery}`;
    return { scheme, host, port, pathAndQuery, normalized, canonicalKey };
}

export function is2buluPhotoUrl(rawUrl: string): boolean {
    const parsed = parseTrackPhotoHttpUrl(rawUrl);
    return parsed !== null && is2buluPhotoHost(parsed.host);
}

/** Build the browser fetch/preview URL: 2bulu URLs go through our same-origin proxy to avoid CORS taint. */
export function resolveTrackPhotoRequestUrl(rawUrl: string, basePath = ''): { url: string; viaProxy: boolean } {
    if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(rawUrl)) {
        return { url: rawUrl, viaProxy: false };
    }
    const parsed = parseTrackPhotoHttpUrl(rawUrl);
    if (!parsed) return { url: rawUrl, viaProxy: false };
    if (is2buluPhotoHost(parsed.host)) {
        const prefix = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
        return {
            url: `${prefix}/tools/route-frame/photo?url=${encodeURIComponent(parsed.normalized)}`,
            viaProxy: true,
        };
    }
    return { url: parsed.normalized, viaProxy: false };
}

export function isLikelyImageUrl(
    parsed: ParsedHttpUrl,
    hints: { fromImgTag?: boolean; mimeType?: string; linkText?: string; fieldName?: string } = {},
): boolean {
    const { fromImgTag = false, mimeType = '', linkText = '', fieldName = '' } = hints;
    const normalizedMime = mimeType.trim().toLowerCase();
    if (normalizedMime && NON_IMAGE_MIME_RE.test(normalizedMime)) return false;
    if (MAP_ICON_URL_RE.test(parsed.normalized)) return false;

    const pathOnly = parsed.pathAndQuery.split('?')[0];
    if (NON_IMAGE_EXTENSION_RE.test(pathOnly)) return false;

    if (normalizedMime && IMAGE_MIME_RE.test(normalizedMime)) return true;
    if (fromImgTag) return true;
    if (IMAGE_EXTENSION_RE.test(parsed.pathAndQuery)) return true;
    if (IMAGE_QUERY_HINT_RE.test(parsed.pathAndQuery)) return true;

    if (is2buluPhotoHost(parsed.host)) {
        // Reject bare homepage or share web pages on www.2bulu.com / 2bulu.com.
        if (pathOnly === '/' || /^\/(?:share|track)\//i.test(pathOnly)) return false;
        if (parsed.host === 'down-files.2bulu.com' || parsed.host === 'files.2bulu.com') {
            return true;
        }
        if (TWOBULU_MEDIA_PATH_RE.test(pathOnly) || /(?:^|[?&])downParams=/i.test(parsed.pathAndQuery)) {
            return true;
        }
        if (MEDIA_TEXT_HINT_RE.test(linkText.trim())) {
            return true;
        }
        return false;
    }

    if (CLOUD_IMAGE_HOST_RE.test(parsed.host) && pathOnly.length > 1) {
        return EXTENDED_IMAGE_KEY_RE.test(fieldName) || MEDIA_TEXT_HINT_RE.test(linkText.trim());
    }

    if (EXTENDED_IMAGE_KEY_RE.test(fieldName) && pathOnly.length > 1) {
        return true;
    }

    return false;
}

function cleanTitle(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const stripped = decodeHtmlEntities(value)
        .replace(/<[^>]*>/g, ' ')
        .replace(/https?:\/\/[^\s<>"']+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!stripped) return undefined;
    return stripped.slice(0, 80);
}

function cleanCaption(value: string | undefined, title?: string): string | undefined {
    if (!value) return undefined;
    const stripped = decodeHtmlEntities(value)
        .replace(/<[^>]*>/g, ' ')
        .replace(/https?:\/\/[^\s<>"']+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!stripped) return undefined;
    if (title && stripped.toLowerCase() === title.toLowerCase()) return undefined;
    return stripped.slice(0, 120);
}

/** Extract <img src="..."> URLs and plain HTTP(S) URLs from HTML / CDATA / text snippets. */
function extractUrlsFromMarkup(
    rawText: string,
    options: { collectRelativeImgPaths?: boolean } = {},
): { httpCandidates: Array<{ url: string; fromImgTag: boolean }>; relativeImgPaths: string[] } {
    const httpCandidates: Array<{ url: string; fromImgTag: boolean }> = [];
    const relativeImgPaths: string[] = [];
    if (!rawText.trim()) return { httpCandidates, relativeImgPaths };

    const decoded = decodeHtmlEntities(rawText);
    const imgSrcRe = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgSrcRe.exec(decoded)) !== null) {
        const src = (imgMatch[1] ?? imgMatch[2] ?? imgMatch[3] ?? '').trim();
        if (!src) continue;
        if (/^https?:\/\//i.test(src)) {
            httpCandidates.push({ url: src, fromImgTag: true });
        } else if (options.collectRelativeImgPaths && !/^(?:data|javascript|mailto|tel|blob|file):/i.test(src)) {
            relativeImgPaths.push(src);
        }
    }

    const urlRe = /https?:\/\/[^\s<>"'`\u3000\uFF0C\u3002\uFF01\uFF1F\uFF1B\u3001\uFF08\uFF09\u3010\u3011]+/gi;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = urlRe.exec(decoded)) !== null) {
        httpCandidates.push({ url: urlMatch[0], fromImgTag: false });
    }

    return { httpCandidates, relativeImgPaths };
}

function collectExtensionCandidates(
    extensionsEl: XmlElement,
    baseMeta: Omit<RawPhotoCandidate, 'rawUrl' | 'fromImgTag' | 'mimeType' | 'linkText' | 'fieldName'>,
    out: RawPhotoCandidate[],
): void {
    const walk = (node: XmlElement) => {
        const attrNames = ['href', 'src', 'url', 'pic', 'image', 'photo'];
        for (const attrName of attrNames) {
            const val = node.getAttribute(attrName);
            if (val && /^https?:\/\//i.test(val.trim())) {
                out.push({
                    ...baseMeta,
                    rawUrl: val.trim(),
                    fromImgTag: false,
                    fieldName: node.localName || attrName,
                });
            }
        }
        const childElements = xmlChildren(node);
        if (childElements.length === 0) {
            const text = xmlText(node);
            if (text) {
                const { httpCandidates } = extractUrlsFromMarkup(text);
                for (const item of httpCandidates) {
                    out.push({
                        ...baseMeta,
                        rawUrl: item.url,
                        fromImgTag: item.fromImgTag,
                        fieldName: node.localName || undefined,
                    });
                }
            }
            return;
        }
        for (const childEl of childElements) {
            walk(childEl);
        }
    };
    walk(extensionsEl);
}

function deduplicateCandidates(candidates: RawPhotoCandidate[]): FrameTrackPhoto[] {
    const byKey = new Map<string, FrameTrackPhoto>();
    const results: FrameTrackPhoto[] = [];

    for (const candidate of candidates) {
        const parsed = parseTrackPhotoHttpUrl(candidate.rawUrl);
        if (!parsed) continue;
        if (!isLikelyImageUrl(parsed, {
            fromImgTag: candidate.fromImgTag,
            mimeType: candidate.mimeType,
            linkText: candidate.linkText,
            fieldName: candidate.fieldName,
        })) {
            continue;
        }

        const existing = byKey.get(parsed.canonicalKey);
        if (existing) {
            if (!existing.title && candidate.title) existing.title = candidate.title;
            if (!existing.caption && candidate.caption && candidate.caption !== existing.title) {
                existing.caption = candidate.caption;
            }
            if ((existing.time === undefined || existing.time === null) && candidate.time != null) {
                existing.time = candidate.time;
            }
            if (existing.lat === undefined && candidate.lat !== undefined) existing.lat = candidate.lat;
            if (existing.lon === undefined && candidate.lon !== undefined) existing.lon = candidate.lon;
            if ((existing.elevation === undefined || existing.elevation === null) && candidate.elevation != null) {
                existing.elevation = candidate.elevation;
            }
            continue;
        }

        if (results.length >= MAX_TRACK_PHOTOS) break;

        const index = results.length + 1;
        const photo: FrameTrackPhoto = {
            id: `track-photo-${index}`,
            url: parsed.normalized,
            index,
            source: candidate.source,
            ...(candidate.title ? { title: candidate.title } : {}),
            ...(candidate.caption && candidate.caption !== candidate.title ? { caption: candidate.caption } : {}),
            ...(candidate.time != null ? { time: candidate.time } : {}),
            ...(candidate.lat !== undefined ? { lat: candidate.lat } : {}),
            ...(candidate.lon !== undefined ? { lon: candidate.lon } : {}),
            ...(candidate.elevation != null ? { elevation: candidate.elevation } : {}),
        };
        byKey.set(parsed.canonicalKey, photo);
        results.push(photo);
    }

    return results;
}

/** Extract photo references from GPX <wpt>, <trkpt>, <rtept>, and <metadata>. */
export function extractGpxTrackPhotos(root: XmlElement): FrameTrackPhoto[] {
    const candidates: RawPhotoCandidate[] = [];

    const inspectContainer = (element: XmlElement, source: FrameTrackPhotoSource) => {
        const title = cleanTitle(xmlText(xmlChild(element, 'name')));
        const descRaw = xmlText(xmlChild(element, 'desc'));
        const cmtRaw = xmlText(xmlChild(element, 'cmt'));
        const caption = cleanCaption(descRaw, title) ?? cleanCaption(cmtRaw, title);
        const time = parseIsoTimestamp(xmlText(xmlChild(element, 'time')));
        const lat = parseFiniteNumber(element.getAttribute('lat')) ?? undefined;
        const lon = parseFiniteNumber(element.getAttribute('lon')) ?? undefined;
        const rawEle = parseFiniteNumber(xmlText(xmlChild(element, 'ele')));
        const elevation = rawEle !== null && rawEle >= -12_000 && rawEle <= 10_000 ? rawEle : null;

        const baseMeta = { title, caption, time, lat, lon, elevation, source };

        for (const linkEl of xmlChildren(element, 'link')) {
            const href = linkEl.getAttribute('href')?.trim();
            if (!href) continue;
            const mimeType = linkEl.getAttribute('type')?.trim() || xmlText(xmlChild(linkEl, 'type'));
            const linkText = xmlText(xmlChild(linkEl, 'text'));
            candidates.push({
                ...baseMeta,
                rawUrl: href,
                fromImgTag: false,
                mimeType: mimeType || undefined,
                linkText: linkText || undefined,
            });
        }

        for (const textField of [descRaw, cmtRaw]) {
            if (!textField) continue;
            const { httpCandidates } = extractUrlsFromMarkup(textField);
            for (const item of httpCandidates) {
                candidates.push({
                    ...baseMeta,
                    rawUrl: item.url,
                    fromImgTag: item.fromImgTag,
                });
            }
        }

        const extensionsEl = xmlChild(element, 'extensions');
        if (extensionsEl) {
            collectExtensionCandidates(extensionsEl, baseMeta, candidates);
        }
    };

    const metadata = xmlChild(root, 'metadata');
    if (metadata) inspectContainer(metadata, 'gpx-metadata');

    for (const wpt of xmlChildren(root, 'wpt')) {
        inspectContainer(wpt, 'gpx-wpt');
    }

    for (const trk of xmlChildren(root, 'trk')) {
        for (const seg of xmlChildren(trk, 'trkseg')) {
            for (const trkpt of xmlChildren(seg, 'trkpt')) {
                inspectContainer(trkpt, 'gpx-trkpt');
            }
        }
    }

    for (const rte of xmlChildren(root, 'rte')) {
        for (const rtept of xmlChildren(rte, 'rtept')) {
            inspectContainer(rtept, 'gpx-rtept');
        }
    }

    return deduplicateCandidates(candidates);
}

/** Extract photo references from KML <Placemark> descriptions and <ExtendedData>. */
export function extractKmlTrackPhotos(root: XmlElement): TrackPhotoExtractionResult {
    const candidates: RawPhotoCandidate[] = [];
    const embeddedRefs: EmbeddedKmzImageRef[] = [];
    const seenEmbeddedPaths = new Set<string>();

    const inspectPlacemark = (placemark: XmlElement) => {
        const styleUrl = xmlText(xmlChild(placemark, 'styleUrl'));
        if (styleUrl && EXTENDED_NON_IMAGE_STYLE_RE.test(styleUrl)) return;

        const title = cleanTitle(xmlText(xmlChild(placemark, 'name')));
        const descRaw = xmlText(xmlChild(placemark, 'description'));
        const timeStampEl = xmlChild(placemark, 'TimeStamp');
        let time = parseIsoTimestamp(xmlText(timeStampEl ? xmlChild(timeStampEl, 'when') : undefined));

        let lat: number | undefined;
        let lon: number | undefined;
        let elevation: number | null = null;
        const pointEl = xmlChild(placemark, 'Point');
        if (pointEl) {
            const coords = xmlText(xmlChild(pointEl, 'coordinates'));
            const firstTuple = coords.replace(/\s*,\s*/g, ',').split(/\s+/)[0]?.split(',') ?? [];
            if (firstTuple.length >= 2) {
                const parsedLon = parseFiniteNumber(firstTuple[0]);
                const parsedLat = parseFiniteNumber(firstTuple[1]);
                const parsedEle = firstTuple.length >= 3 ? parseFiniteNumber(firstTuple[2]) : null;
                if (parsedLat !== null && parsedLon !== null && parsedLat >= -90 && parsedLat <= 90 && parsedLon >= -180 && parsedLon <= 180) {
                    lat = parsedLat;
                    lon = parsedLon;
                    elevation = parsedEle !== null && parsedEle >= -12_000 && parsedEle <= 10_000 ? parsedEle : null;
                }
            }
        }

        let extendedCaption: string | undefined;
        const extendedEl = xmlChild(placemark, 'ExtendedData');
        const extendedEntries: Array<{ key: string; value: string }> = [];
        if (extendedEl) {
            for (const dataEl of xmlChildren(extendedEl, 'Data')) {
                const key = dataEl.getAttribute('name')?.trim() ?? '';
                const value = xmlText(xmlChild(dataEl, 'value'));
                if (!value) continue;
                extendedEntries.push({ key, value });
                if (key.toLowerCase() === 'description' && !extendedCaption) {
                    extendedCaption = cleanCaption(value, title);
                }
                if (key.toLowerCase() === 'time' && time === null) {
                    time = parseEpochMs(value) ?? parseIsoTimestamp(value);
                }
            }
            for (const schemaData of xmlChildren(extendedEl, 'SchemaData')) {
                for (const simpleData of xmlChildren(schemaData, 'SimpleData')) {
                    const key = simpleData.getAttribute('name')?.trim() ?? '';
                    const value = xmlText(simpleData);
                    if (!value) continue;
                    extendedEntries.push({ key, value });
                    if (key.toLowerCase() === 'description' && !extendedCaption) {
                        extendedCaption = cleanCaption(value, title);
                    }
                }
            }
        }

        const caption = extendedCaption ?? cleanCaption(descRaw, title);
        const baseMeta = { title, caption, time, lat, lon, elevation, source: 'kml-placemark' as const };

        if (descRaw) {
            const { httpCandidates, relativeImgPaths } = extractUrlsFromMarkup(descRaw, { collectRelativeImgPaths: true });
            for (const item of httpCandidates) {
                candidates.push({
                    ...baseMeta,
                    rawUrl: item.url,
                    fromImgTag: item.fromImgTag,
                });
            }
            for (const relPath of relativeImgPaths) {
                const normalizedPath = normalizeRelativeKmzPath(relPath);
                if (!normalizedPath || seenEmbeddedPaths.has(normalizedPath)) continue;
                seenEmbeddedPaths.add(normalizedPath);
                embeddedRefs.push({
                    path: normalizedPath,
                    title,
                    caption,
                    time,
                    lat,
                    lon,
                    elevation,
                });
            }
        }

        for (const entry of extendedEntries) {
            const { httpCandidates, relativeImgPaths } = extractUrlsFromMarkup(entry.value, {
                collectRelativeImgPaths: EXTENDED_IMAGE_KEY_RE.test(entry.key),
            });
            for (const item of httpCandidates) {
                candidates.push({
                    ...baseMeta,
                    rawUrl: item.url,
                    fromImgTag: item.fromImgTag,
                    fieldName: entry.key,
                });
            }
            if (EXTENDED_IMAGE_KEY_RE.test(entry.key)) {
                const trimmed = entry.value.trim();
                if (trimmed && !/^https?:\/\//i.test(trimmed) && IMAGE_EXTENSION_RE.test(trimmed)) {
                    const normalizedPath = normalizeRelativeKmzPath(trimmed);
                    if (normalizedPath && !seenEmbeddedPaths.has(normalizedPath)) {
                        seenEmbeddedPaths.add(normalizedPath);
                        embeddedRefs.push({ path: normalizedPath, title, caption, time, lat, lon, elevation });
                    }
                }
            }
            for (const relPath of relativeImgPaths) {
                const normalizedPath = normalizeRelativeKmzPath(relPath);
                if (!normalizedPath || seenEmbeddedPaths.has(normalizedPath)) continue;
                seenEmbeddedPaths.add(normalizedPath);
                embeddedRefs.push({ path: normalizedPath, title, caption, time, lat, lon, elevation });
            }
        }
    };

    // Walk Document/Folder/Placemark only; never inspect <Style>, <IconStyle>, or <NetworkLink>.
    const walkFeatures = (owner: XmlElement) => {
        for (let node = owner.firstChild; node; node = node.nextSibling) {
            if (node.nodeType !== 1) continue;
            const el = node as XmlElement;
            if (el.localName === 'Document' || el.localName === 'Folder') {
                walkFeatures(el);
            } else if (el.localName === 'Placemark') {
                inspectPlacemark(el);
            }
        }
    };

    walkFeatures(root);
    return {
        photos: deduplicateCandidates(candidates),
        embeddedRefs,
    };
}

export function normalizeRelativeKmzPath(rawPath: string): string | null {
    const cleaned = decodeHtmlEntities(rawPath).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || /[\x00-\x1f\x7f]/.test(cleaned)) return null;
    if (!IMAGE_EXTENSION_RE.test(cleaned)) return null;
    return cleaned;
}

/** Validate raster image magic bytes and return the sniffed MIME type, or null if unsupported. */
export function detectImageMimeFromBytes(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | null {
    if (bytes.byteLength < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    if (
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    ) {
        return 'image/png';
    }
    if (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
        return 'image/webp';
    }
    if (
        bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
    ) {
        return 'image/gif';
    }
    return null;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Environment-independent Uint8Array -> base64 encoder (no Buffer or btoa required). */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
    let output = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < len ? bytes[i + 1] : 0;
        const b2 = i + 2 < len ? bytes[i + 2] : 0;
        const triplet = (b0 << 16) | (b1 << 8) | b2;
        output += BASE64_ALPHABET[(triplet >> 18) & 63];
        output += BASE64_ALPHABET[(triplet >> 12) & 63];
        output += i + 1 < len ? BASE64_ALPHABET[(triplet >> 6) & 63] : '=';
        output += i + 2 < len ? BASE64_ALPHABET[triplet & 63] : '=';
    }
    return output;
}
