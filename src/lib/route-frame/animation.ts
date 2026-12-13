import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import { getFramePosterDimensions, getFramePosterPixelDimensions } from './canvas';
import { buildIosLivePhotoZip, generateLivePhotoAssetId } from './ios-live-photo';
import { buildAndroidMotionPhotoJpg } from './motion-photo';
import { muxH264ToMp4, muxH264ToQuickTimeLiveMov, type Mp4EncodedSample } from './mp4-muxer';
import {
    buildFrameStatCatalog,
    computeOverlayMetrics,
    getOverlayRouteLayout,
    resolvePosterAppearance,
    type OverlayMetrics,
    type OverlayStatItem,
    type ResolvedPosterAppearance,
} from './overlay';
import { drawOutdoorOverlayHud, resolveEditorialTypographyPalette, resolveOutdoorOverlayLightInk } from './overlay-hud';
import { drawFrameElevationProgress, drawFrameStatsProgress, getFramePalette, renderFramePoster } from './poster';
import { drawOutdoorOverlayRoute, type OverlayMarkerRevealState } from './route-overlay';
import { frameDistanceMeters, getFrameDisplayDurationSeconds, getFrameLayout, getPosterLayout } from './track';
import { drawRouteWaypoints, type WaypointRevealState } from './waypoints';
import type { FrameDesign, FrameLayout, FramePalette, FramePoint, FramePosterOptions, FrameStatId, FrameTrack, FrameWaypoint } from './types';

export const ANIMATION_DURATION_PRESETS = [1.5, 2, 3] as const;
export const DEFAULT_ANIMATION_DURATION_SEC = 2;
export const DEFAULT_ANIMATION_HOLD_SEC = 0.45;
export const DEFAULT_ANIMATION_FPS = 30;
export const DEFAULT_ANIMATION_PREVIEW_LONG_EDGE = 960;
export const DEFAULT_ANIMATION_EXPORT_LONG_EDGE = 1280;

export interface FrameAnimationConfig {
    /** Route drawing duration in seconds (excluding end hold). */
    durationSec: number;
    /** End-frame hold duration in seconds so the completed poster settles as the cover frame. */
    holdSec?: number;
    /** Export frame rate (defaults to 30 fps). */
    fps?: number;
    /** Draw glowing pulse indicator at the moving route head. */
    showHeadPulse?: boolean;
    /** Animate the bottom elevation profile chart in sync with route progress (editorial mode). */
    syncElevation?: boolean;
    /** Animate bottom/HUD metric numbers (distance, time, ascent, steps, calories, etc.) along route progress; defaults to true. */
    syncStats?: boolean;
    /** Prepend a single completed poster frame as Frame 0 so video thumbnails/covers show the finished poster. */
    prependCoverFrame?: boolean;
    /** Export pixel long edge (defaults to 1280, rounded to even H.264 dimensions). */
    exportLongEdge?: number;
}

export interface TrackStatsTimelineSample {
    distFrac: number;
    timeFrac: number;
    ascentFrac: number;
    runningMaxEle: number | null;
    runningMinEle: number | null;
    runningMaxSpeedKmh: number | null;
}

export interface TrackStatsTimeline {
    samples: TrackStatsTimelineSample[];
    finalDistanceKm: number;
    finalDurationSeconds: number | null;
    finalAscentM: number | null;
    finalSteps: number | null;
    finalCalories: number | null;
    finalMaxSpeedKmh: number | null;
    finalEditorialCatalog: Record<FrameStatId, OverlayStatItem>;
    finalOverlayCatalog: Record<FrameStatId, OverlayStatItem>;
}

interface CumulativeEdge {
    segmentIndex: number;
    a: FramePoint;
    b: FramePoint;
    startM: number;
    lengthM: number;
}

export interface FrameAnimationScene {
    track: FrameTrack;
    design: FrameDesign;
    language: 'zh' | 'en';
    layout: FrameLayout;
    width: number;
    height: number;
    scaleX: number;
    scaleY: number;
    baseCanvas: HTMLCanvasElement;
    palette: FramePalette;
    editorialPalette: FramePalette;
    appearance: ResolvedPosterAppearance;
    hudMode: boolean;
    isLightInk: boolean;
    useStyledRoute: boolean;
    waypointsOwnEndpoints: boolean;
    activeRouteColor: string;
    syncElevation: boolean;
    syncStats: boolean;
    statsTimeline: TrackStatsTimeline | null;
    finalOverlayMetrics: OverlayMetrics | null;
    sourceSegments: FramePoint[][];
    edges: CumulativeEdge[];
    totalMeters: number;
}

export interface SlicedTrackResult {
    segments: FramePoint[][];
    headPoint: FramePoint | null;
}

export interface AnimationExportProgress {
    phase: 'preparing' | 'encoding' | 'packaging';
    completedFrames: number;
    totalFrames: number;
    percent: number;
}

export interface AnimationVideoResult {
    blob: Blob;
    bytes: Uint8Array;
    mimeType: string;
    extension: 'mp4' | 'webm';
    fileName: string;
    durationSec: number;
    width: number;
    height: number;
}

