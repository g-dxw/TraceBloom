import { serveRouteFrame2bulu } from '$lib/server/route-frame-2bulu';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = serveRouteFrame2bulu;
