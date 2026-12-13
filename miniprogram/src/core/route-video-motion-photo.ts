import { DEFAULT_ANIMATION_FPS, type FrameAnimationConfig } from '../../../src/lib/route-frame/animation';
import { buildIosLivePhotoZip, generateLivePhotoAssetId } from '../../../src/lib/route-frame/ios-live-photo';
import { buildAndroidMotionPhotoJpg } from '../../../src/lib/route-frame/motion-photo';
import { muxH264ToQuickTimeLiveMov } from '../../../src/lib/route-frame/mp4-muxer';
import { deleteTemporaryFile, getMiniappRuntime, readMiniappFileBytes } from './runtime';
import type { MiniappRouteAnimationCanvas, MiniappRouteVideo } from './route-video';
import { readMiniappRecordedAvc } from './route-video-avc';
import { getNativeVideoApi, runNativeVideoOperation } from './route-video-recorder';

export interface MiniappAndroidMotionPhoto {
    filePath: string;
    fileName: string;
    width: number;
    height: number;
    durationSec: number;
}

export interface MiniappIosLivePhoto extends MiniappAndroidMotionPhoto {
    assetId: string;
}

type PhotoKind = 'motion' | 'ios-live';
type PhotoFile = Pick<MiniappAndroidMotionPhoto, 'filePath' | 'fileName'>;

interface MotionPhotoApi {
    nextTick?(callback: () => void): void;
    canvasToTempFilePath?(options: {
        canvas: MiniappRouteAnimationCanvas;
        x: number;
        y: number;
        width: number;
        height: number;
        destWidth: number;
        destHeight: number;
        fileType: 'jpg';
        quality: number;
        success: (result: { tempFilePath: string }) => void;
        fail: (error: unknown) => void;
    }): void;
    shareFileMessage?(options: {
        filePath: string;
        fileName: string;
        success: () => void;
        fail: (error: unknown) => void;
    }): void;
}

const OUTPUT = {
    motion: { prefix: 'tracebloom-motion-', suffix: '.jpg', error: 'MINIAPP_MOTION_PHOTO' },
    'ios-live': { prefix: 'tracebloom-ios-live-', suffix: '.zip', error: 'MINIAPP_IOS_LIVE_PHOTO' },
} as const;
let photoSequence = 0;

function getMotionPhotoApi(): MotionPhotoApi {
    return getMiniappRuntime().wx as unknown as MotionPhotoApi;
}

function canExportPhoto(): boolean {
    if (!getNativeVideoApi()) return false;
    const api = getMotionPhotoApi();
    return typeof api.canvasToTempFilePath === 'function' && typeof api.shareFileMessage === 'function';
}

export const canExportMiniappAndroidMotionPhoto = canExportPhoto;
export const canExportMiniappIosLivePhoto = canExportPhoto;

function removePhoto(kind: PhotoKind, filePath: string): void {
    const { wx } = getMiniappRuntime();
    const { prefix, suffix } = OUTPUT[kind];
    const pathPrefix = `${wx.env.USER_DATA_PATH}/${prefix}`;
    if (!filePath.startsWith(pathPrefix) || !filePath.endsWith(suffix)) return;
    if (/^\d+-\d+$/.test(filePath.slice(pathPrefix.length, -suffix.length))) deleteTemporaryFile(filePath);
}

export function removeMiniappAndroidMotionPhoto(filePath: string): void {
    removePhoto('motion', filePath);
}

export function removeMiniappIosLivePhoto(filePath: string): void {
    removePhoto('ios-live', filePath);
}