function clamp(value: number, min: number, max: number): number {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/** Smooth S-curve easing for natural route drawing motion. */
export function easeInOutCubic(t: number): number {
    const x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
    const x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
}

export function easeOutBack(t: number): number {
    const x = clamp(t, 0, 1);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Invert `easeInOutCubic` via binary search to find the exact trigger time for a waypoint progress. */
export function invertEaseInOutCubic(targetProgress: number): number {
    const target = clamp(targetProgress, 0, 1);
    if (target <= 0) return 0;
    if (target >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) * 0.5;
        if (easeInOutCubic(mid) < target) lo = mid;
        else hi = mid;
    }
    return (lo + hi) * 0.5;
}

export function getAnimationTotalDuration(config: Pick<FrameAnimationConfig, 'durationSec' | 'holdSec'>): number {
    const draw = Math.max(0.5, config.durationSec);
    const hold = Math.max(0, config.holdSec ?? DEFAULT_ANIMATION_HOLD_SEC);
    return draw + hold;
}

export function ensureEvenDimension(value: number): number {
    const rounded = Math.max(2, Math.round(value));
    return rounded % 2 === 0 ? rounded : rounded + 1;
}

/** Resolve timestamp, cover-frame flag, and keyframe hint for each exported video frame. */
export function resolveExportFrameSpec(
    frameIndex: number,
    animationFrameCount: number,
    totalDurationSec: number,
    fps: number,
    prependCoverFrame: boolean,
): { elapsedSec: number; isCoverFrame: boolean; keyFrame: boolean } {
    if (prependCoverFrame) {
        if (frameIndex === 0) {
            return { elapsedSec: totalDurationSec, isCoverFrame: true, keyFrame: true };
        }
        const animIndex = frameIndex - 1;
        const elapsedSec = animIndex >= animationFrameCount - 1 ? totalDurationSec : animIndex / fps;
        return {
            elapsedSec,
            isCoverFrame: false,
            keyFrame: animIndex === 0 || animIndex % fps === 0,
        };
    }
    const elapsedSec = frameIndex >= animationFrameCount - 1 ? totalDurationSec : frameIndex / fps;
    return {
        elapsedSec,
        isCoverFrame: false,
        keyFrame: frameIndex === 0 || frameIndex % fps === 0,
    };
}

function buildCumulativeEdges(segments: readonly FramePoint[][]): { edges: CumulativeEdge[]; totalMeters: number } {
    const edges: CumulativeEdge[] = [];
    let totalMeters = 0;
    segments.forEach((segment, segmentIndex) => {
        for (let i = 1; i < segment.length; i++) {
            const a = segment[i - 1];
            const b = segment[i];
            const lengthM = frameDistanceMeters(a, b);
            edges.push({ segmentIndex, a, b, startM: totalMeters, lengthM });
            totalMeters += lengthM;
        }
    });
    return { edges, totalMeters };
}

/** Slice route segments smoothly by normalized distance progress (0..1), returning partial segments + exact head tip. */
export function sliceSegmentsByProgress(
    segments: readonly FramePoint[][],
    progress: number,
    precomputed?: { edges: readonly CumulativeEdge[]; totalMeters: number },
): SlicedTrackResult {
    const nonEmpty = segments.filter((seg) => seg.length >= 2);
    if (!nonEmpty.length) return { segments: [], headPoint: null };

    const p = clamp(progress, 0, 1);
    if (p <= 0) {
        return { segments: [], headPoint: nonEmpty[0][0] };
    }
    if (p >= 1) {
        const lastSeg = nonEmpty[nonEmpty.length - 1];
        return {
            segments: nonEmpty.map((seg) => seg.slice()),
            headPoint: lastSeg[lastSeg.length - 1],
        };
    }

    const { edges, totalMeters } = precomputed ?? buildCumulativeEdges(nonEmpty);
    if (totalMeters <= 0 || !edges.length) {
        const lastSeg = nonEmpty[nonEmpty.length - 1];
        return { segments: nonEmpty.map((seg) => seg.slice()), headPoint: lastSeg[lastSeg.length - 1] };
    }

    const targetM = p * totalMeters;
    const outSegments: FramePoint[][] = [];
    let activeSegIndex = -1;
    let currentSeg: FramePoint[] = [];
    let headPoint: FramePoint = nonEmpty[0][0];

    for (const edge of edges) {
        if (edge.startM > targetM) break;
        if (edge.segmentIndex !== activeSegIndex) {
            if (currentSeg.length >= 2) outSegments.push(currentSeg);
            activeSegIndex = edge.segmentIndex;
            currentSeg = [edge.a];
        }
        if (edge.startM + edge.lengthM <= targetM || edge.lengthM <= 1e-9) {
            currentSeg.push(edge.b);
            headPoint = edge.b;
        } else {
            const frac = clamp((targetM - edge.startM) / edge.lengthM, 0, 1);
            const interp: FramePoint = {
                lat: edge.a.lat + (edge.b.lat - edge.a.lat) * frac,
                lon: edge.a.lon + (edge.b.lon - edge.a.lon) * frac,
                elevation: edge.a.elevation !== null && edge.b.elevation !== null
                    ? edge.a.elevation + (edge.b.elevation - edge.a.elevation) * frac
                    : edge.a.elevation ?? edge.b.elevation,
                time: null,
            };
            currentSeg.push(interp);
            headPoint = interp;
            break;
        }
    }
    if (currentSeg.length >= 2) outSegments.push(currentSeg);
    return { segments: outSegments, headPoint };
}

/** Compute elastic pop-in reveal state for a kilometer milestone or route endpoint along the animated track. */
export function evaluateMilestoneReveal(
    progress: number,
    elapsedSec: number,
    drawDurationSec: number,
    kind: 'milestone' | 'start' | 'end' = 'milestone',
): OverlayMarkerRevealState | null {
    const safeDuration = Math.max(0.5, drawDurationSec);
    const popDurationSec = 0.22;

    let triggerSec: number;
    if (kind === 'start') {
        triggerSec = 0;
    } else if (kind === 'end') {
        triggerSec = safeDuration * 0.96;
    } else {
        triggerSec = invertEaseInOutCubic(progress) * safeDuration;
    }

    if (elapsedSec < triggerSec) return null;
    const popT = clamp((elapsedSec - triggerSec) / popDurationSec, 0, 1);
    return {
        alpha: easeOutCubic(popT),
        scale: 0.45 + 0.55 * easeOutBack(popT),
    };
}

/** Compute per-waypoint elastic pop-in reveal state at a given animation timestamp. */
export function evaluateWaypointReveal(
    waypoint: Pick<FrameWaypoint, 'kind' | 'progress'>,
    elapsedSec: number,
    drawDurationSec: number,
): WaypointRevealState | null {
    const safeDuration = Math.max(0.5, drawDurationSec);
    const popDurationSec = 0.24;

    let triggerSec: number;
    if (waypoint.kind === 'start') {
        triggerSec = 0;
    } else if (waypoint.kind === 'end') {
        triggerSec = safeDuration * 0.96;
    } else {
        triggerSec = invertEaseInOutCubic(waypoint.progress) * safeDuration;
    }

    if (elapsedSec < triggerSec) return null;
    const popT = clamp((elapsedSec - triggerSec) / popDurationSec, 0, 1);
    return {
        alpha: easeOutCubic(popT),
        scale: 0.55 + 0.45 * easeOutBack(popT),
        lineProgress: easeOutCubic(Math.min(1, popT * 1.3)),
    };
}

function isLightColor(color: string): boolean {
    if (/^#[0-9a-f]{6}$/i.test(color)) {
        const r = parseInt(color.slice(1, 3), 16);
        const g = parseInt(color.slice(3, 5), 16);
        const b = parseInt(color.slice(5, 7), 16);
        return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
    }
    return color.startsWith('rgba(255') || color.startsWith('rgb(255');
}

function formatAnimDuration(seconds: number): string {
    const rounded = Math.max(0, Math.round(seconds));
    const hours = Math.floor(rounded / 3600);
    const minutes = Math.floor(rounded / 60) % 60;
    const secs = rounded % 60;
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatAnimPace(secondsPerKm: number, variant: 'editorial' | 'overlay'): string {
    const rounded = Math.max(0, Math.round(secondsPerKm));
    const mins = Math.floor(rounded / 60);
    const secs = String(rounded % 60).padStart(2, '0');
    return variant === 'overlay' ? `${mins}'${secs}"` : `${mins}:${secs}`;
}

/**
 * Precompute monotonic track progression curves (distance, moving time, ascent, running min/max elevation & speed)
 * so every animated frame can evaluate realistic live metrics in O(log N) while landing on the exact final values at progress=1.
 */
export function buildTrackStatsTimeline(
    track: FrameTrack,
    language: 'zh' | 'en' = 'zh',
): TrackStatsTimeline {
    const editorial = buildFrameStatCatalog(track, language, 'editorial');
    const overlay = buildFrameStatCatalog(track, language, 'overlay');
    const finalDurationSeconds = getFrameDisplayDurationSeconds(track);
    const finalDistanceKm = Number.isFinite(track.distanceKm) && track.distanceKm > 0 ? track.distanceKm : 0;
    const finalAscentM = track.ascentM !== null && Number.isFinite(track.ascentM) ? Math.max(0, track.ascentM) : null;
    const finalSteps = editorial.estimatedSteps;
    const finalCalories = editorial.estimatedCaloriesKcal;
    const finalMaxSpeedKmh = editorial.maxSpeedKmh;

    const rawSegments = (track.measurementSegments ?? track.segments).filter((seg) => seg.length >= 2);
    if (!rawSegments.length) {
        return {
            samples: [
                { distFrac: 0, timeFrac: 0, ascentFrac: 0, runningMaxEle: track.maxElevation, runningMinEle: track.minElevation, runningMaxSpeedKmh: finalMaxSpeedKmh },
                { distFrac: 1, timeFrac: 1, ascentFrac: 1, runningMaxEle: track.maxElevation, runningMinEle: track.minElevation, runningMaxSpeedKmh: finalMaxSpeedKmh },
            ],
            finalDistanceKm,
            finalDurationSeconds,
            finalAscentM,
            finalSteps,
            finalCalories,
            finalMaxSpeedKmh,
            finalEditorialCatalog: editorial.catalog,
            finalOverlayCatalog: overlay.catalog,
        };
    }

    const rawPoints: Array<{
        cumDist: number;
        cumMoveMs: number;
        cumAscent: number;
        runningMaxEle: number | null;
        runningMinEle: number | null;
        runningMaxSpeed: number | null;
    }> = [];

    let cumDist = 0;
    let cumMoveMs = 0;
    let cumAscent = 0;
    let runningMaxEle: number | null = null;
    let runningMinEle: number | null = null;
    let runningMaxSpeed: number | null = null;
    let anchorEle: number | null = null;

    const updateEleExtremes = (ele: number | null) => {
        if (ele === null || !Number.isFinite(ele)) return;
        runningMaxEle = runningMaxEle === null ? ele : Math.max(runningMaxEle, ele);
        runningMinEle = runningMinEle === null ? ele : Math.min(runningMinEle, ele);
    };

    for (const seg of rawSegments) {
        const first = seg[0];
        updateEleExtremes(first.elevation);
        anchorEle = first.elevation !== null && Number.isFinite(first.elevation) ? first.elevation : anchorEle;
        if (!rawPoints.length) {
            rawPoints.push({ cumDist: 0, cumMoveMs: 0, cumAscent: 0, runningMaxEle, runningMinEle, runningMaxSpeed });
        }

        for (let i = 1; i < seg.length; i++) {
            const a = seg[i - 1];
            const b = seg[i];
            const edgeM = frameDistanceMeters(a, b);
            cumDist += edgeM;

            if (a.time !== null && b.time !== null && Number.isFinite(a.time) && Number.isFinite(b.time)) {
                const dtMs = b.time - a.time;
                // Filter out long stationary pauses (> 60s) so animated moving time ticks smoothly
                if (dtMs > 0 && dtMs <= 60_000) {
                    cumMoveMs += dtMs;
                    if (edgeM >= 2 && dtMs >= 1000) {
                        const speedKmh = (edgeM / 1000) / (dtMs / 3_600_000);
                        if (Number.isFinite(speedKmh) && speedKmh <= 120) {
                            const capped = finalMaxSpeedKmh !== null ? Math.min(finalMaxSpeedKmh, speedKmh) : speedKmh;
                            runningMaxSpeed = runningMaxSpeed === null ? capped : Math.max(runningMaxSpeed, capped);
                        }
                    }
                }
            }

            if (b.elevation !== null && Number.isFinite(b.elevation)) {
                updateEleExtremes(b.elevation);
                if (anchorEle === null) {
                    anchorEle = b.elevation;
                } else {
                    const diff = b.elevation - anchorEle;
                    if (diff >= 1.5) {
                        cumAscent += diff;
                        anchorEle = b.elevation;
                    } else if (diff <= -1.5) {
                        anchorEle = b.elevation;
                    }
                }
            }

            rawPoints.push({ cumDist, cumMoveMs, cumAscent, runningMaxEle, runningMinEle, runningMaxSpeed });
        }
    }

    const totalDist = cumDist;
    const totalMoveMs = cumMoveMs;
    const totalAscent = cumAscent;

    // Downsample densely recorded tracks to <= 240 timeline knots while always preserving start and end
    const maxSamples = 240;
    const stride = rawPoints.length > maxSamples ? Math.ceil(rawPoints.length / maxSamples) : 1;
    const samples: TrackStatsTimelineSample[] = [];
    for (let i = 0; i < rawPoints.length; i += stride) {
        const pt = rawPoints[i];
        const distFrac = totalDist > 0 ? clamp(pt.cumDist / totalDist, 0, 1) : i / Math.max(1, rawPoints.length - 1);
        const timeFrac = totalMoveMs > 0 ? clamp(pt.cumMoveMs / totalMoveMs, 0, 1) : distFrac;
        const ascentFrac = totalAscent > 0 ? clamp(pt.cumAscent / totalAscent, 0, 1) : distFrac;
        samples.push({
            distFrac,
            timeFrac,
            ascentFrac,
            runningMaxEle: pt.runningMaxEle,
            runningMinEle: pt.runningMinEle,
            runningMaxSpeedKmh: pt.runningMaxSpeed,
        });
    }
    const lastRaw = rawPoints[rawPoints.length - 1];
    if (!samples.length || samples[samples.length - 1].distFrac < 1) {
        samples.push({
            distFrac: 1,
            timeFrac: 1,
            ascentFrac: 1,
            runningMaxEle: track.maxElevation ?? lastRaw.runningMaxEle,
            runningMinEle: track.minElevation ?? lastRaw.runningMinEle,
            runningMaxSpeedKmh: finalMaxSpeedKmh ?? lastRaw.runningMaxSpeed,
        });
    }

    return {
        samples,
        finalDistanceKm,
        finalDurationSeconds,
        finalAscentM,
        finalSteps,
        finalCalories,
        finalMaxSpeedKmh,
        finalEditorialCatalog: editorial.catalog,
        finalOverlayCatalog: overlay.catalog,
    };
}

function sampleTimelineAtProgress(timeline: TrackStatsTimeline, progress: number): TrackStatsTimelineSample {
    const p = clamp(progress, 0, 1);
    const { samples } = timeline;
    if (p <= 0 || samples.length <= 1) return samples[0];
    if (p >= 1) return samples[samples.length - 1];

    let lo = 0;
    let hi = samples.length - 1;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1;
        if (samples[mid].distFrac <= p) lo = mid;
        else hi = mid;
    }
    const a = samples[lo];
    const b = samples[hi];
    const span = b.distFrac - a.distFrac;
    const t = span > 1e-9 ? clamp((p - a.distFrac) / span, 0, 1) : 0;
    return {
        distFrac: p,
        timeFrac: a.timeFrac + (b.timeFrac - a.timeFrac) * t,
        ascentFrac: a.ascentFrac + (b.ascentFrac - a.ascentFrac) * t,
        runningMaxEle: a.runningMaxEle !== null && b.runningMaxEle !== null
            ? a.runningMaxEle + (b.runningMaxEle - a.runningMaxEle) * t
            : a.runningMaxEle ?? b.runningMaxEle,
        runningMinEle: a.runningMinEle !== null && b.runningMinEle !== null
            ? a.runningMinEle + (b.runningMinEle - a.runningMinEle) * t
            : a.runningMinEle ?? b.runningMinEle,
        runningMaxSpeedKmh: a.runningMaxSpeedKmh !== null && b.runningMaxSpeedKmh !== null
            ? a.runningMaxSpeedKmh + (b.runningMaxSpeedKmh - a.runningMaxSpeedKmh) * t
            : a.runningMaxSpeedKmh ?? b.runningMaxSpeedKmh,
    };
}

/** Evaluate animated metric values for all stat cards at route `progress` (0..1), landing identically on final poster stats at 1. */
export function evaluateAnimatedStatCatalog(
    timeline: TrackStatsTimeline,
    progress: number,
    variant: 'editorial' | 'overlay' = 'editorial',
    language: 'zh' | 'en' = 'zh',
): Record<FrameStatId, OverlayStatItem> {
    const baseCatalog = variant === 'overlay' ? timeline.finalOverlayCatalog : timeline.finalEditorialCatalog;
    const p = clamp(progress, 0, 1);
    if (p >= 0.999) return baseCatalog;

    const labels = getFrameTypographyLabels(language);
    const sample = sampleTimelineAtProgress(timeline, p);
    const curDistKm = timeline.finalDistanceKm * p;
    const curDurationSec = timeline.finalDurationSeconds !== null
        ? Math.round(timeline.finalDurationSeconds * sample.timeFrac)
        : null;
    const curAscentM = timeline.finalAscentM !== null
        ? Math.round(timeline.finalAscentM * sample.ascentFrac)
        : null;
    const curSteps = timeline.finalSteps !== null
        ? Math.round(timeline.finalSteps * p)
        : null;
    const curCalories = timeline.finalCalories !== null
        ? Math.round(timeline.finalCalories * clamp(0.65 * p + 0.35 * sample.ascentFrac, 0, 1))
        : null;

    let avgSpeedValue = baseCatalog.avgSpeed.value;
    let paceValue = baseCatalog.pace.value;
    if (timeline.finalDurationSeconds !== null && timeline.finalDurationSeconds > 0 && timeline.finalDistanceKm > 0) {
        if (p <= 0.01 || curDurationSec === null || curDurationSec <= 0 || curDistKm <= 0.005) {
            avgSpeedValue = '0.00';
            paceValue = formatAnimPace(0, variant);
        } else {
            const liveSpeedKmh = curDistKm / (curDurationSec / 3600);
            const livePaceSec = Math.round(curDurationSec / curDistKm);
            avgSpeedValue = liveSpeedKmh.toFixed(2);
            paceValue = formatAnimPace(livePaceSec, variant);
        }
    }

    const curMaxSpeed = timeline.finalMaxSpeedKmh === null
        ? null
        : sample.runningMaxSpeedKmh !== null
            ? sample.runningMaxSpeedKmh
            : timeline.finalMaxSpeedKmh * easeOutCubic(p);

    return {
        distance: { ...baseCatalog.distance, value: curDistKm.toFixed(2) },
        duration: { ...baseCatalog.duration, value: curDurationSec === null ? '—' : formatAnimDuration(curDurationSec) },
        ascent: {
            ...baseCatalog.ascent,
            value: curAscentM === null ? '—' : (variant === 'overlay' ? `+${curAscentM}` : String(curAscentM)),
            unit: curAscentM === null ? '' : labels.elevationUnit,
        },
        avgSpeed: { ...baseCatalog.avgSpeed, value: avgSpeedValue },
        pace: { ...baseCatalog.pace, value: paceValue },
        calories: {
            ...baseCatalog.calories,
            value: curCalories === null ? '—' : curCalories.toLocaleString('en-US'),
        },
        steps: {
            ...baseCatalog.steps,
            value: curSteps === null ? '—' : curSteps.toLocaleString('en-US'),
        },
        maxElevation: {
            ...baseCatalog.maxElevation,
            value: sample.runningMaxEle === null ? baseCatalog.maxElevation.value : String(Math.round(sample.runningMaxEle)),
        },
        minElevation: {
            ...baseCatalog.minElevation,
            value: sample.runningMinEle === null ? baseCatalog.minElevation.value : String(Math.round(sample.runningMinEle)),
        },
        maxSpeed: {
            ...baseCatalog.maxSpeed,
            value: curMaxSpeed === null ? '—' : curMaxSpeed.toFixed(1),
        },
    };
}

/**
 * Render the static base poster once (without route/waypoints, and optionally without the elevation curve / stats)
 * so every animated frame only composites the base image + progressive route + popping waypoints + live stats.
 */
export async function prepareFrameAnimationScene(
    track: FrameTrack,
    design: FrameDesign,
    options: {
        language?: 'zh' | 'en';
        outputLongEdge?: number;
        syncElevation?: boolean;
        syncStats?: boolean;
        signal?: AbortSignal;
        onMapStatus?: FramePosterOptions['onMapStatus'];
    } = {},
): Promise<FrameAnimationScene> {
    const language = options.language ?? 'zh';
    const composition = design.composition ?? 'classic';
    const appearance = resolvePosterAppearance(design);
    const hudMode = appearance.typographyStyle === 'hud' && Boolean(design.posterRatio);
    const syncElevation = Boolean(options.syncElevation && !hudMode && design.showStats);
    const syncStats = options.syncStats !== false && (hudMode || design.showStats);

    const layout = hudMode && design.posterRatio
        ? (() => {
            const dims = getFramePosterDimensions(design.posterRatio);
            return getOverlayRouteLayout(track, dims.width, dims.height, appearance.overlay.routeBox);
        })()
        : design.posterRatio
            ? getPosterLayout(track, design.posterRatio, composition, design.showStats, appearance.editorialLayout)
            : getFrameLayout(track, design.size, composition);

    const requestedLongEdge = options.outputLongEdge ?? DEFAULT_ANIMATION_PREVIEW_LONG_EDGE;
    const rawDims = design.posterRatio
        ? getFramePosterPixelDimensions(design.posterRatio, requestedLongEdge)
        : {
            width: Math.round(layout.width * (requestedLongEdge / Math.max(layout.width, layout.height))),
            height: Math.round(layout.height * (requestedLongEdge / Math.max(layout.width, layout.height))),
        };
    const width = ensureEvenDimension(rawDims.width);
    const height = ensureEvenDimension(rawDims.height);

    const renderedBase = await renderFramePoster(track, design, {
        includeRoute: false,
        includeTypography: true,
        includeElevationCurve: !syncElevation,
        includeStats: !syncStats,
        outputLongEdge: Math.max(width, height),
        language,
        signal: options.signal,
        onMapStatus: options.onMapStatus,
    });

    // Ensure exact even dimensions on the cached base canvas
    let baseCanvas = renderedBase;
    if (renderedBase.width !== width || renderedBase.height !== height) {
        const resized = document.createElement('canvas');
        resized.width = width;
        resized.height = height;
        const rctx = resized.getContext('2d');
        if (!rctx) throw new Error('FRAME_CANVAS_UNAVAILABLE');
        rctx.drawImage(renderedBase, 0, 0, width, height);
        renderedBase.width = 0;
        renderedBase.height = 0;
        baseCanvas = resized;
    }

    const baseCtx = baseCanvas.getContext('2d');
    const palette = getFramePalette(design.theme);
    const isLightInk = hudMode && baseCtx
        ? resolveOutdoorOverlayLightInk(baseCtx, track, design, layout, palette, appearance.overlay, language)
        : isLightColor(palette.ink);
    const editorialPalette = !hudMode && appearance.inkMode !== 'theme' && baseCtx
        ? resolveEditorialTypographyPalette(baseCtx, layout, palette, appearance.inkMode)
        : palette;

    const waypointsOwnEndpoints = Boolean(design.posterRatio)
        && design.showWaypoints !== false
        && Boolean(design.waypoints?.some((item) => item.kind === 'start' || item.kind === 'end'));
    const useStyledRoute = hudMode || (
        Boolean(design.posterRatio)
        && (appearance.routeColorMode === 'elevation' || appearance.markerStyle !== 'none' || (appearance.showEndpoints && !waypointsOwnEndpoints))
    );
    const activeRouteColor = appearance.routeColorMode === 'custom' ? appearance.routeColor : palette.route;
    const sourceSegments = (track.displaySegments ?? track.segments).filter((seg) => seg.length >= 2);
    const { edges, totalMeters } = buildCumulativeEdges(sourceSegments);
    const statsTimeline = syncStats ? buildTrackStatsTimeline(track, language) : null;
    const finalOverlayMetrics = syncStats && hudMode ? computeOverlayMetrics(track, appearance.overlay, language) : null;

    return {
        track,
        design,
        language,
        layout,
        width,
        height,
        scaleX: width / layout.width,
        scaleY: height / layout.height,
        baseCanvas,
        palette,
        editorialPalette,
        appearance,
        hudMode,
        isLightInk,
        useStyledRoute,
        waypointsOwnEndpoints,
        activeRouteColor,
        syncElevation,
        syncStats,
        statsTimeline,
        finalOverlayMetrics,
        sourceSegments,
        edges,
        totalMeters,
    };
}

export function disposeFrameAnimationScene(scene: FrameAnimationScene | null | undefined): void {
    if (!scene) return;
    scene.baseCanvas.width = 0;
    scene.baseCanvas.height = 0;
}

function drawPulseHead(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    routeWidth: number,
    scale: number,
    elapsedSec: number,
    alpha: number,
): void {
    if (alpha <= 0.01) return;
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * Math.PI * 4.5);
    const coreR = Math.max(1.8 * scale, routeWidth * 0.95);
    const haloR = coreR * (1.85 + pulse * 0.95);

    context.save();
    context.globalAlpha *= alpha;

    // Soft outer glowing ring
    context.beginPath();
    context.arc(x, y, haloR, 0, Math.PI * 2);
    context.fillStyle = color;
    context.globalAlpha *= 0.24 + (1 - pulse) * 0.16;
    context.fill();

    // Crisp white border
    context.globalAlpha = alpha;
    context.beginPath();
    context.arc(x, y, coreR + 0.55 * scale, 0, Math.PI * 2);
    context.fillStyle = '#FFFFFF';
    context.shadowColor = 'rgba(0, 0, 0, 0.35)';
    context.shadowBlur = 1.6 * scale;
    context.fill();

    // Bright route-colored center dot
    context.shadowBlur = 0;
    context.beginPath();
    context.arc(x, y, coreR * 0.78, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();

    context.restore();
}

/** Render a single frame of the route animation at `elapsedSec` directly onto `context`. */
export function drawFrameAnimationFrame(
    context: CanvasRenderingContext2D,
    scene: FrameAnimationScene,
    elapsedSec: number,
    config: Pick<FrameAnimationConfig, 'durationSec' | 'holdSec' | 'showHeadPulse' | 'syncElevation' | 'syncStats'>,
): void {
    const drawDuration = Math.max(0.5, config.durationSec);
    const rawT = clamp(elapsedSec / drawDuration, 0, 1);
    const drawProgress = easeInOutCubic(rawT);

    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, scene.width, scene.height);
    context.drawImage(scene.baseCanvas, 0, 0, scene.width, scene.height);
    context.scale(scene.scaleX, scene.scaleY);

    // 1. Progressive elevation profile curve (editorial mode)
    if (scene.syncElevation && config.syncElevation !== false) {
        drawFrameElevationProgress(
            context,
            scene.track,
            scene.design,
            scene.layout,
            scene.editorialPalette,
            drawProgress,
            scene.language,
        );
    }

    // 2. Progressive route line
    const sliced = sliceSegmentsByProgress(scene.sourceSegments, drawProgress, {
        edges: scene.edges,
        totalMeters: scene.totalMeters,
    });
    if (sliced.segments.length > 0) {
        if (scene.useStyledRoute) {
            const partialTrack: FrameTrack = {
                ...scene.track,
                displaySegments: sliced.segments,
            };
            const firstSourceSegment = scene.sourceSegments[0];
            const lastSourceSegment = scene.sourceSegments[scene.sourceSegments.length - 1];
            const routeOptions = {
                ...scene.appearance.overlay,
                showEndpoints: scene.waypointsOwnEndpoints ? false : scene.appearance.overlay.showEndpoints,
            };
            drawOutdoorOverlayRoute(
                context,
                partialTrack,
                scene.design,
                scene.layout,
                scene.palette,
                routeOptions,
                scene.language,
                {
                    fullStart: firstSourceSegment?.[0],
                    fullEnd: lastSourceSegment?.[lastSourceSegment.length - 1],
                    milestoneReveal: ({ progress }) => evaluateMilestoneReveal(progress, elapsedSec, drawDuration, 'milestone'),
                    startReveal: evaluateMilestoneReveal(0, elapsedSec, drawDuration, 'start'),
                    endReveal: evaluateMilestoneReveal(1, elapsedSec, drawDuration, 'end'),
                },
            );
        } else {
            context.save();
            context.beginPath();
            context.rect(0, 0, scene.layout.width, scene.layout.height);
            context.clip();
            context.lineCap = 'round';
            context.lineJoin = 'round';
            context.strokeStyle = scene.activeRouteColor;
            context.lineWidth = Math.min(3, Math.max(0.8, scene.design.routeWidth));
            const satelliteCasing = scene.design.showMap && scene.design.mapStyle === 'satellite' && (scene.design.mapOpacity ?? scene.design.satelliteOpacity ?? 85) > 0;
            for (const segment of sliced.segments) {
                if (segment.length < 2) continue;
                context.beginPath();
                segment.forEach((pt, idx) => {
                    const projected = scene.layout.project(pt);
                    if (idx === 0) context.moveTo(projected.x, projected.y);
                    else context.lineTo(projected.x, projected.y);
                });
                if (satelliteCasing) {
                    context.save();
                    context.strokeStyle = scene.palette.paper;
                    context.lineWidth += 0.65;
                    context.stroke();
                    context.restore();
                }
                context.stroke();
            }
            context.restore();
        }
    }

    // 3. Moving pulse head dot (fades out gently as route finishes)
    if (config.showHeadPulse !== false && sliced.headPoint && rawT > 0.005) {
        const fadeOut = rawT >= 0.96 ? clamp(1 - (rawT - 0.96) / 0.04, 0, 1) : 1;
        if (fadeOut > 0.01) {
            const projected = scene.layout.project(sliced.headPoint);
            const scale = Math.min(scene.layout.width, scene.layout.height) / 210;
            drawPulseHead(
                context,
                projected.x,
                projected.y,
                scene.activeRouteColor,
                Math.min(3, Math.max(0.8, scene.design.routeWidth)),
                scale,
                elapsedSec,
                fadeOut,
            );
        }
    }

    // 4. Waypoints pop in sequentially as the route reaches each waypoint's progress
    if (scene.design.posterRatio && scene.design.showWaypoints !== false && scene.design.waypoints?.length) {
        const byId = new Map(scene.design.waypoints.map((w) => [w.id, w]));
        drawRouteWaypoints(
            context,
            scene.design,
            scene.layout,
            scene.hudMode ? scene.palette : scene.editorialPalette,
            {
                accentColor: scene.activeRouteColor,
                isLightInk: scene.hudMode ? scene.isLightInk : isLightColor(scene.editorialPalette.ink),
                language: scene.language,
                waypointReveal: (waypointId) => {
                    const wpt = byId.get(waypointId);
                    if (!wpt) return null;
                    return evaluateWaypointReveal(wpt, elapsedSec, drawDuration);
                },
            },
        );
    }

    // 5. Live-counting stats numbers (editorial bottom strip or HUD hero + metrics grid)
    if (scene.syncStats && scene.statsTimeline && config.syncStats !== false) {
        if (scene.hudMode && scene.finalOverlayMetrics) {
            const liveCatalog = evaluateAnimatedStatCatalog(scene.statsTimeline, drawProgress, 'overlay', scene.language);
            const liveOverlayMetrics: OverlayMetrics = drawProgress >= 0.999
                ? scene.finalOverlayMetrics
                : {
                    ...scene.finalOverlayMetrics,
                    distanceText: liveCatalog.distance.value,
                    stats: scene.finalOverlayMetrics.stats.map((item) => liveCatalog[item.id as FrameStatId] ?? item),
                };
            drawOutdoorOverlayHud(
                context,
                scene.track,
                scene.design,
                scene.layout,
                scene.palette,
                scene.appearance.overlay,
                scene.language,
                scene.isLightInk,
                { title: false, hero: true, legend: false, stats: true, difficulty: false, watermark: false },
                liveOverlayMetrics,
            );
        } else if (!scene.hudMode && scene.design.showStats) {
            const liveCatalog = evaluateAnimatedStatCatalog(scene.statsTimeline, drawProgress, 'editorial', scene.language);
            drawFrameStatsProgress(
                context,
                scene.track,
                scene.design,
                scene.layout,
                scene.editorialPalette,
                liveCatalog,
                scene.language,
            );
        }
    }

    context.restore();
}

