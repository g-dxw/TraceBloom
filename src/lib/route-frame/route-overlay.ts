import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import { elevationColorAt, extractOverlayMilestones, type ResolvedOverlayOptions } from './overlay';
import type { FrameDesign, FrameLayout, FrameOverlayElevationPalette, FramePalette, FramePoint, FrameTrack } from './types';

export interface OverlayMarkerRevealState {
    alpha: number;
    scale: number;
}

export interface OutdoorOverlayRouteAnimation {
    /** Full-track endpoints so loop separation & collision avoidance stay stable across animated frames. */
    fullStart?: FramePoint;
    fullEnd?: FramePoint;
    /** Optional per-milestone reveal state (`progress` in 0..1 along the full track). */
    milestoneReveal?: (milestone: { km: number; progress: number }) => OverlayMarkerRevealState | null;
    /** Optional reveal states for start and end badges when `showEndpoints` is enabled. */
    startReveal?: OverlayMarkerRevealState | null;
    endReveal?: OverlayMarkerRevealState | null;
}

const OVERLAY_SANS_FONT = '"PingFang SC", "Helvetica Neue", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';

interface ProjectedVertex {
    x: number;
    y: number;
    elevation: number | null;
}

function getElevationRange(track: FrameTrack): { min: number; max: number } | null {
    if (track.minElevation !== null && track.maxElevation !== null
        && Number.isFinite(track.minElevation) && Number.isFinite(track.maxElevation)
        && track.maxElevation - track.minElevation >= 1) {
        return { min: track.minElevation, max: track.maxElevation };
    }
    let min = Infinity, max = -Infinity;
    for (const segment of track.displaySegments ?? track.segments) {
        for (const point of segment) {
            if (point.elevation !== null && Number.isFinite(point.elevation)) {
                min = Math.min(min, point.elevation);
                max = Math.max(max, point.elevation);
            }
        }
    }
    return Number.isFinite(min) && Number.isFinite(max) && max - min >= 1 ? { min, max } : null;
}

function colorForElevation(
    elevation: number | null,
    range: { min: number; max: number } | null,
    paletteId: FrameOverlayElevationPalette,
    fallbackColor: string,
): string {
    if (!range || elevation === null || !Number.isFinite(elevation)) return fallbackColor;
    return elevationColorAt((elevation - range.min) / (range.max - range.min), paletteId);
}

function drawDirectionChevrons(
    context: CanvasRenderingContext2D,
    projectedSegments: ProjectedVertex[][],
    scale: number,
    lineWidth: number,
    occupied: Array<{ x: number; y: number; r: number }>,
): void {
    const spacing = Math.max(10 * scale, lineWidth * 5.8);
    const arm = Math.min(lineWidth * 0.44, Math.max(0.85 * scale, lineWidth * 0.42));
    const strokeWidth = Math.min(lineWidth * 0.24, Math.max(0.32 * scale, lineWidth * 0.22));
    const clearance = Math.max(4.6 * scale, lineWidth * 2.2);

    context.save();
    context.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    context.lineWidth = strokeWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';

    for (const segment of projectedSegments) {
        if (segment.length < 2) continue;
        let carry = spacing * 0.55;
        for (let i = 1; i < segment.length; i++) {
            const a = segment[i - 1];
            const b = segment[i];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const length = Math.hypot(dx, dy);
            if (length < 0.05) continue;
            const ux = dx / length;
            const uy = dy / length;
            let cursor = spacing - carry;
            while (cursor <= length) {
                const px = a.x + ux * cursor;
                const py = a.y + uy * cursor;
                const blocked = occupied.some((item) => Math.hypot(px - item.x, py - item.y) < item.r + clearance);
                if (!blocked) {
                    const angle = Math.atan2(uy, ux);
                    context.save();
                    context.translate(px, py);
                    context.rotate(angle);
                    context.beginPath();
                    context.moveTo(-arm * 0.65, -arm * 0.72);
                    context.lineTo(arm * 0.55, 0);
                    context.lineTo(-arm * 0.65, arm * 0.72);
                    context.stroke();
                    context.restore();
                }
                cursor += spacing;
            }
            carry = length - (cursor - spacing);
        }
    }
    context.restore();
}

