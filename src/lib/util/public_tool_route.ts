export type RouteFrameImageryTile = { z: number; x: number; y: number };

/** Accept canonical XYZ coordinates, bounded to the imagery source's coverage. */
export function parseRouteFrameImageryCoordinates(
    z: string | undefined,
    x: string | undefined,
    y: string | undefined,
): RouteFrameImageryTile | null {
    if (!z || !x || !y || !/^(0|[1-9]\d?)$/.test(z) ||
        !/^(0|[1-9]\d{0,5})$/.test(x) || !/^(0|[1-9]\d{0,5})$/.test(y)) return null;
    const coordinates = { z: Number(z), x: Number(x), y: Number(y) };
    if (coordinates.z > 18 || coordinates.x >= 2 ** coordinates.z || coordinates.y >= 2 ** coordinates.z) return null;
    return coordinates;
}
