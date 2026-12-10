import { getFrameTypographyLabels } from '$lib/i18n/route-frame-typography';
import {
    computeOverlayMetrics,
    estimateOverlayDifficulty,
    getOverlayElevationPalette,
    getOverlayHudLayoutMetrics,
    type OverlayElevationPaletteDefinition,
    type OverlayHudLayoutMetrics,
    type OverlayMetrics,
    type ResolvedOverlayOptions,
} from './overlay';
import type { FrameDesign, FrameDifficultyPosition, FrameInkMode, FrameLayout, FramePalette, FrameTextEffect, FrameTrack } from './types';

const OVERLAY_SANS_FONT = '"PingFang SC", "Helvetica Neue", "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';
const OVERLAY_MONO_FONT = '"SFMono-Regular", Consolas, "Liberation Mono", monospace';

interface OverlayInkColors {
    primary: string;
    secondary: string;
    halo: string;
    lowAccent: string;
    highAccent: string;
    isLightInk: boolean;
}

function hexLuminance(hex: string): number {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return 0.5;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Sample rendered background pixels inside the HUD box to choose dark or light ink. */
function detectAutoInk(
    context: CanvasRenderingContext2D,
    layout: FrameLayout,
    hud: OverlayHudLayoutMetrics,
    palette: FramePalette,
): boolean {
    const canvas = context.canvas;
    if (!canvas || typeof context.getImageData !== 'function' || !canvas.width || !canvas.height) {
        return hexLuminance(palette.paper) < 0.52;
    }
    try {
        const sx = canvas.width / layout.width;
        const sy = canvas.height / layout.height;
        const px = Math.max(0, Math.floor(hud.x * sx));
        const py = Math.max(0, Math.floor(hud.y * sy));
        const pw = Math.max(1, Math.min(canvas.width - px, Math.ceil(hud.width * sx)));
        const ph = Math.max(1, Math.min(canvas.height - py, Math.ceil(hud.height * sy)));
        const image = context.getImageData(px, py, pw, ph);
        const data = image.data;
        const stepX = Math.max(1, Math.floor(pw / 24));
        const stepY = Math.max(1, Math.floor(ph / 24));
        let luminanceSum = 0;
        let samples = 0;
        for (let row = 0; row < ph; row += stepY) {
            for (let col = 0; col < pw; col += stepX) {
                const offset = (row * pw + col) * 4;
                luminanceSum += (0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]) / 255;
                samples += 1;
            }
        }
        return samples > 0 ? luminanceSum / samples < 0.52 : hexLuminance(palette.paper) < 0.52;
    } catch {
        return hexLuminance(palette.paper) < 0.52;
    }
}

function resolveInkColors(
    context: CanvasRenderingContext2D,
    layout: FrameLayout,
    hud: OverlayHudLayoutMetrics,
    options: ResolvedOverlayOptions,
    palette: FramePalette,
    elevationPalette: OverlayElevationPaletteDefinition,
): OverlayInkColors {
    if (options.inkMode === 'theme') {
        const isLightInk = hexLuminance(palette.ink) > 0.5;
        return {
            primary: palette.ink,
            secondary: palette.muted,
            halo: isLightInk ? 'rgba(10, 14, 20, 0.36)' : 'rgba(255, 255, 255, 0.24)',
            lowAccent: isLightInk ? elevationPalette.lightInkAccents[0] : elevationPalette.darkInkAccents[0],
            highAccent: isLightInk ? elevationPalette.lightInkAccents[1] : elevationPalette.darkInkAccents[1],
            isLightInk,
        };
    }
    const isLightInk = options.inkMode === 'light'
        ? true
        : options.inkMode === 'dark'
            ? false
            : detectAutoInk(context, layout, hud, palette);

    if (isLightInk) {
        return {
            primary: '#FFFFFF',
            secondary: 'rgba(255, 255, 255, 0.88)',
            halo: 'rgba(10, 14, 20, 0.42)',
            lowAccent: elevationPalette.lightInkAccents[0],
            highAccent: elevationPalette.lightInkAccents[1],
            isLightInk: true,
        };
    }
    return {
        primary: '#1A1F26',
        secondary: 'rgba(26, 31, 38, 0.82)',
        halo: 'rgba(255, 255, 255, 0.28)',
        lowAccent: elevationPalette.darkInkAccents[0],
        highAccent: elevationPalette.darkInkAccents[1],
        isLightInk: false,
    };
}

