import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { serveRouteFrameTerrain } from '$lib/server/route-frame-terrain';
import type { RequestHandler } from './$types';

const serve: RequestHandler = event => serveRouteFrameTerrain({
    params: event.params, fetch: event.fetch, privateKey: privateEnv.MAPTILER_KEY, publicKey: publicEnv.PUBLIC_MAPTILER_KEY,
    tiandituPrivateKey: privateEnv.TIANDITU_KEY, tiandituPublicKey: publicEnv.PUBLIC_TIANDITU_KEY,
    signal: event.request.signal, head: event.request.method === 'HEAD', retry: event.url.searchParams.get('retry') === '1',
});

export const GET = serve;
export const HEAD = serve;
