import type { FrameComposition, FramePosterRatio } from './types';

export interface FramePosterPreset {
    ratio: FramePosterRatio;
    width: number;
    height: number;
    pixelWidth: number;
    pixelHeight: number;
}

/** Each preset has a 3600 px long edge and exact integer dimensions at 300 dpi. */
export const FRAME_POSTER_PRESETS = [
    { ratio: '3:4', width: 3, height: 4, pixelWidth: 2700, pixelHeight: 3600 },
    { ratio: '4:3', width: 4, height: 3, pixelWidth: 3600, pixelHeight: 2700 },
    { ratio: '16:9', width: 16, height: 9, pixelWidth: 3600, pixelHeight: 2025 },
    { ratio: '9:16', width: 9, height: 16, pixelWidth: 2025, pixelHeight: 3600 },
    { ratio: '1:1', width: 1, height: 1, pixelWidth: 3600, pixelHeight: 3600 },
    { ratio: '2:3', width: 2, height: 3, pixelWidth: 2400, pixelHeight: 3600 },
    { ratio: '3:2', width: 3, height: 2, pixelWidth: 3600, pixelHeight: 2400 },
    { ratio: '4:5', width: 4, height: 5, pixelWidth: 2880, pixelHeight: 3600 },
    { ratio: '5:4', width: 5, height: 4, pixelWidth: 3600, pixelHeight: 2880 },
] as const satisfies readonly FramePosterPreset[];

export function getFramePosterPreset(ratio: FramePosterRatio): FramePosterPreset {
    const preset = FRAME_POSTER_PRESETS.find((item) => item.ratio === ratio);
    if (!preset) throw new Error('FRAME_INVALID_POSTER_RATIO');
    return preset;
}

export const FRAME_POSTER_DEFAULT_LONG_EDGE = 1800;
export const FRAME_POSTER_MIN_LONG_EDGE = 600;
export const FRAME_POSTER_MAX_LONG_EDGE = 6000;

/** Editing either edge keeps the selected ratio, rounded to whole export pixels. */
export function getFramePosterPixelDimensions(
    ratio: FramePosterRatio,
    value = FRAME_POSTER_DEFAULT_LONG_EDGE,
    edge: 'long' | 'width' | 'height' = 'long',
): { width: number; height: number } {
    const preset = getFramePosterPreset(ratio);
    const longUnit = Math.max(preset.width, preset.height);
    const edgeUnit = edge === 'width' ? preset.width : edge === 'height' ? preset.height : longUnit;
    const requestedLongEdge = Number.isFinite(value) ? value * longUnit / edgeUnit : FRAME_POSTER_DEFAULT_LONG_EDGE;
    const longEdge = Math.round(Math.min(FRAME_POSTER_MAX_LONG_EDGE, Math.max(FRAME_POSTER_MIN_LONG_EDGE, requestedLongEdge)));
    return {
        width: Math.round(longEdge * preset.width / longUnit),
        height: Math.round(longEdge * preset.height / longUnit),
    };
}

/** Physical dimensions retain the renderer's millimetre units and 300 dpi metadata. */
export function getFramePosterDimensions(ratio: FramePosterRatio): { width: number; height: number } {
    const preset = getFramePosterPreset(ratio);
    return { width: preset.pixelWidth * 25.4 / 300, height: preset.pixelHeight * 25.4 / 300 };
}

interface PosterRect { x: number; y: number; width: number; height: number }

export interface FramePosterLayoutMetadata {
    mode: 'split' | 'stacked';
    scale: number;
    margin: number;
    headingY: number;
    headingSize: number;
    headingWidth: number;
    headingMaxLines: number;
    headingLineHeight: number;
    underlineY: number;
    subtitleY: number;
    elevation: PosterRect;
    elevationLabelY: number;
    stats: PosterRect;
    creditY: number;
    fadeTopEnd: number;
    fadeBottomStart: number;
    leftFadeEnd: number;
}

