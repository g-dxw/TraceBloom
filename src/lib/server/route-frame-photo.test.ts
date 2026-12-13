import { describe, expect, it, vi } from 'vitest';
import {
    isPrivateOrReservedIp,
    ROUTE_FRAME_PHOTO_MAX_BYTES,
    serveRouteFramePhoto,
    validatePhotoProxyUrl,
    type PhotoDnsLookup,
} from './route-frame-photo';

const JPEG_BYTES = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03);
const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);
const WEBP_BYTES = Uint8Array.of(0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50);
const GIF_BYTES = Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00);

const publicDns: PhotoDnsLookup = async () => [{ address: '119.29.29.29', family: 4 }];

function makeRequest(targetUrl: string, headers: Record<string, string> = {}) {
    const url = new URL(`https://tracebloom.example/tools/route-frame/photo?url=${encodeURIComponent(targetUrl)}`);
    return {
        url,
        request: new Request(url, {
            method: 'GET',
            headers: { 'sec-fetch-site': 'same-origin', ...headers },
        }),
    };
}

describe('route-frame 2bulu photo proxy validation', () => {
    it('allows *.2bulu.com URLs and upgrades http to https, while rejecting non-2bulu or malformed targets', () => {
        expect(validatePhotoProxyUrl('https://down-files.2bulu.com/f/d1?downParams=abc%3D%3D%0A')?.toString())
            .toBe('https://down-files.2bulu.com/f/d1?downParams=abc%3D%3D%0A');
        expect(validatePhotoProxyUrl('http://files.2bulu.com/f/d1?downParams=xyz')?.toString())
            .toBe('https://files.2bulu.com/f/d1?downParams=xyz');

        for (const bad of [
            '',
            'https://example.com/photo.jpg',
            'https://2bulu.com.evil.example/photo.jpg',
            'https://user:pass@down-files.2bulu.com/f/d1',
            'https://down-files.2bulu.com:8443/f/d1',
            'https://127.0.0.1/photo.jpg',
            'http://169.254.169.254/latest/meta-data',
            'file:///etc/passwd',
            'https://down-files.2bulu.com/f/d1\nInjected',
        ]) {
            expect(validatePhotoProxyUrl(bad), bad).toBeNull();
        }
    });

    it('detects private, loopback, link-local, and mapped IPv4/IPv6 addresses', () => {
        for (const blocked of [
            '127.0.0.1',
            '10.0.0.5',
            '172.16.0.1',
            '192.168.1.10',
            '169.254.169.254',
            '100.64.0.1',
            '0.0.0.0',
            '224.0.0.1',
            '::1',
            'fc00::1',
            'fe80::1',
            '::ffff:127.0.0.1',
            '::ffff:169.254.169.254',
        ]) {
            expect(isPrivateOrReservedIp(blocked), blocked).toBe(true);
        }
        expect(isPrivateOrReservedIp('119.29.29.29')).toBe(false);
        expect(isPrivateOrReservedIp('223.5.5.5')).toBe(false);
        expect(isPrivateOrReservedIp('2400:3200::1')).toBe(false);
    });
});

