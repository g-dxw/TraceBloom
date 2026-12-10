<script lang="ts">
    import { onMount, untrack } from 'svelte';
    import type * as Three from 'three';
    import type { OrbitControls as OrbitControlsType } from 'three/examples/jsm/controls/OrbitControls.js';
    import type { FrameContourStatus, FrameDesign, FrameSatelliteDetails, FrameTerrainFailure, FrameTerrainStatus, FrameTrack, FrameView } from '$lib/route-frame/types';
    import { classifyFrameTerrainFailure } from '$lib/route-frame/terrain-diagnostics';
    import { getFrameMapLayout, getFramePalette, renderFramePoster, renderFrameTypography } from '$lib/route-frame/poster';
    import { FRAME_CONTOUR_ATTRIBUTION, loadFrameTerrainGrid } from '$lib/route-frame/contours';
    import { getFrameTheme } from '$lib/route-frame/themes';
    import { getFrameLayout } from '$lib/route-frame/track';
    import { FRAME_PAPER_Z_MM, FRAME_ROUTE_Z_MM, FRAME_GLASS_CENTER_Z_MM, FRAME_GLASS_THICKNESS_MM, getFrameTerrainMaxRiseMm } from '$lib/route-frame/frame-depth';

    const glassTypographyZ = FRAME_GLASS_CENTER_Z_MM + FRAME_GLASS_THICKNESS_MM / 2 + 0.08;

    interface Props {
        track: FrameTrack;
        design: FrameDesign;
        view?: FrameView;
        onready?: (ready: boolean) => void;
        onerror?: (message: string) => void;
        onmapstatus?: (status: 'loading' | 'ready' | 'unavailable' | 'off') => void;
        onsatellitedetails?: (details: FrameSatelliteDetails) => void;
        oncontourstatus?: (status: FrameContourStatus, intervalM?: number) => void;
        onterrainstatus?: (status: FrameTerrainStatus) => void;
        onterrainoverlaystatus?: (status: FrameTerrainStatus) => void;
        oncontourfailure?: (failure: FrameTerrainFailure) => void;
        onterrainfailure?: (failure: FrameTerrainFailure) => void;
        onterrainoverlayfailure?: (failure: FrameTerrainFailure) => void;
        language?: 'zh' | 'en';
    }

    let { track, design, view = 'perspective', onready, onerror, onmapstatus, onsatellitedetails, oncontourstatus, onterrainstatus, onterrainoverlaystatus, oncontourfailure, onterrainfailure, onterrainoverlayfailure, language = 'zh' }: Props = $props();
    let container: HTMLDivElement;
    let initialized = $state(false);
    let loading = $state(true);
    let failed = $state(false);
    let THREE: typeof import('three');
    let createReliefGeometries: typeof import('$lib/route-frame/geometry').createReliefGeometries;
    let createTerrainSurface: typeof import('$lib/route-frame/terrain-surface').createFrameTerrainSurface;
    let renderer: Three.WebGLRenderer | null = null;
    let camera: Three.PerspectiveCamera | null = null;
    let scene: Three.Scene | null = null;
    let controls: OrbitControlsType | null = null;
    let product: Three.Group | null = null;
    let directionalLight: Three.DirectionalLight | null = null;
    let wallShadow: Three.Mesh | null = null;
    let environmentTarget: Three.WebGLRenderTarget | null = null;
    const backdrops = new Map<string, Three.Texture>();
    let generation = 0;
    let abortController: AbortController | null = null;
    let frameRequest = 0;
    let inViewport = true;
    let destroyed = false;
    let exporting = false;
    let dimensions = { width: 240, height: 327 };
    let lastCanvas: HTMLCanvasElement | null = null;
    let currentDesign: FrameDesign | null = null;
    let currentMapStatus: 'loading' | 'ready' | 'unavailable' | 'off' = 'off';
    let currentContourStatus: FrameContourStatus = 'off';
    let currentTerrainOverlayStatus = $state<FrameTerrainStatus>('off');
    let currentTerrainStatus = $state<FrameTerrainStatus>('off');
    let terrainMaxHeight = $state(0);
    let terrainMaxRise = $state(0);
    let terrainRangeM = $state(0);
    let terrainVertices = $state(0);
    let typographyLayer = $state<'paper' | 'glass'>('paper');
    let typographyReady = $state(false);
    let cameraDistance = $state(0);
    const isDark = $derived(getFrameTheme(design.theme).isDark);

    const isChinese = () => language === 'zh';

    $effect(() => {
        if (!initialized) return;
        const nextTrack = track;
        const nextDesign = {
            title: design.title, subtitle: design.subtitle, theme: design.theme,
            composition: design.composition,
            finish: design.finish, size: design.size, relief: design.relief,
            routeWidth: design.routeWidth, showStats: design.showStats,
            showDifficulty: design.showDifficulty,
            difficultyLevel: design.difficultyLevel,
            difficultyPosition: design.difficultyPosition ? { ...design.difficultyPosition } : null,
            visibleStats: design.visibleStats ? [...design.visibleStats] : undefined,
            showMap: design.showMap, photoDataUrl: design.photoDataUrl,
            photoOffsetX: design.photoOffsetX, photoOffsetY: design.photoOffsetY,
            photoSaturation: design.photoSaturation, photoOpacity: design.photoOpacity,
            maskOpacity: design.maskOpacity,
            mapStyle: design.mapStyle, mapOpacity: design.mapOpacity, satelliteOpacity: design.satelliteOpacity,
            mapContrast: design.mapContrast,
            showContours: design.showContours, contourDensity: design.contourDensity,
            showTerrainOverlay: design.showTerrainOverlay,
            terrainStyle: design.terrainStyle,
            terrainShading: design.terrainShading,
            showTerrain3d: design.showTerrain3d, terrain3dStrength: design.terrain3dStrength,
        };
        const nextLanguage = language;
        untrack(() => { void rebuild(nextTrack, nextDesign, nextLanguage); });
    });

    $effect(() => {
        if (!initialized) return;
        const nextView = view;
        untrack(() => applyView(nextView));
    });

    onMount(() => {
        let resizeObserver: ResizeObserver | null = null;
        let intersectionObserver: IntersectionObserver | null = null;
        const touchPointers = new Set<number>();
        let touchTap: { pointerId: number; x: number; y: number; time: number } | undefined;
        let lastTouchTap: { x: number; y: number; time: number } | undefined;

        const touchStart = (event: PointerEvent) => {
            if (event.pointerType !== 'touch' || !controls?.enabled || loading || exporting) return;
            if (touchPointers.size === 0) {
                touchTap = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
            } else {
                touchTap = lastTouchTap = undefined;
            }
            touchPointers.add(event.pointerId);
        };
        const touchMove = (event: PointerEvent) => {
            if (touchTap?.pointerId === event.pointerId && Math.hypot(event.clientX - touchTap.x, event.clientY - touchTap.y) > 10) {
                touchTap = lastTouchTap = undefined;
            }
        };
        const touchEnd = (event: PointerEvent) => {
            if (touchTap?.pointerId === event.pointerId) {
                const tap = touchTap;
                touchTap = undefined;
                const time = performance.now();
                if (event.type === 'pointerup' && touchPointers.size === 1 && time - tap.time <= 280
                    && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 10) {
                    if (lastTouchTap && time - lastTouchTap.time <= 350
                        && Math.hypot(event.clientX - lastTouchTap.x, event.clientY - lastTouchTap.y) <= 24) {
                        resetView();
                        lastTouchTap = undefined;
                    } else {
                        lastTouchTap = { x: event.clientX, y: event.clientY, time };
                    }
                } else {
                    lastTouchTap = undefined;
                }
            }
            touchPointers.delete(event.pointerId);
        };

        const visibilityChanged = () => {
            if (document.hidden) stopRendering();
            else requestRender();
        };
        const contextLost = (event: Event) => {
            event.preventDefault();
            generation++;
            abortController?.abort();
            stopRendering();
            failed = true;
            loading = false;
            onready?.(false);
            onerror?.('webgl-unavailable');
        };

        const initialize = async () => {
            try {
                const [three, orbit, geometry, environment, surface] = await Promise.all([
                    import('three'),
                    import('three/examples/jsm/controls/OrbitControls.js'),
                    import('$lib/route-frame/geometry'),
                    import('three/examples/jsm/environments/RoomEnvironment.js'),
                    import('$lib/route-frame/terrain-surface'),
                ]);
                if (destroyed) return;
                THREE = three;
                createReliefGeometries = geometry.createReliefGeometries;
                createTerrainSurface = surface.createFrameTerrainSurface;
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('webgl2', {
                    antialias: true, alpha: true, preserveDrawingBuffer: true,
                });
                // Three logs a constructor error for unsupported devices. Check once and reuse
                // the successful context so the expected 2D fallback stays quiet and graceful.
                if (!context) throw new Error('webgl-unavailable');
                renderer = new THREE.WebGLRenderer({
                    canvas, context, antialias: true, alpha: true, preserveDrawingBuffer: true,
                });
                renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
                renderer.outputColorSpace = THREE.SRGBColorSpace;
                renderer.toneMapping = THREE.NeutralToneMapping;
                renderer.toneMappingExposure = 1;
                renderer.shadowMap.enabled = true;
                renderer.shadowMap.type = THREE.PCFSoftShadowMap;
                renderer.domElement.dataset.testid = 'frame-webgl-canvas';
                renderer.domElement.setAttribute('role', 'img');
                renderer.domElement.setAttribute('tabindex', '0');
                renderer.domElement.style.width = '100%';
                renderer.domElement.style.height = '100%';
                renderer.domElement.addEventListener('webglcontextlost', contextLost);
                renderer.domElement.addEventListener('keydown', handleKeyboard);
                renderer.domElement.addEventListener('dblclick', resetView);
                renderer.domElement.addEventListener('pointerdown', touchStart);
                renderer.domElement.addEventListener('lostpointercapture', touchEnd);
                document.addEventListener('pointermove', touchMove);
                document.addEventListener('pointerup', touchEnd);
                document.addEventListener('pointercancel', touchEnd);
                container.prepend(renderer.domElement);

                scene = new THREE.Scene();
                const room = new environment.RoomEnvironment();
                const environmentGenerator = new THREE.PMREMGenerator(renderer);
                try {
                    environmentTarget = environmentGenerator.fromScene(room, 0.04);
                    scene.environment = environmentTarget.texture;
                    scene.environmentIntensity = 0.55;
                } finally {
                    room.dispose();
                    environmentGenerator.dispose();
                }
                setBackdrop(design.theme);
                camera = new THREE.PerspectiveCamera(28, 1, 1, 6000);
                controls = new orbit.OrbitControls(camera, renderer.domElement);
                controls.enableDamping = true;
                controls.dampingFactor = 0.09;
                controls.enablePan = false;
                controls.enableZoom = true;
                controls.zoomSpeed = 0.8;
                controls.minAzimuthAngle = -1.15;
                controls.maxAzimuthAngle = 1.15;
                controls.minPolarAngle = 0.65;
                controls.maxPolarAngle = 2.2;
                // The canvas owns rotate and two-finger zoom gestures.
                renderer.domElement.style.touchAction = 'none';
                controls.addEventListener('change', requestRender);

                scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b4aa, 0.9));
                directionalLight = new THREE.DirectionalLight(0xfff6ec, 2.3);
                directionalLight.position.set(-294.3, 425.1, 523.2);
                directionalLight.castShadow = true;
                directionalLight.shadow.mapSize.set(2048, 2048);
                directionalLight.shadow.radius = 6;
                directionalLight.shadow.bias = -0.0004;
                directionalLight.shadow.normalBias = 0.6;
                directionalLight.shadow.camera.near = 10;
                directionalLight.shadow.camera.far = 1800;
                Object.assign(directionalLight.shadow.camera, { left: -380, right: 380, top: 460, bottom: -460 });
                scene.add(directionalLight, directionalLight.target);
                wallShadow = new THREE.Mesh(
                    new THREE.PlaneGeometry(4000, 4000),
                    new THREE.ShadowMaterial({ color: '#000000', opacity: 0.32, depthWrite: false }),
                );
                wallShadow.position.z = -0.4;
                wallShadow.receiveShadow = true;
                scene.add(wallShadow);
                resizeObserver = new ResizeObserver(resize);
                resizeObserver.observe(container);
                intersectionObserver = new IntersectionObserver(([entry]) => {
                    inViewport = entry.isIntersecting;
                    if (inViewport) requestRender();
                    else stopRendering();
                });
                intersectionObserver.observe(container);
                document.addEventListener('visibilitychange', visibilityChanged);
                initialized = true;
                resize();
            } catch (error) {
                if (destroyed) return;
                console.warn('Route frame WebGL unavailable', error);
                failed = true;
                loading = false;
                onready?.(false);
                onerror?.('webgl-unavailable');
            }
        };
        void initialize();

        return () => {
            destroyed = true;
            generation++;
            abortController?.abort();
            resizeObserver?.disconnect();
            intersectionObserver?.disconnect();
            document.removeEventListener('visibilitychange', visibilityChanged);
            stopRendering();
            controls?.removeEventListener('change', requestRender);
            controls?.dispose();
            controls = null;
            if (scene) disposeObject(scene);
            directionalLight?.shadow.map?.dispose();
            environmentTarget?.dispose();
            environmentTarget = null;
            scene = null;
            product = null;
            wallShadow = null;
            for (const backdrop of backdrops.values()) backdrop.dispose();
            backdrops.clear();
            lastCanvas = null;
            renderer?.domElement.removeEventListener('webglcontextlost', contextLost);
            renderer?.domElement.removeEventListener('keydown', handleKeyboard);
            renderer?.domElement.removeEventListener('dblclick', resetView);
            renderer?.domElement.removeEventListener('pointerdown', touchStart);
            renderer?.domElement.removeEventListener('lostpointercapture', touchEnd);
            document.removeEventListener('pointermove', touchMove);
            document.removeEventListener('pointerup', touchEnd);
            document.removeEventListener('pointercancel', touchEnd);
            touchPointers.clear();
            touchTap = lastTouchTap = undefined;
            renderer?.dispose();
            renderer?.forceContextLoss();
            renderer?.domElement.remove();
            renderer = null;
            onready?.(false);
        };
    });

    function setBackdrop(theme: FrameDesign['theme']) {
        if (!scene || !THREE) return;
        const key = getFrameTheme(theme).isDark ? 'dark' : 'light';
        let texture = backdrops.get(key);
        if (!texture) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 512;
            const context = canvas.getContext('2d');
            if (!context) {
                scene.background = new THREE.Color(key === 'dark' ? '#241d17' : '#e9e3d9');
                return;
            }
            const gradient = context.createRadialGradient(300, 195, 10, 256, 256, 390);
            if (key === 'dark') {
                gradient.addColorStop(0, '#3a3027');
                gradient.addColorStop(0.55, '#282119');
                gradient.addColorStop(1, '#15130f');
            } else {
                gradient.addColorStop(0, '#ede8df');
                gradient.addColorStop(1, '#d9d2c6');
            }
            context.fillStyle = gradient;
            context.fillRect(0, 0, 512, 512);
            texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            backdrops.set(key, texture);
        }
        scene.background = texture;
        if (wallShadow) (wallShadow.material as Three.ShadowMaterial).opacity = key === 'dark' ? 0.55 : 0.25;
    }

    function disposeObject(root: Three.Object3D) {
        const geometries = new Set<Three.BufferGeometry>();
        const materials = new Set<Three.Material>();
        const textures = new Set<Three.Texture>();
        root.traverse((object) => {
            if (!(object instanceof THREE.Mesh)) return;
            geometries.add(object.geometry);
            const list = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of list) {
                materials.add(material);
                for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
            }
        });
        for (const texture of textures) texture.dispose();
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
    }

    function frameRing(width: number, height: number, openingWidth: number, openingHeight: number, depth: number) {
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
        return new THREE.ExtrudeGeometry(shape, {
            depth, bevelEnabled: true, bevelSize: 0.4, bevelThickness: 0.4, bevelSegments: 2, steps: 1,
        });
    }

    function oakTexture() {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 512;
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.fillStyle = '#b78b59';
        context.fillRect(0, 0, 128, 512);
        for (let line = 0; line < 95; line++) {
            const x = (line * 37.17) % 128;
            context.strokeStyle = `rgba(78,46,21,${0.035 + (line % 7) * 0.007})`;
            context.lineWidth = 0.3 + (line % 4) * 0.24;
            context.beginPath();
            context.moveTo(x, 0);
            context.bezierCurveTo(x - 3, 170, x + 4, 320, x + Math.sin(line) * 3, 512);
            context.stroke();
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(3, 3);
        return texture;
    }

    async function rebuild(nextTrack: FrameTrack, nextDesign: FrameDesign, nextLanguage: 'zh' | 'en') {
        if (!renderer || !scene || !camera || destroyed || failed) return;
        const currentGeneration = ++generation;
        abortController?.abort();
        const controller = new AbortController();
        abortController = controller;
        loading = true;
        onready?.(false);
        currentMapStatus = nextDesign.showMap ? 'loading' : 'off';
        onmapstatus?.(currentMapStatus);
        currentContourStatus = nextDesign.showContours ? 'loading' : 'off';
        oncontourstatus?.(currentContourStatus);
        currentTerrainOverlayStatus = nextDesign.showTerrainOverlay && nextDesign.terrainShading !== 0 ? 'loading' : 'off';
        onterrainoverlaystatus?.(currentTerrainOverlayStatus);
        currentTerrainStatus = nextDesign.showTerrain3d ? 'loading' : 'off';
        terrainMaxHeight = 0;
        terrainMaxRise = nextDesign.showTerrain3d ? getFrameTerrainMaxRiseMm(nextDesign.relief) : 0;
        terrainRangeM = 0;
        terrainVertices = 0;
        typographyReady = false;
        onterrainstatus?.(currentTerrainStatus);
        let surface: ReturnType<typeof createTerrainSurface> | null = null;
        let terrainOutcome: FrameTerrainStatus = nextDesign.showTerrain3d ? 'loading' : 'off';
        let pendingGroup: Three.Group | null = null;
        let terrainAttached = false;
        let terrainAttribution: string | undefined;
        try {
            const layout = getFrameLayout(nextTrack, nextDesign.size, nextDesign.composition);
            if (nextDesign.showTerrain3d) {
                try {
                    const grid = await loadFrameTerrainGrid(getFrameMapLayout(layout), { signal: controller.signal });
                    if (currentGeneration !== generation || destroyed || controller.signal.aborted) return;
                    surface = createTerrainSurface(grid, layout, nextDesign.terrain3dStrength ?? 3, { maxRiseMm: terrainMaxRise });
                    terrainAttribution = grid.attribution ?? FRAME_CONTOUR_ATTRIBUTION;
                    terrainOutcome = surface.flat ? 'empty' : 'ready';
                    terrainMaxHeight = surface.maxHeightMm;
                    terrainRangeM = surface.rangeM;
                    terrainVertices = surface.geometry.getAttribute('position').count;
                } catch (error) {
                    if (currentGeneration !== generation || destroyed || controller.signal.aborted) return;
                    // Missing DEM is recoverable independently from WebGL support.
                    currentTerrainStatus = 'unavailable';
                    terrainOutcome = 'unavailable';
                    onterrainfailure?.(classifyFrameTerrainFailure(error));
                    onterrainstatus?.(currentTerrainStatus);
                }
            }
            const glassTypography = !!surface;
            let attribution = '';
            const poster = await renderFramePoster(nextTrack, nextDesign, {
                includeRoute: false,
                includeTypography: !glassTypography,
                pixelRatio: 7,
                signal: controller.signal,
                language: nextLanguage,
                onContourFailure: (failure) => { if (currentGeneration === generation && !controller.signal.aborted) oncontourfailure?.(failure); },
                onTerrainOverlayFailure: (failure) => { if (currentGeneration === generation && !controller.signal.aborted) onterrainoverlayfailure?.(failure); },
                terrainAttribution: surface ? terrainAttribution : undefined,
                onAttribution: (value) => attribution = value,
                onMapStatus: (status) => {
                    if (currentGeneration === generation && !destroyed && !controller.signal.aborted) {
                        currentMapStatus = status;
                        onmapstatus?.(status);
                    }
                },
                onSatelliteDetails: (details) => {
                    if (currentGeneration === generation && !destroyed && !controller.signal.aborted) {
                        onsatellitedetails?.(details);
                    }
                },
                onContourStatus: (status, intervalM) => {
                    if (currentGeneration === generation && !destroyed && !controller.signal.aborted) {
                        currentContourStatus = status;
                        oncontourstatus?.(status, intervalM);
                    }
                },
                onTerrainOverlayStatus: (status) => {
                    if (currentGeneration === generation && !destroyed && !controller.signal.aborted) {
                        currentTerrainOverlayStatus = status;
                        onterrainoverlaystatus?.(status);
                    }
                },
            });
            if (currentGeneration !== generation || destroyed || controller.signal.aborted || !scene || !renderer) return;
            const typography = glassTypography ? await renderFrameTypography(nextTrack, nextDesign, {
                pixelRatio: 7, signal: controller.signal, language: nextLanguage, attribution,
            }) : null;
            if (currentGeneration !== generation || destroyed || controller.signal.aborted || !scene || !renderer) return;
            const palette = getFramePalette(nextDesign.theme);
            const group = pendingGroup = new THREE.Group();
            // Physical shadow-box profile, in millimetres. The 21 mm front face
            // covers 6 mm of the paper; its white spacer sits behind that lip.
            const face = 21;
            const lipOverlap = 6;
            const depth = 30;
            const openingWidth = layout.width - lipOverlap * 2;
            const openingHeight = layout.height - lipOverlap * 2;
            const outerWidth = openingWidth + face * 2;
            const outerHeight = openingHeight + face * 2;
            const frameMaterial = new THREE.MeshStandardMaterial({
                color: nextDesign.finish === 'white' ? '#eeece5' : nextDesign.finish === 'oak' ? '#cba371' : '#18191b',
                roughness: nextDesign.finish === 'oak' ? 0.72 : 0.62,
                metalness: 0,
                map: nextDesign.finish === 'oak' ? oakTexture() : null,
            });
            const spacerMaterial = new THREE.MeshStandardMaterial({ color: '#f2f1ee', roughness: 0.8 });
            const body = new THREE.Mesh(frameRing(outerWidth, outerHeight, layout.width + 1, layout.height + 1, depth - 6), frameMaterial);
            const lip = new THREE.Mesh(frameRing(outerWidth, outerHeight, openingWidth, openingHeight, 5.6), frameMaterial);
            lip.position.z = 24;
            const spacer = new THREE.Mesh(frameRing(layout.width + 0.6, layout.height + 0.6,
                layout.width - 10, layout.height - 10, 19.7), spacerMaterial);
            spacer.position.z = FRAME_PAPER_Z_MM;
            const backing = new THREE.Mesh(new THREE.BoxGeometry(layout.width + 1, layout.height + 1, 2),
                new THREE.MeshStandardMaterial({ color: '#2a2826', roughness: 0.9 }));
            backing.position.z = 1;
            group.add(body, lip, spacer, backing);
            const posterTexture = new THREE.CanvasTexture(poster);
            posterTexture.colorSpace = THREE.SRGBColorSpace;
            posterTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
            const posterMesh = new THREE.Mesh(surface?.geometry ?? new THREE.PlaneGeometry(layout.width, layout.height),
                new THREE.MeshStandardMaterial({ map: posterTexture, roughness: 0.9 }));
            posterMesh.position.z = FRAME_PAPER_Z_MM;
            posterMesh.receiveShadow = true;
            posterMesh.castShadow = !!surface;
            group.add(posterMesh);
            if (surface) {
                const terrainBase = new THREE.Mesh(surface.baseGeometry,
                    new THREE.MeshStandardMaterial({ color: palette.paper, roughness: 0.9 }));
                terrainBase.position.z = posterMesh.position.z;
                terrainBase.castShadow = true;
                terrainBase.receiveShadow = true;
                group.add(terrainBase);
                terrainAttached = true;
            }

            const routeMaterial = new THREE.MeshStandardMaterial({ color: palette.route, roughness: 0.5, metalness: 0.02 });
            const routeGeometries = createReliefGeometries(nextTrack, layout, {
                routeWidth: nextDesign.routeWidth,
                relief: nextDesign.relief,
                surfaceHeightAt: surface?.heightAt,
                surfaceTriangulation: surface?.triangulation,
            });
            for (const geometry of routeGeometries) {
                const routeMesh = new THREE.Mesh(geometry, routeMaterial);
                routeMesh.position.z = FRAME_ROUTE_Z_MM;
                routeMesh.castShadow = true;
                routeMesh.receiveShadow = true;
                group.add(routeMesh);
            }
            if (!routeGeometries.length) routeMaterial.dispose();

            const glass = new THREE.Mesh(new THREE.BoxGeometry(layout.width + 1, layout.height + 1, FRAME_GLASS_THICKNESS_MM),
                new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.06,
                    roughness: 0.04, metalness: 0, envMapIntensity: 0.6, depthWrite: false }));
            glass.position.z = FRAME_GLASS_CENTER_Z_MM;
            glass.renderOrder = 2;
            group.add(glass);
            if (typography) {
                const typeTexture = new THREE.CanvasTexture(typography);
                typeTexture.colorSpace = THREE.SRGBColorSpace;
                typeTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
                const lettering = new THREE.Mesh(new THREE.PlaneGeometry(layout.width, layout.height),
                    new THREE.MeshBasicMaterial({ map: typeTexture, transparent: true, alphaTest: 0.015,
                        depthWrite: false, toneMapped: false, shadowSide: THREE.DoubleSide }));
                lettering.position.z = glassTypographyZ;
                lettering.renderOrder = 3;
                // The text contrast fades share this transparent layer.
                // Alpha-tested shadow maps would turn them into solid bands.
                lettering.castShadow = !(nextDesign.showMap || nextDesign.photoDataUrl || nextDesign.showContours ||
                    (nextDesign.showTerrainOverlay && (nextDesign.terrainShading ?? 3) > 0));
                group.add(lettering);
            }
            for (const object of [body, lip, spacer, backing]) {
                object.castShadow = true;
                object.receiveShadow = true;
            }
            if (product) {
                scene.remove(product);
                disposeObject(product);
            }
            const sizeChanged = dimensions.width !== outerWidth || dimensions.height !== outerHeight;
            product = group;
            dimensions = { width: outerWidth, height: outerHeight };
            if (directionalLight) {
                const extent = Math.max(outerWidth, outerHeight);
                directionalLight.position.set(-extent * 0.9, extent * 1.3, extent * 1.6);
                Object.assign(directionalLight.shadow.camera, {
                    left: -extent, right: extent, top: extent, bottom: -extent,
                    near: 10, far: extent * 6,
                });
                directionalLight.shadow.camera.updateProjectionMatrix();
            }
            lastCanvas = poster;
            const terrainModeChanged = (typographyLayer === 'glass') !== glassTypography;
            currentDesign = nextDesign;
            typographyLayer = glassTypography ? 'glass' : 'paper';
            typographyReady = true;
            currentTerrainStatus = terrainOutcome;
            onterrainstatus?.(currentTerrainStatus);
            setBackdrop(nextDesign.theme);
            scene.add(group);
            pendingGroup = null;
            surface = null;
            renderer.domElement.setAttribute('aria-label', nextLanguage === 'zh'
                ? '可拖动旋转的三维路线相框。滚轮或双指缩放，加减键缩放，方向键旋转；双击、0、Home 或 Escape 键重置。'
                : 'Interactive 3D route frame. Drag or use arrow keys to rotate. Wheel, pinch or plus and minus zoom. Double-click or double-tap, 0, Home or Escape resets the view.');
            if (sizeChanged || currentGeneration === 1 || terrainModeChanged) applyView(view);
            renderNow();
            loading = false;
            onready?.(true);
        } catch (error) {
            if (currentGeneration !== generation || destroyed || controller.signal.aborted) return;
            console.warn('Route frame preview failed', error);
            loading = false;
            onready?.(false);
            onerror?.('preview-unavailable');
        } finally {
            if (pendingGroup) disposeObject(pendingGroup);
            if (surface && !terrainAttached) {
                surface.geometry.dispose();
                surface.baseGeometry.dispose();
            }
        }
    }

    function resize() {
        if (!renderer || !camera || destroyed || exporting) return;
        const width = Math.max(1, container.clientWidth);
        const height = Math.max(1, container.clientHeight);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        applyView(view);
    }

    function fitCameraDistance(activeCamera: Three.PerspectiveCamera, direction: Three.Vector3, target: Three.Vector3): number {
        const verticalTangent = Math.tan(THREE.MathUtils.degToRad(activeCamera.fov / 2));
        const horizontalTangent = verticalTangent * activeCamera.aspect;
        const right = new THREE.Vector3().crossVectors(activeCamera.up, direction).normalize();
        const up = new THREE.Vector3().crossVectors(direction, right);
        // Keep the reference crop in the default view, while fitting all eight
        // physical corners when perspective brings one side closer to the lens.
        let distance = Math.max(dimensions.height / 2 / verticalTangent,
            dimensions.width / 2 / horizontalTangent) * 1.07 + 8;
        for (const x of [-dimensions.width / 2, dimensions.width / 2]) {
            for (const y of [-dimensions.height / 2, dimensions.height / 2]) {
                for (const z of [-0.4, 30]) {
                    const corner = new THREE.Vector3(x, y, z).sub(target);
                    const depth = corner.dot(direction);
                    distance = Math.max(distance,
                        depth + Math.abs(corner.dot(right)) / (horizontalTangent * 0.97),
                        depth + Math.abs(corner.dot(up)) / (verticalTangent * 0.97));
                }
            }
        }
        return distance;
    }

    function setCameraPose(position: Three.Vector3, target: Three.Vector3) {
        if (!camera || !controls) return;
        const nextPosition = position.clone();
        const nextTarget = target.clone();
        const damping = controls.enableDamping;
        controls.enableDamping = false;
        try {
            // A preset must replace the old drag, including its unapplied inertia.
            // OrbitControls clears those deltas on an update without damping.
            controls.update();
            controls.target.copy(nextTarget);
            camera.position.copy(nextPosition);
            camera.lookAt(nextTarget);
            controls.update();
        } finally {
            controls.enableDamping = damping;
        }
    }

    function applyView(nextView: FrameView) {
        if (!camera || !controls || !THREE) return;
        const direction = nextView === 'front' ? new THREE.Vector3(0, 0.002, 1)
            : nextView === 'side' ? new THREE.Vector3(0.9, 0.08, 0.62)
                : typographyLayer === 'glass' ? new THREE.Vector3(0.36, -0.26, 1)
                    : new THREE.Vector3(0.076, -0.067, 1);
        direction.normalize();
        const target = new THREE.Vector3(0, 0, 7);
        const fitDistance = fitCameraDistance(camera, direction, target);
        controls.minDistance = Math.max(60, fitDistance / 5);
        controls.maxDistance = Math.max(fitDistance, Math.min(4500, fitDistance * 4));
        const position = target.clone().addScaledVector(direction, fitDistance);
        setCameraPose(position, target);
        requestRender();
    }

    export function resetView(): void { applyView(view); }

    function handleKeyboard(event: KeyboardEvent) {
        if (!camera || !controls) return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (['Home', '0', 'Escape'].includes(event.key)) {
            event.preventDefault();
            resetView();
            return;
        }
        if (['+', '=', '-', '_'].includes(event.key)) {
            event.preventDefault();
            const offset = camera.position.clone().sub(controls.target);
            const factor = event.key === '+' || event.key === '=' ? 0.8 : 1.25;
            offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
            setCameraPose(controls.target.clone().add(offset), controls.target);
            requestRender();
            return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const offset = camera.position.clone().sub(controls.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);
        if (event.key === 'ArrowLeft') spherical.theta -= 0.08;
        if (event.key === 'ArrowRight') spherical.theta += 0.08;
        if (event.key === 'ArrowUp') spherical.phi -= 0.08;
        if (event.key === 'ArrowDown') spherical.phi += 0.08;
        spherical.theta = THREE.MathUtils.clamp(spherical.theta, controls.minAzimuthAngle, controls.maxAzimuthAngle);
        spherical.phi = THREE.MathUtils.clamp(spherical.phi, controls.minPolarAngle, controls.maxPolarAngle);
        const position = controls.target.clone().add(new THREE.Vector3().setFromSpherical(spherical));
        setCameraPose(position, controls.target);
        requestRender();
    }

    function renderNow() {
        if (renderer && scene && camera && !destroyed) {
            cameraDistance = camera.position.distanceTo(controls?.target ?? scene.position);
            renderer.render(scene, camera);
        }
    }

    function requestRender() {
        if (frameRequest || destroyed || !inViewport || document.hidden || exporting) return;
        frameRequest = requestAnimationFrame(() => {
            frameRequest = 0;
            const changed = controls?.update();
            renderNow();
            if (changed) requestRender();
        });
    }

    function stopRendering() {
        if (frameRequest) cancelAnimationFrame(frameRequest);
        frameRequest = 0;
    }

    export async function exportImage(): Promise<void> {
        if (design.showMap && currentMapStatus !== 'ready') {
            throw new Error('FRAME_MAP_UNAVAILABLE');
        }
        if (design.showTerrain3d && currentTerrainStatus !== 'ready' && currentTerrainStatus !== 'empty') {
            throw new Error('FRAME_TERRAIN_UNAVAILABLE');
        }
        if (design.showContours && currentContourStatus !== 'ready' && currentContourStatus !== 'empty') {
            throw new Error('FRAME_CONTOURS_UNAVAILABLE');
        }
        if (design.showTerrainOverlay && design.terrainShading !== 0 && currentTerrainOverlayStatus !== 'ready' && currentTerrainOverlayStatus !== 'empty') {
            throw new Error('FRAME_TERRAIN_OVERLAY_UNAVAILABLE');
        }
        if (!renderer || !scene || !camera || !product || loading || failed || !lastCanvas || !currentDesign) {
            throw new Error('preview-not-ready');
        }
        if (exporting) return;
        exporting = true;
        stopRendering();
        const activeRenderer = renderer;
        const activeScene = scene;
        const activeCamera = camera;
        const originalSize = activeRenderer.getSize(new THREE.Vector2());
        const pixelRatio = activeRenderer.getPixelRatio();
        const originalAspect = activeCamera.aspect;
        const originalPosition = activeCamera.position.clone();
        const originalQuaternion = activeCamera.quaternion.clone();
        const originalTarget = controls?.target.clone() ?? new THREE.Vector3(0, 0, 7);
        const originalControlsEnabled = controls?.enabled;
        const maxSide = Math.min(2800, activeRenderer.capabilities.maxTextureSize);
        // A portrait product photograph is independent from the editor's wide viewport.
        // Keep the selected viewing direction while fitting the physical frame to this crop.
        const exportAspect = dimensions.width / dimensions.height * 1.0125;
        const exportHeight = maxSide;
        const exportWidth = Math.max(1, Math.round(exportHeight * exportAspect));
        try {
            // Freeze the visible pose, so an unfinished drag cannot resume after export.
            setCameraPose(originalPosition, originalTarget);
            if (controls) controls.enabled = false;
            const target = originalTarget;
            const direction = activeCamera.position.clone().sub(target).normalize();
            activeCamera.aspect = exportWidth / exportHeight;
            activeCamera.updateProjectionMatrix();
            activeCamera.position.copy(target).addScaledVector(direction, fitCameraDistance(activeCamera, direction, target));
            activeCamera.lookAt(target);
            activeRenderer.setPixelRatio(1);
            activeRenderer.setSize(exportWidth, exportHeight, false);
            activeRenderer.render(activeScene, activeCamera);
            const blob = await new Promise<Blob>((resolve, reject) => {
                activeRenderer.domElement.toBlob((value) => value ? resolve(value) : reject(new Error('image-export-failed')), 'image/png');
            });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `${currentDesign.title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'TraceBloom'}-frame-${currentDesign.size}.png`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
        } finally {
            if (!destroyed && renderer === activeRenderer) {
                activeCamera.aspect = originalAspect;
                activeCamera.position.copy(originalPosition);
                activeCamera.quaternion.copy(originalQuaternion);
                controls?.target.copy(originalTarget);
                activeCamera.updateProjectionMatrix();
                if (controls) controls.enabled = originalControlsEnabled ?? true;
                activeRenderer.setPixelRatio(pixelRatio);
                activeRenderer.setSize(originalSize.x, originalSize.y, false);
                activeRenderer.render(activeScene, activeCamera);
            }
            exporting = false;
            requestRender();
        }
    }
</script>

<div class="frame-preview" class:dark-preview={isDark} data-testid="frame-preview" data-camera-distance={cameraDistance.toFixed(3)} data-terrain3d={currentTerrainStatus} data-terrain3d-max-height={terrainMaxHeight} data-terrain3d-max-rise={terrainMaxRise} data-terrain3d-range-m={terrainRangeM} data-terrain-overlay-status={currentTerrainOverlayStatus} data-terrain3d-vertices={terrainVertices} data-typography-layer={typographyLayer} data-typography-z={typographyLayer === 'glass' ? glassTypographyZ : FRAME_PAPER_Z_MM} data-typography-ready={typographyReady ? 'true' : 'false'} bind:this={container} aria-busy={loading}>
    {#if failed}
        <div class="preview-fallback" role="status">
            <span>{isChinese() ? '当前设备暂不支持三维预览' : '3D preview is unavailable on this device'}</span>
            <small>{isChinese() ? '你仍可编辑并下载平面海报' : 'You can still edit and download the poster'}</small>
        </div>
    {/if}
</div>

<style>
    .frame-preview { position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; isolation: isolate; background: #e9e3d9; }
    .frame-preview.dark-preview { background: #241d17; }
    .frame-preview :global(canvas) { display: block; width: 100%; height: 100%; outline-offset: -4px; }
    .frame-preview :global(canvas:focus-visible) { outline: 2px solid var(--ui-ring); }
    .dark-preview .preview-fallback { color: #c0b4a4; }
    .dark-preview .preview-fallback small { color: #9f9485; }
    .preview-fallback { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 10px; padding: 25px; text-align: center; color: #68665f; }
    .preview-fallback small { color: #858277; }
</style>
