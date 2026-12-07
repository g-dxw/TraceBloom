import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createMiniappFrameScene } from '../../../miniprogram/src/core/frame-scene';
import { createMiniappFrameCanvasFacade, miniappCanvasTexture } from '../../../miniprogram/src/core/frame-native-adapter';
import { FRAME_GLASS_CENTER_Z_MM, FRAME_GLASS_THICKNESS_MM, FRAME_PAPER_Z_MM, FRAME_ROUTE_Z_MM } from './frame-depth';
import { loadFrameTerrainGrid, type FrameContourGrid } from './contours';
import { renderFramePoster, renderFrameTypography } from './poster';
import type { FrameDesign, FrameTrack } from './types';

const rendered = vi.hoisted(() => ({ scenes: [] as unknown[], cameras: [] as unknown[] }));

vi.mock('three', async importOriginal => {
    const actual = await importOriginal<typeof import('three')>();
    return { ...actual, WebGLRenderer: class {
        constructor(private parameters: { context: { loseContext?: () => void } }) {}
        capabilities = { maxTextureSize: 4096, getMaxAnisotropy: () => 4 };
        shadowMap = { enabled: false, type: 0 };
        debug = { onShaderError: undefined as (() => void) | undefined };
        render = vi.fn((scene: unknown, camera: unknown) => { rendered.scenes.push(scene); rendered.cameras.push(camera); });
        dispose = vi.fn(); forceContextLoss = vi.fn(() => this.parameters.context.loseContext?.());
        setPixelRatio = vi.fn();
        setSize = vi.fn();
    } };
});
vi.mock('../../../miniprogram/src/core/runtime', () => ({
    loadMiniappDisplayFont: vi.fn(async () => {}),
    createMiniappCanvas: () => canvas2d(),
}));
vi.mock('./poster', async importOriginal => ({
    ...await importOriginal<typeof import('./poster')>(),
    renderFramePoster: vi.fn(async () => canvas2d()),
    renderFrameTypography: vi.fn(async () => canvas2d()),
}));
vi.mock('./contours', async importOriginal => ({
    ...await importOriginal<typeof import('./contours')>(),
    loadFrameTerrainGrid: vi.fn(),
}));

function canvas2d() {
    const canvas = { width: 2, height: 2, getContext: (_: string) => context };
    const context = {
        getImageData: () => ({ data: new Uint8ClampedArray(canvas.width * canvas.height * 4) }),
        drawImage: vi.fn(), fillRect: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
    };
    return canvas as unknown as HTMLCanvasElement;
}
function nativeCanvas() {
    const callbacks: (() => void)[] = [];
    const context = { lost: false, texImage3D: vi.fn(), getExtension: () => null, isContextLost() { return this.lost; }, loseContext() { this.lost = true; } };
    const canvas = {
        width: 300, height: 440,
        getContext: vi.fn(() => context as unknown as WebGL2RenderingContext),
        requestAnimationFrame: vi.fn((callback: () => void) => { callbacks.push(callback); return callbacks.length; }),
        cancelAnimationFrame: vi.fn(),
    };
    return { canvas, context, flush: () => { callbacks.splice(0).forEach(callback => callback()); } };
}
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}
const track: FrameTrack = {
    name: 'Mountain', distanceKm: 1, ascentM: 100, durationSeconds: 3600, minElevation: 100, maxElevation: 200,
    pointCount: 3, isSample: false,
    segments: [[{ lat: 29.5, lon: 106.5, elevation: 100, time: 0 }, { lat: 29.505, lon: 106.501, elevation: 200, time: 1000 }, { lat: 29.51, lon: 106.51, elevation: 140, time: 2000 }]],
};
const design: FrameDesign = {
    title: 'Mountain', subtitle: 'Test', theme: 'midnight', finish: 'black', size: 'A4', posterRatio: '2:3', relief: 1,
    routeWidth: 1.6, showStats: true, showMap: false, photoDataUrl: null,
};
const grid: FrameContourGrid = {
    width: 3, height: 3, values: Float32Array.from([100, 200, 300, 300, 900, 200, 500, 200, 100]),
    world: { left: 0.4, right: 0.4001, top: 0.3, bottom: 0.3002 }, attribution: 'Measured DEM',
};