/** Adapt editorial text ink when the user overrides inkMode ('auto' / 'dark' / 'light'). */
export function resolveEditorialTypographyPalette(
    context: CanvasRenderingContext2D,
    layout: FrameLayout,
    palette: FramePalette,
    inkMode: FrameInkMode,
): FramePalette {
    if (inkMode === 'theme') return palette;
    let isLightInk: boolean;
    if (inkMode === 'light') {
        isLightInk = true;
    } else if (inkMode === 'dark') {
        isLightInk = false;
    } else {
        const sampleBox: OverlayHudLayoutMetrics = {
            x: layout.poster?.margin ?? 14,
            y: 12,
            width: layout.poster?.headingWidth ?? layout.width * 0.75,
            height: 45,
            unit: 1,
            titleY: 36,
            heroY: 36,
            legendY: 36,
            statsTopY: 36,
            statsRowGap: 15,
            statsRows: 0,
            hasTitle: true,
            hasLegend: false,
            hasStats: false,
        };
        isLightInk = detectAutoInk(context, layout, sampleBox, palette);
    }
    if (isLightInk) {
        return {
            ...palette,
            ink: '#FFFFFF',
            muted: 'rgba(255, 255, 255, 0.82)',
            photoMuted: 'rgba(255, 255, 255, 0.86)',
            grid: 'rgba(255, 255, 255, 0.26)',
        };
    }
    return {
        ...palette,
        ink: '#171A20',
        muted: 'rgba(23, 26, 32, 0.74)',
        photoMuted: 'rgba(23, 26, 32, 0.78)',
        grid: 'rgba(23, 26, 32, 0.22)',
    };
}

export interface TextEffectConfig {
    effect: FrameTextEffect;
    strength: number;
    isLightInk: boolean;
    scale: number;
}

function drawCrispText(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    fillStyle: string,
    haloStyle: string,
    haloWidth: number,
    textEffect?: TextEffectConfig,
): void {
    const mode = textEffect?.effect ?? 'stroke';
    const strength = Math.min(1, Math.max(0, (textEffect?.strength ?? 55) / 100));
    if (mode === 'stroke' && strength > 0 && haloWidth > 0 && typeof context.strokeText === 'function') {
        context.save();
        const strokeAlpha = 0.25 + 0.65 * strength;
        context.strokeStyle = textEffect
            ? (textEffect.isLightInk ? `rgba(10, 14, 20, ${strokeAlpha.toFixed(3)})` : `rgba(255, 255, 255, ${strokeAlpha.toFixed(3)})`)
            : haloStyle;
        context.lineWidth = haloWidth * (0.28 + 0.72 * strength);
        context.lineJoin = 'round';
        context.strokeText(text, x, y);
        context.restore();
    }
    if (mode === 'shadow' && strength > 0) {
        const s = textEffect?.scale ?? 1;
        context.save();
        const shadowAlpha = 0.22 + 0.62 * strength;
        context.shadowColor = textEffect?.isLightInk
            ? `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`
            : `rgba(255, 255, 255, ${Math.min(0.92, shadowAlpha + 0.1).toFixed(3)})`;
        context.shadowBlur = (1.2 + 2.8 * strength) * s;
        context.shadowOffsetX = 0;
        context.shadowOffsetY = (0.3 + 0.65 * strength) * s;
        context.fillStyle = fillStyle;
        context.fillText(text, x, y);
        context.restore();
        return;
    }
    context.fillStyle = fillStyle;
    context.fillText(text, x, y);
}

function fitOverlayText(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    fontSize: number,
    weight: number,
    fillStyle: string,
    haloStyle: string,
    haloWidth: number,
    family = OVERLAY_SANS_FONT,
    textEffect?: TextEffectConfig,
): number {
    let size = fontSize;
    context.font = `${weight} ${size}px ${family}`;
    while (context.measureText(text).width > maxWidth && size > fontSize * 0.52) {
        size *= 0.93;
        context.font = `${weight} ${size}px ${family}`;
    }
    let output = text;
    while (context.measureText(output).width > maxWidth && output.length > 1) {
        output = output.slice(0, -2) + '…';
    }
    drawCrispText(context, output, x, y, fillStyle, haloStyle, haloWidth, textEffect);
    return context.measureText(output).width;
}

