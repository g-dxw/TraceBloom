import { describe, expect, it } from 'vitest';
import { FRAME_IMAGERY_PROVIDERS, orderFrameImageryProviders } from './imagery-providers';

const providers = Object.values(FRAME_IMAGERY_PROVIDERS);

describe('geographic imagery source selection', () => {
    it('prefers configured domestic imagery inside the approximate coverage envelope', () => {
        expect(orderFrameImageryProviders(providers, { west: 106.2, south: 29.3, east: 106.8, north: 29.8 }).map(provider => provider.id)).toEqual(['tianditu', 'esri', 'eox']);
    });

    it.each([
        { west: -122.6, south: 37.5, east: -122.3, north: 37.8 },
        { west: 179, south: -20, east: -179, north: -19 },
        { west: 135, south: 30, east: 136, north: 31 },
    ])('uses global sources for overseas, date-line, or partially overseas viewport %o', bounds => {
        expect(orderFrameImageryProviders(providers, bounds).map(provider => provider.id)).toEqual(['esri', 'eox']);
    });

    it('preserves availability and ignores input ordering when only free EOX imagery is configured', () => {
        expect(orderFrameImageryProviders([FRAME_IMAGERY_PROVIDERS.eox], { west: 106.2, south: 29.3, east: 106.8, north: 29.8 })).toEqual([FRAME_IMAGERY_PROVIDERS.eox]);
        expect(providers.map(provider => provider.id)).toEqual(['tianditu', 'esri', 'eox']);
    });
});
