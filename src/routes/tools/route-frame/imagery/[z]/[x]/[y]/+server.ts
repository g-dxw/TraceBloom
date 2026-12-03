import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { serveRouteFrameImagery } from '$lib/server/route-frame-imagery';
import type { RequestHandler } from './$types';

const serve: RequestHandler = (event) => serveRouteFrameImagery({
    params: event.params,
    fetch: event.fetch,
    privateKey: privateEnv.TIANDITU_KEY,
    publicKey: publicEnv.PUBLIC_TIANDITU_KEY,
    arcgisKey: privateEnv.ARCGIS_API_KEY,
    provider: event.url.searchParams.get('provider'),
    signal: event.request.signal,
    head: event.request.method === 'HEAD',
});

export const GET = serve;
export const HEAD = serve;
