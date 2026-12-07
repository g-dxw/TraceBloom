import {
    FRAME_POSTER_DEFAULT_LONG_EDGE,
    FRAME_POSTER_MIN_LONG_EDGE,
    FRAME_POSTER_PRESETS,
    getFramePosterPixelDimensions,
} from '../../src/lib/route-frame/canvas';
import type { FramePosterRatio } from '../../src/lib/route-frame/types';

export const MINIAPP_POSTER_PRESETS = FRAME_POSTER_PRESETS;
export const MINIAPP_POSTER_DEFAULT_RATIO: FramePosterRatio = '2:3';
export const MINIAPP_POSTER_DEFAULT_LONG_EDGE = FRAME_POSTER_DEFAULT_LONG_EDGE;
export const MINIAPP_POSTER_MIN_LONG_EDGE = FRAME_POSTER_MIN_LONG_EDGE;
// A 2400 px square needs 23 MB per RGBA canvas, before rendering intermediates.
export const MINIAPP_POSTER_MAX_LONG_EDGE = 2400;

export type MiniappPosterEdge = 'long' | 'width' | 'height';

export interface MiniappPosterFormat {
    ratio: FramePosterRatio;
    width: number;
    height: number;
    longEdge: number;
}

export function isMiniappPosterRatio(value: unknown): value is FramePosterRatio {
    return MINIAPP_POSTER_PRESETS.some((preset) => preset.ratio === value);
}

function positiveNumber(value: number | string): number | undefined {
    if (typeof value === 'string' && value.trim() === '') return;
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
}

/** Keep edits proportional; empty or invalid input retains the current long edge. */
export function getMiniappPosterFormat(
    ratio: unknown = MINIAPP_POSTER_DEFAULT_RATIO,
    value: number | string = MINIAPP_POSTER_DEFAULT_LONG_EDGE,
    edge: MiniappPosterEdge = 'long',
    fallbackLongEdge = MINIAPP_POSTER_DEFAULT_LONG_EDGE,
): MiniappPosterFormat {
    const validRatio = isMiniappPosterRatio(ratio) ? ratio : MINIAPP_POSTER_DEFAULT_RATIO;
    const input = positiveNumber(value);
    const fallback = positiveNumber(fallbackLongEdge) ?? MINIAPP_POSTER_DEFAULT_LONG_EDGE;
    const requested = getFramePosterPixelDimensions(validRatio, input ?? fallback, input === undefined ? 'long' : edge);
    const longEdge = Math.min(MINIAPP_POSTER_MAX_LONG_EDGE, Math.max(requested.width, requested.height));
    return { ratio: validRatio, ...getFramePosterPixelDimensions(validRatio, longEdge), longEdge };
}

export function getMiniappPosterResolutionLimits(ratio: unknown = MINIAPP_POSTER_DEFAULT_RATIO) {
    const min = getMiniappPosterFormat(ratio, MINIAPP_POSTER_MIN_LONG_EDGE);
    const max = getMiniappPosterFormat(ratio, MINIAPP_POSTER_MAX_LONG_EDGE);
    return { minWidth: min.width, maxWidth: max.width, minHeight: min.height, maxHeight: max.height };
}
