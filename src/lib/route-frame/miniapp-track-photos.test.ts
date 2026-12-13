import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMiniappTrackPhotoGallery } from '../../../miniprogram/src/core/track-photos';
import { MiniappAbortController } from '../../../miniprogram/src/core/primitives';
import { configureMiniappRuntime, type MiniappNativeImage, type MiniappWxApi } from '../../../miniprogram/src/core/runtime';
import { parseFrameTrack } from './track';
import { detectImageMimeFromBytes, uint8ArrayToBase64 } from './track-photos';
import type { FrameTrackPhoto } from './types';

const API = 'https://tracebloom.example';
const URL = 'https://files.2bulu.com/photo/example.jpg?ticket=abc%2Bdef';
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const remote: FrameTrackPhoto = { url: URL, id: 'track-photo-1', index: 1, source: 'gpx-wpt', title: '山脊' };

function nativeFixture(options: { width?: number; height?: number; holdDecode?: boolean; canExport?: boolean } = {}) {
    const files = new Map<string, { data: string | ArrayBuffer; encoding?: 'base64' }>();
    const requests: Parameters<MiniappWxApi['request']>[0][] = [];
    const abort = vi.fn();
    const decodeSources: string[] = [];
    const drawImage = vi.fn();
    const getImageData = vi.fn((_x: number, _y: number, width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4).fill(220),
    }));
    const toDataURL = () => 'data:image/jpeg;base64,' + uint8ArrayToBase64(jpeg);
    configureMiniappRuntime({
        env: { USER_DATA_PATH: 'wxfile://usr' },
        getFileSystemManager: () => ({
            readFile: () => { throw new Error('The gallery need not read local track files'); },
            writeFileSync: (path, data, encoding) => { files.set(path, { data, encoding }); },
            unlinkSync: (path) => { files.delete(path); },
        }),
        createOffscreenCanvas: () => ({
            width: 1, height: 1,
            getContext: () => ({ drawImage, getImageData }) as unknown as CanvasRenderingContext2D,
            createImage: () => ({
                onload: null,
                onerror: null,
                width: options.width ?? 800,
                height: options.height ?? 400,
                set src(path: string) {
                    if (!path) return;
                    if (!files.has(path)) throw new Error('decode must use local file');
                    decodeSources.push(path);
                    const image = this as unknown as MiniappNativeImage;
                    if (!options.holdDecode) image.onload?.();
                },
            }) as MiniappNativeImage,
            ...(options.canExport ? { toDataURL } : {}),
        }),
        request: (request) => { requests.push(request); return { abort }; },
    }, { apiBase: API });
    return {
        files, requests, abort, decodeSources, drawImage, getImageData,
        respond(data: unknown = jpeg.buffer, statusCode = 200, header?: Record<string, unknown>, index = -1) {
            requests.at(index)!.success({ statusCode, data, header });
        },
    };
}

afterEach(() => vi.useRealTimers());

