import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import { drawFrameVectorMap } from './map';
import { DEFAULT_FRAME_MAP_LANDMARK_CATEGORIES, drawFrameMapLandmarks, getFrameMapLandmarkDefaultColor, type FrameMapLandmark } from './map-landmarks';
import { drawFrameSatelliteMap } from './satellite';
import { drawFrameContours, drawFrameTerrainLayer } from './contours';
import { frameDistanceMeters, getFrameLayout, getPosterLayout } from './track';
import { FRAME_POSTER_DEFAULT_LONG_EDGE, getFramePosterDimensions, getFramePosterPixelDimensions, type FramePosterLayoutMetadata } from './canvas';
import { getFrameTheme } from './themes';
import { FRAME_DISPLAY_FONT_FAMILY, FRAME_DISPLAY_FONT_FILE } from './display-font';
import { buildFrameStatCatalog, getOverlayHudLayoutMetrics, getOverlayRouteLayout, normalizeFrameVisibleStats, resolvePosterAppearance, type OverlayStatItem, type ResolvedOverlayOptions } from './overlay';
import { drawOutdoorOverlayRoute } from './route-overlay';
import { drawDifficultyStarBadge, drawOutdoorOverlayHud, drawOutdoorOverlayScrim, resolveEditorialTypographyPalette, resolveOutdoorOverlayLightInk } from './overlay-hud';
import { drawRouteWaypoints, getAllWaypointScreenGeometries, getBuiltinWaypointDefaultName } from './waypoints';
import type { FrameComposition, FrameDesign, FrameLayout, FrameMapLandmarkCategory, FramePalette, FramePosterOptions, FrameStatId, FrameTextEffect, FrameTheme, FrameTrack } from './types';

const SYSTEM_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';
const DISPLAY_FONT = `"${FRAME_DISPLAY_FONT_FAMILY}", Impact, "Arial Narrow", ${SYSTEM_FONT}`;
const MONO_FONT = '"SFMono-Regular", Consolas, "Liberation Mono", monospace';
let fontPromise: Promise<void> | undefined;

export function getFramePalette(theme: FrameTheme): FramePalette {
    return getFrameTheme(theme).palette;
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** The bundled, OFL-licensed display face is shared by previews and printable exports. */
async function loadFrameFont(signal?: AbortSignal): Promise<void> {
    if (typeof FontFace !== 'undefined' && document.fonts) {
        fontPromise ??= (async () => {
            const face = new FontFace(FRAME_DISPLAY_FONT_FAMILY, `url("/fonts/route-frame/${FRAME_DISPLAY_FONT_FILE}")`, { weight: '100 900', style: 'normal' });
            const loaded = await face.load();
            document.fonts.add(loaded);
        })().catch(() => { fontPromise = undefined; });
        await fontPromise;
    }
    throwIfAborted(signal);
}

async function loadPhoto(dataUrl: string, signal?: AbortSignal): Promise<HTMLImageElement> {
    throwIfAborted(signal);
    if (!/^data:image\/(?:png|jpeg|webp);base64,/i.test(dataUrl)) throw new Error('Invalid photo');
    return new Promise((resolve, reject) => {
        const image = new Image();
        const cleanup = () => {
            image.onload = null;
            image.onerror = null;
            signal?.removeEventListener('abort', abort);
        };
        const abort = () => {
            cleanup();
            image.src = '';
            reject(new DOMException('Aborted', 'AbortError'));
        };
        image.onload = () => { cleanup(); resolve(image); };
        image.onerror = () => { cleanup(); reject(new Error('Invalid photo')); };
        signal?.addEventListener('abort', abort, { once: true });
        image.src = dataUrl;
    });
}

function rgb(hex: string): number[] {
    return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function mapLayerOpacity(design: FrameDesign, palette: FramePalette): number {
    if (design.mapOpacity !== undefined && Number.isFinite(design.mapOpacity)) {
        return Math.min(100, Math.max(0, design.mapOpacity)) / 100;
    }
    if (design.mapStyle === 'satellite') {
        const value = design.satelliteOpacity ?? 85;
        return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 85)) / 100;
    }
    return palette.mapOpacity;
}

function textMaskOpacity(design: FrameDesign): number {
    const value = design.maskOpacity ?? 100;
    return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 100)) / 100;
}

function hasSatelliteBackground(design: FrameDesign): boolean {
    return design.showMap && design.mapStyle === 'satellite';
}

interface EditorialTextEffect {
    effect: FrameTextEffect;
    strength: number;
    isLightInk: boolean;
    scale: number;
}

function isLightColor(color: string): boolean {
    if (/^#[0-9a-f]{6}$/i.test(color)) {
        const [r, g, b] = rgb(color);
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
    }
    return color.startsWith('rgba(255') || color.startsWith('rgb(255');
}

