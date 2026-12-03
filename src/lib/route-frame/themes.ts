import type { ClassicFrameTheme, FrameComposition, FrameMapStyle, FramePalette, FrameTheme } from './types';
import { REFERENCE_FRAME_THEMES, REFERENCE_THEME_DEFINITIONS } from './reference-themes';

export { REFERENCE_FRAME_THEMES } from './reference-themes';
export const CLASSIC_FRAME_THEMES = ['midnight', 'alpine', 'ember', 'noir', 'blueprint', 'atlas', 'forest', 'terracotta'] as const satisfies readonly ClassicFrameTheme[];
export const FRAME_THEMES = [...CLASSIC_FRAME_THEMES, ...REFERENCE_FRAME_THEMES] as const satisfies readonly FrameTheme[];
export const FRAME_COMPOSITIONS = ['classic', 'summit', 'ridge'] as const satisfies readonly FrameComposition[];

export interface FrameThemeDefinition {
    id: FrameTheme;
    isDark: boolean;
    palette: FramePalette;
    map: FrameMapStyle;
    photoTones: readonly [string, string];
    /** Original background, text, gradient and POI colours for reference preset cards. */
    swatchColors?: readonly [string, string, string, string];
}

/** All poster, map, photo and relief colours come from the same theme. */
const themes: Record<FrameTheme, FrameThemeDefinition> = {
    midnight: {
        id: 'midnight', isDark: true,
        palette: {
            paper: '#111316', ink: '#F2F1EC', muted: '#878C93', route: '#F45B1F', grid: '#2B2F34', mapOpacity: 1,
            accent: '#F45B1F', elevation: '#F45B1F', photoMuted: '#C9CCD1',
        },
        photoTones: ['#0B0C0E', '#8E949C'],
        map: {
            background: '#111316',
            land: { farm: '#141619', green: '#171A1D', wood: '#1A1D21', urban: '#1E2125', parking: '#222529' },
            water: '#101C27', waterway: ['#22374A', 0.25], building: '#30353B', rail: ['#454A50', 0.2],
            road: {
                path: ['#30343A', 0.12], service: ['#383D43', 0.16], minor: ['#41464D', 0.24],
                tertiary: ['#4E545B', 0.34], secondary: ['#5A6068', 0.42], primary: ['#656C74', 0.52],
                major: ['#717880', 0.62], raceway: ['#858C94', 0.45],
            },
        },
    },
    alpine: {
        id: 'alpine', isDark: false,
        palette: {
            paper: '#F2F0EA', ink: '#17181A', muted: '#6E737A', route: '#F45B1F', grid: '#D3CEC4', mapOpacity: 1,
            accent: '#F45B1F', elevation: '#17181A', photoMuted: '#6E737A',
        },
        photoTones: ['#8F8A80', '#F4F2EC'],
        map: {
            background: '#F2F0EA',
            land: { farm: '#EEEBE4', green: '#E8E7DD', wood: '#E1E1D5', urban: '#EAE6DF', parking: '#E4E0D8' },
            water: '#D3DDE2', waterway: ['#C3D1D9', 0.25], building: '#DCD7CE', rail: ['#C9C3B7', 0.2],
            road: {
                path: ['#E0DCD3', 0.12], service: ['#D9D4CA', 0.15], minor: ['#D2CCC1', 0.22],
                tertiary: ['#C9C3B7', 0.32], secondary: ['#C1BAAD', 0.4], primary: ['#B8B0A2', 0.5],
                major: ['#ADA596', 0.6], raceway: ['#9F978A', 0.42],
            },
        },
    },
    ember: {
        id: 'ember', isDark: false,
        palette: {
            paper: '#F45B1F', ink: '#FFF6F0', muted: '#3E1A0C', route: '#141414', grid: '#FF8A5C', mapOpacity: 1,
            accent: '#141414', elevation: '#141414', photoMuted: '#3E1A0C',
        },
        photoTones: ['#A4340A', '#FFB089'],
        map: {
            background: '#F45B1F',
            land: { farm: '#F0581D', green: '#EC541B', wood: '#E7511A', urban: '#F7652B', parking: '#F86A31' },
            water: '#D5470F', waterway: ['#D5470F', 0.3], building: '#FA7440', rail: ['#FF8A5C', 0.2],
            road: {
                path: ['#F9733F', 0.12], service: ['#FA7A47', 0.16], minor: ['#FB8150', 0.24],
                tertiary: ['#FC8B5C', 0.34], secondary: ['#FD9466', 0.42], primary: ['#FE9E72', 0.52],
                major: ['#FFA97F', 0.62], raceway: ['#FFA97F', 0.45],
            },
        },
    },
    noir: {
        id: 'noir', isDark: true,
        palette: {
            paper: '#0E0F10', ink: '#F7F5EF', muted: '#ADAFB0', route: '#F7F5EF', grid: '#343638', mapOpacity: 1,
            accent: '#F7F5EF', elevation: '#F7F5EF', photoMuted: '#D3D3CE',
        },
        photoTones: ['#101112', '#B8B9B6'],
        map: {
            background: '#0E0F10',
            land: { farm: '#141617', green: '#191C1D', wood: '#202424', urban: '#1A1B1D', parking: '#25272A' },
            water: '#090C10', waterway: ['#424B52', 0.25], building: '#2B2F33', rail: ['#71767A', 0.2],
            road: {
                path: ['#303438', 0.12], service: ['#3D4246', 0.16], minor: ['#4C5053', 0.24],
                tertiary: ['#606568', 0.34], secondary: ['#73797B', 0.42], primary: ['#868B8D', 0.52],
                major: ['#A1A5A6', 0.62], raceway: ['#959A9C', 0.45],
            },
        },
    },
    blueprint: {
        id: 'blueprint', isDark: true,
        palette: {
            paper: '#173E68', ink: '#E8F4FF', muted: '#AEC7DD', route: '#F8CC58', grid: '#40658A', mapOpacity: 1,
            accent: '#F8CC58', elevation: '#F8CC58', photoMuted: '#D1E3F1',
        },
        photoTones: ['#103455', '#89AFCC'],
        map: {
            background: '#173E68',
            land: { farm: '#1B436C', green: '#204B72', wood: '#285477', urban: '#20466C', parking: '#294E73' },
            water: '#0E3054', waterway: ['#5E8FB4', 0.25], building: '#305B80', rail: ['#6C98B9', 0.2],
            road: {
                path: ['#355879', 0.12], service: ['#436B8C', 0.16], minor: ['#557E9E', 0.24],
                tertiary: ['#6792B2', 0.34], secondary: ['#7BA5C3', 0.42], primary: ['#93BED8', 0.52],
                major: ['#B1D5EE', 0.62], raceway: ['#A0C8E0', 0.45],
            },
        },
    },
    atlas: {
        id: 'atlas', isDark: true,
        palette: {
            paper: '#10253A', ink: '#EFE5CC', muted: '#B3B0A0', route: '#F28F73', grid: '#314758', mapOpacity: 1,
            accent: '#F28F73', elevation: '#F28F73', photoMuted: '#D6D0BC',
        },
        photoTones: ['#122638', '#9C9D91'],
        map: {
            background: '#10253A',
            land: { farm: '#172D3D', green: '#1D3541', wood: '#233E45', urban: '#1D3041', parking: '#293B48' },
            water: '#091D30', waterway: ['#416375', 0.25], building: '#30434E', rail: ['#7A7D6D', 0.2],
            road: {
                path: ['#465456', 0.12], service: ['#57615C', 0.16], minor: ['#6B7164', 0.24],
                tertiary: ['#81846D', 0.34], secondary: ['#979675', 0.42], primary: ['#B1A47A', 0.52],
                major: ['#C8B079', 0.62], raceway: ['#BEA976', 0.45],
            },
        },
    },
    forest: {
        id: 'forest', isDark: true,
        palette: {
            paper: '#123A2E', ink: '#F1ECD9', muted: '#ADC0AB', route: '#E6C564', grid: '#355B48', mapOpacity: 1,
            accent: '#E6C564', elevation: '#E6C564', photoMuted: '#D2D9C4',
        },
        photoTones: ['#103629', '#91AE8D'],
        map: {
            background: '#123A2E',
            land: { farm: '#1B4331', green: '#244E37', wood: '#2D5940', urban: '#1F4337', parking: '#2B4B3E' },
            water: '#0D2C2C', waterway: ['#446A64', 0.25], building: '#345645', rail: ['#718A70', 0.2],
            road: {
                path: ['#355B4A', 0.12], service: ['#436A54', 0.16], minor: ['#52795E', 0.24],
                tertiary: ['#628A69', 0.34], secondary: ['#739A76', 0.42], primary: ['#84A780', 0.52],
                major: ['#96B18C', 0.62], raceway: ['#8BAD86', 0.45],
            },
        },
    },
    terracotta: {
        id: 'terracotta', isDark: false,
        palette: {
            paper: '#F2E5D7', ink: '#643E35', muted: '#795A50', route: '#A63F32', grid: '#D7BEAB', mapOpacity: 1,
            accent: '#A63F32', elevation: '#A63F32', photoMuted: '#795247',
        },
        photoTones: ['#9C705D', '#F3E4D3'],
        map: {
            background: '#F2E5D7',
            land: { farm: '#EEE1CB', green: '#E1DECA', wood: '#D3D9C1', urban: '#EBD9C8', parking: '#E3CDB9' },
            water: '#ADC9CC', waterway: ['#8FAEB7', 0.25], building: '#E2CEBA', rail: ['#BB9880', 0.2],
            road: {
                path: ['#DFCCB9', 0.12], service: ['#D9C0AA', 0.16], minor: ['#D1B198', 0.24],
                tertiary: ['#C8A28A', 0.34], secondary: ['#BD9279', 0.42], primary: ['#B1846B', 0.52],
                major: ['#A57660', 0.62], raceway: ['#AC7D65', 0.45],
            },
        },
    },
    ...REFERENCE_THEME_DEFINITIONS,
};

export function getFrameTheme(id: FrameTheme): FrameThemeDefinition {
    return themes[id];
}