function drawStarPath(
    context: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    outerRadius: number,
    innerRadius: number,
): void {
    context.beginPath();
    for (let index = 0; index < 10; index++) {
        const angle = -Math.PI / 2 + (index * Math.PI) / 5;
        const radius = index % 2 === 0 ? outerRadius : innerRadius;
        const px = cx + Math.cos(angle) * radius;
        const py = cy + Math.sin(angle) * radius;
        if (index === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
    }
    context.closePath();
}

function estimateOverlayTextWidth(text: string, fontSize: number, context?: CanvasRenderingContext2D): number {
    if (context) return context.measureText(text).width;
    let width = 0;
    for (const ch of text) {
        width += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? fontSize * 0.96 : fontSize * 0.56;
    }
    return width;
}

function getOverlayDifficultyCornerBox(layout: FrameLayout): { x: number; y: number; width: number; height: number; rightX: number; baseScale: number } {
    const baseScale = Math.min(layout.width, layout.height) / 210;
    const rightX = layout.width - 8.5 * baseScale;
    const width = 38 * baseScale;
    const height = 14.5 * baseScale;
    const y = 8.5 * baseScale;
    return { x: rightX - width, y, width, height, rightX, baseScale };
}

export interface DifficultyStarBadgeMetrics {
    leftX: number;
    topY: number;
    width: number;
    height: number;
    starY: number;
    captionY: number;
    outerR: number;
    innerR: number;
    pitch: number;
    scale: number;
    level: 1 | 2 | 3 | 4 | 5;
    caption: string;
    bounds: { x: number; y: number; width: number; height: number };
}

/** Shared geometry for both rendering the 5-star difficulty badge and positioning its drag handle. */
export function getDifficultyStarBadgeMetrics(
    track: FrameTrack,
    layout: FrameLayout,
    options: {
        variant: 'editorial' | 'overlay';
        language?: 'zh' | 'en';
        levelOverride?: 1 | 2 | 3 | 4 | 5 | null;
        position?: FrameDifficultyPosition | null;
        context?: CanvasRenderingContext2D;
    },
): DifficultyStarBadgeMetrics {
    const language = options.language ?? 'zh';
    const labels = getFrameTypographyLabels(language);
    const difficulty = estimateOverlayDifficulty(track);
    const level = (options.levelOverride && options.levelOverride >= 1 && options.levelOverride <= 5
        ? options.levelOverride
        : difficulty.level) as 1 | 2 | 3 | 4 | 5;
    const levelLabel = labels.difficultyLevels[level - 1];
    const caption = `${labels.difficulty} · ${levelLabel}`;

    const isEditorial = options.variant === 'editorial';
    const scale = isEditorial
        ? (layout.poster?.scale ?? layout.width / 210)
        : getOverlayDifficultyCornerBox(layout).baseScale;
    const outerR = (isEditorial ? 2.55 : 2.9) * scale;
    const innerR = outerR * 0.45;
    const pitch = (isEditorial ? 6.1 : 6.7) * scale;
    const starsWidth = outerR * 2 + 4 * pitch;
    const captionSize = (isEditorial ? 3.5 : 3.7) * scale;
    if (options.context) {
        options.context.font = `${isEditorial ? 700 : 600} ${captionSize}px ${OVERLAY_SANS_FONT}`;
    }
    const blockWidth = Math.max(starsWidth, estimateOverlayTextWidth(caption, captionSize, options.context));

    let defaultLeftX: number;
    let defaultTopY: number;
    let blockHeight: number;
    let starOffsetFromTop: number;
    let captionOffsetFromTop: number;

    if (isEditorial) {
        const margin = layout.poster?.margin ?? 14 * scale;
        const rightX = layout.width - margin;
        const headingY = layout.poster?.headingY ?? 36 * scale;
        const starY = headingY - 2.6 * scale;
        const captionY = starY - 5.2 * scale;
        defaultLeftX = rightX - blockWidth;
        defaultTopY = captionY - captionSize * 0.95;
        blockHeight = (starY + outerR) - defaultTopY;
        starOffsetFromTop = starY - defaultTopY;
        captionOffsetFromTop = captionY - defaultTopY;
    } else {
        const box = getOverlayDifficultyCornerBox(layout);
        const starY = box.y + outerR + 0.8 * scale;
        const captionY = starY + outerR + 5.2 * scale;
        defaultLeftX = box.rightX - blockWidth;
        defaultTopY = box.y;
        blockHeight = (captionY + captionSize * 0.25) - defaultTopY;
        starOffsetFromTop = starY - defaultTopY;
        captionOffsetFromTop = captionY - defaultTopY;
    }

    const edgePad = 3.5 * scale;
    const maxLeftX = Math.max(edgePad, layout.width - edgePad - blockWidth);
    const maxTopY = Math.max(edgePad, layout.height - edgePad - blockHeight);
    const hasCustomPos = options.position != null
        && Number.isFinite(options.position.x)
        && Number.isFinite(options.position.y);
    const leftX = hasCustomPos
        ? Math.min(maxLeftX, Math.max(edgePad, options.position!.x * layout.width))
        : defaultLeftX;
    const topY = hasCustomPos
        ? Math.min(maxTopY, Math.max(edgePad, options.position!.y * layout.height))
        : defaultTopY;

    const hitPadX = 2.4 * scale;
    const hitPadY = 2.0 * scale;
    const normX = Math.min(1, Math.max(0, (leftX - hitPadX) / Math.max(1, layout.width)));
    const normY = Math.min(1, Math.max(0, (topY - hitPadY) / Math.max(1, layout.height)));
    const normRight = Math.min(1, Math.max(normX, (leftX + blockWidth + hitPadX) / Math.max(1, layout.width)));
    const normBottom = Math.min(1, Math.max(normY, (topY + blockHeight + hitPadY) / Math.max(1, layout.height)));

    return {
        leftX,
        topY,
        width: blockWidth,
        height: blockHeight,
        starY: topY + starOffsetFromTop,
        captionY: topY + captionOffsetFromTop,
        outerR,
        innerR,
        pitch,
        scale,
        level,
        caption,
        bounds: {
            x: normX,
            y: normY,
            width: Math.max(0.08, normRight - normX),
            height: Math.max(0.04, normBottom - normY),
        },
    };
}

/** Crisp 5-star difficulty indicator shared by editorial posters and photo overlays (draggable via position). */
export function drawDifficultyStarBadge(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    layout: FrameLayout,
    palette: FramePalette,
    options: {
        variant: 'editorial' | 'overlay';
        language?: 'zh' | 'en';
        isLightInk?: boolean;
        textEffect?: TextEffectConfig;
        levelOverride?: 1 | 2 | 3 | 4 | 5 | null;
        position?: FrameDifficultyPosition | null;
    },
): void {
    context.save();
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    context.lineJoin = 'round';

    const metrics = getDifficultyStarBadgeMetrics(track, layout, {
        variant: options.variant,
        language: options.language,
        levelOverride: options.levelOverride,
        position: options.position,
        context,
    });
    const { leftX, starY, captionY, outerR, innerR, pitch, scale, level, caption } = metrics;

    if (options.variant === 'editorial') {
        context.font = `700 ${3.5 * scale}px ${OVERLAY_SANS_FONT}`;
        context.fillStyle = palette.muted;
        context.fillText(caption, leftX, captionY);

        for (let index = 0; index < 5; index++) {
            const filled = index < level;
            const cx = leftX + outerR + index * pitch;
            drawStarPath(context, cx, starY, outerR, innerR);
            if (filled) {
                context.fillStyle = palette.accent;
                context.fill();
            } else {
                context.fillStyle = palette.grid;
                context.globalAlpha = 0.55;
                context.fill();
                context.globalAlpha = 1;
                context.strokeStyle = palette.muted;
                context.lineWidth = 0.28 * scale;
                context.stroke();
            }
        }
        context.restore();
        return;
    }

    const s = scale;
    const isLight = options.isLightInk ?? false;
    const fillGold = isLight ? '#FFD24C' : '#F5A300';
    const goldStroke = isLight ? 'rgba(10, 14, 20, 0.36)' : 'rgba(255, 255, 255, 0.65)';
    const emptyFill = isLight ? 'rgba(255, 255, 255, 0.20)' : 'rgba(26, 31, 38, 0.14)';
    const emptyStroke = isLight ? 'rgba(255, 255, 255, 0.62)' : 'rgba(26, 31, 38, 0.42)';
    const textFill = isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(26, 31, 38, 0.86)';
    const textHalo = isLight ? 'rgba(10, 14, 20, 0.44)' : 'rgba(255, 255, 255, 0.34)';

    context.font = `600 ${3.7 * s}px ${OVERLAY_SANS_FONT}`;
    for (let index = 0; index < 5; index++) {
        const filled = index < level;
        const cx = leftX + outerR + index * pitch;
        drawStarPath(context, cx, starY, outerR, innerR);
        context.fillStyle = filled ? fillGold : emptyFill;
        context.fill();
        context.strokeStyle = filled ? goldStroke : emptyStroke;
        context.lineWidth = (filled ? 0.34 : 0.36) * s;
        context.stroke();
    }

    drawCrispText(context, caption, leftX, captionY, textFill, textHalo, 0.75 * s, options.textEffect);
    context.restore();
}

function drawSunGlyph(
    context: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    color: string,
    strokeWidth: number,
): void {
    context.save();
    context.strokeStyle = color;
    context.lineWidth = strokeWidth;
    context.lineCap = 'round';
    context.beginPath();
    context.arc(cx, cy, radius * 0.52, 0, Math.PI * 2);
    context.stroke();
    for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        context.beginPath();
        context.moveTo(cx + Math.cos(angle) * radius * 0.78, cy + Math.sin(angle) * radius * 0.78);
        context.lineTo(cx + Math.cos(angle) * radius * 1.12, cy + Math.sin(angle) * radius * 1.12);
        context.stroke();
    }
    context.restore();
}