function paintEditorialGlyph(context: CanvasRenderingContext2D, text: string, x: number, y: number, effect?: EditorialTextEffect): void {
    if (!effect || effect.effect === 'none' || effect.strength <= 0) {
        context.fillText(text, x, y);
        return;
    }
    const strength = Math.min(1, Math.max(0, effect.strength / 100));
    if (effect.effect === 'stroke' && typeof context.strokeText === 'function') {
        const fontSize = Number(context.font.match(/([\d.]+)px/)?.[1] ?? (6 * effect.scale));
        context.save();
        const alpha = 0.25 + 0.65 * strength;
        context.strokeStyle = effect.isLightInk
            ? `rgba(10, 14, 20, ${alpha.toFixed(3)})`
            : `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        context.lineWidth = Math.max(0.28 * effect.scale, fontSize * (0.04 + 0.1 * strength));
        context.lineJoin = 'round';
        context.strokeText(text, x, y);
        context.restore();
        context.fillText(text, x, y);
        return;
    }
    if (effect.effect === 'shadow') {
        context.save();
        const alpha = 0.22 + 0.62 * strength;
        context.shadowColor = effect.isLightInk
            ? `rgba(0, 0, 0, ${alpha.toFixed(3)})`
            : `rgba(255, 255, 255, ${Math.min(0.92, alpha + 0.1).toFixed(3)})`;
        context.shadowBlur = (1.1 + 2.6 * strength) * effect.scale;
        context.shadowOffsetX = 0;
        context.shadowOffsetY = (0.28 + 0.6 * strength) * effect.scale;
        context.fillText(text, x, y);
        context.restore();
        return;
    }
    context.fillText(text, x, y);
}

/** Adjust the original colours without changing the source image or its alpha. */
function adjustPhotoSaturation(photo: HTMLImageElement, value = 50): HTMLCanvasElement {
    // Import already bounds photos to 2400px; keep this renderer bounded as well.
    const scale = Math.min(1, 2400 / Math.max(photo.naturalWidth, photo.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const saturation = Math.min(120, Math.max(0, Number.isFinite(value) ? value : 50)) / 100;
    if (saturation === 1) return canvas;
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < image.data.length; index += 4) {
        const luminance = 0.2126 * image.data[index] + 0.7152 * image.data[index + 1] + 0.0722 * image.data[index + 2];
        for (let channel = 0; channel < 3; channel++) image.data[index + channel] = Math.round(luminance + (image.data[index + channel] - luminance) * saturation);
    }
    context.putImageData(image, 0, 0);
    return canvas;
}

function photoLayerOpacity(design: FrameDesign): number {
    const opacity = design.photoOpacity ?? 50;
    return Math.min(100, Math.max(0, Number.isFinite(opacity) ? opacity : 50)) / 100;
}

/** Compute the cover-fit draw rectangle for a background photo with bounded pan offsets (-1..1). */
export function computePhotoCoverRect(
    photoWidth: number,
    photoHeight: number,
    layoutWidth: number,
    layoutHeight: number,
    offsetX = 0,
    offsetY = 0,
): { x: number; y: number; width: number; height: number; overflowX: number; overflowY: number } {
    const safeW = Math.max(1, photoWidth);
    const safeH = Math.max(1, photoHeight);
    const zoom = Math.max(layoutWidth / safeW, layoutHeight / safeH);
    const width = safeW * zoom;
    const height = safeH * zoom;
    const overflowX = Math.max(0, width - layoutWidth);
    const overflowY = Math.max(0, height - layoutHeight);
    const clampedX = Math.min(1, Math.max(-1, Number.isFinite(offsetX) ? offsetX : 0));
    const clampedY = Math.min(1, Math.max(-1, Number.isFinite(offsetY) ? offsetY : 0));
    return {
        x: (layoutWidth - width) / 2 + (clampedX * overflowX) / 2,
        y: (layoutHeight - height) / 2 + (clampedY * overflowY) / 2,
        width,
        height,
        overflowX,
        overflowY,
    };
}

async function drawPhotoBackground(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette, signal?: AbortSignal, ignoreOpacity = false): Promise<void> {
    if (!design.photoDataUrl) return;
    const photo = await loadPhoto(design.photoDataUrl, signal);
    throwIfAborted(signal);
    const adjusted = adjustPhotoSaturation(photo, design.photoSaturation);
    throwIfAborted(signal);
    const rect = computePhotoCoverRect(
        adjusted.width,
        adjusted.height,
        layout.width,
        layout.height,
        design.photoOffsetX,
        design.photoOffsetY,
    );
    context.save();
    context.globalAlpha = ignoreOpacity ? 1 : photoLayerOpacity(design);
    context.drawImage(adjusted, rect.x, rect.y, rect.width, rect.height);
    context.restore();
}

function drawPhotoTextBackground(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette): void {
    // Wide compositions use a single shared sidebar/chart wash.
    if (layout.poster?.mode === 'split') return;
    const scale = layout.width / 210;
    const strength = textMaskOpacity(design);
    const shade = (y: number, height: number, stops: ReadonlyArray<readonly [number, number]>) => {
        const [red, green, blue] = rgb(palette.paper);
        const gradient = context.createLinearGradient(0, y, 0, y + height);
        for (const [offset, alpha] of stops) gradient.addColorStop(offset, `rgba(${red},${green},${blue},${alpha * strength})`);
        context.fillStyle = gradient;
        context.fillRect(0, y, layout.width, height);
    };
    const composition = design.composition ?? 'classic';
    if (layout.poster) {
        shade(0, layout.poster.fadeTopEnd, [[0, 0.9], [0.65, 0.8], [1, 0]]);
        shade(layout.poster.fadeBottomStart, layout.height - layout.poster.fadeBottomStart, [[0, 0], [0.45, 0.85], [1, 0.96]]);
    } else if (composition === 'classic') {
        shade(0, 86 * scale, [[0, 0.9], [1, 0]]);
        shade(180 * scale, layout.height - 180 * scale, [[0, 0], [0.45, 0.85], [1, 0.96]]);
    } else if (composition === 'summit') {
        shade(184 * scale, layout.height - 184 * scale, [[0, 0], [0.4, 0.88], [1, 0.97]]);
    } else {
        shade(0, 96 * scale, [[0, 0.88], [1, 0]]);
        shade(170 * scale, layout.height - 170 * scale, [[0, 0], [0.5, 0.85], [1, 0.96]]);
    }
}

function textWidth(context: CanvasRenderingContext2D, text: string, spacing: number): number {
    return context.measureText(text).width + Math.max(0, [...text].length - 1) * spacing;
}

function drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number, effect?: EditorialTextEffect): void {
    if (spacing === 0) { paintEditorialGlyph(context, text, x, y, effect); return; }
    const align = context.textAlign;
    const width = textWidth(context, text, spacing);
    let cursor = x - (align === 'right' || align === 'end' ? width : align === 'center' ? width / 2 : 0);
    context.textAlign = 'left';
    for (const character of text) {
        paintEditorialGlyph(context, character, cursor, y, effect);
        cursor += context.measureText(character).width + spacing;
    }
    context.textAlign = align;
}

function fittedText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, fontSize: number, family = DISPLAY_FONT, spacing = 0, weight = 700, effect?: EditorialTextEffect): number {
    let size = fontSize;
    context.font = `${weight} ${size}px ${family}`;
    while (textWidth(context, text, spacing) > maxWidth && size > fontSize * 0.48) {
        size *= 0.94;
        context.font = `${weight} ${size}px ${family}`;
    }
    let result = text;
    while (textWidth(context, result, spacing) > maxWidth && result.length > 1) result = result.slice(0, -2) + '…';
    drawText(context, result, x, y, spacing, effect);
    return textWidth(context, result, spacing);
}

export interface FrameElevationSample { distanceKm: number; elevation: number; start: boolean }

/** Missing height values and independent segments create chart gaps. */
export function getFrameElevationProfile(track: FrameTrack): FrameElevationSample[] {
    const profile: FrameElevationSample[] = [];
    let distanceKm = 0;
    for (const segment of track.measurementSegments ?? track.segments) {
        let breakPath = true;
        for (let i = 0; i < segment.length; i += 1) {
            const point = segment[i];
            if (i > 0) distanceKm += frameDistanceMeters(segment[i - 1], point) / 1000;
            if (point.elevation === null) { breakPath = true; continue; }
            profile.push({ distanceKm, elevation: point.elevation, start: breakPath });
            breakPath = false;
        }
    }
    return profile;
}

function smoothElevationRun(values: number[], sigma: number, closed: boolean): number[] {
    if (values.length < 2 || sigma < 0.5) return values.slice();
    // Prepared routes have a >=2 m sampling step. Bound work for callers that
    // supply an unprepared, extremely dense file while retaining the same span.
    const stride = Math.max(1, Math.ceil(sigma / 128));
    const count = Math.max(2, Math.ceil(values.length / stride));
    const sample = (array: number[], position: number, periodic: boolean) => {
        const left = Math.floor(position), fraction = position - left;
        const at = (index: number) => array[periodic ? ((index % array.length) + array.length) % array.length : Math.max(0, Math.min(array.length - 1, index))];
        return at(left) * (1 - fraction) + at(left + 1) * fraction;
    };
    const positions = Array.from({ length: count }, (_value, index) => closed ? index * values.length / count : index * (values.length - 1) / (count - 1));
    const input = positions.map((position) => sample(values, position, closed));
    const kernelSigma = Math.min(128, sigma * (closed ? count / values.length : (count - 1) / (values.length - 1)));
    const radius = Math.ceil(3 * kernelSigma), weights: number[] = [];
    let weightSum = 0;
    for (let offset = -radius; offset <= radius; offset++) {
        const weight = Math.exp(-offset * offset / (2 * kernelSigma * kernelSigma));
        weights.push(weight); weightSum += weight;
    }
    const smoothed = input.map((_value, index) => {
        let sum = 0;
        for (let offset = -radius; offset <= radius; offset++) {
            const source = closed ? ((index + offset) % count + count) % count : Math.max(0, Math.min(count - 1, index + offset));
            sum += input[source] * weights[offset + radius];
        }
        return sum / weightSum;
    });
    return values.map((_value, index) => sample(smoothed, closed ? index * count / values.length : index * (count - 1) / (values.length - 1), closed));
}

/** Display-only Gaussian smoothing; original elevations and activity totals stay intact. */
export function getFrameDisplayElevationProfile(track: FrameTrack): FrameElevationSample[] {
    const profile = getFrameElevationProfile(track);
    if (profile.length < 2) return profile;
    let minimum = Infinity, maximum = -Infinity;
    for (const sample of profile) { minimum = Math.min(minimum, sample.elevation); maximum = Math.max(maximum, sample.elevation); }
    const range = track.minElevation !== null && track.maxElevation !== null ? track.maxElevation - track.minElevation : maximum - minimum;
    const smoothingM = range < 25 ? 150 : 40;
    const closedRuns = new Map<number, boolean>();
    let offset = 0;
    for (const segment of track.measurementSegments ?? track.segments) {
        const knownCount = segment.reduce((sum, point) => sum + (point.elevation !== null ? 1 : 0), 0);
        if (knownCount === segment.length && segment.length > 2) {
            let lengthM = 0;
            for (let index = 1; index < segment.length; index++) lengthM += frameDistanceMeters(segment[index - 1], segment[index]);
            const closingGapM = frameDistanceMeters(segment[0], segment[segment.length - 1]);
            if (lengthM > 1000 && closingGapM < Math.max(60, lengthM * 0.01)) closedRuns.set(offset, closingGapM < 0.001);
        }
        offset += knownCount;
    }
    const result = profile.map((sample) => ({ ...sample }));
    for (let start = 0; start < profile.length;) {
        let end = start + 1;
        for (; end < profile.length && !profile[end].start; end++) { /* one uninterrupted measurement run */ }
        const closed = closedRuns.has(start), duplicateEnd = closedRuns.get(start) === true;
        const uniqueEnd = end - (duplicateEnd ? 1 : 0);
        const values = profile.slice(start, uniqueEnd).map((sample) => sample.elevation);
        const inferredStepM = (profile[end - 1].distanceKm - profile[start].distanceKm) * 1000 / Math.max(1, end - start - 1);
        const stepM = !track.measurementSegments && track.samplingStepM !== undefined && Number.isFinite(track.samplingStepM) && track.samplingStepM > 0 ? track.samplingStepM : inferredStepM > 0 ? inferredStepM : 2;
        const smoothed = smoothElevationRun(values, smoothingM / stepM, closed);
        for (let index = start; index < uniqueEnd; index++) result[index].elevation = smoothed[index - start];
        if (duplicateEnd) result[end - 1].elevation = result[start].elevation;
        start = end;
    }
    return result;
}

function mercatorY(latitude: number): number {
    const radians = Math.max(-89.999999, Math.min(89.999999, latitude)) * Math.PI / 180;
    return (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2;
}

/** Extend the map beyond its route-fitting box without changing geographic alignment. */
export function getFrameMapLayout(layout: FrameLayout): FrameLayout {
    const { mapRect, bounds } = layout;
    const longitudePerMm = (bounds.east - bounds.west) / mapRect.width;
    const top = mercatorY(bounds.north);
    const worldPerMm = (mercatorY(bounds.south) - top) / mapRect.height;
    const latitude = (worldY: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY))) * 180 / Math.PI;
    return {
        ...layout,
        mapRect: { x: 0, y: 0, width: layout.width, height: layout.height },
        bounds: {
            west: bounds.west - mapRect.x * longitudePerMm,
            east: bounds.east + (layout.width - mapRect.x - mapRect.width) * longitudePerMm,
            north: latitude(top - mapRect.y * worldPerMm),
            south: latitude(top + (layout.height - mapRect.y) * worldPerMm),
        },
    };
}

/** Local paper washes shared by maps and terrain, above all background layers. */
function drawMapTextBackground(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette, opacity = 1): void {
    // Wide posters already protect the sidebar, heading and chart together.
    if (layout.poster?.mode === 'split') return;
    const scale = layout.poster?.scale ?? layout.width / 210;
    const [red, green, blue] = rgb(palette.paper);
    const topEnd = layout.poster?.fadeTopEnd ?? 76 * scale;
    const bottomStart = layout.poster?.fadeBottomStart ?? (design.showStats ? 198 * scale : layout.height - 28 * scale);
    const strength = textMaskOpacity(design) * opacity;
    const shade = (y: number, height: number, stops: Array<[number, number]>) => {
        const gradient = context.createLinearGradient(0, y, 0, y + height);
        for (const [offset, opacity] of stops) gradient.addColorStop(offset, `rgba(${red},${green},${blue},${opacity * strength})`);
        context.fillStyle = gradient;
        context.fillRect(0, y, layout.width, height);
    };
    context.save();
    shade(0, topEnd, [[0, 0.94], [0.65, 0.88], [1, 0]]);
    shade(bottomStart, layout.height - bottomStart, [[0, 0], [0.3, 0.9], [1, 0.98]]);
    context.restore();
}

function getMapLandmarkCategories(design: FrameDesign): readonly FrameMapLandmarkCategory[] {
    return design.posterRatio && design.showMap && design.mapStyle !== 'satellite' && design.showMapLandmarks
        ? design.mapLandmarkCategories ?? DEFAULT_FRAME_MAP_LANDMARK_CATEGORIES
        : [];
}

async function drawMap(context: CanvasRenderingContext2D, layout: FrameLayout, ratio: number, design: FrameDesign, palette: FramePalette, options: FramePosterOptions, includeLandmarks: boolean): Promise<{ attribution: string; landmarks: FrameMapLandmark[] }> {
    let attribution = '';
    let landmarks: FrameMapLandmark[] = [];
    if (design.showMap) {
        const layer = document.createElement('canvas');
        layer.width = Math.round(layout.width * ratio);
        layer.height = Math.round(layout.height * ratio);
        const mapContext = layer.getContext('2d');
        if (!mapContext) throw new Error('FRAME_CANVAS_UNAVAILABLE');
        mapContext.scale(ratio, ratio);
        const satellite = design.mapStyle === 'satellite';
        const result = satellite
            ? await drawFrameSatelliteMap(mapContext, getFrameMapLayout(layout), { pixelRatio: ratio, signal: options.signal, onStatus: options.onMapStatus })
            : await drawFrameVectorMap(mapContext, getFrameMapLayout(layout), design.theme, { signal: options.signal, mapContrast: design.mapContrast, onStatus: options.onMapStatus, includeLandmarks });
        throwIfAborted(options.signal);
        if (result.status === 'ready') {
            context.save();
            context.globalAlpha = mapLayerOpacity(design, palette);
            context.drawImage(layer, 0, 0, layout.width, layout.height);
            context.restore();
            if (satellite && 'provider' in result && result.provider) {
                options.onSatelliteDetails?.({ provider: result.provider, zoom: result.zoom });
            }
            attribution = result.attribution;
            if ('landmarks' in result) landmarks = result.landmarks ?? [];
        }
    } else {
        options.onMapStatus?.('off');
    }
    if (design.photoDataUrl) {
        await drawPhotoBackground(context, layout, design, palette, options.signal);
    }
    return { attribution, landmarks };
}

/** Local paper washes protect the left-hand text while revealing the upper-right map. */
function drawSplitContrast(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette): void {
    const poster = layout.poster;
    if (poster?.mode !== 'split') return;
    const [red, green, blue] = rgb(palette.paper);
    const paint = (target: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, stops: Array<[number, number]>) => {
        const gradient = target.createLinearGradient(x0, y0, x1, y1);
        for (const [position, opacity] of stops) gradient.addColorStop(position, `rgba(${red},${green},${blue},${opacity})`);
        return gradient;
    };

    // Multiply horizontal and vertical fades on a transparent layer, so their
    // soft edges never erase the map or leave a rectangular/elliptical boundary.
    // This layer contains only smooth gradients, so exports can reuse a small raster.
    const layer = document.createElement('canvas');
    const scale = Math.min(4, 1024 / Math.max(layout.width, layout.height));
    layer.width = Math.ceil(layout.width * scale);
    layer.height = Math.ceil(layout.height * scale);
    const wash = layer.getContext('2d');
    if (!wash) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    context.save();
    context.globalAlpha *= textMaskOpacity(design);
    wash.scale(layer.width / layout.width, layer.height / layout.height);
    wash.fillStyle = paint(wash, 0, 0, 0, poster.fadeTopEnd, [[0, 0.94], [0.65, 0.88], [1, 0]]);
    wash.fillRect(0, 0, layout.width, poster.fadeTopEnd);
    wash.globalCompositeOperation = 'destination-in';
    wash.fillStyle = paint(wash, 0, 0, layout.width, 0, [[0, 1], [0.36, 1], [0.68, 0.5], [1, 0.2]]);
    wash.fillRect(0, 0, layout.width, layout.height);
    context.drawImage(layer, 0, 0, layout.width, layout.height);

    if (design.showStats) {
        wash.clearRect(0, 0, layout.width, layout.height);
        wash.globalCompositeOperation = 'source-over';
        wash.fillStyle = paint(wash, 0, 0, poster.leftFadeEnd, 0, [[0, 0.58], [0.55, 0.5], [0.8, 0.22], [1, 0]]);
        wash.fillRect(0, 0, poster.leftFadeEnd, layout.height);
        wash.globalCompositeOperation = 'destination-in';
        const fadeIn = Math.max(0, poster.stats.y - 12 * poster.scale);
        const fadeOut = poster.fadeBottomStart;
        wash.fillStyle = paint(wash, 0, fadeIn, 0, fadeOut, [[0, 0], [0.2, 1], [0.78, 1], [1, 0]]);
        wash.fillRect(0, 0, layout.width, layout.height);
        context.drawImage(layer, 0, 0, layout.width, layout.height);
    }

    context.fillStyle = paint(context, 0, poster.fadeBottomStart, 0, layout.height, [[0, 0], [0.35, 0.9], [1, 0.98]]);
    context.fillRect(0, poster.fadeBottomStart, layout.width, layout.height - poster.fadeBottomStart);
    context.restore();
}

/** Paint once after the complete background, or on the separate front glass. */
function drawTextBackground(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette): void {
    if (layout.poster?.mode === 'split') {
        drawSplitContrast(context, layout, design, palette);
        return;
    }
    if (design.photoDataUrl) {
        drawPhotoTextBackground(context, layout, design, palette);
        return;
    }
    const terrainVisible = design.showTerrainOverlay && (design.terrainShading ?? 3) > 0;
    if (terrainVisible || design.showContours) {
        drawMapTextBackground(context, layout, design, palette);
    } else if (design.showMap) {
        drawMapTextBackground(context, layout, design, palette, hasSatelliteBackground(design) ? mapLayerOpacity(design, palette) : 1);
    }
}

function drawElevation(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    palette: FramePalette,
    scale: number,
    composition: FrameComposition,
    poster?: FramePosterLayoutMetadata,
    language?: 'zh' | 'en',
    textEffect?: EditorialTextEffect,
    includeCurve = true,
    curveProgress = 1,
): void {
    const labels = getFrameTypographyLabels(language);
    const labelFont = language === 'zh' ? SYSTEM_FONT : DISPLAY_FONT;
    const ridge = composition === 'ridge';
    const x = poster?.elevation.x ?? (ridge ? 0 : 14) * scale;
    const width = poster?.elevation.width ?? (ridge ? 210 : 182) * scale;
    const top = poster?.elevation.y ?? (ridge ? 222 : composition === 'summit' ? 220 : 218) * scale;
    const height = poster?.elevation.height ?? (ridge ? 24 : composition === 'summit' ? 16 : 18) * scale;
    const labelY = poster?.elevationLabelY ?? 216 * scale;
    const colour = palette.elevation;
    if (composition === 'classic' && (includeCurve || curveProgress === 1)) {
        context.textAlign = 'left';
        context.fillStyle = palette.muted;
        fittedText(context, labels.elevation, x, labelY, width / 2, 4 * scale, labelFont, 0.6 * scale, 700, textEffect);
        context.textAlign = 'right';
        const rangeLabel = track.minElevation === null || track.maxElevation === null ? `— ${labels.elevationUnit}` : `${Math.round(track.minElevation)}–${Math.round(track.maxElevation)} ${labels.elevationUnit}`;
        fittedText(context, rangeLabel, x + width, labelY, width / 2, 4 * scale, labelFont, 0.6 * scale, 700, textEffect);
    }
    const profile = getFrameDisplayElevationProfile(track);
    if (profile.length < 2 || track.minElevation === null || track.maxElevation === null) {
        context.beginPath(); context.moveTo(x, top + height); context.lineTo(x + width, top + height);
        context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
        return;
    }
    if (!includeCurve) {
        context.beginPath(); context.moveTo(x, top + height); context.lineTo(x + width, top + height);
        context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
        return;
    }
    const clampedProgress = Math.min(1, Math.max(0, curveProgress));
    if (clampedProgress <= 0.001) return;
    context.save();
    if (clampedProgress < 1) {
        context.beginPath();
        context.rect(x - 1 * scale, top - 2 * scale, width * clampedProgress + 2 * scale, height + 4 * scale);
        context.clip();
    }
    let displayMinimum = Infinity, displayMaximum = -Infinity;
    for (const sample of profile) { displayMinimum = Math.min(displayMinimum, sample.elevation); displayMaximum = Math.max(displayMaximum, sample.elevation); }
    const range = Math.max(8, displayMaximum - displayMinimum);
    // The chart follows recorded measurements, independently of the geometry
    // used for drawing or any device-provided activity distance.
    let profileDistanceKm = 0;
    for (const segment of track.measurementSegments ?? track.segments) for (let index = 1; index < segment.length; index++) profileDistanceKm += frameDistanceMeters(segment[index - 1], segment[index]) / 1000;
    const point = (sample: FrameElevationSample) => ({
        x: x + width * sample.distanceKm / Math.max(profileDistanceKm, 0.000001),
        y: top + height - (sample.elevation - displayMinimum) / range * height * 0.8 - height * 0.08,
    });
    const runs: FrameElevationSample[][] = [];
    for (const sample of profile) {
        if (sample.start || !runs.length) runs.push([]);
        runs[runs.length - 1].push(sample);
    }
    const fill = context.createLinearGradient(0, top, 0, top + height);
    fill.addColorStop(0, `${colour}${composition === 'summit' ? '24' : '4D'}`);
    fill.addColorStop(1, `${colour}00`);
    for (const run of runs) {
        if (run.length < 2) continue;
        const first = point(run[0]);
        const last = point(run[run.length - 1]);
        context.beginPath(); context.moveTo(first.x, top + height); context.lineTo(first.x, first.y);
        for (const sample of run.slice(1)) { const p = point(sample); context.lineTo(p.x, p.y); }
        context.lineTo(last.x, top + height); context.closePath();
        context.fillStyle = fill; context.fill();
        context.beginPath(); context.moveTo(first.x, first.y);
        for (const sample of run.slice(1)) { const p = point(sample); context.lineTo(p.x, p.y); }
        context.strokeStyle = colour; context.lineWidth = 0.4 * scale; context.lineJoin = 'round'; context.stroke();
    }
    context.restore();
}

/** Progressive elevation chart overlay used by the route animation renderer. */
export function drawFrameElevationProgress(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    progress: number,
    language?: 'zh' | 'en',
): void {
    if (!design.showStats) return;
    const scale = layout.poster?.scale ?? layout.width / 210;
    const clamped = Math.min(1, Math.max(0, progress));
    if (clamped <= 0.001) return;
    // Draw only the elevation curve/fill clipped to [0..progress]; labels stay on the static base.
    const composition = design.composition ?? 'classic';
    const ridge = composition === 'ridge';
    const x = layout.poster?.elevation.x ?? (ridge ? 0 : 14) * scale;
    const width = layout.poster?.elevation.width ?? (ridge ? 210 : 182) * scale;
    const top = layout.poster?.elevation.y ?? (ridge ? 222 : composition === 'summit' ? 220 : 218) * scale;
    const height = layout.poster?.elevation.height ?? (ridge ? 24 : composition === 'summit' ? 16 : 18) * scale;
    context.save();
    context.beginPath();
    context.rect(x - 1 * scale, top - 2 * scale, width * clamped + 2 * scale, height + 4 * scale);
    context.clip();
    drawElevation(context, track, palette, scale, composition, layout.poster, language, undefined, true, 1);
    context.restore();
}

function drawStats(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    palette: FramePalette,
    scale: number,
    composition: FrameComposition,
    poster?: FramePosterLayoutMetadata,
    language?: 'zh' | 'en',
    visibleStats?: readonly FrameStatId[],
    textEffect?: EditorialTextEffect,
    catalogOverride?: Record<FrameStatId, OverlayStatItem>,
): void {
    const labelFont = language === 'zh' ? SYSTEM_FONT : DISPLAY_FONT;
    const selectedIds = normalizeFrameVisibleStats(visibleStats);
    if (!selectedIds.length) return;
    const catalog = catalogOverride ?? buildFrameStatCatalog(track, language ?? 'en', 'editorial').catalog;
    const metrics = selectedIds.map((id) => catalog[id]);
    const hasCjk = (value: string) => /[\u3000-\u9fff]/.test(value);
    if (poster?.mode === 'split') {
        const { stats } = poster;
        const rowHeight = stats.height / metrics.length;
        const compact = metrics.length > 4 ? Math.max(0.74, 4 / metrics.length) : 1;
        const labelWidth = stats.width * 0.34;
        const valueX = stats.x + stats.width * 0.38;
        const labelSize = 3.5 * scale * compact;
        const unitSize = 4.1 * scale * compact;
        const valueSize = 10.5 * scale * compact;
        metrics.forEach((metric, index) => {
            const baseline = stats.y + index * rowHeight + Math.min(14 * scale, rowHeight * 0.68);
            context.textAlign = 'left';
            context.fillStyle = palette.muted;
            fittedText(context, metric.label, stats.x, baseline, labelWidth, labelSize, labelFont, 0.3 * scale, 700, textEffect);
            context.font = `700 ${unitSize}px ${labelFont}`;
            const unitWidth = metric.unit ? context.measureText(metric.unit).width + 0.8 * scale : 0;
            const available = stats.x + stats.width - valueX - unitWidth;
            context.fillStyle = palette.ink;
            const valueFamily = hasCjk(metric.value) ? SYSTEM_FONT : DISPLAY_FONT;
            const valueWidth = fittedText(context, metric.value, valueX, baseline, available, hasCjk(metric.value) ? valueSize * 0.72 : valueSize, valueFamily, 0, 700, textEffect);
            if (metric.unit) {
                context.fillStyle = palette.muted;
                context.font = `700 ${unitSize}px ${labelFont}`;
                paintEditorialGlyph(context, metric.unit, valueX + valueWidth + 0.8 * scale, baseline, textEffect);
            }
            if (index < metrics.length - 1) {
                const lineY = stats.y + (index + 1) * rowHeight - 1.5 * scale;
                context.beginPath(); context.moveTo(stats.x, lineY); context.lineTo(stats.x + stats.width, lineY);
                context.strokeStyle = palette.grid; context.lineWidth = 0.15 * scale; context.stroke();
            }
        });
        return;
    }
    const centered = composition === 'ridge';
    const totalWidth = poster?.stats.width ?? 182 * scale;
    const row = poster ? poster.stats.y / scale : centered ? 252 : composition === 'summit' ? 246 : 247;
    const statsX = poster?.stats.x ?? 14 * scale;
    if (!centered) {
        const ruleY = poster ? row - 4 : composition === 'summit' ? 242 : 243;
        context.beginPath(); context.moveTo(statsX, ruleY * scale); context.lineTo(statsX + totalWidth, ruleY * scale);
        context.strokeStyle = composition === 'summit' ? palette.accent : palette.grid;
        context.lineWidth = (composition === 'summit' ? 0.5 : 0.2) * scale; context.stroke();
    }
    if (metrics.length > 4) {
        const cols = 3;
        const columnWidth = totalWidth / cols;
        const rowStep = 14.5;
        const valueSize = centered ? 7.6 : 8.2;
        const unitSize = 3.6;
        const labelSize = 3.3;
        metrics.forEach((metric, index) => {
            const gridRow = Math.floor(index / cols);
            const gridCol = index % cols;
            const left = statsX + gridCol * columnWidth;
            const rowTop = row - 1 + gridRow * rowStep;
            const textX = centered ? left + columnWidth / 2 : left + (gridCol ? 3 * scale : 0);
            if (gridCol && !centered) {
                context.beginPath(); context.moveTo(left, (rowTop + 0.5) * scale); context.lineTo(left, (rowTop + 12.2) * scale);
                context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
            }
            if (gridRow > 0 && gridCol === 0 && !centered) {
                context.beginPath(); context.moveTo(statsX, (rowTop - 0.8) * scale); context.lineTo(statsX + totalWidth, (rowTop - 0.8) * scale);
                context.strokeStyle = palette.grid; context.lineWidth = 0.15 * scale; context.stroke();
            }
            context.textAlign = centered ? 'center' : 'left';
            context.fillStyle = palette.muted;
            fittedText(context, metric.label, textX, (rowTop + 3.4) * scale, columnWidth - 4 * scale, labelSize * scale, labelFont, 0.4 * scale, 700, textEffect);
            context.font = `700 ${unitSize * scale}px ${labelFont}`;
            const unitWidth = metric.unit ? context.measureText(metric.unit).width + 0.7 * scale : 0;
            const available = columnWidth - 4 * scale - unitWidth;
            const valueFamily = hasCjk(metric.value) ? SYSTEM_FONT : DISPLAY_FONT;
            const targetValueSize = (hasCjk(metric.value) ? valueSize * 0.72 : valueSize) * scale;
            context.font = `700 ${targetValueSize}px ${valueFamily}`;
            const naturalWidth = context.measureText(metric.value).width;
            const size = Math.min(targetValueSize, targetValueSize * available / Math.max(naturalWidth, 0.001));
            context.font = `700 ${size}px ${valueFamily}`;
            const valueX = centered ? textX - (context.measureText(metric.value).width + unitWidth) / 2 : textX;
            const valueBaseline = (rowTop + 4.3 + valueSize) * scale;
            context.textAlign = 'left';
            context.fillStyle = palette.ink;
            const valueWidth = fittedText(context, metric.value, valueX, valueBaseline, available, size, valueFamily, 0, 700, textEffect);
            if (metric.unit) {
                context.fillStyle = palette.muted;
                context.font = `700 ${unitSize * scale}px ${labelFont}`;
                paintEditorialGlyph(context, metric.unit, valueX + valueWidth + 0.7 * scale, valueBaseline, textEffect);
            }
        });
        return;
    }
    const columnWidth = totalWidth / metrics.length;
    const valueSize = centered ? 10 : 11;
    metrics.forEach((metric, index) => {
        const left = statsX + index * columnWidth;
        const textX = centered ? left + columnWidth / 2 : left + (index ? 3 * scale : 0);
        if (index && !centered) {
            context.beginPath(); context.moveTo(left, (row - 1) * scale); context.lineTo(left, (row + 19.9) * scale);
            context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
        }
        context.textAlign = centered ? 'center' : 'left'; context.fillStyle = palette.muted;
        fittedText(context, metric.label, textX, (row + 4) * scale, columnWidth - 4 * scale, 4 * scale, labelFont, 0.6 * scale, 700, textEffect);
        context.font = `700 ${4.6 * scale}px ${labelFont}`;
        const unitWidth = metric.unit ? context.measureText(metric.unit).width + 0.8 * scale : 0;
        const available = columnWidth - 4 * scale - unitWidth;
        const valueFamily = hasCjk(metric.value) ? SYSTEM_FONT : DISPLAY_FONT;
        const targetValueSize = (hasCjk(metric.value) ? valueSize * 0.72 : valueSize) * scale;
        context.font = `700 ${targetValueSize}px ${valueFamily}`;
        const naturalWidth = context.measureText(metric.value).width;
        const size = Math.min(targetValueSize, targetValueSize * available / Math.max(naturalWidth, 0.001));
        context.font = `700 ${size}px ${valueFamily}`;
        const valueX = centered ? textX - (context.measureText(metric.value).width + unitWidth) / 2 : textX;
        context.textAlign = 'left';
        context.fillStyle = palette.ink;
        const valueWidth = fittedText(context, metric.value, valueX, (row + 5.4 + valueSize) * scale, available, size, valueFamily, 0, 700, textEffect);
        if (metric.unit) {
            context.fillStyle = palette.muted;
            context.font = `700 ${4.6 * scale}px ${labelFont}`;
            paintEditorialGlyph(context, metric.unit, valueX + valueWidth + 0.8 * scale, (row + 5.4 + valueSize) * scale, textEffect);
        }
    });
}

function drawHeading(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    palette: FramePalette,
    scale: number,
    layout: FrameLayout,
    textEffect?: EditorialTextEffect,
    part: 'all' | 'title' | 'subtitle' = 'all',
): void {
    const title = (design.title.trim() || track.name).toUpperCase();
    const subtitle = design.subtitle.trim().toUpperCase();
    context.textAlign = 'left';
    const x = layout.poster?.margin ?? 14 * scale;
    const baseWidth = layout.poster?.headingWidth ?? 182 * scale;
    const width = design.showDifficulty ? Math.max(80 * scale, baseWidth - 42 * scale) : baseWidth;
    if (part === 'all' || part === 'title') {
        // All themes keep the charcoal design's heading; only its colours change.
        context.fillStyle = palette.ink;
        fittedText(context, title, x, layout.poster?.headingY ?? 36 * scale, width, layout.poster?.headingSize ?? 21 * scale, DISPLAY_FONT, 0.2 * scale, 700, textEffect);
        context.fillStyle = palette.accent;
        context.fillRect(x, layout.poster?.underlineY ?? 40.5 * scale, 22 * scale, 1.1 * scale);
    }
    if ((part === 'all' || part === 'subtitle') && subtitle) {
        context.fillStyle = design.photoDataUrl ? palette.photoMuted : palette.muted;
        fittedText(context, subtitle, x, layout.poster?.subtitleY ?? 48.89 * scale, width, 5.4 * scale, DISPLAY_FONT, 0.5 * scale, 700, textEffect);
    }
}

function drawCredits(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    layout: FrameLayout,
    palette: FramePalette,
    scale: number,
    attribution: string,
    language?: 'zh' | 'en',
    textEffect?: EditorialTextEffect,
): void {
    const labels = getFrameTypographyLabels(language);
    context.textAlign = 'left'; context.fillStyle = palette.muted;
    let credit = attribution;
    if (track.elevationSource === 'terrain') credit += `${credit ? ' · ' : ''}${labels.elevationSourceTerrain}`;
    else if (track.elevationSource === 'file') credit += `${credit ? ' · ' : ''}${labels.elevationSourceFile}`;
    else if (track.elevationSource === 'mixed') credit += `${credit ? ' · ' : ''}${labels.elevationSourceMixed}`;
    if (track.isSample) credit += `${credit ? ' · ' : ''}${labels.sampleRoute}`;
    const margin = layout.poster?.margin ?? 14 * scale;
    const creditY = layout.poster?.creditY ?? (layout.height / scale - 14) * scale;
    const creditWidth = layout.poster ? layout.width - margin * 2 - 43 * scale : 139 * scale;
    fittedText(context, credit, margin, creditY, creditWidth, 1.65 * scale, language === 'zh' ? SYSTEM_FONT : MONO_FONT, 0, 400, textEffect);
    context.textAlign = 'right';
    fittedText(context, 'TRACEBLOOM', layout.poster ? layout.width - margin : 196 * scale, creditY, 36 * scale, 2.8 * scale, MONO_FONT, 0.4 * scale, 400, textEffect);
}

/** Draw only the editorial stats strip with an animated/custom metric catalog (used for live-counting animation). */
export function drawFrameStatsProgress(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    catalogOverride: Record<FrameStatId, OverlayStatItem>,
    language: 'zh' | 'en' = 'zh',
): void {
    if (!design.showStats) return;
    const scale = layout.poster?.scale ?? layout.width / 210;
    const appearance = resolvePosterAppearance(design);
    const editorialTextEffect: EditorialTextEffect | undefined = appearance.textEffect !== 'none' && appearance.textEffectStrength > 0
        ? {
            effect: appearance.textEffect,
            strength: appearance.textEffectStrength,
            isLightInk: isLightColor(palette.ink),
            scale,
        }
        : undefined;
    drawStats(
        context,
        track,
        palette,
        scale,
        design.composition ?? 'classic',
        layout.poster,
        language,
        design.visibleStats,
        editorialTextEffect,
        catalogOverride,
    );
}

function drawTypography(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    attribution: string,
    language?: 'zh' | 'en',
    textEffect?: EditorialTextEffect,
    includeElevationCurve = true,
    includeStats = true,
): void {
    const scale = layout.poster?.scale ?? layout.width / 210;
    drawHeading(context, track, design, palette, scale, layout, textEffect);
    if (design.showDifficulty) {
        drawDifficultyStarBadge(context, track, layout, palette, {
            variant: 'editorial',
            language,
            levelOverride: design.difficultyLevel,
            position: design.difficultyPosition,
        });
    }
    if (design.showStats) {
        drawElevation(context, track, palette, scale, design.composition ?? 'classic', layout.poster, language, textEffect, includeElevationCurve, 1);
        if (includeStats) {
            drawStats(context, track, palette, scale, design.composition ?? 'classic', layout.poster, language, design.visibleStats, textEffect);
        }
    }
    drawCredits(context, track, layout, palette, scale, attribution, language, textEffect);
}

function drawPosterMapLandmarks(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    candidates: readonly FrameMapLandmark[],
    categories: readonly FrameMapLandmarkCategory[],
    options: FramePosterOptions,
    hudOptions?: ResolvedOverlayOptions,
    opacityOverride?: number,
): void {
    if (!candidates.length) return;
    const opacity = opacityOverride ?? mapLayerOpacity(design, getFramePalette(design.theme));
    if (opacity <= 0) return;

    const reserved: FrameLayout['mapRect'][] = [];
    const scale = Math.min(layout.width, layout.height) / 210;
    if (options.includeTypography !== false) {
        if (hudOptions) {
            const hasTitle = hudOptions.showTitle && Boolean(design.title.trim() || track.name);
            const hasLegend = hudOptions.showElevationLegend && track.minElevation !== null && track.maxElevation !== null;
            const hud = getOverlayHudLayoutMetrics(layout.width, layout.height, hudOptions, hasTitle, hasLegend, design.showStats);
            const pad = 3 * hud.unit;
            reserved.push({ x: hud.x - pad, y: hud.y - pad, width: hud.width + 2 * pad, height: hud.height + 2 * pad });
            reserved.push({ x: layout.width - 31 * scale, y: layout.height - 11 * scale, width: 31 * scale, height: 11 * scale });
            if (design.showDifficulty) {
                reserved.push({ x: layout.width - 49 * scale, y: 5 * scale, width: 45 * scale, height: 21 * scale });
            }
        } else if (layout.poster) {
            const { elevation, elevationLabelY, stats, creditY, underlineY, subtitleY } = layout.poster;
            const headingBottom = (design.subtitle.trim() ? subtitleY : underlineY) + 4 * scale;
            reserved.push({ x: 0, y: 0, width: layout.width, height: headingBottom });
            reserved.push({ x: 0, y: creditY - 6 * scale, width: layout.width, height: 10 * scale });
            if (design.showStats) {
                const elevationTop = elevationLabelY - 7 * scale;
                reserved.push({ ...elevation, y: elevationTop, height: elevation.y + elevation.height - elevationTop + 3 * scale });
                reserved.push({ ...stats, y: stats.y - 5 * scale, height: stats.height + 8 * scale });
            }
        }
    }

    if (options.includeRoute !== false && design.showWaypoints !== false && design.waypoints?.length) {
        context.save();
        const waypoints = getAllWaypointScreenGeometries(design.waypoints, layout, design.routeWidth, context);
        context.restore();
        const padding = 2 * scale;
        for (const waypoint of waypoints) {
            const { anchorX, anchorY, kind, hasLabel, pillX, pillY, pillWidth, pillHeight } = waypoint;
            const radius = kind === 'start' || kind === 'end'
                ? Math.max(2.9 * scale, Math.min(3, Math.max(0.8, design.routeWidth)) * 1.85) + padding
                : 4.5 * scale;
            reserved.push({ x: anchorX - radius, y: anchorY - radius, width: 2 * radius, height: 2 * radius });
            if (hasLabel) {
                reserved.push({ x: pillX - padding, y: pillY - padding, width: pillWidth + 2 * padding, height: pillHeight + 2 * padding });
            }
        }
    }

    const customColor = design.mapLandmarkColor?.trim();
    const ink = customColor && /^#[0-9a-f]{6}$/i.test(customColor)
        ? customColor
        : getFrameMapLandmarkDefaultColor(getFrameTheme(design.theme).isDark);
    context.save();
    context.globalAlpha *= opacity;
    try {
        drawFrameMapLandmarks(context, candidates, {
            layout: getFrameMapLayout(layout),
            routeLayout: layout,
            track,
            routeWidth: design.routeWidth,
            includeRoute: options.includeRoute,
            categories,
            language: options.language,
            ink,
            halo: isLightColor(ink) ? '#20252B' : '#F7F5EE',
            reserved,
        });
    } finally {
        context.restore();
    }
}

export interface FrameTypographyOptions {
    pixelRatio?: number;
    signal?: AbortSignal;
    language?: 'zh' | 'en';
    /** Actual successful background/terrain credits supplied by its renderer. */
    attribution?: string;
}

/** Transparent title, data graphics and credits for the front glass of a terrain frame. */
export async function renderFrameTypography(track: FrameTrack, design: FrameDesign, options: FrameTypographyOptions = {}): Promise<HTMLCanvasElement> {
    throwIfAborted(options.signal);
    await loadFrameFont(options.signal);
    const layout = getFrameLayout(track, design.size, design.composition ?? 'classic');
    const ratio = Math.min(16, Math.max(1, options.pixelRatio ?? 4));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(layout.width * ratio); canvas.height = Math.round(layout.height * ratio);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    context.scale(ratio, ratio);
    const palette = getFramePalette(design.theme);
    drawTextBackground(context, layout, design, palette);
    drawTypography(context, track, design, layout, palette, options.attribution ?? '', options.language);
    throwIfAborted(options.signal);
    return canvas;
}

/** Millimetre poster composition shared by the 3D paper texture and the 300 dpi download. */
export async function renderFramePoster(track: FrameTrack, design: FrameDesign, options: FramePosterOptions = {}): Promise<HTMLCanvasElement> {
    throwIfAborted(options.signal);
    await loadFrameFont(options.signal);
    const composition = design.composition ?? 'classic';
    const appearance = resolvePosterAppearance(design);
    const hudMode = appearance.typographyStyle === 'hud' && Boolean(design.posterRatio);
    const layout = hudMode && design.posterRatio
        ? (() => {
            const dimensions = getFramePosterDimensions(design.posterRatio);
            return getOverlayRouteLayout(track, dimensions.width, dimensions.height, appearance.overlay.routeBox);
        })()
        : design.posterRatio
            ? getPosterLayout(track, design.posterRatio, composition, design.showStats, appearance.editorialLayout)
            : getFrameLayout(track, design.size, composition);
    const outputDimensions = design.posterRatio && options.outputLongEdge !== undefined
        ? getFramePosterPixelDimensions(design.posterRatio, options.outputLongEdge)
        : undefined;
    const ratio = outputDimensions
        ? Math.max(outputDimensions.width, outputDimensions.height) / Math.max(layout.width, layout.height)
        : Math.min(16, Math.max(1, options.pixelRatio ?? 4));
    const canvas = document.createElement('canvas');
    canvas.width = outputDimensions?.width ?? Math.round(layout.width * ratio);
    canvas.height = outputDimensions?.height ?? Math.round(layout.height * ratio);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    context.scale(outputDimensions ? canvas.width / layout.width : ratio, outputDimensions ? canvas.height / layout.height : ratio);
    const palette = getFramePalette(design.theme);
    context.fillStyle = palette.paper;
    context.fillRect(0, 0, layout.width, layout.height);
    const landmarkCategories = getMapLandmarkCategories(design);
    const map = await drawMap(context, layout, ratio, design, palette, options, landmarkCategories.length > 0);
    let attribution = map.attribution;
    if (options.terrainAttribution) attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(options.language).terrainAttribution}: ${options.terrainAttribution}`;
    throwIfAborted(options.signal);
    let overlayAttribution = '';
    if (design.showTerrainOverlay) {
        const terrain = await drawFrameTerrainLayer(context, getFrameMapLayout(layout), design.theme, {
            signal: options.signal, onStatus: options.onTerrainOverlayStatus, onFailure: options.onTerrainOverlayFailure, terrainShading: design.terrainShading ?? 3,
            terrainStyle: design.terrainStyle ?? 'hillshade', contourDensity: design.contourDensity ?? 3,
        });
        overlayAttribution = terrain.attribution;
        if (overlayAttribution) attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(options.language).terrainAttribution}: ${overlayAttribution}`;
    } else options.onTerrainOverlayStatus?.('off');
    throwIfAborted(options.signal);
    if (design.showContours) {
        const contours = await drawFrameContours(context, getFrameMapLayout(layout), design.theme, design.contourDensity ?? 3, {
            signal: options.signal, onStatus: options.onContourStatus, onFailure: options.onContourFailure,
            // Old saved designs can retain their combined contour-and-shade
            // rendering; the editor controls the new independent layers.
            terrainShading: design.showTerrainOverlay === undefined ? design.terrainShading ?? 3 : 0,
        });
        if (contours.attribution && contours.attribution !== overlayAttribution) attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(options.language).contourAttribution}: ${contours.attribution}`;
    } else options.onContourStatus?.('off');
    throwIfAborted(options.signal);
    options.onAttribution?.(attribution);
    throwIfAborted(options.signal);
    if (hudMode) {
        const isLightInk = resolveOutdoorOverlayLightInk(context, track, design, layout, palette, appearance.overlay, options.language);
        const maskStrength = design.maskOpacity === undefined ? 0.45 : textMaskOpacity(design);
        drawOutdoorOverlayScrim(
            context,
            track,
            design,
            layout,
            appearance.overlay,
            isLightInk,
            maskStrength,
            options.includeRoute !== false,
            options.includeTypography !== false,
            options.language,
        );
        drawPosterMapLandmarks(context, track, design, layout, map.landmarks, landmarkCategories, options, appearance.overlay);
        if (options.includeRoute !== false) {
            const waypointsOwnEndpoints = design.showWaypoints !== false
                && Boolean(design.waypoints?.some((item) => item.kind === 'start' || item.kind === 'end'));
            const routeOptions = waypointsOwnEndpoints ? { ...appearance.overlay, showEndpoints: false } : appearance.overlay;
            drawOutdoorOverlayRoute(context, track, design, layout, palette, routeOptions, options.language);
            drawRouteWaypoints(context, design, layout, palette, {
                accentColor: appearance.routeColorMode === 'custom' ? appearance.routeColor : palette.route,
                isLightInk,
                language: options.language,
            });
        }
        if (options.includeTypography !== false) {
            const hudSections = options.includeStats === false
                ? { title: true, hero: false, legend: true, stats: false, difficulty: true, watermark: true }
                : undefined;
            drawOutdoorOverlayHud(context, track, design, layout, palette, appearance.overlay, options.language, isLightInk, hudSections);
        }
        return canvas;
    }
    const editorialPalette = appearance.inkMode === 'theme'
        ? palette
        : resolveEditorialTypographyPalette(context, layout, palette, appearance.inkMode);
    const activeRouteColor = appearance.routeColorMode === 'custom' ? appearance.routeColor : palette.route;
    const editorialTextEffect: EditorialTextEffect | undefined = appearance.textEffect !== 'none' && appearance.textEffectStrength > 0
        ? {
            effect: appearance.textEffect,
            strength: appearance.textEffectStrength,
            isLightInk: isLightColor(editorialPalette.ink),
            scale: layout.poster?.scale ?? layout.width / 210,
        }
        : undefined;
    if (options.includeTypography !== false) drawTextBackground(context, layout, design, palette);
    drawPosterMapLandmarks(context, track, design, layout, map.landmarks, landmarkCategories, options);
    if (options.includeRoute !== false) {
        const waypointsOwnEndpoints = Boolean(design.posterRatio)
            && design.showWaypoints !== false
            && Boolean(design.waypoints?.some((item) => item.kind === 'start' || item.kind === 'end'));
        const useStyledRoute = Boolean(design.posterRatio)
            && (appearance.routeColorMode === 'elevation' || appearance.markerStyle !== 'none' || (appearance.showEndpoints && !waypointsOwnEndpoints));
        if (useStyledRoute) {
            const routeOptions = waypointsOwnEndpoints ? { ...appearance.overlay, showEndpoints: false } : appearance.overlay;
            drawOutdoorOverlayRoute(context, track, design, layout, palette, routeOptions, options.language);
        } else {
            context.save(); context.beginPath();
            // Keep round caps and thick outlines beyond the fit box, as in the 3D mesh.
            context.rect(0, 0, layout.width, layout.height); context.clip();
            context.lineCap = 'round'; context.lineJoin = 'round'; context.strokeStyle = activeRouteColor;
            // This is a physical millimetre width, also used by the raised 3D mesh.
            context.lineWidth = Math.min(3, Math.max(0.8, design.routeWidth));
            for (const segment of track.displaySegments ?? track.segments) {
                if (segment.length < 2) continue;
                context.beginPath();
                segment.forEach((point, index) => { const p = layout.project(point); if (!index) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y); });
                if (hasSatelliteBackground(design) && mapLayerOpacity(design, palette) > 0) {
                    context.save();
                    context.strokeStyle = palette.paper;
                    context.lineWidth += 0.65;
                    context.stroke();
                    context.restore();
                }
                context.stroke();
            }
            context.restore();
        }
        if (design.posterRatio) {
            drawRouteWaypoints(context, design, layout, editorialPalette, {
                accentColor: activeRouteColor,
                isLightInk: isLightColor(editorialPalette.ink),
                language: options.language,
            });
        }
    }
    if (options.includeTypography !== false) {
        drawTypography(
            context,
            track,
            design,
            layout,
            editorialPalette,
            attribution,
            options.language,
            editorialTextEffect,
            options.includeElevationCurve !== false,
            options.includeStats !== false,
        );
    }
    return canvas;
}

