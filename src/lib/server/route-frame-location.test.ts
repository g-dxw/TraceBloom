import type { RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./nominatim', () => ({ fetchNominatim: vi.fn() }));
import { fetchNominatim } from './nominatim';
import { serveRouteFrameLocation } from './route-frame-location';

const lookup = vi.mocked(fetchNominatim);
const geocode = (geocoding: Record<string, unknown>) => ({ features: [{ properties: { geocoding } }] });
function event(query = 'lat=24.448123&lon=118.065321&language=zh', method = 'GET') {
    const url = new URL(`https://example.test/tools/route-frame/location?${query}`);
    return { url, request: new Request(url, { method }), fetch: vi.fn() } as unknown as RequestEvent;
}

beforeEach(() => vi.resetAllMocks());

describe('standalone route-frame administrative lookup', () => {
    it('uses a coarse fixed city lookup, preserves requested language and omits inherited credentials', async () => {
        lookup.mockImplementation(async (safeEvent) => {
            await safeEvent.fetch('https://source.test/reverse', { method: 'GET' });
            return Response.json(geocode({ country: ' 中国 ', state: '福建省', city: '厦门市', district: '思明区', locality: '鼓浪屿街道', admin: { level5: '厦门市', level6: '思明区' }, label: 'full address' }));
        });
        const request = event();
        const response = await serveRouteFrameLocation(request);
        expect(await response.json()).toEqual({ country: '中国', province: '福建省', city: '厦门市' });
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(lookup).toHaveBeenCalledOnce();
        expect(lookup.mock.calls[0][1]).toBe('/reverse');
        expect(Object.fromEntries(lookup.mock.calls[0][2])).toEqual({ lat: '24.448', lon: '118.065', format: 'geocodejson', addressdetails: '1', zoom: '10', 'accept-language': 'zh-CN' });
        expect(request.fetch).toHaveBeenCalledWith('https://source.test/reverse', { method: 'GET', credentials: 'omit' });
    });

    it('omits unavailable or duplicate layers and supports English and bodyless HEAD results', async () => {
        lookup.mockResolvedValueOnce(Response.json(geocode({ country: 'Singapore', state: ' singapore ', city: 'Singapore', locality: 'Village' })));
        expect(await (await serveRouteFrameLocation(event('lat=1.3&lon=103.8&language=en'))).json()).toEqual({ country: 'Singapore' });
        expect(lookup.mock.calls[0][2].get('accept-language')).toBe('en');
        lookup.mockResolvedValueOnce(Response.json(geocode({ country: 'China', state: 'Fujian', city: 'Town' })));
        const response = await serveRouteFrameLocation(event('lat=24&lon=118&language=en', 'HEAD'));
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('');
        lookup.mockResolvedValueOnce(Response.json(geocode({ country: 'China', district: 'District', locality: 'Village', street: 'Road' })));
        expect(await (await serveRouteFrameLocation(event())).json()).toEqual({ country: 'China' });
        lookup.mockResolvedValueOnce(Response.json(geocode({})));
        expect(await (await serveRouteFrameLocation(event())).json()).toEqual({});
    });

    it('rejects missing, repeated, extra or invalid query parameters before any lookup', async () => {
        for (const query of ['lat=&lon=0&language=zh', 'lat=91&lon=0&language=zh', 'lat=0&lon=181&language=zh', 'lat=NaN&lon=0&language=zh', 'lat=0&lon=Infinity&language=zh', 'lat=0&lon=0&language=fr', 'lat=0&lon=0', 'lat=0&lat=1&lon=0&language=zh', 'lat=0&lon=0&language=zh&provider=arbitrary']) {
            const response = await serveRouteFrameLocation(event(query));
            expect(response.status).toBe(400);
            expect(await response.json()).toEqual({ code: 'invalid_location_query' });
        }
        expect(lookup).not.toHaveBeenCalled();
    });

    it('sanitizes upstream HTTP, transport and invalid JSON failures without forwarding source details', async () => {
        const malformed = [{}, { features: [] }, { features: [null] }, { features: [{ properties: [] }] }, { features: [{ properties: { geocoding: [] } }] }, { features: [{ properties: { geocoding: null } }] }];
        for (const response of [new Response('source secret', { status: 503 }), Response.json({ error: 'source secret' }), new Response('not JSON'), ...malformed.map(body => Response.json(body))]) {
            lookup.mockResolvedValueOnce(response);
            const failure = await serveRouteFrameLocation(event());
            expect(failure.status).toBe(502);
            expect(await failure.json()).toEqual({ code: 'location_unavailable' });
            expect(failure.headers.get('cache-control')).toBe('private, no-store');
        }
        lookup.mockRejectedValueOnce(new Error('source secret'));
        expect(await (await serveRouteFrameLocation(event())).json()).toEqual({ code: 'location_unavailable' });
    });
});
