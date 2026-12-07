import { getFrameTheme } from './themes';
import type { FrameTheme } from './types';

/** Source artwork shared by the H5 components and the native asset generator. */
export const FRAME_UI_ICON_MARKUP: Readonly<Record<string, string>> = {
    mountain: '<path d="m2 19 7-13 5 8 3-5 5 10H2Z"/><path d="m6.8 10.1 2.1 1.6 2.1-1.5"/>',
    upload: '<path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5"/>',
    download: '<path d="M12 3v13m-4-4 4 4 4-4M4 16v5h16v-5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
    arrow: '<path d="m14 6-6 6 6 6"/>',
    reset: '<path d="M3 11a9 9 0 1 1 2.6 7M3 4v7h7"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/>',
    box: '<path d="m12 3 9 5v9l-9 5-9-5V8l9-5Zm0 0v10m9-5-9 5-9-5m9 5v9"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

export function getFrameUiIconMarkup(name: string): string {
    return FRAME_UI_ICON_MARKUP[name] ?? '';
}

export function getFrameThemeArtwork(theme: FrameTheme): string {
    const { map, palette } = getFrameTheme(theme);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 72" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<rect width="120" height="72" fill="${map.background}"/>
<path d="M0 0h42l-5 16-13 7 7 17L0 48Z" fill="${map.land.green}"/>
<path d="m100 0-12 17 10 14-8 16 13 25h17V0Z" fill="${map.water}"/>
<g fill="${map.building}"><path d="M43 11h12v7H43zM61 10h17v9H61zM42 27h9v12h-9zM57 28h17v9H57zM20 48h12v10H20zM39 48h14v12H39zM62 47h17v8H62zM61 60h21v7H61z"/></g>
<path d="M13 0v72M36 0v72M58 0v72M82 0v72M0 22h94M0 43h94M0 62h103" stroke="${map.road.minor[0]}" stroke-width="1"/>
<path d="M0 9h90M48 0v72M0 53h97" stroke="${map.road.tertiary[0]}" stroke-width="1.6"/>
<path d="m0 70 23-35 32-10L82 0" stroke="${map.road.major[0]}" stroke-width="2"/>
<path d="m30 47 7-16 14-5 10-13 13 9 5 17-14 10-13-5-8 13-14-10Z" stroke="${palette.route}" stroke-width="2.6" stroke-linejoin="round"/>
</svg>`;
}