async function preparePhoto<T>(
    kind: PhotoKind,
    video: MiniappRouteVideo,
    coverCanvas: MiniappRouteAnimationCanvas,
    signal: AbortSignal | undefined,
    packagePhoto: (jpeg: Uint8Array, mp4: Uint8Array) => T,
): Promise<T> {
    const api = getMotionPhotoApi();
    const capture = api.canvasToTempFilePath;
    const { tempFilePath, width, height } = video;
    const error = OUTPUT[kind].error;
    let coverPath: string | undefined;
    try {
        if (typeof capture !== 'function') throw new Error(error + '_UNSUPPORTED');
        if (api.nextTick) await new Promise<void>(resolve => api.nextTick!(resolve));
        coverPath = await runNativeVideoOperation<string>(error + '_COVER_TIMEOUT', signal, (resolve, fail, isPending) => {
            capture.call(api, {
                canvas: coverCanvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height, fileType: 'jpg', quality: 0.95,
                success: result => {
                    if (isPending()) resolve(result.tempFilePath);
                    else deleteTemporaryFile(result.tempFilePath);
                },
                fail,
            });
        });
        const [cover, mp4] = await Promise.all([
            readMiniappFileBytes(coverPath, signal),
            readMiniappFileBytes(tempFilePath, signal),
        ]);
        signal?.throwIfAborted();
        const jpeg = new Uint8Array(cover);
        if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[jpeg.length - 2] !== 0xff || jpeg[jpeg.length - 1] !== 0xd9) {
            throw new Error(error + '_INVALID_COVER');
        }
        return packagePhoto(jpeg, new Uint8Array(mp4));
    } finally {
        if (coverPath) deleteTemporaryFile(coverPath);
        deleteTemporaryFile(tempFilePath);
    }
}

function writePhoto(kind: PhotoKind, bytes: Uint8Array, fileName: string): PhotoFile {
    const { wx } = getMiniappRuntime();
    const { prefix, suffix } = OUTPUT[kind];
    const filePath = `${wx.env.USER_DATA_PATH}/${prefix}${Date.now()}-${++photoSequence}${suffix}`;
    const data = bytes.buffer instanceof ArrayBuffer && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer : bytes.slice().buffer;
    wx.getFileSystemManager().writeFileSync(filePath, data);
    return { filePath, fileName };
}

export function writeMiniappAndroidMotionPhoto(
    video: MiniappRouteVideo,
    coverCanvas: MiniappRouteAnimationCanvas,
    title: string,
    config: FrameAnimationConfig,
    signal?: AbortSignal,
): Promise<MiniappAndroidMotionPhoto> {
    const { width, height, durationSec } = video;
    return preparePhoto('motion', video, coverCanvas, signal, (jpeg, mp4) => {
        const lastFrameSec = Math.max(0, durationSec - 1 / (config.fps ?? DEFAULT_ANIMATION_FPS));
        const presentationSec = config.prependCoverFrame ? 0 : Math.min(config.durationSec, lastFrameSec);
        const photo = buildAndroidMotionPhotoJpg(jpeg, mp4, Math.round(presentationSec * 1_000_000));
        const safeTitle = (title || 'TraceBloom').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 80);
        return { ...writePhoto('motion', photo, `${safeTitle}-motion.jpg`), width, height, durationSec };
    });
}

export function writeMiniappIosLivePhoto(
    video: MiniappRouteVideo,
    coverCanvas: MiniappRouteAnimationCanvas,
    baseName: string,
    config: FrameAnimationConfig,
    signal?: AbortSignal,
): Promise<MiniappIosLivePhoto> {
    return preparePhoto('ios-live', video, coverCanvas, signal, (jpeg, mp4) => {
        const { width, height, durationSec, timescale, avcDecoderConfig, samples } = readMiniappRecordedAvc(mp4);
        if (width !== video.width || height !== video.height) throw new Error('MINIAPP_IOS_LIVE_PHOTO_INVALID_MP4');
        const assetId = generateLivePhotoAssetId();
        const mov = muxH264ToQuickTimeLiveMov({
            width, height, timescale, avcDecoderConfig, samples, assetId, stillImageTimeSec: config.durationSec,
        });
        const pkg = buildIosLivePhotoZip(jpeg, mov, baseName, assetId, width, height);
        return { ...writePhoto('ios-live', pkg.zipBytes, pkg.zipFileName), width, height, durationSec, assetId };
    });
}

async function sharePhoto(kind: PhotoKind, { filePath, fileName }: PhotoFile): Promise<void> {
    const api = getMotionPhotoApi();
    const share = api.shareFileMessage;
    const { error } = OUTPUT[kind];
    if (typeof share !== 'function') throw new Error(error + '_UNSUPPORTED');
    await runNativeVideoOperation<void>(error + '_SHARE_TIMEOUT', undefined, (success, fail) => {
        share.call(api, { filePath, fileName, success: () => success(), fail });
    }, 60_000);
}

export function shareMiniappAndroidMotionPhoto(file: PhotoFile): Promise<void> {
    return sharePhoto('motion', file);
}

export function shareMiniappIosLivePhoto(file: PhotoFile): Promise<void> {
    return sharePhoto('ios-live', file);
}