describe('mini-program track photo gallery', () => {
    it('gets labels from shared GPX import, without making a request to list photos', () => {
        const fixture = nativeFixture();
        const track = parseFrameTrack('<gpx><wpt lat="29" lon="107"><name>山脊</name><desc>山顶的云海</desc><link href="http://files.2bulu.com/photo/example.jpg"/><link href="https://unrelated.example/photo.jpg"/></wpt><trk><trkseg><trkpt lat="29" lon="107"/><trkpt lat="29.01" lon="107.01"/></trkseg></trk></gpx>', 'trail.gpx');
        const gallery = createMiniappTrackPhotoGallery(track);
        expect(track.photos).toHaveLength(2);
        expect(gallery.photos).toEqual([{ id: 'track-photo-1', label: '山脊', searchText: '山脊 山顶的云海 #1' }]);
        expect(fixture.requests).toHaveLength(0);
    });

    it('uses the same-origin proxy and validates only the selected original for the design', async () => {
        const fixture = nativeFixture();
        const gallery = createMiniappTrackPhotoGallery({ photos: [
            remote, { ...remote, id: 'second', index: 2, url: 'https://files.2bulu.com/photo/second.jpg' },
            { ...remote, id: 'port', url: 'https://files.2bulu.com:8443/photo/third.jpg' },
            { ...remote, id: 'auth', url: 'https://secret@files.2bulu.com/photo/fourth.jpg' },
        ] });
        expect(gallery.photos).toHaveLength(2);
        await expect(gallery.loadPhoto('port')).rejects.toThrow('MINIAPP_PHOTO_FORMAT');
        const pending = gallery.loadPhoto(remote.id);
        expect(fixture.requests).toHaveLength(1);
        expect(fixture.requests[0]).toMatchObject({
            url: API + '/tools/route-frame/photo?url=' + encodeURIComponent(URL),
            method: 'GET', responseType: 'arraybuffer',
        });
        expect(fixture.requests[0]).not.toHaveProperty('data');
        fixture.respond();
        await expect(pending).resolves.toEqual({
            dataUrl: 'data:image/jpeg;base64,' + uint8ArrayToBase64(jpeg), width: 800, height: 400,
        });
        expect(fixture.files.size).toBe(0);
        expect(fixture.drawImage).not.toHaveBeenCalled();
    });

    it('locally resizes KMZ images and reuses and disposes their decoded thumbnails', async () => {
        const fixture = nativeFixture();
        const gallery = createMiniappTrackPhotoGallery({ photos: [
            { ...remote, url: 'data:image/jpeg;base64,' + uint8ArrayToBase64(jpeg), source: 'kmz-embedded' },
        ] });
        const thumbnail = await gallery.loadThumbnail(remote.id);
        expect(fixture.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 360, 180);
        expect(fixture.files.size).toBe(1);
        expect(fixture.files.has(thumbnail)).toBe(true);
        const bytes = new Uint8Array(fixture.files.get(thumbnail)!.data as ArrayBuffer);
        expect(detectImageMimeFromBytes(bytes)).toBe('image/png');
        expect(new DataView(bytes.buffer).getUint32(16)).toBe(360);
        expect(new DataView(bytes.buffer).getUint32(20)).toBe(180);
        expect(await gallery.loadThumbnail(remote.id)).toBe(thumbnail);
        expect(fixture.drawImage).toHaveBeenCalledOnce();
        expect(fixture.requests).toHaveLength(0);
        gallery.dispose();
        expect(fixture.files.size).toBe(0);
        await expect(gallery.loadThumbnail(remote.id)).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('resizes a large downloaded original before allowing poster use', async () => {
        const fixture = nativeFixture({ width: 4000, height: 3000, canExport: true });
        const gallery = createMiniappTrackPhotoGallery({ photos: [remote] });
        const pending = gallery.loadPhoto(remote.id);
        fixture.respond();
        await expect(pending).resolves.toMatchObject({ width: 2000, height: 1500 });
        expect(fixture.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2000, 1500);
        expect(fixture.getImageData).not.toHaveBeenCalled();
        expect(fixture.files.size).toBe(0);
    });

    it('rejects oversized and invalid proxy responses before decoding images', async () => {
        const fixture = nativeFixture();
        const gallery = createMiniappTrackPhotoGallery({ photos: [remote] });
        const rejectedByProxy = gallery.loadPhoto(remote.id);
        fixture.respond(undefined, 413);
        await expect(rejectedByProxy).rejects.toThrow('MINIAPP_PHOTO_LIMIT');
        const oversized = gallery.loadPhoto(remote.id);
        fixture.respond(undefined, 200, { 'Content-Length': 16 * 1024 * 1024 });
        await expect(oversized).rejects.toThrow('MINIAPP_PHOTO_LIMIT');
        const malformed = gallery.loadPhoto(remote.id);
        fixture.respond('could not fetch this photo');
        await expect(malformed).rejects.toThrow('MINIAPP_PHOTO_FORMAT');
        expect(fixture.decodeSources).toHaveLength(0);
        expect(fixture.files.size).toBe(0);
    });

    it('can cancel a native request and ignores stale responses when a track is replaced', async () => {
        const fixture = nativeFixture();
        const first = createMiniappTrackPhotoGallery({ photos: [remote] });
        const pending = first.loadThumbnail(remote.id);
        first.dispose();
        fixture.respond();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.abort).toHaveBeenCalledOnce();

        const next = createMiniappTrackPhotoGallery({ photos: [{ ...remote, url: URL + '&route=next' }] });
        const controller = new MiniappAbortController();
        const cancelled = next.loadPhoto(remote.id, controller.signal);
        controller.abort();
        fixture.respond();
        await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
        expect(fixture.abort).toHaveBeenCalledTimes(2);
        expect(fixture.decodeSources).toHaveLength(0);
        expect(fixture.files.size).toBe(0);
    });

    it('times out hung native requests and releases source files from stalled image decoding', async () => {
        vi.useFakeTimers();
        const fixture = nativeFixture({ holdDecode: true });
        const gallery = createMiniappTrackPhotoGallery({ photos: [remote] });
        const unavailable = expect(gallery.loadPhoto(remote.id)).rejects.toThrow('MINIAPP_PHOTO_TIMEOUT');
        await vi.advanceTimersByTimeAsync(25_000);
        await unavailable;
        expect(fixture.abort).toHaveBeenCalledOnce();

        const decoding = expect(gallery.loadPhoto(remote.id)).rejects.toThrow('MINIAPP_PHOTO_TIMEOUT');
        fixture.respond();
        await vi.advanceTimersByTimeAsync(0);
        expect(fixture.files.size).toBe(1);
        await vi.advanceTimersByTimeAsync(25_000);
        await decoding;
        expect(fixture.files.size).toBe(0);
    });
});