export interface FramePosterPixelRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface FramePosterRenderedLayer extends FramePosterPixelRect {
    name: string;
    opacity: number;
    data: Uint8ClampedArray;
}

export interface FramePosterRenderedGroup {
    name: string;
    layers: FramePosterRenderedLayer[];
}

export interface FramePosterBlueprintWaypoint {
    index: number;
    id: string;
    kind: string;
    name: string;
    lat: number;
    lon: number;
    elevation: number | null;
    progress: number;
    distanceKm?: number;
    anchorPx: { x: number; y: number };
    labelPx: { x: number; y: number; width: number; height: number } | null;
}

export interface FramePosterBlueprintMetadata {
    generator: 'TraceBloom';
    version: 1;
    exportedAt: string;
    title: string;
    subtitle: string;
    canvas: {
        width: number;
        height: number;
        dpi: number;
        posterRatio: string | null;
        typographyStyle: string;
        theme: string;
        language: 'zh' | 'en';
    };
    bounds: {
        north: number;
        south: number;
        east: number;
        west: number;
    };
    stats: {
        distanceKm: number;
        ascentM: number | null;
        durationSeconds: number | null;
        minElevation: number | null;
        maxElevation: number | null;
        elevationSource: string | null;
    };
    waypoints: FramePosterBlueprintWaypoint[];
    layers: Array<{
        group: string;
        name: string;
        left: number;
        top: number;
        width: number;
        height: number;
        opacity: number;
    }>;
}