/** Wide and square posters default to split, portrait to stacked; callers may explicitly force either structure. */
export function getFramePosterCanvasLayout(
    ratio: FramePosterRatio,
    composition: FrameComposition = 'classic',
    showStats = true,
    layoutMode: 'auto' | 'stacked' | 'split' = 'auto',
) {
    const { width, height } = getFramePosterDimensions(ratio);
    const scale = Math.min(width, height) / 210;
    const wide = width >= height;
    const useSplit = layoutMode === 'split' || (layoutMode === 'auto' && wide);
    const margin = 14 * scale;
    const contentWidth = width - margin * 2;
    if (useSplit) {
        const mapX = wide
            ? width * (0.30 + 0.02 * (2 - Math.min(2, width / height)))
            : width * 0.40;
        const mapWidth = width - 8 * scale - mapX;
        const statsWidth = mapX - margin - (wide ? 10 : 8) * scale;
        const headingY = 36 * scale;
        const subtitleY = 48.89 * scale;
        const elevationInset = wide ? 5 * scale : 4 * scale;
        const elevation = { x: mapX + elevationInset, y: height - 42 * scale, width: mapWidth - elevationInset * 2, height: 18 * scale };
        const mapTop = subtitleY + (composition === 'ridge' ? 21 : composition === 'summit' ? 15 : 9) * scale;
        const mapBottom = showStats ? elevation.y - 12 * scale : height - 25 * scale;
        const statsHeight = wide ? 84 * scale : Math.min(132 * scale, Math.max(84 * scale, mapBottom - mapTop - 6 * scale));
        return {
            width, height,
            mapRect: { x: mapX, y: mapTop, width: mapWidth, height: mapBottom - mapTop },
            poster: {
                mode: 'split', scale, margin, headingY, headingSize: 21 * scale, headingWidth: contentWidth,
                headingMaxLines: 1, headingLineHeight: 21 * scale, underlineY: 40.5 * scale, subtitleY,
                elevation, elevationLabelY: elevation.y - 2 * scale,
                stats: { x: margin, y: mapTop + 5 * scale, width: statsWidth, height: statsHeight },
                creditY: height - 12 * scale, fadeTopEnd: mapTop + 13 * scale,
                fadeBottomStart: showStats ? elevation.y - 8 * scale : height - 24 * scale,
                leftFadeEnd: mapX + 12 * scale,
            } satisfies FramePosterLayoutMetadata,
        };
    }
    const headingY = (wide ? 30 : 36) * scale;
    const subtitleY = headingY + (wide ? 12 : 12.89) * scale;
    const statsY = height - (wide ? 38 : 46) * scale;
    const chartHeight = (wide
        ? (composition === 'ridge' ? 20 : composition === 'summit' ? 14 : 15)
        : (composition === 'ridge' ? 24 : composition === 'summit' ? 16 : 18)) * scale;
    const elevationGap = (wide ? 7 : composition === 'classic' ? 10 : 7) * scale;
    const elevation = { x: margin, y: statsY - elevationGap - chartHeight, width: contentWidth, height: chartHeight };
    const stats = { x: margin, y: statsY, width: contentWidth, height: (wide ? 22 : 25) * scale };
    const mapTop = subtitleY + (wide ? 7 : composition === 'ridge' ? 21 : composition === 'summit' ? 15 : 9) * scale;
    const mapBottom = showStats ? elevation.y - (wide ? 10 : 14) * scale : height - (wide ? 24 : 32) * scale;
    const mapX = (wide ? 20 : composition === 'classic' ? 22 : 24) * scale;
    return {
        width, height,
        mapRect: { x: mapX, y: mapTop, width: width - mapX * 2, height: Math.max(40 * scale, mapBottom - mapTop) },
        poster: {
            mode: 'stacked', scale, margin, headingY, headingSize: 21 * scale,
            headingWidth: contentWidth, headingMaxLines: 1, headingLineHeight: 21 * scale,
            underlineY: headingY + 4.5 * scale, subtitleY,
            elevation, elevationLabelY: elevation.y - 2 * scale, stats,
            creditY: height - 12 * scale,
            fadeTopEnd: mapTop + 13 * scale,
            fadeBottomStart: showStats ? elevation.y - (wide ? 9 : 12) * scale : height - (wide ? 22 : 27) * scale,
            leftFadeEnd: 0,
        } satisfies FramePosterLayoutMetadata,
    };
}