function buildAnimationBaseFileName(track: FrameTrack, design: FrameDesign): string {
    const format = design.posterRatio?.replace(':', 'x') ?? design.size;
    const title = (design.title || track.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 90) || 'route';
    return `${title}-${format}`;
}

function throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

async function resolveSupportedH264Codec(width: number, height: number, fps: number): Promise<VideoEncoderConfig | null> {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    const pixels = width * height;
    const bitrate = Math.min(12_000_000, Math.max(2_500_000, Math.round(pixels * fps * 0.14)));
    const candidates = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f', 'avc1.42e01e'];
    for (const codec of candidates) {
        const config: VideoEncoderConfig = {
            codec,
            width,
            height,
            bitrate,
            framerate: fps,
            avc: { format: 'avc' },
        };
        try {
            const support = await VideoEncoder.isConfigSupported(config);
            if (support.supported) return support.config ?? config;
        } catch {
            // Try next profile
        }
    }
    return null;
}

interface EncodedH264Stream {
    samples: Mp4EncodedSample[];
    avcDecoderConfig?: Uint8Array;
    timescale: number;
    totalFrames: number;
}

async function encodeH264SamplesViaWebCodecs(
    scene: FrameAnimationScene,
    config: FrameAnimationConfig,
    options: {
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    },
): Promise<EncodedH264Stream | null> {
    const fps = config.fps ?? DEFAULT_ANIMATION_FPS;
    const encoderConfig = await resolveSupportedH264Codec(scene.width, scene.height, fps);
    if (!encoderConfig) return null;

    const totalDuration = getAnimationTotalDuration(config);
    const animationFrameCount = Math.max(2, Math.round(totalDuration * fps));
    const prependCoverFrame = config.prependCoverFrame === true;
    const totalFrames = animationFrameCount + (prependCoverFrame ? 1 : 0);
    const timescale = 90_000;
    const frameTicks = Math.round(timescale / fps);
    const frameDurationUs = Math.round(1_000_000 / fps);

    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = scene.width;
    frameCanvas.height = scene.height;
    const ctx = frameCanvas.getContext('2d');
    if (!ctx) throw new Error('FRAME_CANVAS_UNAVAILABLE');

    const samples: Mp4EncodedSample[] = [];
    let avcDecoderConfig: Uint8Array | undefined;
    let encoderError: unknown = null;

    const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
            if (!avcDecoderConfig && metadata?.decoderConfig?.description) {
                const desc = metadata.decoderConfig.description;
                if (ArrayBuffer.isView(desc)) {
                    avcDecoderConfig = new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength).slice();
                } else {
                    avcDecoderConfig = new Uint8Array(desc).slice();
                }
            }
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            samples.push({
                data,
                duration: frameTicks,
                isKey: chunk.type === 'key',
            });
        },
        error: (err) => {
            encoderError = err;
        },
    });

    try {
        encoder.configure(encoderConfig);
        for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
            throwIfAborted(options.signal);
            if (encoderError) throw encoderError;

            const spec = resolveExportFrameSpec(frameIndex, animationFrameCount, totalDuration, fps, prependCoverFrame);
            drawFrameAnimationFrame(
                ctx,
                scene,
                spec.elapsedSec,
                spec.isCoverFrame ? { ...config, showHeadPulse: false } : config,
            );

            const videoFrame = new VideoFrame(frameCanvas, {
                timestamp: frameIndex * frameDurationUs,
                duration: frameDurationUs,
            });
            try {
                encoder.encode(videoFrame, { keyFrame: spec.keyFrame });
            } finally {
                videoFrame.close();
            }

            // Backpressure guard so encoder queue stays bounded
            while (encoder.encodeQueueSize > 8) {
                throwIfAborted(options.signal);
                await new Promise((resolve) => setTimeout(resolve, 4));
            }

            if (frameIndex % 3 === 0 || frameIndex === totalFrames - 1) {
                options.onProgress?.({
                    phase: 'encoding',
                    completedFrames: frameIndex + 1,
                    totalFrames,
                    percent: Math.round(((frameIndex + 1) / totalFrames) * 90),
                });
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
        }

        throwIfAborted(options.signal);
        await encoder.flush();
        if (encoderError) throw encoderError;

        return { samples, avcDecoderConfig, timescale, totalFrames };
    } finally {
        try { encoder.close(); } catch { /* ignore */ }
        frameCanvas.width = 0;
        frameCanvas.height = 0;
    }
}