export interface FramePosterLayersResult {
    width: number;
    height: number;
    compositeCanvas: HTMLCanvasElement;
    groups: FramePosterRenderedGroup[];
    blueprint: FramePosterBlueprintMetadata;
}

/** Trim transparent borders from RGBA image data to keep PSD layers compact and memory-safe. */
export function trimRgbaImageData(
    data: Uint8ClampedArray,
    width: number,
    height: number,
): (FramePosterPixelRect & { data: Uint8ClampedArray }) | null {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
        const rowOffset = y * width * 4;
        for (let x = 0; x < width; x += 1) {
            if (data[rowOffset + x * 4 + 3] > 0) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < minX || maxY < minY) return null;
    const trimWidth = maxX - minX + 1;
    const trimHeight = maxY - minY + 1;
    if (minX === 0 && minY === 0 && trimWidth === width && trimHeight === height) {
        return { left: 0, top: 0, width, height, data: new Uint8ClampedArray(data) };
    }
    const cropped = new Uint8ClampedArray(trimWidth * trimHeight * 4);
    const rowBytes = trimWidth * 4;
    for (let y = 0; y < trimHeight; y += 1) {
        const srcStart = ((minY + y) * width + minX) * 4;
        cropped.set(data.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
    }
    return { left: minX, top: minY, width: trimWidth, height: trimHeight, data: cropped };
}

function sanitizeLayerLabel(value: string, fallback: string): string {
    const cleaned = value.replace(/[\r\n\t/\\:*?"<>|]+/g, ' ').trim();
    return (cleaned || fallback).slice(0, 48);
}

/** Render the poster into independent, tightly-cropped pixel layers plus a composite preview and blueprint metadata. */
export async function renderFramePosterLayers(
    track: FrameTrack,
    design: FrameDesign,
    options: FramePosterOptions = {},
): Promise<FramePosterLayersResult> {
    throwIfAborted(options.signal);
    await loadFrameFont(options.signal);
    const language = options.language ?? 'zh';
    const composition = design.composition ?? 'classic';
    const appearance = resolvePosterAppearance(design);
    const hudMode = appearance.typographyStyle === 'hud' && Boolean(design.posterRatio);
    const layout = hudMode && design.posterRatio
        ? (() => {
            const dimensions = getFramePosterDimensions(design.posterRatio);
            return getOverlayRouteLayout(track, dimensions.width, dimensions.height, appearance.overlay.routeBox);
        })()
        : design.posterRatio
            ? getPosterLayout(track, design.posterRatio, composition, design.showStats, appearance.editorialLayout)
            : getFrameLayout(track, design.size, composition);
    const outputDimensions = design.posterRatio && options.outputLongEdge !== undefined
        ? getFramePosterPixelDimensions(design.posterRatio, options.outputLongEdge)
        : undefined;
    const ratio = outputDimensions
        ? Math.max(outputDimensions.width, outputDimensions.height) / Math.max(layout.width, layout.height)
        : Math.min(16, Math.max(1, options.pixelRatio ?? 4));
    const width = outputDimensions?.width ?? Math.round(layout.width * ratio);
    const height = outputDimensions?.height ?? Math.round(layout.height * ratio);
    const scaleX = outputDimensions ? width / layout.width : ratio;
    const scaleY = outputDimensions ? height / layout.height : ratio;

    const compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = width;
    compositeCanvas.height = height;
    const compositeContext = compositeCanvas.getContext('2d', { willReadFrequently: true });
    if (!compositeContext) throw new Error('FRAME_CANVAS_UNAVAILABLE');

    const scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = width;
    scratchCanvas.height = height;
    const scratchContext = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!scratchContext) throw new Error('FRAME_CANVAS_UNAVAILABLE');

    const palette = getFramePalette(design.theme);
    const groups: FramePosterRenderedGroup[] = [];

    const captureLayer = async (
        name: string,
        draw: (context: CanvasRenderingContext2D) => void | Promise<void>,
        layerOptions: { opacity?: number; fullFrame?: boolean } = {},
    ): Promise<FramePosterRenderedLayer | null> => {
        throwIfAborted(options.signal);
        const opacity = Math.min(1, Math.max(0, layerOptions.opacity ?? 1));
        scratchContext.setTransform(1, 0, 0, 1, 0, 0);
        scratchContext.clearRect(0, 0, width, height);
        scratchContext.globalAlpha = 1;
        scratchContext.globalCompositeOperation = 'source-over';
        scratchContext.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        await draw(scratchContext);
        throwIfAborted(options.signal);

        const raw = scratchContext.getImageData(0, 0, width, height);
        const trimmed = layerOptions.fullFrame
            ? { left: 0, top: 0, width, height, data: new Uint8ClampedArray(raw.data) }
            : trimRgbaImageData(raw.data, width, height);
        if (!trimmed) return null;

        compositeContext.save();
        compositeContext.setTransform(1, 0, 0, 1, 0, 0);
        compositeContext.globalAlpha = opacity;
        compositeContext.drawImage(scratchCanvas, 0, 0);
        compositeContext.restore();

        return {
            name,
            left: trimmed.left,
            top: trimmed.top,
            width: trimmed.width,
            height: trimmed.height,
            opacity,
            data: trimmed.data,
        };
    };

    const pushGroup = (name: string, layers: Array<FramePosterRenderedLayer | null>) => {
        const valid = layers.filter((layer): layer is FramePosterRenderedLayer => layer !== null);
        if (valid.length > 0) groups.push({ name, layers: valid });
    };

    // 01_Background
    const backgroundLayers: Array<FramePosterRenderedLayer | null> = [];
    backgroundLayers.push(await captureLayer('Paper', (ctx) => {
        ctx.fillStyle = palette.paper;
        ctx.fillRect(0, 0, layout.width, layout.height);
    }, { fullFrame: true }));

    const landmarkCategories = getMapLandmarkCategories(design);
    let mapLandmarks: FrameMapLandmark[] = [];
    let attribution = '';
    if (design.showMap) {
        const satellite = design.mapStyle === 'satellite';
        const mapOpacity = mapLayerOpacity(design, palette);
        let mapRendered = false;
        const mapLayer = await captureLayer(satellite ? 'Map_Satellite' : 'Map_Vector', async (ctx) => {
            const result = satellite
                ? await drawFrameSatelliteMap(ctx, getFrameMapLayout(layout), { pixelRatio: ratio, signal: options.signal, onStatus: options.onMapStatus })
                : await drawFrameVectorMap(ctx, getFrameMapLayout(layout), design.theme, {
                    signal: options.signal, mapContrast: design.mapContrast, onStatus: options.onMapStatus,
                    includeLandmarks: landmarkCategories.length > 0,
                });
            throwIfAborted(options.signal);
            if (result.status === 'ready') {
                mapRendered = true;
                if (satellite && 'provider' in result && result.provider) {
                    options.onSatelliteDetails?.({ provider: result.provider, zoom: result.zoom });
                }
                attribution = result.attribution;
                if ('landmarks' in result) mapLandmarks = result.landmarks ?? [];
            }
        }, { opacity: mapOpacity });
        if (mapRendered && mapLayer) backgroundLayers.push(mapLayer);
    } else {
        options.onMapStatus?.('off');
    }

    if (design.photoDataUrl) {
        backgroundLayers.push(await captureLayer('Photo_Background', async (ctx) => {
            await drawPhotoBackground(ctx, layout, design, palette, options.signal, true);
        }, { opacity: photoLayerOpacity(design) }));
    }

    if (options.terrainAttribution) {
        attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(language).terrainAttribution}: ${options.terrainAttribution}`;
    }

    let overlayAttribution = '';
    if (design.showTerrainOverlay) {
        backgroundLayers.push(await captureLayer('Terrain_Shading', async (ctx) => {
            const terrain = await drawFrameTerrainLayer(ctx, getFrameMapLayout(layout), design.theme, {
                signal: options.signal,
                onStatus: options.onTerrainOverlayStatus,
                onFailure: options.onTerrainOverlayFailure,
                terrainShading: design.terrainShading ?? 3,
                terrainStyle: design.terrainStyle ?? 'hillshade',
                contourDensity: design.contourDensity ?? 3,
            });
            overlayAttribution = terrain.attribution;
            if (overlayAttribution) attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(language).terrainAttribution}: ${overlayAttribution}`;
        }));
    } else {
        options.onTerrainOverlayStatus?.('off');
    }

    if (design.showContours) {
        backgroundLayers.push(await captureLayer('Contours', async (ctx) => {
            const contours = await drawFrameContours(ctx, getFrameMapLayout(layout), design.theme, design.contourDensity ?? 3, {
                signal: options.signal,
                onStatus: options.onContourStatus,
                onFailure: options.onContourFailure,
                terrainShading: design.showTerrainOverlay === undefined ? design.terrainShading ?? 3 : 0,
            });
            if (contours.attribution && contours.attribution !== overlayAttribution) {
                attribution += `${attribution ? ' · ' : ''}${getFrameTypographyLabels(language).contourAttribution}: ${contours.attribution}`;
            }
        }));
    } else {
        options.onContourStatus?.('off');
    }
    options.onAttribution?.(attribution);
    pushGroup('01_Background', backgroundLayers);

    const captureMapLandmarks = async (hudOptions?: ResolvedOverlayOptions) => {
        if (!mapLandmarks.length) return;
        const mapOpacity = mapLayerOpacity(design, palette);
        if (mapOpacity <= 0) return;
        pushGroup('02_Map_Landmarks', [
            await captureLayer('Map_Landmarks', (ctx) => {
                drawPosterMapLandmarks(ctx, track, design, layout, mapLandmarks, landmarkCategories, { ...options, language }, hudOptions, 1);
            }, { opacity: mapOpacity }),
        ]);
    };

    // Prepare waypoint blueprint coordinates (exact screen geometry)
    const blueprintWaypoints: FramePosterBlueprintWaypoint[] = [];
    const activeWaypoints = design.posterRatio && design.showWaypoints !== false && design.waypoints?.length
        ? design.waypoints
        : [];
    if (activeWaypoints.length > 0) {
        scratchContext.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        const geos = getAllWaypointScreenGeometries(activeWaypoints, layout, design.routeWidth, scratchContext);
        activeWaypoints.forEach((wp, index) => {
            const geo = geos[index];
            if (!geo) return;
            const kind = wp.kind ?? 'custom';
            const builtinFallback = kind === 'start'
                ? (language === 'zh' ? '起点' : 'Start')
                : kind === 'end'
                    ? (language === 'zh' ? '终点' : 'End')
                    : kind === 'peak'
                        ? (language === 'zh' ? '最高点' : 'Peak')
                        : kind === 'low'
                            ? (language === 'zh' ? '最低点' : 'Low')
                            : `WP_${String(index + 1).padStart(2, '0')}`;
            const fallbackName = kind === 'custom'
                ? builtinFallback
                : (getBuiltinWaypointDefaultName(kind, language) || builtinFallback);
            blueprintWaypoints.push({
                index: index + 1,
                id: wp.id,
                kind,
                name: wp.name.trim() || fallbackName,
                lat: wp.lat,
                lon: wp.lon,
                elevation: wp.elevation,
                progress: wp.progress,
                distanceKm: wp.distanceKm,
                anchorPx: {
                    x: Math.round(geo.anchorX * scaleX),
                    y: Math.round(geo.anchorY * scaleY),
                },
                labelPx: geo.hasLabel
                    ? {
                        x: Math.round(geo.pillX * scaleX),
                        y: Math.round(geo.pillY * scaleY),
                        width: Math.round(geo.pillWidth * scaleX),
                        height: Math.round(geo.pillHeight * scaleY),
                    }
                    : null,
            });
        });
    }

    if (hudMode) {
        const isLightInk = resolveOutdoorOverlayLightInk(compositeContext, track, design, layout, palette, appearance.overlay, language);
        const maskStrength = design.maskOpacity === undefined ? 0.45 : textMaskOpacity(design);

        // 02_Scrim
        pushGroup('02_Scrim', [
            await captureLayer('Text_Mask', (ctx) => {
                drawOutdoorOverlayScrim(
                    ctx,
                    track,
                    design,
                    layout,
                    appearance.overlay,
                    isLightInk,
                    maskStrength,
                    options.includeRoute !== false,
                    options.includeTypography !== false,
                    language,
                );
            }),
        ]);
        await captureMapLandmarks(appearance.overlay);

        // 03_Route & 04_Waypoints
        if (options.includeRoute !== false) {
            const waypointsOwnEndpoints = design.showWaypoints !== false
                && Boolean(design.waypoints?.some((item) => item.kind === 'start' || item.kind === 'end'));
            const routeOptions = waypointsOwnEndpoints ? { ...appearance.overlay, showEndpoints: false } : appearance.overlay;
            pushGroup('03_Route', [
                await captureLayer('Track_Path', (ctx) => {
                    drawOutdoorOverlayRoute(ctx, track, design, layout, palette, routeOptions, language);
                }),
            ]);

            if (activeWaypoints.length > 0) {
                const wpLayers: Array<FramePosterRenderedLayer | null> = [];
                const wpAccent = appearance.routeColorMode === 'custom' ? appearance.routeColor : palette.route;
                for (let index = 0; index < activeWaypoints.length; index += 1) {
                    const wp = activeWaypoints[index];
                    const bp = blueprintWaypoints[index];
                    const label = sanitizeLayerLabel(bp?.name ?? wp.name, `Point_${index + 1}`);
                    const layerName = `WP_${String(index + 1).padStart(2, '0')}_${label}`;
                    wpLayers.push(await captureLayer(layerName, (ctx) => {
                        drawRouteWaypoints(ctx, design, layout, palette, {
                            accentColor: wpAccent,
                            isLightInk,
                            language,
                            onlyWaypointId: wp.id,
                        });
                    }));
                }
                pushGroup('04_Waypoints', wpLayers);
            }
        }

        // 05_Typography (HUD sections split into clean layers)
        if (options.includeTypography !== false) {
            const hudSectionEntries: Array<[string, Parameters<typeof drawOutdoorOverlayHud>[8]]> = [
                ['Title', { title: true, hero: false, legend: false, stats: false, difficulty: false, watermark: false }],
                ['Hero_Distance', { title: false, hero: true, legend: false, stats: false, difficulty: false, watermark: false }],
                ['Elevation_Legend', { title: false, hero: false, legend: true, stats: false, difficulty: false, watermark: false }],
                ['Stats', { title: false, hero: false, legend: false, stats: true, difficulty: false, watermark: false }],
                ['Difficulty_Badge', { title: false, hero: false, legend: false, stats: false, difficulty: true, watermark: false }],
                ['Watermark', { title: false, hero: false, legend: false, stats: false, difficulty: false, watermark: true }],
            ];
            const typoLayers: Array<FramePosterRenderedLayer | null> = [];
            for (const [sectionName, sections] of hudSectionEntries) {
                typoLayers.push(await captureLayer(sectionName, (ctx) => {
                    drawOutdoorOverlayHud(ctx, track, design, layout, palette, appearance.overlay, language, isLightInk, sections);
                }));
            }
            pushGroup('05_Typography', typoLayers);
        }
    } else {
        const editorialPalette = appearance.inkMode === 'theme'
            ? palette
            : resolveEditorialTypographyPalette(compositeContext, layout, palette, appearance.inkMode);
        const activeRouteColor = appearance.routeColorMode === 'custom' ? appearance.routeColor : palette.route;
        const editorialTextEffect: EditorialTextEffect | undefined = appearance.textEffect !== 'none' && appearance.textEffectStrength > 0
            ? {
                effect: appearance.textEffect,
                strength: appearance.textEffectStrength,
                isLightInk: isLightColor(editorialPalette.ink),
                scale: layout.poster?.scale ?? layout.width / 210,
            }
            : undefined;

        // 02_Scrim
        if (options.includeTypography !== false) {
            pushGroup('02_Scrim', [
                await captureLayer('Text_Mask', (ctx) => {
                    drawTextBackground(ctx, layout, design, palette);
                }),
            ]);
        }
        await captureMapLandmarks();

        // 03_Route & 04_Waypoints
        if (options.includeRoute !== false) {
            const waypointsOwnEndpoints = Boolean(design.posterRatio)
                && design.showWaypoints !== false
                && Boolean(design.waypoints?.some((item) => item.kind === 'start' || item.kind === 'end'));
            const useStyledRoute = Boolean(design.posterRatio)
                && (appearance.routeColorMode === 'elevation' || appearance.markerStyle !== 'none' || (appearance.showEndpoints && !waypointsOwnEndpoints));

            pushGroup('03_Route', [
                await captureLayer('Track_Path', (ctx) => {
                    if (useStyledRoute) {
                        const routeOptions = waypointsOwnEndpoints ? { ...appearance.overlay, showEndpoints: false } : appearance.overlay;
                        drawOutdoorOverlayRoute(ctx, track, design, layout, palette, routeOptions, language);
                    } else {
                        ctx.save();
                        ctx.beginPath();
                        ctx.rect(0, 0, layout.width, layout.height);
                        ctx.clip();
                        ctx.lineCap = 'round';
                        ctx.lineJoin = 'round';
                        ctx.strokeStyle = activeRouteColor;
                        ctx.lineWidth = Math.min(3, Math.max(0.8, design.routeWidth));
                        for (const segment of track.displaySegments ?? track.segments) {
                            if (segment.length < 2) continue;
                            ctx.beginPath();
                            segment.forEach((point, index) => {
                                const p = layout.project(point);
                                if (!index) ctx.moveTo(p.x, p.y);
                                else ctx.lineTo(p.x, p.y);
                            });
                            if (hasSatelliteBackground(design) && mapLayerOpacity(design, palette) > 0) {
                                ctx.save();
                                ctx.strokeStyle = palette.paper;
                                ctx.lineWidth += 0.65;
                                ctx.stroke();
                                ctx.restore();
                            }
                            ctx.stroke();
                        }
                        ctx.restore();
                    }
                }),
            ]);

            if (activeWaypoints.length > 0) {
                const wpLayers: Array<FramePosterRenderedLayer | null> = [];
                const wpLightInk = isLightColor(editorialPalette.ink);
                for (let index = 0; index < activeWaypoints.length; index += 1) {
                    const wp = activeWaypoints[index];
                    const bp = blueprintWaypoints[index];
                    const label = sanitizeLayerLabel(bp?.name ?? wp.name, `Point_${index + 1}`);
                    const layerName = `WP_${String(index + 1).padStart(2, '0')}_${label}`;
                    wpLayers.push(await captureLayer(layerName, (ctx) => {
                        drawRouteWaypoints(ctx, design, layout, editorialPalette, {
                            accentColor: activeRouteColor,
                            isLightInk: wpLightInk,
                            language,
                            onlyWaypointId: wp.id,
                        });
                    }));
                }
                pushGroup('04_Waypoints', wpLayers);
            }
        }

        // 05_Typography (Editorial sections split cleanly)
        if (options.includeTypography !== false) {
            const scale = layout.poster?.scale ?? layout.width / 210;
            const typoLayers: Array<FramePosterRenderedLayer | null> = [];
            typoLayers.push(await captureLayer('Title', (ctx) => {
                drawHeading(ctx, track, design, editorialPalette, scale, layout, editorialTextEffect, 'title');
            }));
            if (design.subtitle.trim()) {
                typoLayers.push(await captureLayer('Subtitle', (ctx) => {
                    drawHeading(ctx, track, design, editorialPalette, scale, layout, editorialTextEffect, 'subtitle');
                }));
            }
            if (design.showDifficulty) {
                typoLayers.push(await captureLayer('Difficulty_Badge', (ctx) => {
                    drawDifficultyStarBadge(ctx, track, layout, editorialPalette, {
                        variant: 'editorial',
                        language,
                        levelOverride: design.difficultyLevel,
                        position: design.difficultyPosition,
                    });
                }));
            }
            if (design.showStats) {
                typoLayers.push(await captureLayer('Elevation_Profile', (ctx) => {
                    drawElevation(ctx, track, editorialPalette, scale, composition, layout.poster, language, editorialTextEffect);
                }));
                typoLayers.push(await captureLayer('Stats', (ctx) => {
                    drawStats(ctx, track, editorialPalette, scale, composition, layout.poster, language, design.visibleStats, editorialTextEffect);
                }));
            }
            typoLayers.push(await captureLayer('Credits', (ctx) => {
                drawCredits(ctx, track, layout, editorialPalette, scale, attribution, language, editorialTextEffect);
            }));
            pushGroup('05_Typography', typoLayers);
        }
    }

    const fullBounds = getFrameMapLayout(layout).bounds;
    const blueprint: FramePosterBlueprintMetadata = {
        generator: 'TraceBloom',
        version: 1,
        exportedAt: new Date().toISOString(),
        title: design.title.trim() || track.name,
        subtitle: design.subtitle.trim(),
        canvas: {
            width,
            height,
            dpi: 300,
            posterRatio: design.posterRatio ?? null,
            typographyStyle: appearance.typographyStyle,
            theme: design.theme,
            language,
        },
        bounds: {
            north: fullBounds.north,
            south: fullBounds.south,
            east: fullBounds.east,
            west: fullBounds.west,
        },
        stats: {
            distanceKm: track.distanceKm,
            ascentM: track.ascentM,
            durationSeconds: track.durationSeconds,
            minElevation: track.minElevation,
            maxElevation: track.maxElevation,
            elevationSource: track.elevationSource ?? null,
        },
        waypoints: blueprintWaypoints,
        layers: groups.flatMap((group) =>
            group.layers.map((layer) => ({
                group: group.name,
                name: layer.name,
                left: layer.left,
                top: layer.top,
                width: layer.width,
                height: layer.height,
                opacity: Number(layer.opacity.toFixed(3)),
            })),
        ),
    };

    // Release temporary scratch canvas memory promptly
    scratchCanvas.width = 0;
    scratchCanvas.height = 0;

    return { width, height, compositeCanvas, groups, blueprint };
}