function drawCircularBadge(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    label: string,
    fillColor: string,
    radius: number,
    scale: number,
): void {
    context.save();
    context.beginPath();
    context.arc(x, y + 0.4 * scale, radius + 0.4 * scale, 0, Math.PI * 2);
    context.fillStyle = 'rgba(0, 0, 0, 0.26)';
    context.fill();

    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = fillColor;
    context.fill();
    context.lineWidth = Math.max(0.55 * scale, radius * 0.16);
    context.strokeStyle = '#FFFFFF';
    context.stroke();

    const fontSize = label.length >= 3 ? radius * 0.88 : label.length === 2 ? radius * 1.08 : radius * 1.18;
    context.font = `700 ${fontSize}px ${OVERLAY_SANS_FONT}`;
    context.fillStyle = '#FFFFFF';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, x, y + fontSize * 0.04);
    context.restore();
}

function drawTeardropPin(
    context: CanvasRenderingContext2D,
    tipX: number,
    tipY: number,
    label: string,
    headRadius: number,
    scale: number,
): void {
    const centerY = tipY - headRadius * 1.65;
    context.save();

    // Soft shadow under pin tip
    context.beginPath();
    context.ellipse(tipX, tipY + 0.25 * scale, headRadius * 0.55, headRadius * 0.22, 0, 0, Math.PI * 2);
    context.fillStyle = 'rgba(0, 0, 0, 0.22)';
    context.fill();

    // Teardrop silhouette pointing cleanly to (tipX, tipY)
    context.beginPath();
    context.arc(tipX, centerY, headRadius, Math.PI * 0.16, Math.PI * 0.84, true);
    context.quadraticCurveTo(tipX - headRadius * 0.72, tipY - headRadius * 0.52, tipX, tipY);
    context.quadraticCurveTo(tipX + headRadius * 0.72, tipY - headRadius * 0.52, tipX + headRadius * Math.cos(Math.PI * 0.16), centerY + headRadius * Math.sin(Math.PI * 0.16));
    context.closePath();

    context.fillStyle = '#1C2026';
    context.fill();
    context.lineWidth = Math.max(0.32 * scale, headRadius * 0.09);
    context.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    context.stroke();

    const fontSize = label.length >= 3 ? headRadius * 0.85 : label.length === 2 ? headRadius * 1.04 : headRadius * 1.24;
    context.font = `700 ${fontSize}px ${OVERLAY_SANS_FONT}`;
    context.fillStyle = '#FFFFFF';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, tipX, centerY + fontSize * 0.04);
    context.restore();
}

function withMarkerReveal(
    context: CanvasRenderingContext2D,
    anchorX: number,
    anchorY: number,
    reveal: OverlayMarkerRevealState | null | undefined,
    draw: () => void,
): void {
    if (reveal === null) return;
    if (!reveal) {
        draw();
        return;
    }
    if (reveal.alpha <= 0.01) return;
    context.save();
    context.globalAlpha *= Math.min(1, Math.max(0, reveal.alpha));
    if (Math.abs(reveal.scale - 1) > 0.002) {
        context.translate(anchorX, anchorY);
        context.scale(reveal.scale, reveal.scale);
        context.translate(-anchorX, -anchorY);
    }
    draw();
    context.restore();
}