function drawElevationLegend(
    context: CanvasRenderingContext2D,
    hud: OverlayHudLayoutMetrics,
    minElevationM: number,
    maxElevationM: number,
    ink: OverlayInkColors,
    elevationPalette: OverlayElevationPaletteDefinition,
    language: 'zh' | 'en',
    textEffect?: TextEffectConfig,
): void {
    const labels = getFrameTypographyLabels(language);
    const u = hud.unit;
    const y = hud.legendY;
    const fontSize = 3.9 * u;
    const halo = 0.75 * u;
    const dashWidth = 3.1 * u;
    const gap = 1.6 * u;
    const lowRgb = elevationPalette.stops[0][1];
    const highRgb = elevationPalette.stops[elevationPalette.stops.length - 1][1];

    context.save();
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.font = `700 ${fontSize}px ${OVERLAY_SANS_FONT}`;

    const lowLabel = labels.elevationLow;
    const highLabel = labels.elevationHigh;
    const minValue = `${Math.round(minElevationM)} ${labels.elevationUnit}`;
    const maxValue = `${Math.round(maxElevationM)} ${labels.elevationUnit}`;

    let leftCursor = hud.x;
    drawCrispText(context, lowLabel, leftCursor, y, ink.lowAccent, ink.halo, halo, textEffect);
    leftCursor += context.measureText(lowLabel).width + gap;

    // Low-end indicator dash matching ramp start
    context.strokeStyle = `rgb(${lowRgb[0]},${lowRgb[1]},${lowRgb[2]})`;
    context.lineWidth = 0.85 * u;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(leftCursor, y);
    context.lineTo(leftCursor + dashWidth, y);
    context.stroke();
    leftCursor += dashWidth + gap;

    context.font = `600 ${fontSize}px ${OVERLAY_SANS_FONT}`;
    drawCrispText(context, minValue, leftCursor, y, ink.primary, ink.halo, halo, textEffect);
    leftCursor += context.measureText(minValue).width + gap * 1.4;

    // Right side measured backwards from hud.x + hud.width
    let rightCursor = hud.x + hud.width;
    context.font = `700 ${fontSize}px ${OVERLAY_SANS_FONT}`;
    const highWidth = context.measureText(highLabel).width;
    rightCursor -= highWidth;
    drawCrispText(context, highLabel, rightCursor, y, ink.highAccent, ink.halo, halo, textEffect);
    rightCursor -= gap;

    // High-end indicator dash matching ramp end
    context.strokeStyle = `rgb(${highRgb[0]},${highRgb[1]},${highRgb[2]})`;
    context.lineWidth = 0.85 * u;
    context.beginPath();
    context.moveTo(rightCursor - dashWidth, y);
    context.lineTo(rightCursor, y);
    context.stroke();
    rightCursor -= dashWidth + gap;

    context.font = `600 ${fontSize}px ${OVERLAY_SANS_FONT}`;
    const maxWidth = context.measureText(maxValue).width;
    rightCursor -= maxWidth;
    drawCrispText(context, maxValue, rightCursor, y, ink.primary, ink.halo, halo, textEffect);
    rightCursor -= gap * 1.4;

    // Gradient elevation bar in the middle
    const barWidth = rightCursor - leftCursor;
    if (barWidth > 6 * u) {
        const barHeight = 1.45 * u;
        const barY = y - barHeight / 2;
        const gradient = context.createLinearGradient(leftCursor, y, rightCursor, y);
        for (const [offset, [r, g, b]] of elevationPalette.stops) {
            gradient.addColorStop(offset, `rgb(${r},${g},${b})`);
        }
        context.beginPath();
        context.roundRect?.(leftCursor, barY, barWidth, barHeight, barHeight / 2);
        if (!context.roundRect) context.rect(leftCursor, barY, barWidth, barHeight);
        context.fillStyle = gradient;
        context.fill();
    }
    context.restore();
}

