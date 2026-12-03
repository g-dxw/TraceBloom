import { describe, expect, it } from 'vitest';
import { getFrameContourStyle } from './contour-style';
import { FRAME_THEMES, getFrameTheme } from './themes';

const rgb = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
function luminance(channels: number[]): number {
    const linear = channels.map(channel => channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4);
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function paintedContrast(ink: string, paper: string, opacity: number): number {
    const background = rgb(paper), foreground = rgb(ink);
    const painted = background.map((value, i) => value + (foreground[i] - value) * opacity);
    const a = luminance(background), b = luminance(painted);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('theme-aware topographic visibility', () => {
    it.each(FRAME_THEMES)('keeps %s contours visible after alpha compositing and distinct from the route', theme => {
        const { palette } = getFrameTheme(theme);
        for (const density of [1, 3, 5]) {
            const style = getFrameContourStyle(theme, density);
            // Artwork thresholds for a central stroke on its paper, not body
            // text accessibility claims. This catches the old 14%/24% washout.
            expect(paintedContrast(style.ink, palette.paper, style.minor.opacity)).toBeGreaterThanOrEqual(1.5);
            expect(paintedContrast(style.ink, palette.paper, style.major.opacity)).toBeGreaterThanOrEqual(2);
            expect(style.major.widthMm).toBeGreaterThan(style.minor.widthMm);
            expect(style.major.opacity).toBeGreaterThan(style.minor.opacity);
            expect(style.major.widthMm).toBeLessThan(1.6 / 4);
            expect(style.casing).toBe(palette.paper);
            expect(style.ink).not.toBe(palette.route);
        }
    });

    it('preserves the monochrome theme and controls dense intermediate lines', () => {
        const monochrome = rgb(getFrameContourStyle('noir').ink);
        expect(Math.max(...monochrome) - Math.min(...monochrome)).toBeLessThanOrEqual(10);
        const standard = getFrameContourStyle('alpine', 3), dense = getFrameContourStyle('alpine', 5);
        expect(dense.minor.opacity * dense.minor.widthMm).toBeLessThan(standard.minor.opacity * standard.minor.widthMm);
        expect(dense.major).toEqual(standard.major);
        expect(getFrameContourStyle('alpine', NaN)).toEqual(standard);
    });
});
