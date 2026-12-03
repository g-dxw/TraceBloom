// Palette data adapted from ianho7/maptoposter-online, commit
// 58600c7841576341e7617333eb4da7e81053712c, src/lib/types.ts (MAP_THEMES).
// Copyright (c) 2026 MapPoster. MIT; see /route-frame/licenses/maptoposter-online-MIT.txt.
import type { FrameThemeDefinition } from './themes';
import type { ReferenceFrameTheme } from './types';

export const REFERENCE_FRAME_THEMES = ["nordic-frost", "desert-rose", "cyberpunk-neon", "sulfur-slate", "vintage-nautical", "lavender-mist", "carbon-fiber", "mediterranean-summer", "royal-velvet", "forest-moss", "cotton-candy", "brutalist-concrete", "solarized-dark", "matcha-latte", "red-alert", "gilded-noir", "ocean-abyss", "sakura-branch", "terra-clay", "glitch-purple"] as const satisfies readonly ReferenceFrameTheme[];

type ReferenceColors = {
    bg: string; text: string; gradient_color: string; poi_color: string; poi_icon_color: string;
    water: string; parks: string;
    road_motorway: string; road_primary: string; road_secondary: string;
    road_tertiary: string; road_residential: string; road_default: string;
};

/** Source colours remain exact, including the four colours shown by each preset card. */
export const REFERENCE_THEME_COLORS = {
    'nordic-frost': {
        bg: '#F0F4F7', text: '#2C3E50', gradient_color: '#F0F4F7', poi_color: '#00A8E8', poi_icon_color: '#F4F9FC', water: '#D1EAF0', parks: '#E2E9E1', road_motorway: '#2C3E50', road_primary: '#5D6D7E', road_secondary: '#85929E', road_tertiary: '#AEB6BF', road_residential: '#D6DBDF', road_default: '#AEB6BF',
    },
    'desert-rose': {
        bg: '#F9F1ED', text: '#8E5B4A', gradient_color: '#F9F1ED', poi_color: '#006D77', poi_icon_color: '#FAF2EC', water: '#D8E2DC', parks: '#EAE2CF', road_motorway: '#D67D61', road_primary: '#B07D62', road_secondary: '#D4A373', road_tertiary: '#E2BCA4', road_residential: '#EAD7D1', road_default: '#E2BCA4',
    },
    'cyberpunk-neon': {
        bg: '#0D0221', text: '#00F2FF', gradient_color: '#0D0221', poi_color: '#CCFF00', poi_icon_color: '#150A2E', water: '#0F0535', parks: '#1A1B41', road_motorway: '#FF00FF', road_primary: '#00F2FF', road_secondary: '#7000FF', road_tertiary: '#4B0082', road_residential: '#241744', road_default: '#4B0082',
    },
    'sulfur-slate': {
        bg: '#222222', text: '#FFD700', gradient_color: '#222222', poi_color: '#FFFFFF', poi_icon_color: '#1A1A1A', water: '#1A1A1A', parks: '#2A2A2A', road_motorway: '#FFD700', road_primary: '#C0C0C0', road_secondary: '#808080', road_tertiary: '#505050', road_residential: '#333333', road_default: '#505050',
    },
    'vintage-nautical': {
        bg: '#E8DCC4', text: '#1B3B5A', gradient_color: '#E8DCC4', poi_color: '#A61C1C', poi_icon_color: '#F9F2E2', water: '#B4C4D0', parks: '#C8D1B7', road_motorway: '#1B3B5A', road_primary: '#3E5C76', road_secondary: '#748CAB', road_tertiary: '#A2ABB5', road_residential: '#C5CCD3', road_default: '#A2ABB5',
    },
    'lavender-mist': {
        bg: '#F5F3F7', text: '#5B4D84', gradient_color: '#F5F3F7', poi_color: '#312651', poi_icon_color: '#FAF8FC', water: '#E0E1F0', parks: '#E8F0E8', road_motorway: '#5B4D84', road_primary: '#7B6E9F', road_secondary: '#9D92BD', road_tertiary: '#BEB7D8', road_residential: '#DFDBED', road_default: '#BEB7D8',
    },
    'carbon-fiber': {
        bg: '#000000', text: '#FFFFFF', gradient_color: '#000000', poi_color: '#39FF14', poi_icon_color: '#141414', water: '#080808', parks: '#111111', road_motorway: '#E63946', road_primary: '#FFFFFF', road_secondary: '#B0B0B0', road_tertiary: '#606060', road_residential: '#303030', road_default: '#606060',
    },
    'mediterranean-summer': {
        bg: '#FFFFFF', text: '#005F73', gradient_color: '#FFFFFF', poi_color: '#FFD100', poi_icon_color: '#003D49', water: '#008BB9', parks: '#94D2BD', road_motorway: '#EE9B00', road_primary: '#CA6702', road_secondary: '#BB3E03', road_tertiary: '#AE2012', road_residential: '#9B2226', road_default: '#AE2012',
    },
    'royal-velvet': {
        bg: '#2D1B33', text: '#E0E0E0', gradient_color: '#2D1B33', poi_color: '#E0115F', poi_icon_color: '#F4EFF4', water: '#1F1224', parks: '#3A2B42', road_motorway: '#C0C0C0', road_primary: '#A8A8A8', road_secondary: '#888888', road_tertiary: '#666666', road_residential: '#4A3B52', road_default: '#666666',
    },
    'forest-moss': {
        bg: '#0B1A13', text: '#D4AF37', gradient_color: '#0B1A13', poi_color: '#FF595E', poi_icon_color: '#FCEEEC', water: '#050F0B', parks: '#0F261B', road_motorway: '#F9D067', road_primary: '#D4AF37', road_secondary: '#A68930', road_tertiary: '#7A6424', road_residential: '#4D3F16', road_default: '#7A6424',
    },
    'cotton-candy': {
        bg: '#FFF5F8', text: '#6E5A7E', gradient_color: '#FFF5F8', poi_color: '#FF9EC7', poi_icon_color: '#3D2E4D', water: '#D0EFFF', parks: '#E0FBEF', road_motorway: '#B39DDB', road_primary: '#CE93D8', road_secondary: '#F48FB1', road_tertiary: '#FCE4EC', road_residential: '#FFFFFF', road_default: '#FCE4EC',
    },
    'brutalist-concrete': {
        bg: '#D6D6D6', text: '#1A1A1A', gradient_color: '#D6D6D6', poi_color: '#FFD700', poi_icon_color: '#1A1A1A', water: '#A0A0A0', parks: '#C0C0C0', road_motorway: '#FF4500', road_primary: '#2D2D2D', road_secondary: '#555555', road_tertiary: '#888888', road_residential: '#B0B0B0', road_default: '#888888',
    },
    'solarized-dark': {
        bg: '#002B36', text: '#839496', gradient_color: '#002B36', poi_color: '#268BD2', poi_icon_color: '#03191F', water: '#073642', parks: '#586E75', road_motorway: '#CB4B16', road_primary: '#B58900', road_secondary: '#859900', road_tertiary: '#93A1A1', road_residential: '#073642', road_default: '#93A1A1',
    },
    'matcha-latte': {
        bg: '#F1F5E8', text: '#3E4C33', gradient_color: '#F1F5E8', poi_color: '#81B622', poi_icon_color: '#33402A', water: '#C8D9B6', parks: '#DCE5D1', road_motorway: '#597D35', road_primary: '#719554', road_secondary: '#A1C181', road_tertiary: '#BFD8AF', road_residential: '#FFFFFF', road_default: '#BFD8AF',
    },
    'red-alert': {
        bg: '#0A0A0A', text: '#FF0000', gradient_color: '#0A0A0A', poi_color: '#FFFFFF', poi_icon_color: '#160606', water: '#000000', parks: '#151515', road_motorway: '#FF0000', road_primary: '#B30000', road_secondary: '#800000', road_tertiary: '#4D0000', road_residential: '#2A2A2A', road_default: '#4D0000',
    },
    'gilded-noir': {
        bg: '#121212', text: '#E5C100', gradient_color: '#121212', poi_color: '#FFFAF0', poi_icon_color: '#1B1606', water: '#0D0D0D', parks: '#1F1F1F', road_motorway: '#FFD700', road_primary: '#C5A059', road_secondary: '#8E793E', road_tertiary: '#635634', road_residential: '#3D3728', road_default: '#635634',
    },
    'ocean-abyss': {
        bg: '#020817', text: '#00D1FF', gradient_color: '#020817', poi_color: '#FFFFFF', poi_icon_color: '#03121F', water: '#01050D', parks: '#04142B', road_motorway: '#00E5FF', road_primary: '#00A3B5', road_secondary: '#007A8A', road_tertiary: '#004D57', road_residential: '#00282E', road_default: '#004D57',
    },
    'sakura-branch': {
        bg: '#FFFFFF', text: '#4A4A4A', gradient_color: '#FFFFFF', poi_color: '#FF1493', poi_icon_color: '#FDF2F7', water: '#F0F8FF', parks: '#F5F5F5', road_motorway: '#FFB7C5', road_primary: '#8E8E8E', road_secondary: '#B0B0B0', road_tertiary: '#D3D3D3', road_residential: '#F0F0F0', road_default: '#D3D3D3',
    },
    'terra-clay': {
        bg: '#FFF8F2', text: '#7A3E3E', gradient_color: '#FFF8F2', poi_color: '#D2691E', poi_icon_color: '#FCF3EA', water: '#E0DAD5', parks: '#E8E2DD', road_motorway: '#A0522D', road_primary: '#BC8F8F', road_secondary: '#CD853F', road_tertiary: '#D2B48C', road_residential: '#EADBC8', road_default: '#D2B48C',
    },
    'glitch-purple': {
        bg: '#2B0032', text: '#32FF7E', gradient_color: '#2B0032', poi_color: '#FF0055', poi_icon_color: '#1C0024', water: '#1A0020', parks: '#3B0045', road_motorway: '#32FF7E', road_primary: '#7158E2', road_secondary: '#CD84F1', road_tertiary: '#4B0082', road_residential: '#1A0020', road_default: '#4B0082',
    },
} as const satisfies Record<ReferenceFrameTheme, ReferenceColors>;

