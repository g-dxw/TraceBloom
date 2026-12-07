import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createReliefGeometries } from '../../../src/lib/route-frame/geometry';
import { createFrameTerrainSurface, type FrameTerrainSurface } from '../../../src/lib/route-frame/terrain-surface';
import { getFrameLayout } from '../../../src/lib/route-frame/track';
import { getFrameMapLayout, getFramePalette, renderFramePoster, renderFrameTypography } from '../../../src/lib/route-frame/poster';
import { FRAME_CONTOUR_ATTRIBUTION, loadFrameTerrainGrid } from '../../../src/lib/route-frame/contours';
import { classifyFrameTerrainFailure } from '../../../src/lib/route-frame/terrain-diagnostics';
import { FRAME_PAPER_Z_MM, FRAME_ROUTE_Z_MM, FRAME_GLASS_CENTER_Z_MM, FRAME_GLASS_THICKNESS_MM, getFrameTerrainMaxRiseMm } from '../../../src/lib/route-frame/frame-depth';
import { getFrameTheme } from '../../../src/lib/route-frame/themes';
import type { FrameDesign, FramePosterOptions, FrameTerrainFailure, FrameTerrainStatus, FrameTrack, FrameView } from '../../../src/lib/route-frame/types';
import { createMiniappCanvas, loadMiniappDisplayFont } from './runtime';
import { createMiniappFrameCanvasFacade, miniappCanvasTexture, type MiniappFrameCanvas } from './frame-native-adapter';

export type { MiniappFrameCanvas } from './frame-native-adapter';
export interface MiniappFrameTouch {
    x?: number; y?: number; clientX?: number; clientY?: number;
}
export interface MiniappFrameTouchEvent {
    touches: readonly MiniappFrameTouch[];
    changedTouches?: readonly MiniappFrameTouch[];
    timeStamp?: number;
}
export interface MiniappFrameSceneOptions extends Pick<FramePosterOptions,
    'onMapStatus' | 'onSatelliteDetails' | 'onContourStatus' | 'onTerrainOverlayStatus' | 'onContourFailure' | 'onTerrainOverlayFailure'> {
    width?: number;
    height?: number;
    pixelRatio?: number;
    view?: FrameView;
    onReady?: (ready: boolean) => void;
    onError?: (error: 'webgl-unavailable' | 'preview-unavailable') => void;
    onTerrainStatus?: (status: FrameTerrainStatus) => void;
    onTerrainFailure?: (failure: FrameTerrainFailure) => void;
}

function disposeObject(root: THREE.Object3D): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            materials.add(material);
            for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
        }
    });
    textures.forEach(texture => texture.dispose());
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
}

function frameRing(width: number, height: number, openingWidth: number, openingHeight: number, depth: number): THREE.ExtrudeGeometry {
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, -height / 2);
    shape.lineTo(width / 2, -height / 2);
    shape.lineTo(width / 2, height / 2);
    shape.lineTo(-width / 2, height / 2);
    shape.closePath();
    const opening = new THREE.Path();
    opening.moveTo(-openingWidth / 2, -openingHeight / 2);
    opening.lineTo(-openingWidth / 2, openingHeight / 2);
    opening.lineTo(openingWidth / 2, openingHeight / 2);
    opening.lineTo(openingWidth / 2, -openingHeight / 2);
    opening.closePath();
    shape.holes.push(opening);
    return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.4, bevelThickness: 0.4, bevelSegments: 2, steps: 1 });
}

function oakTexture(): THREE.DataTexture {
    const canvas = createMiniappCanvas();
    canvas.width = 128;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    context.fillStyle = '#b78b59';
    context.fillRect(0, 0, 128, 512);
    for (let line = 0; line < 95; line++) {
        const x = line * 37.17 % 128;
        context.strokeStyle = `rgba(78,46,21,${0.035 + line % 7 * 0.007})`;
        context.lineWidth = 0.3 + line % 4 * 0.24;
        context.beginPath();
        context.moveTo(x, 0);
        context.bezierCurveTo(x - 3, 170, x + 4, 320, x + Math.sin(line) * 3, 512);
        context.stroke();
    }
    const texture = miniappCanvasTexture(canvas, 512);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(3, 3);
    return texture;
}

