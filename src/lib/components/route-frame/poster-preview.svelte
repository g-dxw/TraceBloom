<script lang="ts">
    import { onMount } from 'svelte';

    interface Props {
        src: string;
        alt: string;
        updating?: boolean;
        language?: 'zh' | 'en';
    }

    let { src, alt, updating = false, language = 'zh' }: Props = $props();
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
                {src}
                {alt}
                draggable="false"
                onload={imageLoaded}
                style:width={`${fitSize.width}px`}
                style:height={`${fitSize.height}px`}
                style:transform={`translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px)) scale(${zoom})`}
            />
        {/if}
    </div>
</div>

<style>
    .poster-viewport { position: relative; display: flex; width: 100%; height: 100%; min-width: 0; min-height: 0; flex: 1; padding: 40px; overflow: hidden; touch-action: none; overscroll-behavior: contain; cursor: grab; outline-offset: -4px; user-select: none; -webkit-user-select: none; }
    .poster-viewport:focus-visible { outline: 2px solid var(--ui-ring); }
    .poster-viewport.dragging { cursor: grabbing; }
    .poster-stage { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; }
    .poster-stage img { position: absolute; top: 50%; left: 50%; display: block; max-width: none; max-height: none; transform-origin: center; box-shadow: 0 14px 44px #39271624; pointer-events: none; }
    .updating .poster-stage img { opacity: 0.65; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
    @media (max-width: 800px) { .poster-viewport { padding: calc(80px + env(safe-area-inset-top)) 24px calc(108px + env(safe-area-inset-bottom)); } }
</style>