describe('serveRouteFramePhoto', () => {
    it.each(['devtools', '0', '17'])('accepts the TraceBloom WeChat frame for version %s', async version => {
        const req = makeRequest('https://files.2bulu.com/p.jpg', {
            'sec-fetch-site': 'cross-site',
            referer: `https://servicewechat.com/wx5fd72b1d3256119b/${version}/page-frame.html`,
        });
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JPEG_BYTES));
        const res = await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: publicDns });
        expect(res.status).toBe(200);
    });

    it.each([
        'https://servicewechat.com/wx0000000000000000/devtools/page-frame.html',
        'https://servicewechat.com.example/wx5fd72b1d3256119b/0/page-frame.html',
        'https://servicewechat.com/wx5fd72b1d3256119b/0/page-frame.html/other',
    ])('rejects a different WeChat client or frame at %s', async referer => {
        const req = makeRequest('https://files.2bulu.com/p.jpg', { 'sec-fetch-site': 'cross-site', referer });
        const fetcher = vi.fn<typeof fetch>();
        expect((await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: publicDns })).status).toBe(403);
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('blocks cross-origin and cross-site requests', async () => {
        const fetcher = vi.fn<typeof fetch>();
        const crossOrigin = makeRequest('https://down-files.2bulu.com/f/d1?downParams=a', {
            origin: 'https://attacker.example',
        });
        const res1 = await serveRouteFramePhoto({ ...crossOrigin, fetch: fetcher, dnsLookup: publicDns });
        expect(res1.status).toBe(403);

        const crossSite = makeRequest('https://down-files.2bulu.com/f/d1?downParams=a', {
            'sec-fetch-site': 'cross-site',
        });
        const res2 = await serveRouteFramePhoto({ ...crossSite, fetch: fetcher, dnsLookup: publicDns });
        expect(res2.status).toBe(403);
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('proxies valid JPEG, PNG, WebP, and GIF images from *.2bulu.com with sniffed content-type and nosniff', async () => {
        for (const [bytes, expectedMime] of [
            [JPEG_BYTES, 'image/jpeg'],
            [PNG_BYTES, 'image/png'],
            [WEBP_BYTES, 'image/webp'],
            [GIF_BYTES, 'image/gif'],
        ] as const) {
            const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
                new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } }),
            );
            const req = makeRequest('http://files.2bulu.com/f/d1?downParams=test');
            const res = await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: publicDns });
            expect(res.status).toBe(200);
            expect(res.headers.get('content-type')).toBe(expectedMime);
            expect(res.headers.get('x-content-type-options')).toBe('nosniff');
            expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
            expect(fetcher).toHaveBeenCalledWith(
                expect.objectContaining({ href: 'https://files.2bulu.com/f/d1?downParams=test' }),
                expect.objectContaining({ redirect: 'manual', credentials: 'omit' }),
            );
        }
    });

    it('follows valid redirects to 2bulu or allowlisted cloud storage hosts, and blocks unsafe redirects', async () => {
        const okFetcher = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(new Response(null, {
                status: 302,
                headers: { location: 'https://2bulu-user.obs.cn-south-1.myhuaweicloud.com/pic.jpg?Signature=abc' },
            }))
            .mockResolvedValueOnce(new Response(JPEG_BYTES, { status: 200 }));
        const req1 = makeRequest('https://down-files.2bulu.com/f/d1?downParams=signed');
        const res1 = await serveRouteFramePhoto({ ...req1, fetch: okFetcher, dnsLookup: publicDns });
        expect(res1.status).toBe(200);
        expect(res1.headers.get('content-type')).toBe('image/jpeg');
        expect(okFetcher).toHaveBeenCalledTimes(2);

        for (const evilLocation of [
            'https://evil.example/steal.jpg',
            'http://169.254.169.254/latest/meta-data',
            'http://2bulu-user.obs.cn-south-1.myhuaweicloud.com/insecure.jpg',
        ]) {
            const evilFetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
                new Response(null, { status: 302, headers: { location: evilLocation } }),
            );
            const req = makeRequest('https://down-files.2bulu.com/f/d1?downParams=evil');
            const res = await serveRouteFramePhoto({ ...req, fetch: evilFetcher, dnsLookup: publicDns });
            expect(res.status, evilLocation).toBe(403);
            expect(evilFetcher).toHaveBeenCalledTimes(1);
        }
    });

    it('blocks DNS resolution to private or loopback IPs (SSRF protection)', async () => {
        const fetcher = vi.fn<typeof fetch>();
        const privateDns: PhotoDnsLookup = async () => [{ address: '127.0.0.1', family: 4 }];
        const req = makeRequest('https://down-files.2bulu.com/f/d1?downParams=rebind');
        const res = await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: privateDns });
        expect(res.status).toBe(403);
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('rejects non-image payloads even if upstream claims image/jpeg', async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response('<svg onload="alert(1)"></svg>', { status: 200, headers: { 'content-type': 'image/jpeg' } }),
        );
        const req = makeRequest('https://down-files.2bulu.com/f/d1?downParams=xss');
        const res = await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: publicDns });
        expect(res.status).toBe(502);
    });

    it('rejects payloads exceeding the 15 MB limit', async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
            new Response(JPEG_BYTES, {
                status: 200,
                headers: { 'content-length': String(ROUTE_FRAME_PHOTO_MAX_BYTES + 1) },
            }),
        );
        const req = makeRequest('https://down-files.2bulu.com/f/d1?downParams=huge');
        const res = await serveRouteFramePhoto({ ...req, fetch: fetcher, dnsLookup: publicDns });
        expect(res.status).toBe(413);
    });
});