beforeEach(() => {
    vi.clearAllMocks();
    rendered.scenes.length = rendered.cameras.length = 0;
    vi.mocked(renderFramePoster).mockImplementation(async () => canvas2d());
    vi.mocked(renderFrameTypography).mockImplementation(async () => canvas2d());
    vi.mocked(loadFrameTerrainGrid).mockResolvedValue(grid);
});

describe('native frame scene', () => {
    it('requires WebGL and keeps the native canvas and global environment intact', () => {
        const before = { document: globalThis.document, Image: globalThis.Image };
        expect(() => createMiniappFrameScene({ width: 1, height: 1, getContext: () => null })).toThrow('MINIAPP_WEBGL_UNAVAILABLE');
        const fixture = nativeCanvas();
        const facade = createMiniappFrameCanvasFacade(fixture.canvas);
        facade.width = 40; facade.height = 50;
        facade.addEventListener('webglcontextlost', () => {});
        expect(fixture.canvas).toMatchObject({ width: 40, height: 50 });
        expect('style' in fixture.canvas).toBe(false);
        expect('setAttribute' in fixture.canvas).toBe(false);
        expect(globalThis.document).toBe(before.document);
        expect(globalThis.Image).toBe(before.Image);
    });

    it('uses native WebGL directly without probing an unsupported WebGL2 context', () => {
        const fixture = nativeCanvas();
        const getContext = vi.fn((type: string) => {
            if (type === 'webgl2') throw new Error('Invalid context type [webgl2] Canvas#getContext');
            return fixture.context as unknown as WebGLRenderingContext;
        });
        const scene = createMiniappFrameScene({ ...fixture.canvas, getContext });
        expect(getContext.mock.calls.map(([type]) => type)).toEqual(['webgl']);
        scene.dispose();
    });

    it('uploads upright RGBA textures with the H5 filtering and transparency', () => {
        const source = { width: 1, height: 2, getContext: () => ({ getImageData: () => ({ data: Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 128]) }) }) } as unknown as HTMLCanvasElement;
        const texture = miniappCanvasTexture(source, 4096);
        expect(Array.from(texture.image.data ?? [])).toEqual([0, 0, 255, 128, 255, 0, 0, 255]);
        expect(texture.flipY).toBe(false);
        expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
        expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
        expect(texture.magFilter).toBe(THREE.LinearFilter);
        texture.dispose();
    });

    it('uses legal WebGL1 sampling for non-power-of-two native poster textures', () => {
        const canvas = canvas2d();
        canvas.width = 3; canvas.height = 5;
        const texture = miniappCanvasTexture(canvas, 4096);
        expect(texture.generateMipmaps).toBe(false);
        expect(texture.minFilter).toBe(THREE.LinearFilter);
        expect(texture.magFilter).toBe(THREE.LinearFilter);
        texture.dispose();
    });

    it('uses the same physical frame layout, and keeps rotation/zoom independent of map rendering', async () => {
        const fixture = nativeCanvas();
        const ready = vi.fn();
        const scene = createMiniappFrameScene(fixture.canvas, { width: 320, height: 500, onReady: ready });
        expect(await scene.update(track, design, 'zh')).toBe(true);
        expect(vi.mocked(renderFramePoster).mock.calls[0][1].posterRatio).toBeUndefined();
        expect(vi.mocked(renderFramePoster).mock.calls[0][2]).toMatchObject({ includeRoute: false, includeTypography: true });
        const camera = rendered.cameras.at(-1) as THREE.PerspectiveCamera;
        const original = camera.position.clone();
        scene.setView('front');
        scene.touchStart({ touches: [{ x: 100, y: 150 }] });
        scene.touchMove({ touches: [{ x: 150, y: 200 }] });
        scene.touchEnd({ touches: [] });
        scene.touchStart({ touches: [{ x: 50, y: 100 }, { x: 100, y: 100 }] });
        scene.touchMove({ touches: [{ x: 0, y: 100 }, { x: 150, y: 100 }] });
        scene.touchEnd({ touches: [] });
        fixture.flush();
        expect(camera.position.equals(original)).toBe(false);
        expect(camera.position.distanceTo(new THREE.Vector3(0, 0, 7))).toBeLessThan(original.distanceTo(new THREE.Vector3(0, 0, 7)));
        expect(renderFramePoster).toHaveBeenCalledTimes(1);
        expect(loadFrameTerrainGrid).not.toHaveBeenCalled();
        expect(ready.mock.calls.map(([value]) => value)).toEqual([false, true]);
        scene.dispose();
        expect(ready).toHaveBeenLastCalledWith(false);
        expect(fixture.canvas.cancelAnimationFrame).not.toHaveBeenCalled();
    });

    it('ignores a stale poster completion after a newer edit has rendered', async () => {
        const pending = deferred<HTMLCanvasElement>();
        vi.mocked(renderFramePoster).mockImplementationOnce(() => pending.promise);
        const ready = vi.fn();
        const scene = createMiniappFrameScene(nativeCanvas().canvas, { onReady: ready });
        const first = scene.update(track, design, 'zh');
        await vi.waitFor(() => expect(renderFramePoster).toHaveBeenCalledTimes(1));
        expect(await scene.update(track, { ...design, title: 'New title' }, 'en')).toBe(true);
        const firstSignal = vi.mocked(renderFramePoster).mock.calls[0][2]!.signal!;
        expect(firstSignal.aborted).toBe(true);
        pending.resolve(canvas2d());
        expect(await first).toBe(false);
        expect(ready.mock.calls.map(([value]) => value)).toEqual([false, false, true]);
        scene.dispose();
    });

    it('cancels terrain preparation on disposal before committing a frame', async () => {
        const pending = deferred<FrameContourGrid>();
        vi.mocked(loadFrameTerrainGrid).mockReturnValueOnce(pending.promise);
        const ready = vi.fn();
        const scene = createMiniappFrameScene(nativeCanvas().canvas, { onReady: ready });
        const update = scene.update(track, { ...design, showTerrain3d: true });
        await vi.waitFor(() => expect(loadFrameTerrainGrid).toHaveBeenCalledTimes(1));
        const signal = vi.mocked(loadFrameTerrainGrid).mock.calls[0][1]!.signal!;
        scene.dispose();
        expect(signal.aborted).toBe(true);
        pending.resolve(grid);
        expect(await update).toBe(false);
        expect(renderFramePoster).not.toHaveBeenCalled();
        expect(ready).not.toHaveBeenCalledWith(true);
    });

    it('respects a caller cancellation without replacing the active frame', async () => {
        const pending = deferred<HTMLCanvasElement>();
        const ready = vi.fn();
        const scene = createMiniappFrameScene(nativeCanvas().canvas, { onReady: ready });
        expect(await scene.update(track, design)).toBe(true);
        const previous = (rendered.scenes.at(-1) as THREE.Scene).children.find(object => object instanceof THREE.Group);
        vi.mocked(renderFramePoster).mockImplementationOnce(() => pending.promise);
        const controller = new AbortController();
        const update = scene.update(track, { ...design, title: 'Cancelled' }, 'zh', controller.signal);
        await vi.waitFor(() => expect(renderFramePoster).toHaveBeenCalledTimes(2));
        controller.abort();
        pending.resolve(canvas2d());
        expect(await update).toBe(false);
        expect((rendered.scenes.at(-1) as THREE.Scene).children).toContain(previous);
        expect(ready.mock.calls.map(([value]) => value)).toEqual([false, true, false]);
        scene.dispose();
    });

    it('reports a lost WebGL context instead of announcing a ready black canvas', async () => {
        const fixture = nativeCanvas();
        fixture.context.isContextLost = () => true;
        const ready = vi.fn(), error = vi.fn();
        const scene = createMiniappFrameScene(fixture.canvas, { onReady: ready, onError: error });
        expect(await scene.update(track, design)).toBe(false);
        expect(error).toHaveBeenCalledWith('webgl-unavailable');
        expect(ready).not.toHaveBeenCalledWith(true);
        scene.dispose();
    });

    it('can recreate the renderer on the same native node after a retry', async () => {
        const fixture = nativeCanvas();
        const first = createMiniappFrameScene(fixture.canvas);
        expect(await first.update(track, design)).toBe(true);
        first.dispose();
        expect(fixture.context.isContextLost()).toBe(false);
        const retry = createMiniappFrameScene(fixture.canvas);
        expect(await retry.update(track, design)).toBe(true);
        retry.dispose();
    });

    it('uses measured terrain and glass typography, bounded by the physical frame height', async () => {
        const status = vi.fn();
        const scene = createMiniappFrameScene(nativeCanvas().canvas, { onTerrainStatus: status });
        expect(await scene.update(track, { ...design, showTerrain3d: true, terrain3dStrength: 5, terrainStyle: 'layered', showTerrainOverlay: true })).toBe(true);
        expect(status).toHaveBeenLastCalledWith('ready');
        expect(vi.mocked(renderFramePoster).mock.calls[0][2]).toMatchObject({ includeTypography: false, terrainAttribution: 'Measured DEM' });
        expect(renderFrameTypography).toHaveBeenCalledTimes(1);
        const world = rendered.scenes.at(-1) as THREE.Scene;
        const product = world.children.find(object => object instanceof THREE.Group) as THREE.Group;
        const meshes = product.children.filter((object): object is THREE.Mesh => object instanceof THREE.Mesh);
        const paper = meshes.find(mesh => mesh.position.z === FRAME_PAPER_Z_MM && mesh.material instanceof THREE.MeshStandardMaterial && mesh.material.map)!;
        expect(paper.geometry.getAttribute('position').count).toBeGreaterThan(4);
        const surface = paper.geometry.getAttribute('position');
        expect(Math.max(...Array.from({ length: surface.count }, (_, i) => surface.getZ(i)))).toBeGreaterThan(2);
        const routes = meshes.filter(mesh => mesh.position.z === FRAME_ROUTE_Z_MM);
        const routeHeights = routes.flatMap(mesh => {
            const positions = mesh.geometry.getAttribute('position');
            return Array.from({ length: positions.count }, (_, i) => positions.getZ(i) + mesh.position.z);
        });
        expect(routeHeights.length).toBeGreaterThan(0);
        expect(Math.max(...routeHeights)).toBeGreaterThan(FRAME_ROUTE_Z_MM + 2);
        expect(Math.max(...routeHeights)).toBeLessThan(FRAME_GLASS_CENTER_Z_MM - FRAME_GLASS_THICKNESS_MM / 2);
        const text = meshes.find(mesh => mesh.material instanceof THREE.MeshBasicMaterial)!;
        expect(text.position.z).toBeGreaterThan(FRAME_GLASS_CENTER_Z_MM + FRAME_GLASS_THICKNESS_MM / 2);
        const disposed: THREE.BufferGeometry[] = [];
        const unique = new Set(meshes.map(mesh => mesh.geometry));
        unique.forEach(geometry => geometry.addEventListener('dispose', () => disposed.push(geometry)));
        scene.dispose();
        expect(disposed).toHaveLength(unique.size);
    });

    it('reports unavailable terrain separately while retaining the raised route frame', async () => {
        vi.mocked(loadFrameTerrainGrid).mockRejectedValueOnce(new Error('FRAME_TERRAIN_UNAVAILABLE'));
        const terrain = vi.fn(), error = vi.fn();
        const scene = createMiniappFrameScene(nativeCanvas().canvas, { onTerrainStatus: terrain, onError: error });
        expect(await scene.update(track, { ...design, showTerrain3d: true })).toBe(true);
        expect(terrain).toHaveBeenLastCalledWith('unavailable');
        expect(vi.mocked(renderFramePoster).mock.calls[0][2]!.includeTypography).toBe(true);
        expect(renderFrameTypography).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
        scene.dispose();
    });
});
