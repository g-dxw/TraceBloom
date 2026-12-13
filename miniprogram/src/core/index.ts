import { readFrameTrackFile } from '../../../src/lib/route-frame/track-file';
import { resolveFrameElevation } from '../../../src/lib/route-frame/terrain';
import { prepareFrameTrack } from '../../../src/lib/route-frame/prepare';
import { simplifyFrameDisplayTrack } from '../../../src/lib/route-frame/display';
import { renderFramePoster } from '../../../src/lib/route-frame/poster';
import { formatFrameJourneySubtitle, getFrameJourneyDates } from '../../../src/lib/route-frame/journey';
import type { FrameDesign, FramePosterOptions, FrameTrack } from '../../../src/lib/route-frame/types';
import { loadMiniappDisplayFont, readMiniappFileBytes } from './runtime';
import { MiniappTextDecoder } from './utf8';

// The animation subpackage uses the same configured wx adapter and browser shims.
export * from './runtime';
export * from './primitives';
export { MiniappAbortController as AbortController } from './primitives';
export { createMiniappTrackPhotoGallery } from './track-photos';
export { createSampleTrack, getFrameDisplayDurationSeconds } from '../../../src/lib/route-frame/track';
export { getFrameTheme, FRAME_THEMES, CLASSIC_FRAME_THEMES, REFERENCE_FRAME_THEMES, FRAME_COMPOSITIONS } from '../../../src/lib/route-frame/themes';
export { FRAME_POSTER_PRESETS, getFramePosterPixelDimensions } from '../../../src/lib/route-frame/canvas';
export { resetFrameTerrainFailures } from '../../../src/lib/route-frame/contours';
export { importMiniappTrackLink, resolveMiniappJourneyLocation } from './services';
export { createMiniappFrameScene } from './frame-scene';
export type * from '../../../src/lib/route-frame/types';

export async function readMiniappTrackFile(file: { name: string; path: string; size: number }, signal?: AbortSignal): Promise<FrameTrack> {
    let data: Promise<ArrayBuffer> | undefined;
    const bytes = () => data ??= readMiniappFileBytes(file.path, signal);
    return readFrameTrackFile({
        name: file.name, size: file.size,
        text: async () => new MiniappTextDecoder().decode(await bytes()),
        arrayBuffer: bytes,
    } as File, signal);
}

export async function prepareMiniappTrack(track: FrameTrack, options: {
    signal?: AbortSignal;
    onStatus?: (status: 'elevation' | 'preparing' | 'ready') => void;
} = {}): Promise<FrameTrack> {
    options.signal?.throwIfAborted();
    options.onStatus?.('elevation');
    const measured = await resolveFrameElevation(track, { signal: options.signal });
    options.signal?.throwIfAborted();
    options.onStatus?.('preparing');
    const prepared = simplifyFrameDisplayTrack(prepareFrameTrack(measured));
    options.signal?.throwIfAborted();
    options.onStatus?.('ready');
    return prepared;
}

export function createMiniappDesign(track?: FrameTrack): FrameDesign {
    return {
        title: track?.name ?? '最美轨迹', subtitle: track ? formatFrameJourneySubtitle(null, getFrameJourneyDates(track)) : '',
        theme: 'midnight', composition: 'classic', finish: 'black', size: 'A4', posterRatio: '2:3',
        relief: 1, routeWidth: 1.6, showStats: true, showMap: true, mapStyle: 'vector', mapContrast: 50,
        showContours: false, contourDensity: 3, showTerrainOverlay: false, terrainStyle: 'hillshade', terrainShading: 3,
        showTerrain3d: false, terrain3dStrength: 3, photoDataUrl: null,
        photoSaturation: 50, photoOpacity: 50, maskOpacity: 100,
    };
}

export async function renderMiniappPoster(track: FrameTrack, design: FrameDesign, options: FramePosterOptions = {}): Promise<HTMLCanvasElement> {
    await loadMiniappDisplayFont(options.signal);
    return renderFramePoster(track, { ...design, posterRatio: design.posterRatio ?? '2:3', mapStyle: 'vector' }, {
        outputLongEdge: 1800, language: 'zh', ...options,
    });
}