/** Render elevation-coloured outdoor route with halo, endpoints, and milestone markers. */
export function drawOutdoorOverlayRoute(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    options: ResolvedOverlayOptions,
    language: 'zh' | 'en' = 'zh',
    animation?: OutdoorOverlayRouteAnimation,
): void {
    const sourceSegments = (track.displaySegments ?? track.segments).filter((segment) => segment.length >= 2);
    if (!sourceSegments.length) return;

    const scale = Math.min(layout.width, layout.height) / 210;
    const projectedSegments: ProjectedVertex[][] = sourceSegments.map((segment) =>
        segment.map((point) => {
            const p = layout.project(point);
            return { x: p.x, y: p.y, elevation: point.elevation };
        }),
    );

    // Keep the total visual footprint (including any white rim) aligned with
    // the editorial poster's design.routeWidth, gently slimming compact corner routes.
    const baseWidth = Math.min(3, Math.max(0.8, design.routeWidth));
    const boxScaleFactor = layout.poster ? 1 : Math.min(1, Math.max(0.75, options.routeBox.scale / 0.7));
    const outerWidth = baseWidth * boxScaleFactor;
    const useElevationGradient = options.routeColorMode === 'elevation';
    const useHalo = useElevationGradient || Boolean(design.photoDataUrl) || (design.showMap && design.mapStyle === 'satellite') || !layout.poster;
    const haloWidth = outerWidth;
    const routeWidth = useHalo ? haloWidth * 0.76 : outerWidth;
    const elevationRange = useElevationGradient ? getElevationRange(track) : null;
    const solidRouteColor = options.routeColorMode === 'custom' ? options.routeColor : palette.route;
    const fallbackColor = useElevationGradient && elevationRange
        ? elevationColorAt(0.5, options.elevationPalette)
        : solidRouteColor;

    context.save();
    context.beginPath();
    context.rect(0, 0, layout.width, layout.height);
    context.clip();
    context.lineCap = 'round';
    context.lineJoin = 'round';

    if (useHalo) {
        // Pass 1a: subtle under-shadow for separation without bloating the route width
        context.save();
        context.strokeStyle = 'rgba(0, 0, 0, 0.14)';
        context.lineWidth = haloWidth + 0.16;
        for (const segment of projectedSegments) {
            context.beginPath();
            segment.forEach((p, index) => {
                if (!index) context.moveTo(p.x, p.y + 0.15 * scale);
                else context.lineTo(p.x, p.y + 0.15 * scale);
            });
            context.stroke();
        }
        context.restore();

        // Pass 1b: crisp white outer halo border
        context.save();
        context.strokeStyle = 'rgba(255, 255, 255, 0.94)';
        context.lineWidth = haloWidth;
        for (const segment of projectedSegments) {
            context.beginPath();
            segment.forEach((p, index) => {
                if (!index) context.moveTo(p.x, p.y);
                else context.lineTo(p.x, p.y);
            });
            context.stroke();
        }
        context.restore();
    }

    // Pass 2: elevation-coloured gradient segments or solid theme route
    context.lineWidth = routeWidth;
    if (!useElevationGradient || !elevationRange) {
        context.strokeStyle = fallbackColor;
        for (const segment of projectedSegments) {
            context.beginPath();
            segment.forEach((p, index) => {
                if (!index) context.moveTo(p.x, p.y);
                else context.lineTo(p.x, p.y);
            });
            context.stroke();
        }
    } else {
        for (const segment of projectedSegments) {
            for (let i = 1; i < segment.length; i++) {
                const a = segment[i - 1];
                const b = segment[i];
                const c0 = colorForElevation(a.elevation, elevationRange, options.elevationPalette, fallbackColor);
                const c1 = colorForElevation(b.elevation, elevationRange, options.elevationPalette, fallbackColor);
                context.beginPath();
                context.moveTo(a.x, a.y);
                context.lineTo(b.x, b.y);
                if (c0 === c1 || Math.hypot(b.x - a.x, b.y - a.y) < 0.05) {
                    context.strokeStyle = c0;
                } else {
                    const gradient = context.createLinearGradient(a.x, a.y, b.x, b.y);
                    gradient.addColorStop(0, c0);
                    gradient.addColorStop(1, c1);
                    context.strokeStyle = gradient;
                }
                context.stroke();
            }
        }
    }

    // Reserve occupied positions for endpoint & milestone collision avoidance
    const occupied: Array<{ x: number; y: number; r: number }> = [];
    const badgeRadius = Math.max(2.9 * scale, haloWidth * 1.9) * Math.max(0.85, boxScaleFactor);
    const firstSegment = projectedSegments[0];
    const lastSegment = projectedSegments[projectedSegments.length - 1];
    const rawStart = animation?.fullStart ? layout.project(animation.fullStart) : firstSegment[0];
    const rawEnd = animation?.fullEnd ? layout.project(animation.fullEnd) : lastSegment[lastSegment.length - 1];
    let startPos = { x: rawStart.x, y: rawStart.y };
    let endPos = { x: rawEnd.x, y: rawEnd.y };

    if (options.showEndpoints) {
        const gap = Math.hypot(endPos.x - startPos.x, endPos.y - startPos.y);
        if (gap < badgeRadius * 2.15) {
            // Separate overlapping start/end badges neatly on loops
            const offset = badgeRadius * 0.92;
            endPos = { x: rawEnd.x - offset * 0.72, y: rawEnd.y - offset * 0.72 };
            startPos = { x: rawStart.x + offset * 0.72, y: rawStart.y + offset * 0.55 };
        }
        occupied.push({ x: startPos.x, y: startPos.y, r: badgeRadius * 1.25 });
        occupied.push({ x: endPos.x, y: endPos.y, r: badgeRadius * 1.25 });
    }

    // Compute visible milestones with screen-space collision avoidance
    const visibleMilestones: Array<{ x: number; y: number; label: string; km: number; progress: number }> = [];
    const circleMilestoneRadius = badgeRadius * 0.92;
    if (options.markerStyle !== 'none') {
        const markerRadius = options.markerStyle === 'pin-arrows'
            ? Math.max(3.3 * scale, routeWidth * 1.48)
            : circleMilestoneRadius;
        const minSpacing = markerRadius * 2.45;
        const totalKm = Number.isFinite(track.distanceKm) && track.distanceKm > 0 ? track.distanceKm : 0;
        for (const milestone of extractOverlayMilestones(track)) {
            const p = layout.project(milestone);
            const collisionAnchor = options.markerStyle === 'pin-arrows'
                ? { x: p.x, y: p.y - markerRadius * 1.2 }
                : { x: p.x, y: p.y };
            const collides = occupied.some((item) => Math.hypot(collisionAnchor.x - item.x, collisionAnchor.y - item.y) < item.r + minSpacing * 0.55);
            if (collides) continue;
            const progress = totalKm > 0 ? Math.min(1, Math.max(0, milestone.km / totalKm)) : 1;
            visibleMilestones.push({ x: p.x, y: p.y, label: milestone.label, km: milestone.km, progress });
            occupied.push({ x: collisionAnchor.x, y: collisionAnchor.y, r: markerRadius * 1.15 });
        }
    }

    // Pass 3: direction chevrons along the route (for pin-arrows style)
    if (options.markerStyle === 'pin-arrows') {
        drawDirectionChevrons(context, projectedSegments, scale, routeWidth, occupied);
    }

    // Pass 4: milestone markers (circle vs teardrop pin), revealing progressively during animation
    if (options.markerStyle === 'circle') {
        for (const marker of visibleMilestones) {
            const reveal = animation?.milestoneReveal?.({ km: marker.km, progress: marker.progress });
            withMarkerReveal(context, marker.x, marker.y, reveal, () => {
                drawCircularBadge(context, marker.x, marker.y, marker.label, '#232830', circleMilestoneRadius, scale);
            });
        }
    } else if (options.markerStyle === 'pin-arrows') {
        const headRadius = Math.max(3.3 * scale, routeWidth * 1.48);
        for (const marker of visibleMilestones) {
            const reveal = animation?.milestoneReveal?.({ km: marker.km, progress: marker.progress });
            withMarkerReveal(context, marker.x, marker.y, reveal, () => {
                drawTeardropPin(context, marker.x, marker.y, marker.label, headRadius, scale);
            });
        }
    }

    // Pass 5: start and end badges on top
    if (options.showEndpoints) {
        const labels = getFrameTypographyLabels(language);
        withMarkerReveal(context, startPos.x, startPos.y, animation?.startReveal, () => {
            drawCircularBadge(context, startPos.x, startPos.y, labels.startBadge, '#37C63D', badgeRadius, scale);
        });
        withMarkerReveal(context, endPos.x, endPos.y, animation?.endReveal, () => {
            drawCircularBadge(context, endPos.x, endPos.y, labels.endBadge, '#E53531', badgeRadius, scale);
        });
    }

    context.restore();
}