function drawEllipticalScrim(
    context: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rgb: readonly [number, number, number],
    stops: ReadonlyArray<readonly [number, number]>,
): void {
    if (rx <= 0 || ry <= 0 || typeof context.createRadialGradient !== 'function') return;
    context.save();
    context.translate(cx, cy);
    context.scale(rx, ry);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [offset, alpha] of stops) {
        gradient.addColorStop(offset, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(4)})`);
    }
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, 1, 0, Math.PI * 2);
    context.fill();
    context.restore();
}

function getOverlayHudState(
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    options: ResolvedOverlayOptions,
    language: 'zh' | 'en',
) {
    const metrics = computeOverlayMetrics(track, options, language);
    const titleText = design.title.trim() || track.name;
    const hasTitle = options.showTitle && titleText.length > 0;
    const hasLegend = options.showElevationLegend
        && metrics.minElevationM !== null
        && metrics.maxElevationM !== null;
    const hud = getOverlayHudLayoutMetrics(layout.width, layout.height, options, hasTitle, hasLegend, design.showStats);
    return { metrics, titleText, hasTitle, hasLegend, hud };
}

/** Resolve light vs dark HUD ink from the raw unmasked background pixels. */
export function resolveOutdoorOverlayLightInk(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    options: ResolvedOverlayOptions,
    language: 'zh' | 'en' = 'zh',
): boolean {
    if (options.inkMode === 'theme') return hexLuminance(palette.ink) > 0.5;
    if (options.inkMode === 'light') return true;
    if (options.inkMode === 'dark') return false;
    const { hud } = getOverlayHudState(track, design, layout, options, language);
    return detectAutoInk(context, layout, hud, palette);
}

/** Soft feathered contrast scrims behind the route and HUD text block. */
export function drawOutdoorOverlayScrim(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    options: ResolvedOverlayOptions,
    isLightInk: boolean,
    strength: number,
    includeRoute = true,
    includeTypography = true,
    language: 'zh' | 'en' = 'zh',
): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
    if (clamped <= 0) return;

    context.save();
    context.beginPath();
    context.rect(0, 0, layout.width, layout.height);
    context.clip();

    // Soft dark radial cushion behind the route so white halo + elevation ramp pop on any background
    if (includeRoute) {
        const segments = (track.displaySegments ?? track.segments).filter((segment) => segment.length >= 2);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const segment of segments) {
            for (const point of segment) {
                const p = layout.project(point);
                minX = Math.min(minX, p.x);
                maxX = Math.max(maxX, p.x);
                minY = Math.min(minY, p.y);
                maxY = Math.max(maxY, p.y);
            }
        }
        if (Number.isFinite(minX)) {
            const shortEdge = Math.min(layout.width, layout.height);
            const routeW = Math.max(shortEdge * 0.16, maxX - minX);
            const routeH = Math.max(shortEdge * 0.16, maxY - minY);
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            drawEllipticalScrim(
                context,
                cx,
                cy,
                routeW * 0.78 + shortEdge * 0.08,
                routeH * 0.78 + shortEdge * 0.08,
                [10, 14, 20],
                [
                    [0, 0.44 * clamped],
                    [0.52, 0.28 * clamped],
                    [0.82, 0.09 * clamped],
                    [1, 0],
                ],
            );
        }
    }

    // Soft contrast cushion behind the HUD text block (light mist for dark ink, deep shade for light ink)
    if (includeTypography) {
        const { hud } = getOverlayHudState(track, design, layout, options, language);
        const hudRgb: readonly [number, number, number] = isLightInk ? [10, 14, 20] : [248, 250, 252];
        const peakAlpha = isLightInk ? 0.64 : 0.76;
        drawEllipticalScrim(
            context,
            hud.x + hud.width * 0.48,
            hud.y + hud.height * 0.50,
            hud.width * 0.84,
            hud.height * 0.94,
            hudRgb,
            [
                [0, peakAlpha * clamped],
                [0.54, peakAlpha * 0.68 * clamped],
                [0.82, peakAlpha * 0.24 * clamped],
                [1, 0],
            ],
        );
        if (design.showDifficulty) {
            const box = getOverlayDifficultyCornerBox(layout);
            drawEllipticalScrim(
                context,
                box.x + box.width * 0.55,
                box.y + box.height * 0.48,
                box.width * 0.96,
                box.height * 1.18,
                hudRgb,
                [
                    [0, peakAlpha * 0.82 * clamped],
                    [0.55, peakAlpha * 0.48 * clamped],
                    [0.85, peakAlpha * 0.14 * clamped],
                    [1, 0],
                ],
            );
        }
    }

    context.restore();
}

export interface OverlayHudSections {
    title?: boolean;
    hero?: boolean;
    legend?: boolean;
    stats?: boolean;
    difficulty?: boolean;
    watermark?: boolean;
}

/** Render the compact top-left outdoor HUD directly over the photo or map background. */
export function drawOutdoorOverlayHud(
    context: CanvasRenderingContext2D,
    track: FrameTrack,
    design: FrameDesign,
    layout: FrameLayout,
    palette: FramePalette,
    options: ResolvedOverlayOptions,
    language: 'zh' | 'en' = 'zh',
    resolvedLightInk?: boolean,
    sections?: OverlayHudSections,
    metricsOverride?: OverlayMetrics,
): void {
    const drawTitleSection = sections?.title ?? true;
    const drawHeroSection = sections?.hero ?? true;
    const drawLegendSection = sections?.legend ?? true;
    const drawStatsSection = sections?.stats ?? true;
    const drawDifficultySection = sections?.difficulty ?? true;
    const drawWatermarkSection = sections?.watermark ?? true;
    const state = getOverlayHudState(track, design, layout, options, language);
    const { titleText, hasTitle, hasLegend, hud } = state;
    const metrics = metricsOverride ?? state.metrics;
    const elevationPalette = getOverlayElevationPalette(options.elevationPalette);
    const ink = resolveInkColors(
        context,
        layout,
        hud,
        options.inkMode === 'theme' || resolvedLightInk === undefined
            ? options
            : { ...options, inkMode: resolvedLightInk ? 'light' : 'dark' },
        palette,
        elevationPalette,
    );
    const u = hud.unit;
    const textEffect: TextEffectConfig = {
        effect: options.textEffect,
        strength: options.textEffectStrength,
        isLightInk: ink.isLightInk,
        scale: u,
    };

    context.save();
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';

    // Row 0: Optional route title
    if (drawTitleSection && hasTitle) {
        fitOverlayText(
            context,
            titleText,
            hud.x,
            hud.titleY,
            hud.width,
            10.2 * u,
            700,
            ink.primary,
            ink.halo,
            1.1 * u,
            OVERLAY_SANS_FONT,
            textEffect,
        );
    }

    // Row 1: Hero distance + right-aligned date/weather metadata
    if (drawHeroSection) {
        const heroValueSize = 20.5 * u;
        const heroUnitSize = 7.4 * u;
        context.font = `800 ${heroValueSize}px ${OVERLAY_SANS_FONT}`;
        const valueWidth = context.measureText(metrics.distanceText).width;
        context.font = `700 ${heroUnitSize}px ${OVERLAY_SANS_FONT}`;
        const unitWidth = context.measureText(metrics.distanceUnit).width;
        const heroTotalWidth = valueWidth + 1.4 * u + unitWidth;
        const maxHeroWidth = hud.width * 0.64;
        const heroScale = heroTotalWidth > maxHeroWidth ? maxHeroWidth / heroTotalWidth : 1;

        context.font = `800 ${heroValueSize * heroScale}px ${OVERLAY_SANS_FONT}`;
        drawCrispText(context, metrics.distanceText, hud.x, hud.heroY, ink.primary, ink.halo, 1.3 * u, textEffect);
        const drawnValueWidth = context.measureText(metrics.distanceText).width;

        context.font = `700 ${heroUnitSize * heroScale}px ${OVERLAY_SANS_FONT}`;
        drawCrispText(context, metrics.distanceUnit, hud.x + drawnValueWidth + 1.3 * u, hud.heroY - 0.3 * u, ink.primary, ink.halo, 0.9 * u, textEffect);

        const metaLeft = hud.x + drawnValueWidth + 1.3 * u + context.measureText(metrics.distanceUnit).width + 4.5 * u;
        const metaAvailable = Math.max(16 * u, hud.x + hud.width - metaLeft);
        if (metrics.weatherText) {
            const line1Y = hud.heroY - 9.2 * u;
            const line2Y = hud.heroY - 1.4 * u;
            if (metrics.dateLabel) {
                fitOverlayText(context, metrics.dateLabel, metaLeft, line1Y, metaAvailable, 4.4 * u, 600, ink.primary, ink.halo, 0.75 * u, OVERLAY_SANS_FONT, textEffect);
            }
            const iconRadius = 2.0 * u;
            drawSunGlyph(context, metaLeft + iconRadius, line2Y - 1.5 * u, iconRadius, ink.primary, 0.42 * u);
            fitOverlayText(context, metrics.weatherText, metaLeft + iconRadius * 2.7, line2Y, Math.max(10 * u, metaAvailable - iconRadius * 2.7), 4.4 * u, 600, ink.primary, ink.halo, 0.75 * u, OVERLAY_SANS_FONT, textEffect);
        } else if (metrics.dateLabel) {
            context.save();
            context.textAlign = 'right';
            fitOverlayText(context, metrics.dateLabel, hud.x + hud.width, hud.heroY - 2.6 * u, metaAvailable, 4.5 * u, 500, ink.secondary, ink.halo, 0.75 * u, OVERLAY_SANS_FONT, textEffect);
            context.restore();
        }
    }

    // Row 2: Elevation colour-scale bar
    if (drawLegendSection && hasLegend && metrics.minElevationM !== null && metrics.maxElevationM !== null) {
        drawElevationLegend(context, hud, metrics.minElevationM, metrics.maxElevationM, ink, elevationPalette, language, textEffect);
    }

    // Row 3 & 4: Adaptive 1–2 row compact metrics grid (up to 6 selected stats)
    if (drawStatsSection && design.showStats && metrics.stats.length > 0) {
        const cols = Math.min(3, metrics.stats.length);
        const colWidth = hud.width / cols;
        metrics.stats.forEach((stat, index) => {
            const row = Math.floor(index / 3);
            const col = index % 3;
            const rowCount = row === 0 ? Math.min(3, metrics.stats.length) : metrics.stats.length - 3;
            const activeColWidth = rowCount < 3 && metrics.stats.length <= 3 ? hud.width / rowCount : colWidth;
            const centerX = hud.x + col * activeColWidth + activeColWidth / 2;
            const valueY = hud.statsTopY + row * hud.statsRowGap + 5.8 * u;
            const labelY = valueY + 5.6 * u;
            const maxCellWidth = activeColWidth - 2.4 * u;

            const valueSize = 5.9 * u;
            const unitSize = 3.4 * u;
            context.font = `700 ${valueSize}px ${OVERLAY_SANS_FONT}`;
            const rawValWidth = context.measureText(stat.value).width;
            context.font = `600 ${unitSize}px ${OVERLAY_SANS_FONT}`;
            const rawUnitWidth = stat.unit ? context.measureText(stat.unit).width + 0.9 * u : 0;
            const cellScale = rawValWidth + rawUnitWidth > maxCellWidth
                ? maxCellWidth / Math.max(0.001, rawValWidth + rawUnitWidth)
                : 1;

            context.font = `700 ${valueSize * cellScale}px ${OVERLAY_SANS_FONT}`;
            const valW = context.measureText(stat.value).width;
            context.font = `600 ${unitSize * cellScale}px ${OVERLAY_SANS_FONT}`;
            const unitW = stat.unit ? context.measureText(stat.unit).width + 0.8 * u * cellScale : 0;
            const startX = centerX - (valW + unitW) / 2;

            context.textAlign = 'left';
            context.font = `700 ${valueSize * cellScale}px ${OVERLAY_SANS_FONT}`;
            drawCrispText(context, stat.value, startX, valueY, ink.primary, ink.halo, 0.85 * u, textEffect);
            if (stat.unit) {
                context.font = `600 ${unitSize * cellScale}px ${OVERLAY_SANS_FONT}`;
                drawCrispText(context, stat.unit, startX + valW + 0.8 * u * cellScale, valueY - 0.15 * u, ink.primary, ink.halo, 0.65 * u, textEffect);
            }

            context.textAlign = 'center';
            fitOverlayText(context, stat.label, centerX, labelY, maxCellWidth, 3.55 * u, 500, ink.secondary, ink.halo, 0.65 * u, OVERLAY_SANS_FONT, textEffect);
        });
    }

    // Optional star difficulty badge
    if (drawDifficultySection && design.showDifficulty) {
        drawDifficultyStarBadge(context, track, layout, palette, {
            variant: 'overlay',
            language,
            isLightInk: ink.isLightInk,
            textEffect,
            levelOverride: design.difficultyLevel,
            position: design.difficultyPosition,
        });
    }

    // Subtle corner watermark
    if (drawWatermarkSection) {
        const baseScale = Math.min(layout.width, layout.height) / 210;
        context.textAlign = 'right';
        context.textBaseline = 'alphabetic';
        context.font = `400 ${2.4 * baseScale}px ${OVERLAY_MONO_FONT}`;
        drawCrispText(
            context,
            'TRACEBLOOM',
            layout.width - 7 * baseScale,
            layout.height - 6 * baseScale,
            ink.isLightInk ? 'rgba(255,255,255,0.45)' : 'rgba(24,30,38,0.38)',
            ink.halo,
            0.35 * baseScale,
            textEffect,
        );
    }

    context.restore();
}
