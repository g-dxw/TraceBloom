import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import { drawFrameVectorMap } from './map';
import { drawFrameSatelliteMap } from './satellite';
import { drawFrameContours, drawFrameTerrainLayer } from './contours';
import { frameDistanceMeters, getFrameDisplayDurationSeconds, getFrameLayout, getPosterLayout } from './track';
import { FRAME_POSTER_DEFAULT_LONG_EDGE, getFramePosterPixelDimensions, type FramePosterLayoutMetadata } from './canvas';
import { getFrameTheme } from './themes';
import type { FrameComposition, FrameDesign, FrameLayout, FramePalette, FramePosterOptions, FrameTheme, FrameTrack } from './types';

const SYSTEM_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';
const DISPLAY_FONT = `"TraceBloom Frame Display", Impact, "Arial Narrow", ${SYSTEM_FONT}`;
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
            const face = new FontFace('TraceBloom Frame Display', 'url("/fonts/route-frame/BigShoulders-Variable.ttf")', { weight: '100 900', style: 'normal' });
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

function satelliteOpacity(design: FrameDesign): number {
    const value = design.satelliteOpacity ?? 85;
    return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 85)) / 100;
}

function textMaskOpacity(design: FrameDesign): number {
    const value = design.maskOpacity ?? 100;
    return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 100)) / 100;
}

