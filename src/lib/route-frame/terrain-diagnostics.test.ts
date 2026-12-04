import { describe, expect, it } from 'vitest';
import { classifyFrameTerrainFailure } from './terrain-diagnostics';

describe('terrain failure diagnostics', () => {
    it.each([408, 504])('reports HTTP %i as a timeout', status => {
        expect(classifyFrameTerrainFailure({ message: 'FRAME_TERRAIN_HTTP', status })).toBe('timeout');
    });

    it('keeps rate limits and other upstream failures distinct', () => {
        expect(classifyFrameTerrainFailure({ message: 'FRAME_TERRAIN_HTTP', status: 429 })).toBe('rate-limit');
        expect(classifyFrameTerrainFailure({ message: 'FRAME_TERRAIN_HTTP', status: 503 })).toBe('source');
    });
});