/** Create the full-resolution printable image for downloading or displaying. */
export async function createFramePosterImage(track: FrameTrack, design: FrameDesign, language: 'zh' | 'en' = 'zh', outputLongEdge = FRAME_POSTER_DEFAULT_LONG_EDGE): Promise<{ blob: Blob; fileName: string }> {
    let mapReady = false;
    let contoursReady = !design.showContours;
    let terrainOverlayReady = !design.showTerrainOverlay || design.terrainShading === 0;
    const canvas = await renderFramePoster(track, design, {
        pixelRatio: 300 / 25.4, language,
        outputLongEdge: design.posterRatio ? outputLongEdge : undefined,
        onMapStatus: (status) => { mapReady = status === 'ready'; },
        onContourStatus: (status) => { contoursReady = status === 'ready' || status === 'empty' || (!design.showContours && status === 'off'); },
        onTerrainOverlayStatus: (status) => { terrainOverlayReady = status === 'ready' || status === 'empty' || ((!design.showTerrainOverlay || design.terrainShading === 0) && status === 'off'); },
    });
    if (design.showMap && !mapReady) throw new Error('FRAME_MAP_UNAVAILABLE');
    if (!contoursReady) throw new Error('FRAME_CONTOURS_UNAVAILABLE');
    if (!terrainOverlayReady) throw new Error('FRAME_TERRAIN_OVERLAY_UNAVAILABLE');
    const rawBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('FRAME_EXPORT_FAILED')), 'image/png'));
    const blob = await setFramePngResolution(rawBlob);
    const format = design.posterRatio?.replace(':', 'x') ?? design.size;
    const fileName = `${(design.title || track.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 90) || 'route'}-${format}-300dpi.png`;
    return { blob, fileName };
}

