import { serveRouteFrameVector } from '$lib/server/route-frame-vector';
import type { RequestHandler } from './$types';

const serve: RequestHandler = event => serveRouteFrameVector({
    params: event.params,
    fetch: event.fetch,
    signal: event.request.signal,
    head: event.request.method === 'HEAD',
});

export const GET = serve;
export const HEAD = serve;
