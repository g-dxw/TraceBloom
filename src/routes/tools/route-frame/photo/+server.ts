import { serveRouteFramePhoto } from '$lib/server/route-frame-photo';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => serveRouteFramePhoto({
    request: event.request,
    url: event.url,
    fetch: event.fetch,
});

export const HEAD: RequestHandler = (event) => serveRouteFramePhoto({
    request: event.request,
    url: event.url,
    fetch: event.fetch,
    head: true,
});
