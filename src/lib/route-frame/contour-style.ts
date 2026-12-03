import { getFrameTheme } from './themes';
import type { FrameTheme } from './types';

// Topographic inks are deliberately separate from the saturated route colours.
// Muted complementary hues keep contours recognisable among each theme's roads,
// water and relief without changing the original preset palette.
const contourInks: Record<FrameTheme, string> = {
    midnight: '#8DA79A', alpine: '#7C826A', ember: '#FFEDCA', noir: '#8D9294',
    blueprint: '#B7B5A4', atlas: '#8CB3B2', forest: '#9AAEBC', terracotta: '#7A8169',
    'nordic-frost': '#8A7F69', 'desert-rose': '#9D889F', 'cyberpunk-neon': '#8599A5',
    'sulfur-slate': '#899FAC', 'vintage-nautical': '#95806B', 'lavender-mist': '#7D8B7B',
    'carbon-fiber': '#8298AC', 'mediterranean-summer': '#536F75', 'royal-velvet': '#91A294',
    'forest-moss': '#91AC88', 'cotton-candy': '#889780', 'brutalist-concrete': '#647D80',
    'solarized-dark': '#B0A697', 'matcha-latte': '#927D65', 'red-alert': '#889FA4',
    'gilded-noir': '#849CA8', 'ocean-abyss': '#A39A89', 'sakura-branch': '#84947E',
    'terra-clay': '#84896A', 'glitch-purple': '#8EA6B8',
};

export function getFrameContourStyle(theme: FrameTheme, density = 3) {
    const selected = Math.min(5, Math.max(1, Math.round(Number.isFinite(density) ? density : 3)));
    return {
        ink: contourInks[theme],
        casing: getFrameTheme(theme).palette.paper,
        // At dense settings, retain index contours and soften only intermediate
        // ones. Narrow paper casings keep the underlying street map intact.
        minor: { widthMm: selected === 5 ? 0.16 : 0.18, opacity: selected === 5 ? 0.48 : selected === 4 ? 0.54 : 0.60, casingWidthMm: 0.08, casingOpacity: 0.24 },
        major: { widthMm: 0.30, opacity: 0.86, casingWidthMm: 0.16, casingOpacity: 0.58 },
    };
}
