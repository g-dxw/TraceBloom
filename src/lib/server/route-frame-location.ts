import { json, type RequestEvent } from '@sveltejs/kit';
import { fetchNominatim } from './nominatim';

interface FrameLocation {
    country?: string;
    province?: string;
    city?: string;
}

const allowedParameters = new Set(['lat', 'lon', 'language']);

function coordinate(value: string | null, limit: number): number | null {
    if (!value?.trim() || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
    const number = Number(value);
    return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' ? value.trim().slice(0, 120) || undefined : undefined;
}

function record(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown> : null;
}

/** Return only administrative labels, never a street address or upstream metadata. */
function locationFromGeocoding(address: Record<string, unknown>): FrameLocation {
    const candidates = {
        country: text(address.country),
        province: text(address.state),
        city: text(address.city),
    };
    const seen = new Set<string>();
    const location: FrameLocation = {};
    for (const key of ['country', 'province', 'city'] as const) {
        const value = candidates[key];
        if (!value || seen.has(value.toLocaleLowerCase())) continue;
        location[key] = value;
        seen.add(value.toLocaleLowerCase());
    }
    return location;
}

/** A single coarse point is enough for the poster's country / province / city. */
export async function serveRouteFrameLocation(event: RequestEvent): Promise<Response> {
    const parameters = event.url.searchParams;
    const latitude = coordinate(parameters.get('lat'), 90);
    const longitude = coordinate(parameters.get('lon'), 180);
    const language = parameters.get('language');
    const validParameters = [...parameters.keys()].every((key) => allowedParameters.has(key) && parameters.getAll(key).length === 1);
    const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
    const respond = (body: object, status = 200) => event.request.method === 'HEAD'
        ? new Response(null, { status, headers: { ...headers, 'content-type': 'application/json' } })
        : json(body, { status, headers });
    if (!validParameters || latitude === null || longitude === null || (language !== 'zh' && language !== 'en')) {
        return respond({ code: 'invalid_location_query' }, 400);
    }

    const params = new URLSearchParams({
        lat: latitude.toFixed(3), lon: longitude.toFixed(3),
        format: 'geocodejson', addressdetails: '1', zoom: '10',
        'accept-language': language === 'zh' ? 'zh-CN' : 'en',
    });
    try {
        // event.fetch can inherit request credentials; this public lookup must not.
        const anonymousEvent = {
            ...event,
            fetch: (input: Parameters<typeof event.fetch>[0], init?: Parameters<typeof event.fetch>[1]) =>
                event.fetch(input, { ...init, credentials: 'omit' }),
        } as RequestEvent;
        const response = await fetchNominatim(anonymousEvent, '/reverse', params);
        if (!response.ok) {
            await response.body?.cancel();
            return respond({ code: 'location_unavailable' }, 502);
        }
        const body = record(await response.json());
        const features = body?.features;
        const feature = Array.isArray(features) ? record(features[0]) : null;
        const properties = record(feature?.properties);
        const geocoding = record(properties?.geocoding);
        if (!geocoding || (body && 'error' in body)) {
            return respond({ code: 'location_unavailable' }, 502);
        }
        // GeocodeJSON distinguishes a city from its districts; raw OSM address
        // tags can incorrectly label a Chinese district as jsonv2's "city".
        return respond(locationFromGeocoding(geocoding));
    } catch {
        return respond({ code: 'location_unavailable' }, 502);
    }
}
