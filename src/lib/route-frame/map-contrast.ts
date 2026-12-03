import type { FrameMapStyle } from './types';

export const FRAME_MAP_DEFAULT_CONTRAST = 50;

/** Invalid persisted values retain the original theme instead of breaking rendering. */
export function normalizeFrameMapContrast(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.min(100, value))
        : FRAME_MAP_DEFAULT_CONTRAST;
}

function rgb(colour: string): number[] | null {
    if (!/^#[0-9a-f]{6}$/i.test(colour)) return null;
    return [1, 3, 5].map(offset => Number.parseInt(colour.slice(offset, offset + 2), 16));
}

/** Move away from the existing background, preserving the whole RGB direction
 * when a channel reaches the colour gamut. Default colours remain byte-exact.
 */
export function applyFrameMapContrast(style: FrameMapStyle, value?: number): FrameMapStyle {
    const contrast = normalizeFrameMapContrast(value);
    const factor = contrast <= 50 ? 0.35 + contrast * 0.013 : 1 + (contrast - 50) * 0.032;
    const background = rgb(style.background);
    const adjust = (colour: string): string => {
        if (contrast === FRAME_MAP_DEFAULT_CONTRAST || !background) return colour;
        const channels = rgb(colour);
        if (!channels) return colour;
        const direction = channels.map((channel, index) => channel - background[index]);
        let boundedFactor = factor;
        for (const [index, delta] of direction.entries()) {
            if (delta > 0) boundedFactor = Math.min(boundedFactor, (255 - background[index]) / delta);
            else if (delta < 0) boundedFactor = Math.min(boundedFactor, -background[index] / delta);
        }
        const adjusted = background.map((channel, index) => Math.round(channel + direction[index] * boundedFactor));
        return `#${adjusted.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    };
    const stroke = ([colour, width]: [string, number]): [string, number] => [adjust(colour), width];
    return {
        ...style,
        land: Object.fromEntries(Object.entries(style.land).map(([kind, colour]) => [kind, adjust(colour)])),
        water: adjust(style.water),
        waterway: stroke(style.waterway),
        building: adjust(style.building),
        rail: stroke(style.rail),
        road: Object.fromEntries(Object.entries(style.road).map(([kind, entry]) => [kind, stroke(entry)])),
    };
}
