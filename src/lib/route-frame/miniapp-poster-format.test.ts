import { describe, expect, it } from 'vitest';
import {
    getMiniappPosterFormat,
    getMiniappPosterResolutionLimits,
    isMiniappPosterRatio,
    MINIAPP_POSTER_MAX_LONG_EDGE,
    MINIAPP_POSTER_PRESETS,
} from '../../../miniprogram/src/poster-format';
import { FRAME_POSTER_PRESETS } from './canvas';

describe('miniapp poster formats', () => {
    it('defaults to the H5 2:3 poster at 1200×1800', () => {
        expect(getMiniappPosterFormat()).toEqual({ ratio: '2:3', width: 1200, height: 1800, longEdge: 1800 });
        expect(getMiniappPosterFormat('not-a-ratio')).toEqual(getMiniappPosterFormat());
        expect(isMiniappPosterRatio('2:3')).toBe(true);
        expect(isMiniappPosterRatio('portrait')).toBe(false);
        expect(isMiniappPosterRatio(undefined)).toBe(false);
    });

    it('offers the same nine ratios and preserves each orientation', () => {
        expect(MINIAPP_POSTER_PRESETS).toBe(FRAME_POSTER_PRESETS);
        expect(MINIAPP_POSTER_PRESETS).toHaveLength(9);
        for (const preset of MINIAPP_POSTER_PRESETS) {
            const format = getMiniappPosterFormat(preset.ratio);
            expect(format.width).toBe(Math.round(1800 * preset.width / Math.max(preset.width, preset.height)));
            expect(format.height).toBe(Math.round(1800 * preset.height / Math.max(preset.width, preset.height)));
            expect(format.longEdge).toBe(1800);
        }
    });

    it('accepts either edited dimension and uses the shared whole-pixel rounding', () => {
        expect(getMiniappPosterFormat('2:3', '1000', 'width')).toEqual({ ratio: '2:3', width: 1000, height: 1500, longEdge: 1500 });
        expect(getMiniappPosterFormat('3:2', 1000, 'height')).toEqual({ ratio: '3:2', width: 1500, height: 1000, longEdge: 1500 });
        expect(getMiniappPosterFormat('16:9', 1000, 'width')).toEqual({ ratio: '16:9', width: 1000, height: 563, longEdge: 1000 });
        expect(getMiniappPosterFormat('16:9', 1000, 'height')).toEqual({ ratio: '16:9', width: 1778, height: 1000, longEdge: 1778 });
        expect(getMiniappPosterFormat('4:5', 1333.5)).toEqual({ ratio: '4:5', width: 1067, height: 1334, longEdge: 1334 });
    });

    it('retains the current output size when an input is empty or invalid', () => {
        for (const input of ['', '  ', 'abc', 'NaN', 'Infinity', 0, -1, NaN, Infinity, -Infinity]) {
            expect(getMiniappPosterFormat('2:3', input, 'width', 1500)).toEqual({ ratio: '2:3', width: 1000, height: 1500, longEdge: 1500 });
        }
        expect(getMiniappPosterFormat('2:3', '', 'height', NaN)).toEqual(getMiniappPosterFormat());
    });

    it('clamps the long edge between 600 and 2400 regardless of the edited edge', () => {
        expect(getMiniappPosterFormat('2:3', 1, 'width')).toEqual({ ratio: '2:3', width: 400, height: 600, longEdge: 600 });
        expect(getMiniappPosterFormat('2:3', 5000, 'width')).toEqual({ ratio: '2:3', width: 1600, height: 2400, longEdge: 2400 });
        for (const { ratio } of MINIAPP_POSTER_PRESETS) for (const edge of ['long', 'width', 'height'] as const) {
            expect(getMiniappPosterFormat(ratio, Number.MAX_VALUE, edge).longEdge).toBe(MINIAPP_POSTER_MAX_LONG_EDGE);
        }
        expect(getMiniappPosterFormat('1:1', 6000)).toEqual({ ratio: '1:1', width: 2400, height: 2400, longEdge: 2400 });
        expect(getMiniappPosterFormat('2:3', '', 'height', 6000).longEdge).toBe(2400);
    });

    it('provides edge-specific input limits for portrait, landscape and square', () => {
        expect(getMiniappPosterResolutionLimits('2:3')).toEqual({ minWidth: 400, maxWidth: 1600, minHeight: 600, maxHeight: 2400 });
        expect(getMiniappPosterResolutionLimits('3:2')).toEqual({ minWidth: 600, maxWidth: 2400, minHeight: 400, maxHeight: 1600 });
        expect(getMiniappPosterResolutionLimits('1:1')).toEqual({ minWidth: 600, maxWidth: 2400, minHeight: 600, maxHeight: 2400 });
    });
});