/** The H5 scene, mounted on a native WeChat WebGL node with local adapters. */
export function createMiniappFrameScene(canvas: MiniappFrameCanvas, options: MiniappFrameSceneOptions = {}) {
    let context: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    for (const type of ['webgl', 'webgl2', 'experimental-webgl'] as const) {
        try { context = canvas.getContext(type, { antialias: true, alpha: true, preserveDrawingBuffer: true }); } catch { /* Native canvases can reject unsupported context names. */ }
        if (context) break;
    }
    if (!context) throw new Error('MINIAPP_WEBGL_UNAVAILABLE');
    let renderer: THREE.WebGLRenderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas: createMiniappFrameCanvasFacade(canvas), context, antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch { throw new Error('MINIAPP_WEBGL_UNAVAILABLE'); }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // The native build uses the last Three release with WebGL1 support. ACES is
    // available in both renderers and keeps highlights controlled on mobile.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 1, 6000);
    const target = new THREE.Vector3(0, 0, 7);
    const pose = new THREE.Spherical();
    const dimensions = { width: 240, height: 327 };
    const backdropTextures = new Map<string, THREE.DataTexture>();
    let environmentTarget: THREE.WebGLRenderTarget | undefined;
    // Some native GPU drivers omit float render targets. Direct lights still
    // provide a complete, physically raised scene if the room probe is unavailable.
    if (context.getExtension('EXT_color_buffer_float')) {
        const room = new RoomEnvironment();
        const generator = new THREE.PMREMGenerator(renderer);
        try {
            environmentTarget = generator.fromScene(room, 0.04);
            scene.environment = environmentTarget.texture;
            scene.environmentIntensity = 0.55;
        } catch { /* Keep the direct-lit scene on limited mobile GPUs. */ }
        finally { room.dispose(); generator.dispose(); }
    }
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b4aa, 0.9));
    const light = new THREE.DirectionalLight(0xfff6ec, 2.3);
    light.castShadow = true;
    const shadowSize = Math.min(2048, renderer.capabilities.maxTextureSize);
    light.shadow.mapSize.set(shadowSize, shadowSize);
    light.shadow.radius = 6;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.6;
    scene.add(light, light.target);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ color: '#000000', opacity: 0.32, depthWrite: false }));
    wall.position.z = -0.4;
    wall.receiveShadow = true;
    scene.add(wall);
    let product: THREE.Group | undefined;
    let generation = 0;
    let controller: AbortController | undefined;
    let disposed = false;
    let failed = false;
    let loading = false;
    let hasGlassTypography = false;
    let frameRequest: number | ReturnType<typeof setTimeout> | undefined;
    let view = options.view ?? 'perspective';
    let viewport = { width: options.width ?? 300, height: options.height ?? 440 };
    let minDistance = 60, maxDistance = 4500;
    let gesture: { points: { x: number; y: number }[]; distance: number; theta: number; phi: number; radius: number } | undefined;
    let touchTap: { x: number; y: number; time: number; moved: boolean } | undefined;
    let lastTap: { x: number; y: number; time: number } | undefined;

    function failWebGL(): void {
        if (disposed || failed) return;
        failed = true;
        generation++;
        controller?.abort();
        options.onReady?.(false);
        options.onError?.('webgl-unavailable');
    }
    // A shader compilation failure need not throw from renderer.render().
    // Surface it as an actual unavailable preview rather than reporting ready.
    renderer.debug.onShaderError = failWebGL;
    function renderNow(): void {
        if (disposed || failed) return;
        try {
            if (context!.isContextLost()) throw new Error('MINIAPP_WEBGL_CONTEXT_LOST');
            renderer.render(scene, camera);
        } catch { failWebGL(); }
    }
    function requestRender(): void {
        if (frameRequest !== undefined || disposed || failed) return;
        const draw = () => { frameRequest = undefined; renderNow(); };
        frameRequest = canvas.requestAnimationFrame ? canvas.requestAnimationFrame(draw) : setTimeout(draw, 16);
    }
    function cameraDistance(direction: THREE.Vector3): number {
        const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const horizontal = vertical * camera.aspect;
        const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
        const up = new THREE.Vector3().crossVectors(direction, right);
        let distance = Math.max(dimensions.height / 2 / vertical, dimensions.width / 2 / horizontal) * 1.07 + 8;
        for (const x of [-dimensions.width / 2, dimensions.width / 2]) for (const y of [-dimensions.height / 2, dimensions.height / 2]) for (const z of [-0.4, 30]) {
            const corner = new THREE.Vector3(x, y, z).sub(target);
            distance = Math.max(distance, corner.dot(direction) + Math.abs(corner.dot(right)) / (horizontal * 0.97), corner.dot(direction) + Math.abs(corner.dot(up)) / (vertical * 0.97));
        }
        return distance;
    }
    function applyPose(): void {
        camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(pose));
        camera.lookAt(target);
        requestRender();
    }
    function reset(): void {
        const direction = (view === 'front' ? new THREE.Vector3(0, 0.002, 1)
            : view === 'side' ? new THREE.Vector3(0.9, 0.08, 0.62)
                : hasGlassTypography ? new THREE.Vector3(0.36, -0.26, 1) : new THREE.Vector3(0.076, -0.067, 1)).normalize();
        const distance = cameraDistance(direction);
        minDistance = Math.max(60, distance / 5);
        maxDistance = Math.max(distance, Math.min(4500, distance * 4));
        pose.setFromVector3(direction.multiplyScalar(distance));
        gesture = undefined;
        applyPose();
    }
    function resize(width: number, height: number, pixelRatio = 1): void {
        if (disposed) return;
        viewport = { width: Math.max(1, Number.isFinite(width) ? width : 1), height: Math.max(1, Number.isFinite(height) ? height : 1) };
        renderer.setPixelRatio(Math.min(2, Math.max(1, Number.isFinite(pixelRatio) ? pixelRatio : 1)));
        renderer.setSize(viewport.width, viewport.height, false);
        camera.aspect = viewport.width / viewport.height;
        camera.updateProjectionMatrix();
        reset();
    }
    function setBackdrop(theme: FrameDesign['theme']): void {
        const key = getFrameTheme(theme).isDark ? 'dark' : 'light';
        let texture = backdropTextures.get(key);
        if (!texture) {
            const backdrop = createMiniappCanvas();
            backdrop.width = backdrop.height = 512;
            const draw = backdrop.getContext('2d');
            if (!draw) throw new Error('FRAME_CANVAS_UNAVAILABLE');
            const gradient = draw.createRadialGradient(300, 195, 10, 256, 256, 390);
            if (key === 'dark') {
                gradient.addColorStop(0, '#3a3027'); gradient.addColorStop(0.55, '#282119'); gradient.addColorStop(1, '#15130f');
            } else { gradient.addColorStop(0, '#ede8df'); gradient.addColorStop(1, '#d9d2c6'); }
            draw.fillStyle = gradient;
            draw.fillRect(0, 0, 512, 512);
            texture = miniappCanvasTexture(backdrop, 512);
            backdropTextures.set(key, texture);
        }
        scene.background = texture;
        wall.material.opacity = key === 'dark' ? 0.55 : 0.25;
    }

    async function update(track: FrameTrack, design: FrameDesign, language: 'zh' | 'en' = 'zh', signal?: AbortSignal): Promise<boolean> {
        if (disposed || failed) return false;
        const version = ++generation;
        controller?.abort();
        const active = controller = new AbortController();
        const abort = () => active.abort(signal?.reason);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        const current = () => !disposed && !failed && version === generation && !active.signal.aborted;
        if (!current()) { signal?.removeEventListener('abort', abort); return false; }
        loading = true;
        options.onReady?.(false);
        // posterRatio describes flat exports; a physical frame always uses A4/A3.
        const frameDesign = { ...design, posterRatio: undefined };
        const layout = getFrameLayout(track, design.size, design.composition);
        let surface: FrameTerrainSurface | undefined;
        let surfaceAttached = false;
        let pending: THREE.Group | undefined;
        let terrainStatus: FrameTerrainStatus = design.showTerrain3d ? 'loading' : 'off';
        options.onTerrainStatus?.(terrainStatus);
        options.onMapStatus?.(design.showMap && !design.photoDataUrl ? 'loading' : 'off');
        options.onContourStatus?.(design.showContours ? 'loading' : 'off');
        options.onTerrainOverlayStatus?.(design.showTerrainOverlay && design.terrainShading !== 0 ? 'loading' : 'off');
        const guard = <Args extends unknown[]>(callback: ((...args: Args) => void) | undefined) => (...args: Args) => { if (current()) callback?.(...args); };
        try {
            await loadMiniappDisplayFont(active.signal);
            let terrainAttribution: string | undefined;
            if (design.showTerrain3d) {
                try {
                    const grid = await loadFrameTerrainGrid(getFrameMapLayout(layout), { signal: active.signal });
                    if (!current()) return false;
                    surface = createFrameTerrainSurface(grid, layout, design.terrain3dStrength ?? 3, { maxRiseMm: getFrameTerrainMaxRiseMm(design.relief) });
                    terrainAttribution = grid.attribution ?? FRAME_CONTOUR_ATTRIBUTION;
                    terrainStatus = surface.flat ? 'empty' : 'ready';
                } catch (error) {
                    if (!current()) return false;
                    terrainStatus = 'unavailable';
                    options.onTerrainFailure?.(classifyFrameTerrainFailure(error));
                    options.onTerrainStatus?.(terrainStatus);
                }
            }
            let attribution = '';
            const pixelRatio = Math.min(7, Math.min(1800, renderer.capabilities.maxTextureSize) / Math.max(layout.width, layout.height));
            const poster = await renderFramePoster(track, frameDesign, {
                includeRoute: false, includeTypography: !surface, pixelRatio, language, signal: active.signal,
                terrainAttribution, onAttribution: value => { attribution = value; },
                onMapStatus: guard(options.onMapStatus), onSatelliteDetails: guard(options.onSatelliteDetails),
                onContourStatus: guard(options.onContourStatus), onTerrainOverlayStatus: guard(options.onTerrainOverlayStatus),
                onContourFailure: guard(options.onContourFailure), onTerrainOverlayFailure: guard(options.onTerrainOverlayFailure),
            });
            if (!current()) return false;
            const typography = surface ? await renderFrameTypography(track, frameDesign, { pixelRatio, language, signal: active.signal, attribution }) : null;
            if (!current()) return false;
            const group = pending = new THREE.Group();
            const openingWidth = layout.width - 12, openingHeight = layout.height - 12;
            const outerWidth = openingWidth + 42, outerHeight = openingHeight + 42;
            const frameMaterial = new THREE.MeshStandardMaterial({
                color: design.finish === 'white' ? '#eeece5' : design.finish === 'oak' ? '#cba371' : '#18191b',
                roughness: design.finish === 'oak' ? 0.72 : 0.62, metalness: 0,
                map: design.finish === 'oak' ? oakTexture() : null,
            });
            const body = new THREE.Mesh(frameRing(outerWidth, outerHeight, layout.width + 1, layout.height + 1, 24), frameMaterial);
            group.add(body);
            const lip = new THREE.Mesh(frameRing(outerWidth, outerHeight, openingWidth, openingHeight, 5.6), frameMaterial);
            lip.position.z = 24;
            group.add(lip);
            const spacer = new THREE.Mesh(frameRing(layout.width + 0.6, layout.height + 0.6, layout.width - 10, layout.height - 10, 19.7), new THREE.MeshStandardMaterial({ color: '#f2f1ee', roughness: 0.8 }));
            spacer.position.z = FRAME_PAPER_Z_MM;
            group.add(spacer);
            const backing = new THREE.Mesh(new THREE.BoxGeometry(layout.width + 1, layout.height + 1, 2), new THREE.MeshStandardMaterial({ color: '#2a2826', roughness: 0.9 }));
            backing.position.z = 1;
            group.add(backing);
            for (const object of [body, lip, spacer, backing]) { object.castShadow = true; object.receiveShadow = true; }
            const palette = getFramePalette(design.theme);
            const texture = miniappCanvasTexture(poster, renderer.capabilities.maxTextureSize);
            texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
            const paper = new THREE.Mesh(surface?.geometry ?? new THREE.PlaneGeometry(layout.width, layout.height), new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9 }));
            paper.position.z = FRAME_PAPER_Z_MM;
            paper.receiveShadow = true;
            paper.castShadow = !!surface;
            group.add(paper);
            if (surface) {
                const base = new THREE.Mesh(surface.baseGeometry, new THREE.MeshStandardMaterial({ color: palette.paper, roughness: 0.9 }));
                base.position.z = FRAME_PAPER_Z_MM;
                base.castShadow = base.receiveShadow = true;
                group.add(base);
                surfaceAttached = true;
            }
            const routes = createReliefGeometries(track, layout, { routeWidth: design.routeWidth, relief: design.relief, surfaceHeightAt: surface?.heightAt, surfaceTriangulation: surface?.triangulation });
            const routeMaterial = new THREE.MeshStandardMaterial({ color: palette.route, roughness: 0.5, metalness: 0.02 });
            for (const geometry of routes) {
                const route = new THREE.Mesh(geometry, routeMaterial);
                route.position.z = FRAME_ROUTE_Z_MM;
                route.castShadow = route.receiveShadow = true;
                group.add(route);
            }
            if (!routes.length) routeMaterial.dispose();
            const glass = new THREE.Mesh(new THREE.BoxGeometry(layout.width + 1, layout.height + 1, FRAME_GLASS_THICKNESS_MM), new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.06, roughness: 0.04, metalness: 0, envMapIntensity: 0.6, depthWrite: false }));
            glass.position.z = FRAME_GLASS_CENTER_Z_MM;
            glass.renderOrder = 2;
            group.add(glass);
            if (typography) {
                const typeTexture = miniappCanvasTexture(typography, renderer.capabilities.maxTextureSize);
                typeTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
                const lettering = new THREE.Mesh(new THREE.PlaneGeometry(layout.width, layout.height), new THREE.MeshBasicMaterial({ map: typeTexture, transparent: true, alphaTest: 0.015, depthWrite: false, toneMapped: false, shadowSide: THREE.DoubleSide }));
                lettering.position.z = FRAME_GLASS_CENTER_Z_MM + FRAME_GLASS_THICKNESS_MM / 2 + 0.08;
                lettering.renderOrder = 3;
                lettering.castShadow = !(design.showMap || design.photoDataUrl || design.showContours || design.showTerrainOverlay && (design.terrainShading ?? 3) > 0);
                group.add(lettering);
            }
            setBackdrop(design.theme);
            const sizeChanged = dimensions.width !== outerWidth || dimensions.height !== outerHeight;
            const typographyChanged = hasGlassTypography !== !!surface;
            hasGlassTypography = !!surface;
            dimensions.width = outerWidth; dimensions.height = outerHeight;
            const extent = Math.max(outerWidth, outerHeight);
            light.position.set(-extent * 0.9, extent * 1.3, extent * 1.6);
            Object.assign(light.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 10, far: extent * 6 });
            light.shadow.camera.updateProjectionMatrix();
            if (product) { scene.remove(product); disposeObject(product); }
            product = group;
            scene.add(group);
            pending = undefined;
            surface = undefined;
            if (sizeChanged || version === 1 || typographyChanged) reset();
            renderNow();
            if (!current()) return false;
            loading = false;
            options.onTerrainStatus?.(terrainStatus);
            options.onReady?.(true);
            return true;
        } catch {
            if (current()) { loading = false; options.onReady?.(false); options.onError?.('preview-unavailable'); }
            return false;
        } finally {
            signal?.removeEventListener('abort', abort);
            if (pending) disposeObject(pending);
            if (surface && !surfaceAttached) { surface.geometry.dispose(); surface.baseGeometry.dispose(); }
            if (version === generation && active.signal.aborted) loading = false;
        }
    }
    const pointsOf = (event: MiniappFrameTouchEvent) => event.touches.map(point => ({ x: point.x ?? point.clientX ?? 0, y: point.y ?? point.clientY ?? 0 }));
    const separation = (points: { x: number; y: number }[]) => points.length >= 2 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0;
    function touchStart(event: MiniappFrameTouchEvent): void {
        if (disposed || failed || loading) return;
        const points = pointsOf(event);
        gesture = { points, distance: separation(points), theta: pose.theta, phi: pose.phi, radius: pose.radius };
        touchTap = points.length === 1 ? { ...points[0], time: Date.now(), moved: false } : undefined;
        if (points.length > 1) lastTap = undefined;
    }
    function touchMove(event: MiniappFrameTouchEvent): void {
        if (!gesture || disposed || failed || loading) return;
        const points = pointsOf(event);
        if (points.length !== gesture.points.length) { touchStart(event); return; }
        if (touchTap && points[0] && Math.hypot(points[0].x - touchTap.x, points[0].y - touchTap.y) > 10) touchTap.moved = true;
        if (points.length >= 2) {
            const distance = separation(points);
            if (distance > 1 && gesture.distance > 1) pose.radius = THREE.MathUtils.clamp(gesture.radius * gesture.distance / distance, minDistance, maxDistance);
        } else if (points[0]) {
            pose.theta = THREE.MathUtils.clamp(gesture.theta - (points[0].x - gesture.points[0].x) / viewport.height * Math.PI * 2, -1.15, 1.15);
            pose.phi = THREE.MathUtils.clamp(gesture.phi - (points[0].y - gesture.points[0].y) / viewport.height * Math.PI * 2, 0.65, 2.2);
        }
        applyPose();
    }
    function touchEnd(event: MiniappFrameTouchEvent): void {
        if (event.touches.length) { touchStart(event); return; }
        const now = Date.now();
        if (touchTap && !touchTap.moved && now - touchTap.time <= 280) {
            if (lastTap && now - lastTap.time <= 350 && Math.hypot(touchTap.x - lastTap.x, touchTap.y - lastTap.y) <= 24) { reset(); lastTap = undefined; }
            else lastTap = { x: touchTap.x, y: touchTap.y, time: now };
        } else lastTap = undefined;
        gesture = undefined;
        touchTap = undefined;
    }
    function dispose(): void {
        if (disposed) return;
        disposed = true;
        generation++;
        controller?.abort();
        if (frameRequest !== undefined) {
            if (canvas.cancelAnimationFrame) canvas.cancelAnimationFrame(frameRequest as number);
            else clearTimeout(frameRequest);
        }
        frameRequest = undefined;
        disposeObject(scene);
        light.shadow.map?.dispose();
        light.shadow.mapPass?.dispose();
        environmentTarget?.dispose();
        backdropTextures.forEach(texture => texture.dispose());
        backdropTextures.clear();
        renderer.dispose();
        // The page owns the native canvas node and can reuse it for Retry.
        // Losing its context here would invalidate the next renderer as well.
        options.onReady?.(false);
    }
    resize(viewport.width, viewport.height, options.pixelRatio ?? 1);
    return { update, resize, setView(next: FrameView) { view = next; reset(); }, reset, touchStart, touchMove, touchEnd, dispose };
}

export type MiniappFrameScene = ReturnType<typeof createMiniappFrameScene>;