function hasSatelliteBackground(design: FrameDesign): boolean {
    return design.showMap && !design.photoDataUrl && design.mapStyle === 'satellite';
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

async function drawPhotoBackground(context: CanvasRenderingContext2D, layout: FrameLayout, design: FrameDesign, palette: FramePalette, signal?: AbortSignal): Promise<void> {
    if (!design.photoDataUrl) return;
    const photo = await loadPhoto(design.photoDataUrl, signal);
    throwIfAborted(signal);
    const adjusted = adjustPhotoSaturation(photo, design.photoSaturation);
    throwIfAborted(signal);
    const zoom = Math.max(layout.width / adjusted.width, layout.height / adjusted.height);
    const opacity = design.photoOpacity ?? 50;
    context.save();
    context.globalAlpha = Math.min(100, Math.max(0, Number.isFinite(opacity) ? opacity : 50)) / 100;
    context.drawImage(adjusted, (layout.width - adjusted.width * zoom) / 2, (layout.height - adjusted.height * zoom) / 2, adjusted.width * zoom, adjusted.height * zoom);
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

function drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number): void {
    if (spacing === 0) { context.fillText(text, x, y); return; }
    const align = context.textAlign;
    const width = textWidth(context, text, spacing);
    let cursor = x - (align === 'right' || align === 'end' ? width : align === 'center' ? width / 2 : 0);
    context.textAlign = 'left';
    for (const character of text) {
        context.fillText(character, cursor, y);
        cursor += context.measureText(character).width + spacing;
    }
    context.textAlign = align;
}

function fittedText(context: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, fontSize: number, family = DISPLAY_FONT, spacing = 0, weight = 700): number {
    let size = fontSize;
    context.font = `${weight} ${size}px ${family}`;
    while (textWidth(context, text, spacing) > maxWidth && size > fontSize * 0.48) {
        size *= 0.94;
        context.font = `${weight} ${size}px ${family}`;
    }
    let result = text;
    while (textWidth(context, result, spacing) > maxWidth && result.length > 1) result = result.slice(0, -2) + '…';
    drawText(context, result, x, y, spacing);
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

async function drawMap(context: CanvasRenderingContext2D, layout: FrameLayout, ratio: number, design: FrameDesign, palette: FramePalette, options: FramePosterOptions): Promise<string> {
    if (design.photoDataUrl) {
        options.onMapStatus?.('off');
        await drawPhotoBackground(context, layout, design, palette, options.signal);
        return '';
    }
    if (!design.showMap) { options.onMapStatus?.('off'); return ''; }
    const layer = document.createElement('canvas');
    layer.width = Math.round(layout.width * ratio);
    layer.height = Math.round(layout.height * ratio);
    const mapContext = layer.getContext('2d');
    if (!mapContext) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    mapContext.scale(ratio, ratio);
    const satellite = design.mapStyle === 'satellite';
    const result = satellite
        ? await drawFrameSatelliteMap(mapContext, getFrameMapLayout(layout), { pixelRatio: ratio, signal: options.signal, onStatus: options.onMapStatus })
        : await drawFrameVectorMap(mapContext, getFrameMapLayout(layout), design.theme, { signal: options.signal, mapContrast: design.mapContrast, onStatus: options.onMapStatus });
    throwIfAborted(options.signal);
    if (result.status !== 'ready') return '';
    context.save();
    context.globalAlpha = satellite ? satelliteOpacity(design) : palette.mapOpacity;
    context.drawImage(layer, 0, 0, layout.width, layout.height);
    context.restore();
    if (satellite && 'provider' in result && result.provider) {
        options.onSatelliteDetails?.({ provider: result.provider, zoom: result.zoom });
    }
    return result.attribution;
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
        drawMapTextBackground(context, layout, design, palette, hasSatelliteBackground(design) ? satelliteOpacity(design) : 1);
    }
}

function drawElevation(context: CanvasRenderingContext2D, track: FrameTrack, palette: FramePalette, scale: number, composition: FrameComposition, poster?: FramePosterLayoutMetadata, language?: 'zh' | 'en'): void {
    const labels = getFrameTypographyLabels(language);
    const labelFont = language === 'zh' ? SYSTEM_FONT : DISPLAY_FONT;
    const ridge = composition === 'ridge';
    const x = poster?.elevation.x ?? (ridge ? 0 : 14) * scale;
    const width = poster?.elevation.width ?? (ridge ? 210 : 182) * scale;
    const top = poster?.elevation.y ?? (ridge ? 222 : composition === 'summit' ? 220 : 218) * scale;
    const height = poster?.elevation.height ?? (ridge ? 24 : composition === 'summit' ? 16 : 18) * scale;
    const labelY = poster?.elevationLabelY ?? 216 * scale;
    const colour = palette.elevation;
    if (composition === 'classic') {
        context.textAlign = 'left';
        context.fillStyle = palette.muted;
        fittedText(context, labels.elevation, x, labelY, width / 2, 4 * scale, labelFont, 0.6 * scale);
        context.textAlign = 'right';
        const rangeLabel = track.minElevation === null || track.maxElevation === null ? `— ${labels.elevationUnit}` : `${Math.round(track.minElevation)}–${Math.round(track.maxElevation)} ${labels.elevationUnit}`;
        fittedText(context, rangeLabel, x + width, labelY, width / 2, 4 * scale, labelFont, 0.6 * scale);
    }
    const profile = getFrameDisplayElevationProfile(track);
    if (profile.length < 2 || track.minElevation === null || track.maxElevation === null) {
        context.beginPath(); context.moveTo(x, top + height); context.lineTo(x + width, top + height);
        context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
        return;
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
}

function formatDuration(seconds: number): string {
    const rounded = Math.max(0, Math.round(seconds));
    return `${Math.floor(rounded / 3600)}:${String(Math.floor(rounded / 60) % 60).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}

function drawStats(context: CanvasRenderingContext2D, track: FrameTrack, palette: FramePalette, scale: number, composition: FrameComposition, poster?: FramePosterLayoutMetadata, language?: 'zh' | 'en'): void {
    const labels = getFrameTypographyLabels(language);
    const labelFont = language === 'zh' ? SYSTEM_FONT : DISPLAY_FONT;
    const durationSeconds = getFrameDisplayDurationSeconds(track);
    const pace = durationSeconds !== null && durationSeconds > 0 && track.distanceKm > 0 ? Math.round(durationSeconds / track.distanceKm) : null;
    const metrics = [
        { label: labels.distance, value: track.distanceKm.toFixed(2), unit: labels.distanceUnit },
        { label: labels.duration, value: durationSeconds === null ? '—' : formatDuration(durationSeconds), unit: '' },
        { label: labels.pace, value: pace === null ? '—' : `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, '0')}`, unit: pace === null ? '' : labels.paceUnit },
        { label: labels.ascent, value: track.ascentM === null ? '—' : String(Math.round(track.ascentM)), unit: track.ascentM === null ? '' : labels.elevationUnit },
    ];
    if (poster?.mode === 'split') {
        const { stats } = poster;
        const rowHeight = stats.height / metrics.length;
        const labelWidth = stats.width * 0.32;
        const valueX = stats.x + stats.width * 0.38;
        metrics.forEach((metric, index) => {
            const baseline = stats.y + index * rowHeight + 14 * scale;
            context.textAlign = 'left';
            context.fillStyle = palette.muted;
            fittedText(context, metric.label, stats.x, baseline, labelWidth, 3.5 * scale, labelFont, 0.3 * scale);
            context.font = `700 ${4.1 * scale}px ${labelFont}`;
            const unitWidth = metric.unit ? context.measureText(metric.unit).width + 0.8 * scale : 0;
            const available = stats.x + stats.width - valueX - unitWidth;
            context.fillStyle = palette.ink;
            const valueWidth = fittedText(context, metric.value, valueX, baseline, available, 10.5 * scale);
            if (metric.unit) {
                context.fillStyle = palette.muted;
                context.font = `700 ${4.1 * scale}px ${labelFont}`;
                context.fillText(metric.unit, valueX + valueWidth + 0.8 * scale, baseline);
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
    const columnWidth = (poster?.stats.width ?? 182 * scale) / metrics.length;
    const row = poster ? poster.stats.y / scale : centered ? 252 : composition === 'summit' ? 246 : 247;
    const statsX = poster?.stats.x ?? 14 * scale;
    const valueSize = centered ? 10 : 11;
    if (!centered) {
        const ruleY = poster ? row - 4 : composition === 'summit' ? 242 : 243;
        context.beginPath(); context.moveTo(statsX, ruleY * scale); context.lineTo(statsX + columnWidth * metrics.length, ruleY * scale);
        context.strokeStyle = composition === 'summit' ? palette.accent : palette.grid;
        context.lineWidth = (composition === 'summit' ? 0.5 : 0.2) * scale; context.stroke();
    }
    metrics.forEach((metric, index) => {
        const left = statsX + index * columnWidth;
        const textX = centered ? left + columnWidth / 2 : left + (index ? 3 * scale : 0);
        if (index && !centered) {
            context.beginPath(); context.moveTo(left, (row - 1) * scale); context.lineTo(left, (row + 19.9) * scale);
            context.strokeStyle = palette.grid; context.lineWidth = 0.2 * scale; context.stroke();
        }
        context.textAlign = centered ? 'center' : 'left'; context.fillStyle = palette.muted;
        fittedText(context, metric.label, textX, (row + 4) * scale, columnWidth - 4 * scale, 4 * scale, labelFont, 0.6 * scale);
        context.font = `700 ${4.6 * scale}px ${labelFont}`;
        const unitWidth = metric.unit ? context.measureText(metric.unit).width + 0.8 * scale : 0;
        const available = columnWidth - 4 * scale - unitWidth;
        context.font = `700 ${valueSize * scale}px ${DISPLAY_FONT}`;
        const naturalWidth = context.measureText(metric.value).width;
        const size = Math.min(valueSize * scale, valueSize * scale * available / Math.max(naturalWidth, 0.001));
        context.font = `700 ${size}px ${DISPLAY_FONT}`;
        const valueX = centered ? textX - (context.measureText(metric.value).width + unitWidth) / 2 : textX;
        context.textAlign = 'left';
        context.fillStyle = palette.ink;
        const valueWidth = fittedText(context, metric.value, valueX, (row + 5.4 + valueSize) * scale, available, size);
        if (metric.unit) {
            context.fillStyle = palette.muted;
            context.font = `700 ${4.6 * scale}px ${labelFont}`;
            context.fillText(metric.unit, valueX + valueWidth + 0.8 * scale, (row + 5.4 + valueSize) * scale);
        }
    });
}

function drawHeading(context: CanvasRenderingContext2D, track: FrameTrack, design: FrameDesign, palette: FramePalette, scale: number, layout: FrameLayout): void {
    const title = (design.title.trim() || track.name).toUpperCase();
    const subtitle = design.subtitle.trim().toUpperCase();
    context.textAlign = 'left';
    // All themes keep the charcoal design's heading; only its colours change.
    context.fillStyle = palette.ink;
    const x = layout.poster?.margin ?? 14 * scale;
    const width = layout.poster?.headingWidth ?? 182 * scale;
    fittedText(context, title, x, layout.poster?.headingY ?? 36 * scale, width, layout.poster?.headingSize ?? 21 * scale, DISPLAY_FONT, 0.2 * scale);
    context.fillStyle = palette.accent;
    context.fillRect(x, layout.poster?.underlineY ?? 40.5 * scale, 22 * scale, 1.1 * scale);
    context.fillStyle = design.photoDataUrl ? palette.photoMuted : palette.muted;
    fittedText(context, subtitle, x, layout.poster?.subtitleY ?? 48.89 * scale, width, 5.4 * scale, DISPLAY_FONT, 0.5 * scale);
}

function drawTypography(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    attribution: string,
    language?: 'zh' | 'en',
): void {
    const scale = layout.poster?.scale ?? layout.width / 210;
    const labels = getFrameTypographyLabels(language);
    drawHeading(context, track, design, palette, scale, layout);
    if (design.showStats) {
        drawElevation(context, track, palette, scale, design.composition ?? 'classic', layout.poster, language);
        drawStats(context, track, palette, scale, design.composition ?? 'classic', layout.poster, language);
    }
    context.textAlign = 'left'; context.fillStyle = palette.muted;
    let credit = attribution;
    if (track.elevationSource === 'terrain') credit += `${credit ? ' · ' : ''}${labels.elevationSourceTerrain}`;
    else if (track.elevationSource === 'file') credit += `${credit ? ' · ' : ''}${labels.elevationSourceFile}`;
    else if (track.elevationSource === 'mixed') credit += `${credit ? ' · ' : ''}${labels.elevationSourceMixed}`;
    if (track.isSample) credit += `${credit ? ' · ' : ''}${labels.sampleRoute}`;
    const margin = layout.poster?.margin ?? 14 * scale;
    const creditY = layout.poster?.creditY ?? (layout.height / scale - 14) * scale;
    const creditWidth = layout.poster ? layout.width - margin * 2 - 43 * scale : 139 * scale;
    fittedText(context, credit, margin, creditY, creditWidth, 1.65 * scale, language === 'zh' ? SYSTEM_FONT : MONO_FONT, 0, 400);
    context.textAlign = 'right';
    fittedText(context, 'TRACEBLOOM', layout.poster ? layout.width - margin : 196 * scale, creditY, 36 * scale, 2.8 * scale, MONO_FONT, 0.4 * scale, 400);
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
    const layout = design.posterRatio
        ? getPosterLayout(track, design.posterRatio, composition, design.showStats)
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
    let attribution = await drawMap(context, layout, ratio, design, palette, options);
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
    if (options.includeTypography !== false) drawTextBackground(context, layout, design, palette);
    if (options.includeRoute !== false) {
        context.save(); context.beginPath();
        // Keep round caps and thick outlines beyond the fit box, as in the 3D mesh.
        context.rect(0, 0, layout.width, layout.height); context.clip();
        context.lineCap = 'round'; context.lineJoin = 'round'; context.strokeStyle = palette.route;
        // This is a physical millimetre width, also used by the raised 3D mesh.
        context.lineWidth = Math.min(3, Math.max(0.8, design.routeWidth));
        for (const segment of track.displaySegments ?? track.segments) {
            if (segment.length < 2) continue;
            context.beginPath();
            segment.forEach((point, index) => { const p = layout.project(point); if (!index) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y); });
            if (hasSatelliteBackground(design) && satelliteOpacity(design) > 0) {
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
    if (options.includeTypography !== false) drawTypography(context, track, design, layout, palette, attribution, options.language);
    return canvas;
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
    if (design.showMap && !design.photoDataUrl && !mapReady) throw new Error('FRAME_MAP_UNAVAILABLE');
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