async function encodeViaWebCodecsMp4(
    scene: FrameAnimationScene,
    config: FrameAnimationConfig,
    options: {
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
        coverImage?: Uint8Array;
    },
): Promise<Uint8Array | null> {
    const encoded = await encodeH264SamplesViaWebCodecs(scene, config, options);
    if (!encoded) return null;

    options.onProgress?.({
        phase: 'packaging',
        completedFrames: encoded.totalFrames,
        totalFrames: encoded.totalFrames,
        percent: 95,
    });

    return muxH264ToMp4({
        width: scene.width,
        height: scene.height,
        timescale: encoded.timescale,
        avcDecoderConfig: encoded.avcDecoderConfig,
        coverImage: options.coverImage,
        samples: encoded.samples,
    });
}

async function encodeViaMediaRecorder(
    scene: FrameAnimationScene,
    config: FrameAnimationConfig,
    options: { signal?: AbortSignal; onProgress?: (progress: AnimationExportProgress) => void },
): Promise<{ bytes: Uint8Array; mimeType: string; extension: 'mp4' | 'webm' }> {
    if (typeof MediaRecorder === 'undefined') {
        throw new Error('FRAME_VIDEO_UNSUPPORTED');
    }
    const fps = config.fps ?? DEFAULT_ANIMATION_FPS;
    const mimeCandidates: Array<{ mime: string; ext: 'mp4' | 'webm' }> = [
        { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
        { mime: 'video/mp4', ext: 'mp4' },
        { mime: 'video/webm;codecs=vp9', ext: 'webm' },
        { mime: 'video/webm;codecs=vp8', ext: 'webm' },
        { mime: 'video/webm', ext: 'webm' },
    ];
    const chosen = mimeCandidates.find((item) => MediaRecorder.isTypeSupported(item.mime));
    if (!chosen) throw new Error('FRAME_VIDEO_UNSUPPORTED');

    const totalDuration = getAnimationTotalDuration(config);
    const totalFrames = Math.max(2, Math.round(totalDuration * fps));
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = scene.width;
    frameCanvas.height = scene.height;
    const ctx = frameCanvas.getContext('2d');
    if (!ctx) throw new Error('FRAME_CANVAS_UNAVAILABLE');

    const stream = frameCanvas.captureStream(fps);
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, {
        mimeType: chosen.mime,
        videoBitsPerSecond: 6_000_000,
    });

    const stopped = new Promise<Blob>((resolve, reject) => {
        recorder.ondataavailable = (event) => {
            if (event.data.size > 0) chunks.push(event.data);
        };
        recorder.onerror = () => reject(new Error('FRAME_VIDEO_ENCODE_FAILED'));
        recorder.onstop = () => resolve(new Blob(chunks, { type: chosen.mime }));
    });

    const onAbort = () => {
        if (recorder.state !== 'inactive') recorder.stop();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
        if (config.prependCoverFrame) {
            drawFrameAnimationFrame(ctx, scene, totalDuration, { ...config, showHeadPulse: false });
        }
        recorder.start(100);
        if (config.prependCoverFrame) {
            await new Promise((resolve) => setTimeout(resolve, Math.max(34, Math.round(1000 / fps))));
            throwIfAborted(options.signal);
        }
        const startTime = performance.now();
        await new Promise<void>((resolve, reject) => {
            const step = () => {
                if (options.signal?.aborted) {
                    reject(new DOMException('Aborted', 'AbortError'));
                    return;
                }
                const elapsedSec = Math.min(totalDuration, (performance.now() - startTime) / 1000);
                drawFrameAnimationFrame(ctx, scene, elapsedSec, config);
                const completed = Math.min(totalFrames, Math.round(elapsedSec * fps));
                options.onProgress?.({
                    phase: 'encoding',
                    completedFrames: completed,
                    totalFrames,
                    percent: Math.round((elapsedSec / totalDuration) * 90),
                });
                if (elapsedSec >= totalDuration) {
                    resolve();
                    return;
                }
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        });
        if (recorder.state !== 'inactive') recorder.stop();
        const blob = await stopped;
        throwIfAborted(options.signal);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { bytes, mimeType: chosen.mime.split(';')[0], extension: chosen.ext };
    } finally {
        options.signal?.removeEventListener('abort', onAbort);
        stream.getTracks().forEach((t) => t.stop());
        frameCanvas.width = 0;
        frameCanvas.height = 0;
    }
}

/** Render and encode the animated route poster into an H.264 MP4 video (with MediaRecorder fallback). */
export async function createFrameAnimationVideo(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<AnimationVideoResult> {
    throwIfAborted(options.signal);
    const totalDuration = getAnimationTotalDuration(config);
    const totalFrames = Math.max(2, Math.round(totalDuration * (config.fps ?? DEFAULT_ANIMATION_FPS)));
    options.onProgress?.({ phase: 'preparing', completedFrames: 0, totalFrames, percent: 2 });

    const scene = await prepareFrameAnimationScene(track, design, {
        language: options.language,
        outputLongEdge: config.exportLongEdge ?? DEFAULT_ANIMATION_EXPORT_LONG_EDGE,
        syncElevation: config.syncElevation,
        syncStats: config.syncStats,
        signal: options.signal,
    });

    const effectiveConfig: FrameAnimationConfig = {
        ...config,
        prependCoverFrame: config.prependCoverFrame !== false,
    };

    try {
        // Embed the completed high-res poster JPEG as MP4 cover artwork (`moov/udta/meta/ilst/covr`)
        const coverImage = effectiveConfig.prependCoverFrame
            ? await renderCoverJpegBytes(scene, effectiveConfig)
            : undefined;
        const webCodecsMp4 = await encodeViaWebCodecsMp4(scene, effectiveConfig, {
            ...options,
            coverImage,
        });
        let bytes: Uint8Array;
        let mimeType: string;
        let extension: 'mp4' | 'webm';

        if (webCodecsMp4) {
            bytes = webCodecsMp4;
            mimeType = 'video/mp4';
            extension = 'mp4';
        } else {
            const fallback = await encodeViaMediaRecorder(scene, effectiveConfig, options);
            bytes = fallback.bytes;
            mimeType = fallback.mimeType;
            extension = fallback.extension;
        }

        const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const blob = new Blob([bufferCopy], { type: mimeType });
        const fileName = `${buildAnimationBaseFileName(track, design)}-route.${extension}`;
        options.onProgress?.({ phase: 'packaging', completedFrames: totalFrames, totalFrames, percent: 100 });
        return {
            blob,
            bytes,
            mimeType,
            extension,
            fileName,
            durationSec: totalDuration,
            width: scene.width,
            height: scene.height,
        };
    } finally {
        disposeFrameAnimationScene(scene);
    }
}

async function renderCoverJpegBytes(scene: FrameAnimationScene, config: FrameAnimationConfig): Promise<Uint8Array> {
    const coverCanvas = document.createElement('canvas');
    coverCanvas.width = scene.width;
    coverCanvas.height = scene.height;
    const ctx = coverCanvas.getContext('2d');
    if (!ctx) throw new Error('FRAME_CANVAS_UNAVAILABLE');
    try {
        // Render the final completed poster frame (t = totalDuration) as the crisp static cover
        drawFrameAnimationFrame(ctx, scene, getAnimationTotalDuration(config), {
            ...config,
            showHeadPulse: false,
        });
        const blob = await new Promise<Blob>((resolve, reject) => {
            coverCanvas.toBlob(
                (result) => (result ? resolve(result) : reject(new Error('FRAME_EXPORT_FAILED'))),
                'image/jpeg',
                0.94,
            );
        });
        return new Uint8Array(await blob.arrayBuffer());
    } finally {
        coverCanvas.width = 0;
        coverCanvas.height = 0;
    }
}

/** Render and package a single-file Android Motion Photo (.jpg = Cover JPEG + MotionPhoto XMP + H.264 MP4). */
export async function createFrameMotionPhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<{ blob: Blob; fileName: string; bytes: Uint8Array }> {
    throwIfAborted(options.signal);
    const totalDuration = getAnimationTotalDuration(config);
    const totalFrames = Math.max(2, Math.round(totalDuration * (config.fps ?? DEFAULT_ANIMATION_FPS)));
    options.onProgress?.({ phase: 'preparing', completedFrames: 0, totalFrames, percent: 2 });

    const scene = await prepareFrameAnimationScene(track, design, {
        language: options.language,
        outputLongEdge: config.exportLongEdge ?? DEFAULT_ANIMATION_EXPORT_LONG_EDGE,
        syncElevation: config.syncElevation,
        syncStats: config.syncStats,
        signal: options.signal,
    });

    const motionVideoConfig: FrameAnimationConfig = {
        ...config,
        // Motion Photo already stores the completed poster in the primary JPEG cover, so the embedded video starts cleanly at t=0.
        prependCoverFrame: config.prependCoverFrame ?? false,
    };

    try {
        const webCodecsMp4 = await encodeViaWebCodecsMp4(scene, motionVideoConfig, options);
        let mp4Bytes: Uint8Array;
        if (webCodecsMp4) {
            mp4Bytes = webCodecsMp4;
        } else {
            const fallback = await encodeViaMediaRecorder(scene, motionVideoConfig, options);
            if (fallback.extension !== 'mp4') {
                throw new Error('FRAME_MOTION_PHOTO_UNSUPPORTED');
            }
            mp4Bytes = fallback.bytes;
        }

        throwIfAborted(options.signal);
        options.onProgress?.({ phase: 'packaging', completedFrames: totalFrames, totalFrames, percent: 96 });
        const coverJpeg = await renderCoverJpegBytes(scene, config);
        // Point presentation timestamp to the end of the route draw (completed poster frame)
        const presentationTimestampUs = Math.round(Math.max(0.5, config.durationSec) * 1_000_000);
        const motionPhotoBytes = buildAndroidMotionPhotoJpg(coverJpeg, mp4Bytes, presentationTimestampUs);
        const bufferCopy = motionPhotoBytes.buffer.slice(
            motionPhotoBytes.byteOffset,
            motionPhotoBytes.byteOffset + motionPhotoBytes.byteLength,
        ) as ArrayBuffer;
        const blob = new Blob([bufferCopy], { type: 'image/jpeg' });
        const fileName = `${buildAnimationBaseFileName(track, design)}-motion.jpg`;
        options.onProgress?.({ phase: 'packaging', completedFrames: totalFrames, totalFrames, percent: 100 });
        return { blob, fileName, bytes: motionPhotoBytes };
    } finally {
        disposeFrameAnimationScene(scene);
    }
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    try {
        const anchor = document.createElement('a');
        anchor.download = fileName;
        anchor.href = url;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
    } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
}

export async function downloadFrameAnimationVideo(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<{ fileName: string; extension: 'mp4' | 'webm' }> {
    const result = await createFrameAnimationVideo(track, design, config, options);
    triggerBlobDownload(result.blob, result.fileName);
    return { fileName: result.fileName, extension: result.extension };
}

export async function downloadFrameMotionPhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<{ fileName: string }> {
    const result = await createFrameMotionPhoto(track, design, config, options);
    triggerBlobDownload(result.blob, result.fileName);
    return { fileName: result.fileName };
}

/**
 * Render and package a paired Apple iOS Live Photo bundle (.zip containing `<name>-live.jpg` + `<name>-live.mov`)
 * linked by matching Apple MakerNote `0x0011` EXIF UUID, QuickTime `content.identifier`, and `still-image-time` track.
 */
export async function createFrameIosLivePhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<{ blob: Blob; fileName: string; bytes: Uint8Array; assetId: string }> {
    throwIfAborted(options.signal);
    const totalDuration = getAnimationTotalDuration(config);
    const totalFrames = Math.max(2, Math.round(totalDuration * (config.fps ?? DEFAULT_ANIMATION_FPS)));
    options.onProgress?.({ phase: 'preparing', completedFrames: 0, totalFrames, percent: 2 });

    const scene = await prepareFrameAnimationScene(track, design, {
        language: options.language,
        outputLongEdge: config.exportLongEdge ?? DEFAULT_ANIMATION_EXPORT_LONG_EDGE,
        syncElevation: config.syncElevation,
        syncStats: config.syncStats,
        signal: options.signal,
    });

    const liveVideoConfig: FrameAnimationConfig = {
        ...config,
        // iOS Live Photo uses the paired high-res JPEG as the still cover, so the companion MOV plays cleanly from t=0.
        prependCoverFrame: false,
    };

    try {
        const encoded = await encodeH264SamplesViaWebCodecs(scene, liveVideoConfig, options);
        if (!encoded) {
            throw new Error('FRAME_IOS_LIVE_PHOTO_UNSUPPORTED');
        }
        throwIfAborted(options.signal);

        options.onProgress?.({ phase: 'packaging', completedFrames: encoded.totalFrames, totalFrames: encoded.totalFrames, percent: 94 });
        const assetId = generateLivePhotoAssetId();
        const movBytes = muxH264ToQuickTimeLiveMov({
            width: scene.width,
            height: scene.height,
            timescale: encoded.timescale,
            avcDecoderConfig: encoded.avcDecoderConfig,
            assetId,
            stillImageTimeSec: Math.max(0.5, config.durationSec),
            samples: encoded.samples,
        });
        const coverJpeg = await renderCoverJpegBytes(scene, config);
        const baseName = buildAnimationBaseFileName(track, design);
        const pkg = buildIosLivePhotoZip(coverJpeg, movBytes, baseName, assetId, scene.width, scene.height);

        const bufferCopy = pkg.zipBytes.buffer.slice(
            pkg.zipBytes.byteOffset,
            pkg.zipBytes.byteOffset + pkg.zipBytes.byteLength,
        ) as ArrayBuffer;
        const blob = new Blob([bufferCopy], { type: 'application/zip' });
        options.onProgress?.({ phase: 'packaging', completedFrames: encoded.totalFrames, totalFrames: encoded.totalFrames, percent: 100 });
        return { blob, fileName: pkg.zipFileName, bytes: pkg.zipBytes, assetId };
    } finally {
        disposeFrameAnimationScene(scene);
    }
}

export async function downloadFrameIosLivePhoto(
    track: FrameTrack,
    design: FrameDesign,
    config: FrameAnimationConfig,
    options: {
        language?: 'zh' | 'en';
        signal?: AbortSignal;
        onProgress?: (progress: AnimationExportProgress) => void;
    } = {},
): Promise<{ fileName: string; assetId: string }> {
    const result = await createFrameIosLivePhoto(track, design, config, options);
    triggerBlobDownload(result.blob, result.fileName);
    return { fileName: result.fileName, assetId: result.assetId };
}
