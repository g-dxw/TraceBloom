import { describe, expect, it } from 'vitest';
import { parseRouteFrameImageryCoordinates } from './public_tool_route';

describe('imagery tile coordinate validation', () => {
    it.each([
        ['0', '0', '0', { z: 0, x: 0, y: 0 }],
        ['18', '262143', '262143', { z: 18, x: 262143, y: 262143 }],
    ] as const)('accepts a bounded canonical tile %s/%s/%s', (z, x, y, expected) => {
        expect(parseRouteFrameImageryCoordinates(z, x, y)).toEqual(expected);
    });

    it.each([
        [undefined, '0', '0'], ['0', undefined, '0'], ['0', '0', undefined],
        ['', '0', '0'], ['-1', '0', '0'], ['19', '0', '0'], ['1e1', '0', '0'],
        ['1', '2', '0'], ['1', '0', '2'], ['18', '262144', '0'], ['18', '0', '262144'],
        ['1', '+1', '0'], ['1', '01', '0'], ['1', '1', ' 0'],
        ['99999999999999999999', '0', '0'], ['18', '9999999999999999999999', '0'],
    ])('rejects noncanonical or out-of-world coordinates %s/%s/%s', (z, x, y) => {
        expect(parseRouteFrameImageryCoordinates(z, x, y)).toBeNull();
    });
});
