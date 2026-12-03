import { describe, expect, it } from 'vitest';
import { applyFrameMapContrast, normalizeFrameMapContrast } from './map-contrast';
import { FRAME_THEMES, getFrameTheme } from './themes';

function difference(colour: string, background: string): number {
    return Math.hypot(...[1, 3, 5].map(offset =>
        Number.parseInt(colour.slice(offset, offset + 2), 16) - Number.parseInt(background.slice(offset, offset + 2), 16),
    ));
}

describe('theme-relative vector map contrast', () => {
    it('preserves every original colour by default and returns independent nested map styles', () => {
        for (const theme of FRAME_THEMES) {
            const source = getFrameTheme(theme).map;
            const before = structuredClone(source);
            const adjusted = applyFrameMapContrast(source);
            expect(adjusted).toEqual(source);
            expect(applyFrameMapContrast(source, 50)).toEqual(source);
            expect(adjusted).not.toBe(source);
            expect(adjusted.land).not.toBe(source.land);
            expect(adjusted.road).not.toBe(source.road);
            expect(adjusted.waterway).not.toBe(source.waterway);
            expect(adjusted.rail).not.toBe(source.rail);
            const road = Object.keys(source.road)[0];
            expect(adjusted.road[road]).not.toBe(source.road[road]);
            adjusted.land.green = '#000000';
            adjusted.road[road][0] = '#000000';
            expect(source).toEqual(before);
        }
    });

    it('softens both light and dark themes or increases their detail contrast without changing background or line widths', () => {
        for (const theme of ['alpine', 'midnight'] as const) {
            const source = getFrameTheme(theme).map;
            const subtle = applyFrameMapContrast(source, 0);
            const strong = applyFrameMapContrast(source, 100);
            expect(subtle.background).toBe(source.background);
            expect(strong.background).toBe(source.background);
            for (const [original, soft, bold] of [
                [source.building, subtle.building, strong.building],
                [source.land.wood, subtle.land.wood, strong.land.wood],
            ]) {
                const baseline = difference(original, source.background);
                expect(Math.abs(difference(soft, source.background) - baseline * 0.35)).toBeLessThan(1);
                expect(Math.abs(difference(bold, source.background) - baseline * 2.6)).toBeLessThan(1);
            }
            expect(Object.values(strong.road).map(([, width]) => width)).toEqual(Object.values(source.road).map(([, width]) => width));
            expect(strong.rail[1]).toBe(source.rail[1]);
            expect(strong.waterway[1]).toBe(source.waterway[1]);
        }
    });

    it('clamps input and scales the whole RGB direction at gamut limits instead of clipping channels independently', () => {
        const source = { ...getFrameTheme('alpine').map, background: '#646464', water: '#B48C78' };
        expect(applyFrameMapContrast(source, 100).water).toBe('#FFB28B');
        expect(applyFrameMapContrast(source, -20)).toEqual(applyFrameMapContrast(source, 0));
        expect(applyFrameMapContrast(source, 140)).toEqual(applyFrameMapContrast(source, 100));
        for (const value of [undefined, null, '80', NaN, Infinity, -Infinity]) {
            expect(normalizeFrameMapContrast(value)).toBe(50);
        }
        expect(applyFrameMapContrast(source, NaN)).toEqual(applyFrameMapContrast(source));
    });
});