function rgb(hex: string): number[] {
    return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}

function hex(channels: number[]): string {
    return `#${channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

function mix(a: string, b: string, amount: number): string {
    const end = rgb(b);
    return hex(rgb(a).map((channel, index) => channel + (end[index] - channel) * amount));
}

function luminance(colour: string): number {
    const channels = rgb(colour).map(channel => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a: string, b: string): number {
    const first = luminance(a), second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function hsl(colour: string): [number, number, number] {
    const [red, green, blue] = rgb(colour).map(channel => channel / 255);
    const high = Math.max(red, green, blue), low = Math.min(red, green, blue);
    const light = (high + low) / 2, delta = high - low;
    if (!delta) return [0, 0, light];
    const saturation = delta / (1 - Math.abs(2 * light - 1));
    let hue = high === red ? ((green - blue) / delta) % 6 : high === green ? (blue - red) / delta + 2 : (red - green) / delta + 4;
    hue = ((hue * 60) + 360) % 360;
    return [hue, saturation, light];
}

function fromHsl(hue: number, saturation: number, light: number): string {
    const chroma = (1 - Math.abs(2 * light - 1)) * saturation;
    const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
    const offset = light - chroma / 2;
    const channels = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0] : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma] : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
    return hex(channels.map(channel => (channel + offset) * 255));
}

/** TraceBloom draws a route where the source draws POIs. Retain its exact colour
 * when legible; otherwise change only HSL lightness until paper contrast is 4.5:1.
 * This adaptation never changes source map colours or the original preset swatch.
 */
function readable(colour: string, paper: string): string {
    if (contrast(colour, paper) >= 4.5) return colour;
    const [hue, saturation, light] = hsl(colour);
    const endpoint = luminance(paper) < 0.18 ? 1 : 0;
    let low = 0, high = 1;
    for (let step = 0; step < 24; step++) {
        const amount = (low + high) / 2;
        if (contrast(fromHsl(hue, saturation, light + (endpoint - light) * amount), paper) >= 4.5) high = amount;
        else low = amount;
    }
    return fromHsl(hue, saturation, light + (endpoint - light) * high);
}

export function createReferenceFrameTheme(id: ReferenceFrameTheme): FrameThemeDefinition {
    const colours = REFERENCE_THEME_COLORS[id];
    const paper = colours.bg, ink = colours.text;
    const isDark = luminance(paper) < 0.18;
    const route = readable(colours.poi_color, paper);
    const muted = readable(mix(ink, paper, 0.22), paper);
    return {
        id, isDark,
        swatchColors: [paper, ink, colours.gradient_color, colours.poi_color],
        palette: {
            paper, ink, muted, route, grid: mix(paper, ink, 0.16), mapOpacity: 1,
            accent: route, elevation: route, photoMuted: muted,
        },
        photoTones: isDark ? [paper, mix(paper, ink, 0.68)] : [mix(paper, ink, 0.62), paper],
        map: {
            background: paper,
            land: {
                farm: mix(paper, colours.parks, 0.35), green: colours.parks,
                wood: mix(colours.parks, paper, 0.1), urban: mix(paper, colours.road_residential, 0.16),
                parking: mix(paper, colours.road_residential, 0.25),
            },
            water: colours.water, waterway: [mix(colours.water, ink, 0.2), 0.25],
            building: mix(paper, colours.road_residential, 0.5), rail: [mix(paper, colours.road_secondary, 0.6), 0.2],
            road: {
                path: [colours.road_default, 0.12], service: [colours.road_default, 0.16],
                minor: [colours.road_residential, 0.24], tertiary: [colours.road_tertiary, 0.34],
                secondary: [colours.road_secondary, 0.42], primary: [colours.road_primary, 0.52],
                major: [colours.road_motorway, 0.62], raceway: [colours.road_motorway, 0.45],
            },
        },
    };
}

export const REFERENCE_THEME_DEFINITIONS = Object.fromEntries(
    REFERENCE_FRAME_THEMES.map(id => [id, createReferenceFrameTheme(id)]),
) as Record<ReferenceFrameTheme, FrameThemeDefinition>;
