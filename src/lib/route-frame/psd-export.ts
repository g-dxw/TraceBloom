import type { Layer, Psd } from 'ag-psd';
import { FRAME_POSTER_DEFAULT_LONG_EDGE } from './canvas';
import {
    renderFramePosterLayers,
    type FramePosterBlueprintMetadata,
    type FramePosterLayersResult,
} from './poster';
import type { FrameDesign, FrameTrack } from './types';

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
    return value
        .replace(/&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, '>')
        .replace(/&lt;/g, '<')
        .replace(/&amp;/g, '&');
}

/** Wrap structured TraceBloom blueprint JSON into a Photoshop-safe XMP metadata block. */
export function buildBlueprintXmp(metadata: FramePosterBlueprintMetadata): string {
    const payload = escapeXml(JSON.stringify(metadata));
    const title = escapeXml(metadata.title);
    const created = escapeXml(metadata.exportedAt);
    return [
        '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
        '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
        '    <rdf:Description rdf:about=""',
        '      xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
        '      xmlns:dc="http://purl.org/dc/elements/1.1/"',
        '      xmlns:tracebloom="https://tracebloom.app/ns/blueprint/1.0/">',
        `      <xmp:CreatorTool>TraceBloom</xmp:CreatorTool>`,
        `      <xmp:CreateDate>${created}</xmp:CreateDate>`,
        `      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title}</rdf:li></rdf:Alt></dc:title>`,
        `      <tracebloom:blueprint>${payload}</tracebloom:blueprint>`,
        '    </rdf:Description>',
        '  </rdf:RDF>',
        '</x:xmpmeta>',
        '<?xpacket end="w"?>',
    ].join('\n');
}

/** Extract the structured TraceBloom blueprint metadata from a PSD's XMP metadata string. */
export function extractBlueprintMetadataFromXmp(xmp: string | undefined): FramePosterBlueprintMetadata | null {
    if (!xmp) return null;
    const match = xmp.match(/<tracebloom:blueprint>([\s\S]*?)<\/tracebloom:blueprint>/);
    if (!match) return null;
    try {
        const parsed = JSON.parse(unescapeXml(match[1])) as FramePosterBlueprintMetadata;
        if (parsed && parsed.generator === 'TraceBloom' && parsed.version === 1) {
            return parsed;
        }
    } catch {
        return null;
    }
    return null;
}

/** Assemble an ag-psd document tree (bottom-to-top order) from rendered TraceBloom poster layers. */
export function buildPsdDocumentFromLayers(
    rendered: Pick<FramePosterLayersResult, 'width' | 'height' | 'groups' | 'blueprint'> & {
        compositeImageData?: { width: number; height: number; data: Uint8ClampedArray };
        compositeCanvas?: HTMLCanvasElement;
    },
): Psd {
    const children: Layer[] = rendered.groups.map((group) => ({
        name: group.name,
        opened: true,
        blendMode: 'pass through',
        children: group.layers.map((layer) => ({
            name: layer.name,
            left: layer.left,
            top: layer.top,
            right: layer.left + layer.width,
            bottom: layer.top + layer.height,
            opacity: layer.opacity,
            blendMode: 'normal',
            imageData: {
                width: layer.width,
                height: layer.height,
                data: layer.data,
            },
        })),
    }));

    const psd: Psd = {
        width: rendered.width,
        height: rendered.height,
        channels: 3,
        bitsPerChannel: 8,
        colorMode: 3, // RGB
        children,
        imageResources: {
            resolutionInfo: {
                horizontalResolution: rendered.blueprint.canvas.dpi || 300,
                horizontalResolutionUnit: 'PPI',
                widthUnit: 'Inches',
                verticalResolution: rendered.blueprint.canvas.dpi || 300,
                verticalResolutionUnit: 'PPI',
                heightUnit: 'Inches',
            },
            xmpMetadata: buildBlueprintXmp(rendered.blueprint),
        },
    };

    if (rendered.compositeImageData) {
        psd.imageData = rendered.compositeImageData;
    } else if (rendered.compositeCanvas) {
        psd.canvas = rendered.compositeCanvas;
    }

    return psd;
}

