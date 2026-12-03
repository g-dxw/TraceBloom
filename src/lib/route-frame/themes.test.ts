import { describe, expect, it } from 'vitest';
import { CLASSIC_FRAME_THEMES, FRAME_COMPOSITIONS, FRAME_THEMES, getFrameTheme, REFERENCE_FRAME_THEMES } from './themes';
import { REFERENCE_THEME_COLORS } from './reference-themes';

const roadHierarchy = ['path', 'service', 'minor', 'tertiary', 'secondary', 'primary', 'major'] as const;

function luminance(hex: string): number {
    const channels = [1, 3, 5].map((offset) => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a: string, b: string): number {
    const values = [luminance(a), luminance(b)];
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

describe('route frame theme registry', () => {
    it('offers twenty reference presets, eight existing palettes and three reusable compositions', () => {
        expect(FRAME_THEMES).toHaveLength(28);
        expect(REFERENCE_FRAME_THEMES).toHaveLength(20);
        expect(CLASSIC_FRAME_THEMES).toHaveLength(8);
        expect(new Set(FRAME_THEMES).size).toBe(FRAME_THEMES.length);
        expect(FRAME_COMPOSITIONS).toEqual(['classic', 'summit', 'ridge']);
        expect(FRAME_THEMES.map((id) => getFrameTheme(id).id)).toEqual(FRAME_THEMES);
        expect(new Set(CLASSIC_FRAME_THEMES.map((id) => getFrameTheme(id).palette.paper)).size).toBe(8);
    });

    it.each(FRAME_THEMES)('supplies complete coherent poster, photo and map tokens for %s', (id) => {
        const theme = getFrameTheme(id);
        const { palette, map } = theme;
        const colours = [
            palette.paper, palette.ink, palette.muted, palette.route, palette.grid,
            palette.accent, palette.elevation, palette.photoMuted,
            map.background, map.water, map.building, map.waterway[0], map.rail[0],
            ...Object.values(map.land), ...Object.values(map.road).map(([colour]) => colour),
            ...theme.photoTones,
        ];
        for (const colour of colours) expect(colour).toMatch(/^#[0-9A-F]{6}$/i);
        expect(palette.mapOpacity).toBeGreaterThan(0);
        expect(palette.mapOpacity).toBeLessThanOrEqual(1);
        expect(map.background).toBe(palette.paper);
        expect(Object.keys(map.land).sort()).toEqual(['farm', 'green', 'parking', 'urban', 'wood']);
        expect(Object.keys(map.road).sort()).toEqual([...roadHierarchy, 'raceway'].sort());
        for (const [, width] of [...Object.values(map.road), map.waterway, map.rail]) {
            expect(Number.isFinite(width) && width > 0).toBe(true);
        }
        expect(palette.ink).not.toBe(palette.paper);
        expect(palette.route).not.toBe(palette.paper);
        expect(luminance(theme.photoTones[0])).toBeLessThan(luminance(theme.photoTones[1]));
        expect(theme.isDark).toBe(luminance(palette.paper) < 0.18);
    });

    it.each(['midnight', 'nordic-frost'] as const)('keeps every rendered road class and increasing line weights for %s', (id) => {
        const { map, palette } = getFrameTheme(id);
        expect(Object.keys(map.road).sort()).toEqual([...roadHierarchy, 'raceway'].sort());
        let previousWidth = 0;
        for (const kind of roadHierarchy) {
            const [colour, width] = map.road[kind];
            expect(Number.isFinite(width)).toBe(true);
            expect(width).toBeGreaterThan(previousWidth);
            expect(colour).not.toBe(palette.route);
            previousWidth = width;
        }
        expect(map.road.raceway[1]).toBeGreaterThan(0);
        expect(map.waterway[1]).toBeGreaterThan(0);
        expect(map.rail[1]).toBeGreaterThan(0);
    });

    it.each(['noir', 'blueprint', 'atlas', 'forest', 'terracotta'] as const)('keeps the new %s route and text readable independently of map roads', (id) => {
        const { palette, map } = getFrameTheme(id);
        expect(contrast(palette.ink, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.muted, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.route, palette.paper)).toBeGreaterThanOrEqual(4.5);
        // A route must keep a distinct colour when it crosses any map feature.
        expect([map.water, map.building, ...Object.values(map.land), ...Object.values(map.road).map(([colour]) => colour)]).not.toContain(palette.route);
    });

    it('keeps the noir route monochrome and brighter than every road tier', () => {
        const { palette, map } = getFrameTheme('noir');
        expect(palette.route).toBe('#F7F5EF');
        expect(palette.accent).toBe(palette.route);
        expect(palette.elevation).toBe(palette.route);
        for (const [colour] of Object.values(map.road)) {
            const channels = [1, 3, 5].map((offset) => parseInt(colour.slice(offset, offset + 2), 16));
            expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(10);
            expect(contrast(palette.route, colour)).toBeGreaterThan(2);
        }
    });

    it('keeps the ember elevation line legible against its orange paper', () => {
        const { palette } = getFrameTheme('ember');
        expect(palette.elevation).toBe(palette.route);
        expect(contrast(palette.elevation, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.muted, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.photoMuted, palette.paper)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(REFERENCE_FRAME_THEMES)('maps exact background, main text, water, parks and six road colours for %s', id => {
        const colours = REFERENCE_THEME_COLORS[id];
        const { palette, map, swatchColors } = getFrameTheme(id);
        expect(palette.paper).toBe(colours.bg);
        expect(palette.ink).toBe(colours.text);
        expect(map.background).toBe(colours.bg);
        expect(map.water).toBe(colours.water);
        expect(map.land.green).toBe(colours.parks);
        expect(map.road.major[0]).toBe(colours.road_motorway);
        expect(map.road.primary[0]).toBe(colours.road_primary);
        expect(map.road.secondary[0]).toBe(colours.road_secondary);
        expect(map.road.tertiary[0]).toBe(colours.road_tertiary);
        expect(map.road.minor[0]).toBe(colours.road_residential);
        expect(map.road.path[0]).toBe(colours.road_default);
        expect(map.road.service[0]).toBe(colours.road_default);
        expect(swatchColors).toEqual([colours.bg, colours.text, colours.gradient_color, colours.poi_color]);
    });

    it.each(REFERENCE_FRAME_THEMES)('keeps the route and small labels legible on %s paper', id => {
        const { palette } = getFrameTheme(id);
        const sourceRoute = REFERENCE_THEME_COLORS[id].poi_color;
        expect(contrast(palette.ink, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.route, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.muted, palette.paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(palette.photoMuted, palette.paper)).toBeGreaterThanOrEqual(4.5);
        if (contrast(sourceRoute, palette.paper) >= 4.5) expect(palette.route).toBe(sourceRoute);
        else expect(palette.route).not.toBe(sourceRoute);
        expect(palette.accent).toBe(palette.route);
        expect(palette.elevation).toBe(palette.route);
    });

});
