import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { serveRouteFrameImagerySources } from '$lib/server/route-frame-imagery';
import type { RequestHandler } from './$types';

const serve: RequestHandler = event => serveRouteFrameImagerySources({
    privateKey: privateEnv.TIANDITU_KEY,
    publicKey: publicEnv.PUBLIC_TIANDITU_KEY,
    arcgisKey: privateEnv.ARCGIS_API_KEY,
}, event.request.method === 'HEAD');

export const GET = serve;
export const HEAD = serve;
