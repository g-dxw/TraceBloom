import { afterEach, describe, expect, it, vi } from 'vitest';
import { importMiniappTrackLink, resolveMiniappJourneyLocation } from '../../../miniprogram/src/core/services';
import { configureMiniappRuntime, type MiniappWxApi } from '../../../miniprogram/src/core/runtime';
import { MiniappAbortController } from '../../../miniprogram/src/core/primitives';
import { parse2buluTrackLink } from './2bulu-link';
import { parseFrameTrack } from './track';

const API = 'https://tracebloom.example';
const LINK = 'https://www.2bulu.com/track/track_detail.htm?trackId=123';
const GPX = '<gpx><trk><name>南川天梯</name><trkseg><trkpt lat="29.123456" lon="107.987654"><ele>1000</ele><time>2026-12-04T01:00:00Z</time></trkpt><trkpt lat="29.125" lon="107.99"><ele>1100</ele><time>2026-12-04T01:10:00Z</time></trkpt></trkseg></trk></gpx>';
interface TestRequest {
    url: string; method: string; timeout: number; data?: unknown;
    success(result: { statusCode: number; data: unknown }): void;
    fail(error: { errMsg?: string }): void;
}
function serviceRuntime() {
    const abort = vi.fn();
    const request = vi.fn<(options: TestRequest) => { abort(): void }>(() => ({ abort }));
    configureMiniappRuntime({
        env: { USER_DATA_PATH: 'wxfile://usr' },
        request: request as unknown as MiniappWxApi['request'],
        getFileSystemManager: () => { throw new Error('Service requests must not read local files'); },
        createOffscreenCanvas: () => { throw new Error('Service requests must not create images'); },
    }, { apiBase: API });
    return { request, abort, respond: (body: unknown, status = 200) => request.mock.calls.at(-1)![0].success({ statusCode: status, data: body }) };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('native public link imports', () => {
    it('shares URL validation without relying on browser URL constructors', () => {
        vi.stubGlobal('URL', undefined);
        vi.stubGlobal('URLSearchParams', undefined);
        expect(parse2buluTrackLink(`分享 ${LINK}&utm_source=wechat`)).toBe(LINK);
        expect(parse2buluTrackLink('http://2bulu.com/share/share_track.htm?track%49d=abc%2B123%3D#route'))
            .toBe('https://2bulu.com/share/share_track.htm?trackId=abc%2B123%3D');
        expect(parse2buluTrackLink('https://2bulu.com/track/track_detail.htm?trackId=abc+def'))
            .toBe('https://2bulu.com/track/track_detail.htm?trackId=abc%2Bdef');
        for (const invalid of [
            'https://2bulu.com@evil.example/track/t-1.htm',
            'https://2bulu.com:8080/track/t-1.htm',
            'https://2bulu.com/track/../track/track_detail.htm?trackId=1',
            'https://2bulu.com\\@evil.example/track/t-1.htm',
            'https://2bulu.com/track/track_detail.htm?trackId=1&track%49d=2',
            'https://2bulu.com/track/track_detail.htm?trackId=abc%20def',
        ]) expect(parse2buluTrackLink(invalid)).toBeNull();
    });

    it('posts only the normalized public link and preserves the shared parsed file data', async () => {
        const fixture = serviceRuntime();
        const pending = importMiniappTrackLink(`分享 ${LINK}&utm_source=app`);
        expect(fixture.request.mock.calls[0][0]).toMatchObject({
            url: `${API}/tools/route-frame/import/2bulu`, method: 'POST', data: { url: LINK }, timeout: 100_000,
        });
        fixture.respond({ gpx: GPX, fileName: '南川天梯.gpx' });
        const track = await pending;
        expect(track).toEqual(parseFrameTrack(GPX, '南川天梯.gpx'));
        expect(track.pointCount).toBe(2);
        expect(track.minElevation).toBe(1000);
    });

    it('rejects invalid links locally and preserves known upstream errors', async () => {
        const fixture = serviceRuntime();
        await expect(importMiniappTrackLink('https://evil.example/track/t-1.htm')).rejects.toThrow('invalid_url');
        expect(fixture.request).not.toHaveBeenCalled();
        const pending = importMiniappTrackLink(LINK);
        fixture.respond({ code: 'authentication_required' }, 422);
        await expect(pending).rejects.toThrow('authentication_required');
        const unknown = importMiniappTrackLink(LINK);
        fixture.respond({ code: 'sensitive upstream message' }, 500);
        await expect(unknown).rejects.toThrow('upstream_error');
        const malformed = importMiniappTrackLink(LINK);
        fixture.respond({ gpx: GPX });
        await expect(malformed).rejects.toThrow('upstream_error');
    });

    it('enforces the same UTF-8 file size and point limits as local imports', async () => {
        const fixture = serviceRuntime();
        const oversized = importMiniappTrackLink(LINK);
        fixture.respond({ gpx: '中'.repeat(7 * 1024 * 1024), fileName: 'large.gpx' });
        await expect(oversized).rejects.toThrow('FRAME_FILE_LIMIT');
        const crowded = importMiniappTrackLink(LINK);
        fixture.respond({ gpx: `<gpx><trk><trkseg>${'<trkpt lat="29" lon="107"/>'.repeat(50_001)}</trkseg></trk></gpx>`, fileName: 'many.gpx' });
        await expect(crowded).rejects.toThrow('FRAME_POINT_LIMIT');
    });

    it('aborts the native request and ignores a late response after cancellation', async () => {
        const fixture = serviceRuntime();
        const controller = new MiniappAbortController();
        const pending = importMiniappTrackLink(LINK, controller.signal);
        const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await cancelled;
        expect(fixture.abort).toHaveBeenCalledOnce();
        fixture.respond({ gpx: GPX, fileName: 'late.gpx' });
    });

    it('times out imports even if the host never calls its callbacks', async () => {
        vi.useFakeTimers();
        const fixture = serviceRuntime();
        const pending = importMiniappTrackLink(LINK);
        const failure = expect(pending).rejects.toThrow('timeout');
        await vi.advanceTimersByTimeAsync(100_000);
        await failure;
        expect(fixture.abort).toHaveBeenCalledOnce();
    });
});

describe('native coarse journey locations', () => {
    it('sends only one rounded point and sanitizes the location labels', async () => {
        const fixture = serviceRuntime();
        const pending = resolveMiniappJourneyLocation(parseFrameTrack(GPX, 'route.gpx'), 'en');
        expect(fixture.request.mock.calls[0][0]).toMatchObject({
            url: `${API}/tools/route-frame/location?lat=29.123&lon=107.988&language=en`, method: 'GET', timeout: 10_000,
        });
        expect(fixture.request.mock.calls[0][0].data).toBeUndefined();
        fixture.respond({ country: ' China ', province: 'Chongqing', city: 'Nanchuan', ignored: 'anything' });
        await expect(pending).resolves.toEqual({ country: 'China', province: 'Chongqing', city: 'Nanchuan' });
    });

    it('leaves the editable subtitle usable when location is unknown or times out', async () => {
        vi.useFakeTimers();
        const fixture = serviceRuntime();
        const track = parseFrameTrack(GPX, 'route.gpx');
        const empty = resolveMiniappJourneyLocation(track, 'zh');
        fixture.respond({ country: '', province: 12 });
        await expect(empty).resolves.toBeNull();
        const pending = resolveMiniappJourneyLocation(track, 'zh');
        await vi.advanceTimersByTimeAsync(10_000);
        await expect(pending).resolves.toBeNull();
        expect(fixture.abort).toHaveBeenCalledOnce();
        await expect(resolveMiniappJourneyLocation({ ...track, segments: [], measurementSegments: undefined }, 'zh')).resolves.toBeNull();
    });

    it('propagates explicit cancellation to prevent a late location update', async () => {
        const fixture = serviceRuntime();
        const controller = new MiniappAbortController();
        const pending = resolveMiniappJourneyLocation(parseFrameTrack(GPX, 'route.gpx'), 'zh', controller.signal);
        const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await cancelled;
        expect(fixture.abort).toHaveBeenCalledOnce();
        fixture.respond({ city: 'late city' });
    });
});