/** Dynamically load ag-psd and encode a layered poster into binary PSD bytes. */
export async function serializeFramePosterPsd(
    rendered: Parameters<typeof buildPsdDocumentFromLayers>[0],
): Promise<Uint8Array> {
    const { writePsdUint8Array } = await import('ag-psd');
    const psd = buildPsdDocumentFromLayers(rendered);
    return writePsdUint8Array(psd, {
        noBackground: true,
        generateThumbnail: typeof document !== 'undefined',
    });
}

export interface FramePosterPsdExport {
    blob: Blob;
    fileName: string;
    blueprint: FramePosterBlueprintMetadata;
    layerCount: number;
}

/** Render the current poster into a layered 300 dpi Photoshop (.psd) file with embedded blueprint metadata. */
export async function createFramePosterPsd(
    track: FrameTrack,
    design: FrameDesign,
    language: 'zh' | 'en' = 'zh',
    outputLongEdge = FRAME_POSTER_DEFAULT_LONG_EDGE,
): Promise<FramePosterPsdExport> {
    let mapReady = false;
    let contoursReady = !design.showContours;
    let terrainOverlayReady = !design.showTerrainOverlay || design.terrainShading === 0;
    const rendered = await renderFramePosterLayers(track, design, {
        pixelRatio: 300 / 25.4,
        language,
        outputLongEdge: design.posterRatio ? outputLongEdge : undefined,
        onMapStatus: (status) => { mapReady = status === 'ready'; },
        onContourStatus: (status) => { contoursReady = status === 'ready' || status === 'empty' || (!design.showContours && status === 'off'); },
        onTerrainOverlayStatus: (status) => { terrainOverlayReady = status === 'ready' || status === 'empty' || ((!design.showTerrainOverlay || design.terrainShading === 0) && status === 'off'); },
    });
    try {
        if (design.showMap && !mapReady) throw new Error('FRAME_MAP_UNAVAILABLE');
        if (!contoursReady) throw new Error('FRAME_CONTOURS_UNAVAILABLE');
        if (!terrainOverlayReady) throw new Error('FRAME_TERRAIN_OVERLAY_UNAVAILABLE');

        const compositeContext = rendered.compositeCanvas.getContext('2d', { willReadFrequently: true });
        const compositeImageData = compositeContext?.getImageData(0, 0, rendered.width, rendered.height);
        const bytes = await serializeFramePosterPsd({
            width: rendered.width,
            height: rendered.height,
            groups: rendered.groups,
            blueprint: rendered.blueprint,
            compositeImageData,
            compositeCanvas: compositeImageData ? undefined : rendered.compositeCanvas,
        });
        const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const blob = new Blob([arrayBuffer], { type: 'image/vnd.adobe.photoshop' });
        const format = design.posterRatio?.replace(':', 'x') ?? design.size;
        const baseName = (design.title || track.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 90) || 'route';
        const fileName = `${baseName}-${format}-300dpi.psd`;
        const layerCount = rendered.groups.reduce((sum, group) => sum + group.layers.length, 0);
        return { blob, fileName, blueprint: rendered.blueprint, layerCount };
    } finally {
        rendered.compositeCanvas.width = 0;
        rendered.compositeCanvas.height = 0;
    }
}

export async function downloadFramePosterPsd(
    track: FrameTrack,
    design: FrameDesign,
    language: 'zh' | 'en' = 'zh',
    outputLongEdge = FRAME_POSTER_DEFAULT_LONG_EDGE,
): Promise<{ fileName: string; layerCount: number }> {
    const { blob, fileName, layerCount } = await createFramePosterPsd(track, design, language, outputLongEdge);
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
    return { fileName, layerCount };
}
