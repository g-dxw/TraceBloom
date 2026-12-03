import { serveRouteFrameLocation } from '$lib/server/route-frame-location';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = serveRouteFrameLocation;
export const HEAD: RequestHandler = serveRouteFrameLocation;
