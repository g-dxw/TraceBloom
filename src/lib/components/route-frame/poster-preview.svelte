<script lang="ts">
    import { onMount } from 'svelte';
    import type { OverlayNormalizedRect } from '$lib/route-frame/overlay';

    export interface WaypointHandleItem {
        id: string;
        name: string;
        hasLabel: boolean;
        draggableAnchor: boolean;
        anchorNormX: number;
        anchorNormY: number;
        labelBounds: OverlayNormalizedRect;
    }

    interface Props {
        src: string;
        alt: string;
        updating?: boolean;
        language?: 'zh' | 'en';
        animationActive?: boolean;
        animationCanvas?: HTMLCanvasElement | null;
        hudDragActive?: boolean;
        routeDragActive?: boolean;
        difficultyDragActive?: boolean;
        hudBounds?: OverlayNormalizedRect;
        routeBounds?: OverlayNormalizedRect;
        difficultyBounds?: OverlayNormalizedRect;
        routeScale?: number;
        photoPanCapable?: boolean;
        photoPanMode?: boolean;
        photoPanRatioX?: number;
        photoPanRatioY?: number;
        photoOffsetX?: number;
        photoOffsetY?: number;
        waypointHandles?: WaypointHandleItem[];
        waypointPickMode?: boolean;
        snapWaypointAnchor?: (normX: number, normY: number) => { x: number; y: number };
        onHudMove?: (deltaX: number, deltaY: number) => void;
        onRouteMove?: (deltaX: number, deltaY: number) => void;
        onRouteScale?: (nextScale: number) => void;
        onDifficultyMove?: (deltaX: number, deltaY: number) => void;
        onPhotoPan?: (nextOffsetX: number, nextOffsetY: number) => void;
        onWaypointLabelMove?: (id: string, deltaX: number, deltaY: number) => void;
        onWaypointAnchorMove?: (id: string, normX: number, normY: number) => void;
        onWaypointPick?: (normX: number, normY: number) => void;
    }

    let {
        src, alt, updating = false, language = 'zh',
        animationActive = false, animationCanvas = $bindable<HTMLCanvasElement | null>(null),
        hudDragActive = false, routeDragActive = false, difficultyDragActive = false,
        hudBounds, routeBounds, difficultyBounds, routeScale = 0.72,
        photoPanCapable = false, photoPanMode = false,
        photoPanRatioX = 0, photoPanRatioY = 0,
        photoOffsetX = 0, photoOffsetY = 0,
        waypointHandles = [], waypointPickMode = false, snapWaypointAnchor,
        onHudMove, onRouteMove, onRouteScale, onDifficultyMove, onPhotoPan,
        onWaypointLabelMove, onWaypointAnchorMove, onWaypointPick,
    }: Props = $props();
    const componentId = $props.id();
    const instructionsId = `poster-instructions-${componentId}`;
    const MIN_ZOOM = 0.25;
    const MAX_ZOOM = 5;
    let viewport: HTMLDivElement;
    let stage: HTMLDivElement;
    let stageWidth = $state(0);
    let stageHeight = $state(0);
    let imageWidth = $state(1);
    let imageHeight = $state(1);
    let zoom = $state(1);
    let panX = $state(0);
    let panY = $state(0);
    let dragging = $state(false);
    type OverlayDragKind = 'hud' | 'route' | 'route-resize' | 'difficulty' | 'photo-pan' | 'waypoint-label' | 'waypoint-anchor';
    let overlayDrag = $state<{
        kind: OverlayDragKind;
        waypointId?: string;
        pointerId: number;
        startX: number;
        startY: number;
        dx: number;
        dy: number;
        startScale: number;
        previewScale: number;
        startPhotoOffsetX?: number;
        startPhotoOffsetY?: number;
        previewPhotoOffsetX?: number;
        previewPhotoOffsetY?: number;
        startAnchorX?: number;
        startAnchorY?: number;
        snappedX?: number;
        snappedY?: number;
    } | null>(null);
    const canPanPhotoX = $derived(photoPanCapable && photoPanRatioX > 0.005);
    const canPanPhotoY = $derived(photoPanCapable && photoPanRatioY > 0.005);
    const directPhotoPanActive = $derived(photoPanCapable && !waypointPickMode && zoom <= 1.001);
    const photoPanCursor = $derived(
        canPanPhotoX && canPanPhotoY ? 'grab' : canPanPhotoX ? 'ew-resize' : canPanPhotoY ? 'ns-resize' : 'grab',
    );
    let pickPreview = $state<{ x: number; y: number } | null>(null);
    let overlayLayer = $state<HTMLDivElement | null>(null);
    const pointers = new Map<number, { x: number; y: number }>();
    let touchTap: { pointerId: number; x: number; y: number; time: number } | undefined;
    let lastTouchTap: { x: number; y: number; time: number } | undefined;
    const fitSize = $derived.by(() => {
        const ratio = Math.min(stageWidth / imageWidth, stageHeight / imageHeight);
        return { width: imageWidth * ratio, height: imageHeight * ratio };
    });
    const instructions = $derived(language === 'zh'
        ? '滚轮或双指缩放，拖动平移。加减键缩放，方向键平移；双击、0、Home 或 Escape 键恢复适合画布的大小。'
        : 'Use the wheel or pinch to zoom and drag to pan. Plus and minus zoom; arrow keys pan. Double-click or double-tap, 0, Home or Escape fits the poster to the canvas.');

    function constrainPan(x: number, y: number, scale = zoom) {
        const limitX = Math.max(0, (fitSize.width * scale - stageWidth) / 2);
        const limitY = Math.max(0, (fitSize.height * scale - stageHeight) / 2);
        panX = Math.max(-limitX, Math.min(limitX, x));
        panY = Math.max(-limitY, Math.min(limitY, y));
    }

    function zoomAt(nextZoom: number, x = 0, y = 0) {
        const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
        const factor = next / zoom;
        constrainPan(x - (x - panX) * factor, y - (y - panY) * factor, next);
        zoom = next;
    }

    export function resetView(): void {
        zoom = 1;
        panX = panY = 0;
    }

    function measure() {
        stageWidth = stage.clientWidth;
        stageHeight = stage.clientHeight;
        constrainPan(panX, panY);
    }

    function imageLoaded(event: Event) {
        const image = event.currentTarget as HTMLImageElement;
        imageWidth = Math.max(1, image.naturalWidth);
        imageHeight = Math.max(1, image.naturalHeight);
        // Editing the poster replaces its image URL. Preserve the user's zoom
        // and only constrain the offset when the poster's aspect ratio changes.
        constrainPan(panX, panY);
    }

    function localPoint(clientX: number, clientY: number) {
        const rect = stage.getBoundingClientRect();
        return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
    }

    function wheel(event: WheelEvent) {
        if (!src || event.deltaY === 0) return;
        event.preventDefault();
        const point = localPoint(event.clientX, event.clientY);
        const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stageHeight : 1);
        zoomAt(zoom * Math.exp(-delta * 0.002), point.x, point.y);
    }

    function pointerDown(event: PointerEvent) {
        if (!src || (event.pointerType === 'mouse' && event.button !== 0)) return;
        event.preventDefault();
        viewport.focus({ preventScroll: true });
        viewport.setPointerCapture(event.pointerId);
        if (event.pointerType === 'touch' && pointers.size === 0) {
            touchTap = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
        } else {
            touchTap = lastTouchTap = undefined;
        }
        pointers.set(event.pointerId, localPoint(event.clientX, event.clientY));
        dragging = true;
    }

    function pairGeometry(points: { x: number; y: number }[]) {
        return {
            x: (points[0].x + points[1].x) / 2,
            y: (points[0].y + points[1].y) / 2,
            distance: Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y),
        };
    }

    function pointerMove(event: PointerEvent) {
        const previous = pointers.get(event.pointerId);
        if (!previous) return;
        if (touchTap?.pointerId === event.pointerId && Math.hypot(event.clientX - touchTap.x, event.clientY - touchTap.y) > 10) {
            touchTap = lastTouchTap = undefined;
        }
        const before = Array.from(pointers.values());
        const point = localPoint(event.clientX, event.clientY);
        pointers.set(event.pointerId, point);
        if (pointers.size === 1) {
            constrainPan(panX + point.x - previous.x, panY + point.y - previous.y);
        } else {
            const from = pairGeometry(before);
            const to = pairGeometry(Array.from(pointers.values()));
            const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * to.distance / Math.max(1, from.distance)));
            const factor = next / zoom;
            constrainPan(to.x - (from.x - panX) * factor, to.y - (from.y - panY) * factor, next);
            zoom = next;
        }
    }

    function pointerEnd(event: PointerEvent) {
        if (touchTap?.pointerId === event.pointerId) {
            const tap = touchTap;
            touchTap = undefined;
            const time = performance.now();
            if (event.type === 'pointerup' && pointers.size === 1 && time - tap.time <= 280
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
        pointers.delete(event.pointerId);
        if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
        dragging = pointers.size > 0;
    }

    function beginOverlayDrag(
        kind: OverlayDragKind,
        event: PointerEvent,
        waypoint?: WaypointHandleItem,
    ) {
        const enabled = kind === 'hud'
            ? hudDragActive
            : kind === 'difficulty'
                ? difficultyDragActive
                : kind === 'photo-pan'
                    ? (photoPanMode || directPhotoPanActive)
                    : kind === 'waypoint-label' || kind === 'waypoint-anchor'
                        ? Boolean(waypoint)
                        : routeDragActive;
        if (!enabled || !src) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (pointers.size > 0) return;
        event.stopPropagation();
        event.preventDefault();
        const target = event.currentTarget as HTMLElement;
        target.focus({ preventScroll: true });
        target.setPointerCapture(event.pointerId);
        overlayDrag = {
            kind,
            waypointId: waypoint?.id,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            dx: 0,
            dy: 0,
            startScale: routeScale,
            previewScale: routeScale,
            startPhotoOffsetX: photoOffsetX,
            startPhotoOffsetY: photoOffsetY,
            previewPhotoOffsetX: photoOffsetX,
            previewPhotoOffsetY: photoOffsetY,
            startAnchorX: waypoint?.anchorNormX,
            startAnchorY: waypoint?.anchorNormY,
            snappedX: waypoint?.anchorNormX,
            snappedY: waypoint?.anchorNormY,
        };
    }

    function moveOverlayDrag(event: PointerEvent) {
        if (!overlayDrag || overlayDrag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const renderedWidth = Math.max(1, fitSize.width * zoom);
        const renderedHeight = Math.max(1, fitSize.height * zoom);
        const dx = (event.clientX - overlayDrag.startX) / renderedWidth;
        const dy = (event.clientY - overlayDrag.startY) / renderedHeight;
        if (overlayDrag.kind === 'route-resize') {
            const delta = (dx + dy) * 0.85;
            const nextScale = Math.min(0.95, Math.max(0.18, overlayDrag.startScale + delta));
            overlayDrag = { ...overlayDrag, dx, dy, previewScale: nextScale };
        } else if (overlayDrag.kind === 'photo-pan') {
            const deltaOffsetX = photoPanRatioX > 0.005 ? (dx * 2) / photoPanRatioX : 0;
            const deltaOffsetY = photoPanRatioY > 0.005 ? (dy * 2) / photoPanRatioY : 0;
            const previewPhotoOffsetX = Math.min(1, Math.max(-1, (overlayDrag.startPhotoOffsetX ?? 0) + deltaOffsetX));
            const previewPhotoOffsetY = Math.min(1, Math.max(-1, (overlayDrag.startPhotoOffsetY ?? 0) + deltaOffsetY));
            overlayDrag = { ...overlayDrag, dx, dy, previewPhotoOffsetX, previewPhotoOffsetY };
        } else if (overlayDrag.kind === 'waypoint-anchor') {
            const rawX = Math.min(1, Math.max(0, (overlayDrag.startAnchorX ?? 0.5) + dx));
            const rawY = Math.min(1, Math.max(0, (overlayDrag.startAnchorY ?? 0.5) + dy));
            const snapped = snapWaypointAnchor ? snapWaypointAnchor(rawX, rawY) : { x: rawX, y: rawY };
            overlayDrag = { ...overlayDrag, dx, dy, snappedX: snapped.x, snappedY: snapped.y };
        } else {
            overlayDrag = { ...overlayDrag, dx, dy };
        }
    }

    function endOverlayDrag(event: PointerEvent) {
        if (!overlayDrag || overlayDrag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const finished = overlayDrag;
        overlayDrag = null;
        const target = event.currentTarget as HTMLElement;
        if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
        if (event.type === 'pointercancel') return;
        if (finished.kind === 'hud' && (Math.abs(finished.dx) > 0.001 || Math.abs(finished.dy) > 0.001)) {
            onHudMove?.(finished.dx, finished.dy);
        } else if (finished.kind === 'route' && (Math.abs(finished.dx) > 0.001 || Math.abs(finished.dy) > 0.001)) {
            onRouteMove?.(finished.dx, finished.dy);
        } else if (finished.kind === 'route-resize' && Math.abs(finished.previewScale - finished.startScale) > 0.004) {
            onRouteScale?.(Number(finished.previewScale.toFixed(3)));
        } else if (finished.kind === 'difficulty' && (Math.abs(finished.dx) > 0.001 || Math.abs(finished.dy) > 0.001)) {
            onDifficultyMove?.(finished.dx, finished.dy);
        } else if (finished.kind === 'photo-pan') {
            const nextX = Number((finished.previewPhotoOffsetX ?? photoOffsetX).toFixed(4));
            const nextY = Number((finished.previewPhotoOffsetY ?? photoOffsetY).toFixed(4));
            if (Math.abs(nextX - (finished.startPhotoOffsetX ?? 0)) > 0.002 || Math.abs(nextY - (finished.startPhotoOffsetY ?? 0)) > 0.002) {
                onPhotoPan?.(nextX, nextY);
            }
        } else if (finished.kind === 'waypoint-label' && finished.waypointId && (Math.abs(finished.dx) > 0.001 || Math.abs(finished.dy) > 0.001)) {
            onWaypointLabelMove?.(finished.waypointId, finished.dx, finished.dy);
        } else if (finished.kind === 'waypoint-anchor' && finished.waypointId && finished.snappedX !== undefined && finished.snappedY !== undefined) {
            if (Math.abs(finished.snappedX - (finished.startAnchorX ?? 0)) > 0.001 || Math.abs(finished.snappedY - (finished.startAnchorY ?? 0)) > 0.001) {
                onWaypointAnchorMove?.(finished.waypointId, finished.snappedX, finished.snappedY);
            }
        }
    }

    function posterNormalizedFromClient(clientX: number, clientY: number): { x: number; y: number } | null {
        if (!overlayLayer) return null;
        const rect = overlayLayer.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return {
            x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
            y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
        };
    }

    function handlePickMove(event: PointerEvent) {
        if (!waypointPickMode) return;
        const norm = posterNormalizedFromClient(event.clientX, event.clientY);
        if (!norm) return;
        pickPreview = snapWaypointAnchor ? snapWaypointAnchor(norm.x, norm.y) : norm;
    }

    function handlePickDown(event: PointerEvent) {
        if (!waypointPickMode) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        const norm = posterNormalizedFromClient(event.clientX, event.clientY);
        if (!norm) return;
        pickPreview = null;
        onWaypointPick?.(norm.x, norm.y);
    }

    function handleWaypointKey(kind: 'waypoint-label' | 'waypoint-anchor', item: WaypointHandleItem, event: KeyboardEvent) {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const step = event.shiftKey ? 0.04 : 0.015;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
            const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
            if (kind === 'waypoint-label') {
                onWaypointLabelMove?.(item.id, dx, dy);
            } else {
                const rawX = Math.min(1, Math.max(0, item.anchorNormX + dx));
                const rawY = Math.min(1, Math.max(0, item.anchorNormY + dy));
                const snapped = snapWaypointAnchor ? snapWaypointAnchor(rawX, rawY) : { x: rawX, y: rawY };
                onWaypointAnchorMove?.(item.id, snapped.x, snapped.y);
            }
        }
    }

    function handleOverlayKey(kind: 'hud' | 'route' | 'difficulty' | 'photo-pan', event: KeyboardEvent) {
        const enabled = kind === 'hud'
            ? hudDragActive
            : kind === 'difficulty'
                ? difficultyDragActive
                : kind === 'photo-pan'
                    ? (photoPanMode || directPhotoPanActive)
                    : routeDragActive;
        if (!enabled || event.altKey || event.ctrlKey || event.metaKey) return;
        const step = event.shiftKey ? 0.05 : 0.02;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopPropagation();
            const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
            const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
            if (kind === 'hud') onHudMove?.(dx, dy);
            else if (kind === 'difficulty') onDifficultyMove?.(dx, dy);
            else if (kind === 'photo-pan') {
                const panStep = event.shiftKey ? 0.2 : 0.08;
                const nextX = canPanPhotoX ? Math.min(1, Math.max(-1, photoOffsetX + (event.key === 'ArrowLeft' ? -panStep : event.key === 'ArrowRight' ? panStep : 0))) : photoOffsetX;
                const nextY = canPanPhotoY ? Math.min(1, Math.max(-1, photoOffsetY + (event.key === 'ArrowUp' ? -panStep : event.key === 'ArrowDown' ? panStep : 0))) : photoOffsetY;
                onPhotoPan?.(Number(nextX.toFixed(4)), Number(nextY.toFixed(4)));
            } else onRouteMove?.(dx, dy);
        } else if (kind === 'route' && ['+', '=', '-', '_'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            const nextScale = Math.min(0.95, Math.max(0.18, routeScale + (event.key === '+' || event.key === '=' ? 0.04 : -0.04)));
            onRouteScale?.(Number(nextScale.toFixed(3)));
        }
    }

    function keyboard(event: KeyboardEvent) {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (['0', 'Home', 'Escape'].includes(event.key)) {
            event.preventDefault();
            resetView();
        } else if (['+', '=', '-', '_'].includes(event.key)) {
            event.preventDefault();
            zoomAt(zoom * (event.key === '+' || event.key === '=' ? 1.2 : 1 / 1.2));
        } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            const step = event.shiftKey ? 96 : 40;
            constrainPan(panX + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
                panY + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0));
        }
    }

    onMount(() => {
        const observer = new ResizeObserver(measure);
        observer.observe(stage);
        measure();
        viewport.addEventListener('wheel', wheel, { passive: false });
        return () => {
            observer.disconnect();
            viewport.removeEventListener('wheel', wheel);
            pointers.clear();
            touchTap = lastTouchTap = undefined;
        };
    });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (This canvas application provides keyboard pan and zoom with accessible instructions.) -->
<div
    class="poster-viewport"
    class:updating
    class:dragging
    bind:this={viewport}
    data-testid="poster-viewport"
    data-zoom={zoom.toFixed(4)}
    data-pan-x={panX.toFixed(2)}
    data-pan-y={panY.toFixed(2)}
    role="application"
    tabindex="0"
    aria-label={language === 'zh' ? '可缩放和平移的海报画布' : 'Zoomable and pannable poster canvas'}
    aria-describedby={instructionsId}
    aria-busy={updating}
    onpointerdown={pointerDown}
    onpointermove={pointerMove}
    onpointerup={pointerEnd}
    onpointercancel={pointerEnd}
    onlostpointercapture={pointerEnd}
    onkeydown={keyboard}
    ondblclick={resetView}
>
    <p class="sr-only" id={instructionsId}>{instructions}</p>
    <div class="poster-stage" bind:this={stage}>
        {#if src}
            <img
                data-testid="poster-preview"
                class:animation-hidden={animationActive}
                {src}
                {alt}
                draggable="false"
                onload={imageLoaded}
                style:width={`${fitSize.width}px`}
                style:height={`${fitSize.height}px`}
                style:transform={`translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px)) scale(${zoom})`}
            />
            {#if animationActive}
                <canvas
                    class="poster-animation-canvas"
                    data-testid="animation-canvas"
                    bind:this={animationCanvas}
                    style:width={`${fitSize.width}px`}
                    style:height={`${fitSize.height}px`}
                    style:transform={`translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px)) scale(${zoom})`}
                ></canvas>
            {/if}
            {#if !animationActive && ((hudDragActive && hudBounds) || (routeDragActive && routeBounds) || (difficultyDragActive && difficultyBounds) || waypointHandles.length > 0 || waypointPickMode || photoPanMode || directPhotoPanActive)}
                <div
                    class="overlay-handles"
                    class:pick-mode={waypointPickMode}
                    bind:this={overlayLayer}
                    data-testid="overlay-drag-layer"
                    style:width={`${fitSize.width}px`}
                    style:height={`${fitSize.height}px`}
                    style:transform={`translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px)) scale(${zoom})`}
                >
                    {#if !waypointPickMode && (photoPanMode || directPhotoPanActive)}
                        <div
                            class="photo-pan-surface"
                            class:explicit={photoPanMode}
                            class:active={overlayDrag?.kind === 'photo-pan'}
                            data-testid="photo-pan-surface"
                            role="button"
                            tabindex={photoPanMode ? 0 : -1}
                            style:cursor={overlayDrag?.kind === 'photo-pan' ? 'grabbing' : photoPanCursor}
                            aria-label={language === 'zh' ? '拖动调整背景照片位置，方向键微调' : 'Drag to pan background photo, arrow keys to nudge'}
                            onpointerdown={(event) => beginOverlayDrag('photo-pan', event)}
                            onpointermove={moveOverlayDrag}
                            onpointerup={endOverlayDrag}
                            onpointercancel={endOverlayDrag}
                            onlostpointercapture={endOverlayDrag}
                            onkeydown={(event) => handleOverlayKey('photo-pan', event)}
                        >
                            {#if overlayDrag?.kind === 'photo-pan' || photoPanMode}
                                <span class="photo-pan-badge" data-testid="photo-pan-badge">
                                    {#if overlayDrag?.kind === 'photo-pan'}
                                        {#if canPanPhotoX && !canPanPhotoY}
                                            {language === 'zh' ? `← 背景水平 ${Math.round((overlayDrag.previewPhotoOffsetX ?? 0) * 100)}% →` : `← Photo X ${Math.round((overlayDrag.previewPhotoOffsetX ?? 0) * 100)}% →`}
                                        {:else if canPanPhotoY && !canPanPhotoX}
                                            {language === 'zh' ? `↑ 背景垂直 ${Math.round((overlayDrag.previewPhotoOffsetY ?? 0) * 100)}% ↓` : `↑ Photo Y ${Math.round((overlayDrag.previewPhotoOffsetY ?? 0) * 100)}% ↓`}
                                        {:else}
                                            {language === 'zh' ? `背景位置 ${Math.round((overlayDrag.previewPhotoOffsetX ?? 0) * 100)}%, ${Math.round((overlayDrag.previewPhotoOffsetY ?? 0) * 100)}%` : `Photo ${Math.round((overlayDrag.previewPhotoOffsetX ?? 0) * 100)}%, ${Math.round((overlayDrag.previewPhotoOffsetY ?? 0) * 100)}%`}
                                        {/if}
                                    {:else}
                                        {canPanPhotoX && !canPanPhotoY
                                            ? (language === 'zh' ? '← 左右拖动调整背景图构图 →' : '← Drag left or right to frame photo →')
                                            : canPanPhotoY && !canPanPhotoX
                                                ? (language === 'zh' ? '↑ 上下拖动调整背景图构图 ↓' : '↑ Drag up or down to frame photo ↓')
                                                : (language === 'zh' ? '拖动调整背景图构图' : 'Drag to frame photo')}
                                    {/if}
                                </span>
                            {/if}
                        </div>
                    {/if}
                    {#if waypointPickMode}
                        <div
                            class="waypoint-pick-surface"
                            data-testid="waypoint-pick-surface"
                            role="button"
                            tabindex="0"
                            aria-label={language === 'zh' ? '点击画布将点位吸附添加到轨迹上' : 'Click the poster to snap and add a waypoint onto the route'}
                            onpointermove={handlePickMove}
                            onpointerleave={() => { pickPreview = null; }}
                            onpointerdown={handlePickDown}
                        >
                            {#if pickPreview}
                                <span
                                    class="waypoint-pick-dot"
                                    style:left={`${pickPreview.x * 100}%`}
                                    style:top={`${pickPreview.y * 100}%`}
                                ></span>
                            {/if}
                        </div>
                    {/if}
                    {#if routeDragActive && routeBounds && !photoPanMode}
                    <div
                        class="overlay-handle overlay-handle-route"
                        class:active={overlayDrag?.kind === 'route' || overlayDrag?.kind === 'route-resize'}
                        data-testid="overlay-drag-route"
                        role="button"
                        tabindex="0"
                        aria-label={language === 'zh' ? '拖动轨迹位置，按方向键微调，加减键缩放' : 'Drag to move route, arrow keys to nudge, plus or minus to resize'}
                        style:left={`${(routeBounds.x + (overlayDrag?.kind === 'route' ? overlayDrag.dx : 0)) * 100}%`}
                        style:top={`${(routeBounds.y + (overlayDrag?.kind === 'route' ? overlayDrag.dy : 0)) * 100}%`}
                        style:width={`${routeBounds.width * 100}%`}
                        style:height={`${routeBounds.height * 100}%`}
                        style:transform={overlayDrag?.kind === 'route-resize' ? `scale(${overlayDrag.previewScale / Math.max(0.01, overlayDrag.startScale)})` : undefined}
                        onpointerdown={(event) => beginOverlayDrag('route', event)}
                        onpointermove={moveOverlayDrag}
                        onpointerup={endOverlayDrag}
                        onpointercancel={endOverlayDrag}
                        onlostpointercapture={endOverlayDrag}
                        onkeydown={(event) => handleOverlayKey('route', event)}
                    >
                        <span class="overlay-handle-pill">{overlayDrag?.kind === 'route-resize' ? `${Math.round(overlayDrag.previewScale * 100)}%` : (language === 'zh' ? '拖动轨迹' : 'Drag route')}</span>
                        <span
                            class="overlay-resize-knob"
                            data-testid="overlay-resize-route"
                            role="presentation"
                            title={language === 'zh' ? '拖动缩放轨迹' : 'Drag to resize route'}
                            onpointerdown={(event) => beginOverlayDrag('route-resize', event)}
                            onpointermove={moveOverlayDrag}
                            onpointerup={endOverlayDrag}
                            onpointercancel={endOverlayDrag}
                            onlostpointercapture={endOverlayDrag}
                        ></span>
                    </div>
                    {/if}
                    {#if hudDragActive && hudBounds && !photoPanMode}
                    <div
                        class="overlay-handle overlay-handle-hud"
                        class:active={overlayDrag?.kind === 'hud'}
                        data-testid="overlay-drag-hud"
                        role="button"
                        tabindex="0"
                        aria-label={language === 'zh' ? '拖动数据位置，按方向键微调' : 'Drag to move stats block, arrow keys to nudge'}
                        style:left={`${(hudBounds.x + (overlayDrag?.kind === 'hud' ? overlayDrag.dx : 0)) * 100}%`}
                        style:top={`${(hudBounds.y + (overlayDrag?.kind === 'hud' ? overlayDrag.dy : 0)) * 100}%`}
                        style:width={`${hudBounds.width * 100}%`}
                        style:height={`${hudBounds.height * 100}%`}
                        onpointerdown={(event) => beginOverlayDrag('hud', event)}
                        onpointermove={moveOverlayDrag}
                        onpointerup={endOverlayDrag}
                        onpointercancel={endOverlayDrag}
                        onlostpointercapture={endOverlayDrag}
                        onkeydown={(event) => handleOverlayKey('hud', event)}
                    >
                        <span class="overlay-handle-pill">{language === 'zh' ? '拖动数据' : 'Drag stats'}</span>
                    </div>
                    {/if}
                    {#if difficultyDragActive && difficultyBounds && !waypointPickMode && !photoPanMode}
                    <div
                        class="overlay-handle overlay-handle-difficulty"
                        class:active={overlayDrag?.kind === 'difficulty'}
                        data-testid="overlay-drag-difficulty"
                        role="button"
                        tabindex="0"
                        aria-label={language === 'zh' ? '拖动路线难度位置，按方向键微调' : 'Drag to move route difficulty badge, arrow keys to nudge'}
                        style:left={`${(difficultyBounds.x + (overlayDrag?.kind === 'difficulty' ? overlayDrag.dx : 0)) * 100}%`}
                        style:top={`${(difficultyBounds.y + (overlayDrag?.kind === 'difficulty' ? overlayDrag.dy : 0)) * 100}%`}
                        style:width={`${difficultyBounds.width * 100}%`}
                        style:height={`${difficultyBounds.height * 100}%`}
                        onpointerdown={(event) => beginOverlayDrag('difficulty', event)}
                        onpointermove={moveOverlayDrag}
                        onpointerup={endOverlayDrag}
                        onpointercancel={endOverlayDrag}
                        onlostpointercapture={endOverlayDrag}
                        onkeydown={(event) => handleOverlayKey('difficulty', event)}
                    >
                        <span class="overlay-handle-pill">{language === 'zh' ? '拖动难度' : 'Drag difficulty'}</span>
                    </div>
                    {/if}
                    {#if !waypointPickMode && !photoPanMode && waypointHandles.length > 0}
                        {#if overlayDrag && (overlayDrag.kind === 'waypoint-label' || overlayDrag.kind === 'waypoint-anchor') && overlayDrag.waypointId}
                            {@const activeItem = waypointHandles.find((item) => item.id === overlayDrag?.waypointId)}
                            {#if activeItem}
                                {@const ax = overlayDrag.kind === 'waypoint-anchor' ? (overlayDrag.snappedX ?? activeItem.anchorNormX) : activeItem.anchorNormX}
                                {@const ay = overlayDrag.kind === 'waypoint-anchor' ? (overlayDrag.snappedY ?? activeItem.anchorNormY) : activeItem.anchorNormY}
                                {@const lx = activeItem.labelBounds.x + activeItem.labelBounds.width / 2 + (overlayDrag.kind === 'waypoint-label' ? overlayDrag.dx : 0)}
                                {@const ly = activeItem.labelBounds.y + activeItem.labelBounds.height / 2 + (overlayDrag.kind === 'waypoint-label' ? overlayDrag.dy : 0)}
                                <svg class="waypoint-drag-guide" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                                    <line x1={ax * 100} y1={ay * 100} x2={lx * 100} y2={ly * 100} />
                                </svg>
                            {/if}
                        {/if}
                        {#each waypointHandles as item (item.id)}
                            {@const draggingAnchor = overlayDrag?.kind === 'waypoint-anchor' && overlayDrag.waypointId === item.id}
                            {@const draggingLabel = overlayDrag?.kind === 'waypoint-label' && overlayDrag.waypointId === item.id}
                            {#if item.hasLabel}
                                <div
                                    class="overlay-handle waypoint-label-handle"
                                    class:active={draggingLabel}
                                    data-testid={`waypoint-drag-label-${item.id}`}
                                    role="button"
                                    tabindex="0"
                                    aria-label={language === 'zh' ? `拖动点位「${item.name}」标签位置` : `Drag label for waypoint ${item.name}`}
                                    style:left={`${(item.labelBounds.x + (draggingLabel ? overlayDrag!.dx : 0)) * 100}%`}
                                    style:top={`${(item.labelBounds.y + (draggingLabel ? overlayDrag!.dy : 0)) * 100}%`}
                                    style:width={`${item.labelBounds.width * 100}%`}
                                    style:height={`${item.labelBounds.height * 100}%`}
                                    onpointerdown={(event) => beginOverlayDrag('waypoint-label', event, item)}
                                    onpointermove={moveOverlayDrag}
                                    onpointerup={endOverlayDrag}
                                    onpointercancel={endOverlayDrag}
                                    onlostpointercapture={endOverlayDrag}
                                    onkeydown={(event) => handleWaypointKey('waypoint-label', item, event)}
                                >
                                    <span class="overlay-handle-pill">{language === 'zh' ? '拖动标签' : 'Move label'}</span>
                                </div>
                            {/if}
                            {#if item.draggableAnchor}
                                <div
                                    class="waypoint-anchor-handle"
                                    class:active={draggingAnchor}
                                    data-testid={`waypoint-drag-anchor-${item.id}`}
                                    role="button"
                                    tabindex="0"
                                    title={language === 'zh' ? `沿轨迹拖动点位「${item.name}」` : `Slide waypoint ${item.name} along the route`}
                                    aria-label={language === 'zh' ? `沿轨迹拖动点位「${item.name}」` : `Slide waypoint ${item.name} along the route`}
                                    style:left={`${(draggingAnchor ? (overlayDrag!.snappedX ?? item.anchorNormX) : item.anchorNormX) * 100}%`}
                                    style:top={`${(draggingAnchor ? (overlayDrag!.snappedY ?? item.anchorNormY) : item.anchorNormY) * 100}%`}
                                    onpointerdown={(event) => beginOverlayDrag('waypoint-anchor', event, item)}
                                    onpointermove={moveOverlayDrag}
                                    onpointerup={endOverlayDrag}
                                    onpointercancel={endOverlayDrag}
                                    onlostpointercapture={endOverlayDrag}
                                    onkeydown={(event) => handleWaypointKey('waypoint-anchor', item, event)}
                                >
                                    <span class="waypoint-anchor-ring"></span>
                                </div>
                            {/if}
                        {/each}
                    {/if}
                </div>
            {/if}
        {/if}
    </div>
</div>

<style>
    .poster-viewport { position: relative; display: flex; width: 100%; height: 100%; min-width: 0; min-height: 0; flex: 1; padding: 40px; overflow: hidden; touch-action: none; overscroll-behavior: contain; cursor: grab; outline-offset: -4px; user-select: none; -webkit-user-select: none; }
    .poster-viewport:focus-visible { outline: 2px solid var(--ui-ring); }
    .poster-viewport.dragging { cursor: grabbing; }
    .poster-stage { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; }
    .poster-stage img { position: absolute; top: 50%; left: 50%; display: block; max-width: none; max-height: none; transform-origin: center; box-shadow: 0 14px 44px #39271624; pointer-events: none; }
    .poster-stage img.animation-hidden { opacity: 0; }
    .poster-animation-canvas { position: absolute; top: 50%; left: 50%; display: block; max-width: none; max-height: none; transform-origin: center; box-shadow: 0 14px 44px #39271624; pointer-events: none; z-index: 2; }
    .overlay-handles { position: absolute; top: 50%; left: 50%; transform-origin: center; pointer-events: none; z-index: 2; }
    .overlay-handle { position: absolute; z-index: 2; pointer-events: auto; cursor: grab; border-radius: 10px; border: 1.5px dashed transparent; transition: border-color 140ms ease, background-color 140ms ease; touch-action: none; }
    .overlay-handle:hover, .overlay-handle:focus-visible { border-color: rgba(244, 91, 31, 0.85); background: rgba(244, 91, 31, 0.08); outline: none; }
    .overlay-handle.active { cursor: grabbing; border-color: #F45B1F; background: rgba(244, 91, 31, 0.14); box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7) inset; }
    .overlay-handle-pill { position: absolute; top: -11px; left: 8px; padding: 1px 7px; border-radius: 999px; background: rgba(24, 28, 34, 0.82); color: #fff; font-size: 10px; line-height: 1.5; white-space: nowrap; opacity: 0; pointer-events: none; transition: opacity 140ms ease; }
    .overlay-handle:hover .overlay-handle-pill, .overlay-handle:focus-visible .overlay-handle-pill, .overlay-handle.active .overlay-handle-pill { opacity: 1; }
    .overlay-resize-knob { position: absolute; right: -6px; bottom: -6px; width: 14px; height: 14px; border-radius: 50%; background: #F45B1F; border: 2px solid #FFFFFF; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); cursor: nwse-resize; opacity: 0; transition: opacity 140ms ease, transform 140ms ease; touch-action: none; }
    .overlay-handle:hover .overlay-resize-knob, .overlay-handle:focus-visible .overlay-resize-knob, .overlay-handle.active .overlay-resize-knob { opacity: 1; }
    .overlay-resize-knob:hover { transform: scale(1.15); }
    .overlay-handle-difficulty { z-index: 3; }
    .photo-pan-surface { position: absolute; inset: 0; pointer-events: auto; z-index: 1; touch-action: none; }
    .photo-pan-surface:focus-visible { outline: none; }
    .photo-pan-surface.explicit { z-index: 5; background: rgba(244, 91, 31, 0.05); box-shadow: inset 0 0 0 2px rgba(244, 91, 31, 0.65); }
    .photo-pan-surface.active { box-shadow: inset 0 0 0 2px #F45B1F; }
    .photo-pan-badge { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); padding: 4px 12px; border-radius: 999px; background: rgba(24, 28, 34, 0.84); color: #fff; font-size: 11px; line-height: 1.5; white-space: nowrap; pointer-events: none; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.24); }
    .waypoint-pick-surface { position: absolute; inset: 0; pointer-events: auto; cursor: crosshair; z-index: 4; background: rgba(244, 91, 31, 0.04); box-shadow: inset 0 0 0 2px rgba(244, 91, 31, 0.55); }
    .waypoint-pick-dot { position: absolute; width: 16px; height: 16px; border-radius: 50%; background: #F45B1F; border: 2.5px solid #FFFFFF; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35); transform: translate(-50%, -50%); pointer-events: none; }
    .waypoint-drag-guide { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 3; }
    .waypoint-drag-guide line { stroke: #F45B1F; stroke-width: 0.45; stroke-dasharray: 1.4 1.1; }
    .waypoint-label-handle { z-index: 3; border-radius: 999px; }
    .waypoint-anchor-handle { position: absolute; width: 22px; height: 22px; transform: translate(-50%, -50%); display: grid; place-items: center; pointer-events: auto; cursor: grab; z-index: 4; touch-action: none; border-radius: 50%; }
    .waypoint-anchor-handle:focus-visible { outline: none; }
    .waypoint-anchor-ring { width: 12px; height: 12px; border-radius: 50%; border: 2px solid transparent; transition: transform 140ms ease, border-color 140ms ease, background-color 140ms ease; }
    .waypoint-anchor-handle:hover .waypoint-anchor-ring, .waypoint-anchor-handle:focus-visible .waypoint-anchor-ring { border-color: #F45B1F; background: rgba(244, 91, 31, 0.22); transform: scale(1.25); }
    .waypoint-anchor-handle.active { cursor: grabbing; }
    .waypoint-anchor-handle.active .waypoint-anchor-ring { border-color: #FFFFFF; background: #F45B1F; box-shadow: 0 0 0 2px #F45B1F, 0 2px 8px rgba(0, 0, 0, 0.35); transform: scale(1.3); }
    @media (hover: none) {
        .overlay-handle { border-color: rgba(255, 255, 255, 0.45); }
        .overlay-resize-knob { opacity: 0.92; width: 18px; height: 18px; right: -8px; bottom: -8px; }
        .waypoint-anchor-ring { border-color: rgba(244, 91, 31, 0.7); background: rgba(244, 91, 31, 0.16); }
    }
    .updating .poster-stage img { opacity: 0.65; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
    @media (max-width: 800px) { .poster-viewport { padding: calc(80px + env(safe-area-inset-top)) 24px calc(108px + env(safe-area-inset-bottom)); } }
</style>
