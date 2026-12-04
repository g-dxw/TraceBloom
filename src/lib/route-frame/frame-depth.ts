/** Shared scene depths, in millimetres from the frame's backing. */
export const FRAME_PAPER_Z_MM = 2.3;
export const FRAME_ROUTE_Z_MM = 2.38;
export const FRAME_GLASS_CENTER_Z_MM = 23;
export const FRAME_GLASS_THICKNESS_MM = 2;
export const FRAME_GLASS_BACK_Z_MM = FRAME_GLASS_CENTER_Z_MM - FRAME_GLASS_THICKNESS_MM / 2;
export const FRAME_TERRAIN_CLEARANCE_MM = 0.22;

/** Reserve room for the route above the terrain and a gap below the glass. */
export function getFrameTerrainMaxRiseMm(relief: number): number {
    const routeRelief = Math.min(2, Math.max(0.5, Number.isFinite(relief) ? relief : 1));
    return FRAME_GLASS_BACK_Z_MM - FRAME_ROUTE_Z_MM - 1.2 * routeRelief - FRAME_TERRAIN_CLEARANCE_MM;
}