export async function downloadFramePoster(track: FrameTrack, design: FrameDesign, language: 'zh' | 'en' = 'zh', outputLongEdge = FRAME_POSTER_DEFAULT_LONG_EDGE): Promise<void> {
    const { blob, fileName } = await createFramePosterImage(track, design, language, outputLongEdge);
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement('a');
        anchor.download = fileName;
        anchor.href = url;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
    } finally {
        // Give Safari and Firefox time to consume the object URL before releasing it.
        setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
}

/** Canvas PNG exports otherwise carry the browser's default 96 dpi metadata. */
export async function setFramePngResolution(blob: Blob): Promise<Blob> {
    const input = new Uint8Array(await blob.arrayBuffer());
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (input.length < 20 || !signature.every((value, index) => input[index] === value)) {
        throw new Error('FRAME_EXPORT_FAILED');
    }
    const physical = new Uint8Array(21);
    const view = new DataView(physical.buffer);
    view.setUint32(0, 9);
    physical.set([112, 72, 89, 115], 4); // pHYs
    view.setUint32(8, 11811); // 300 dots per inch / 0.0254 metre per inch
    view.setUint32(12, 11811);
    physical[16] = 1;
    let crc = 0xffffffff;
    for (let i = 4; i < 17; i += 1) {
        crc ^= physical[i];
        for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    view.setUint32(17, (crc ^ 0xffffffff) >>> 0);
    const pieces: Uint8Array[] = [input.slice(0, 8)];
    let inserted = false;
    let offset = 8;
    const inputView = new DataView(input.buffer);
    while (offset + 12 <= input.length) {
        const length = inputView.getUint32(offset);
        const end = offset + length + 12;
        if (end > input.length) throw new Error('FRAME_EXPORT_FAILED');
        const type = String.fromCharCode(...input.slice(offset + 4, offset + 8));
        if (type === 'IDAT' && !inserted) {
            pieces.push(physical);
            inserted = true;
        }
        if (type !== 'pHYs') pieces.push(input.slice(offset, end));
        offset = end;
    }
    if (!inserted || offset !== input.length) throw new Error('FRAME_EXPORT_FAILED');
    const output = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let position = 0;
    for (const piece of pieces) {
        output.set(piece, position);
        position += piece.length;
    }
    return new Blob([output], { type: 'image/png' });
}
