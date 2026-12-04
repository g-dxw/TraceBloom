export type FrameImageryProviderId = 'tianditu' | 'esri' | 'eox';

/** Public metadata only. Credentials and source URLs stay on the server. */
export interface FrameImageryProvider {
    id: FrameImageryProviderId;
    attribution: string;
    maxZoom: number;
}

export const FRAME_IMAGERY_PROVIDERS: Record<FrameImageryProviderId, FrameImageryProvider> = {
    tianditu: { id: 'tianditu', attribution: '© 天地图', maxZoom: 18 },
    esri: {
        id: 'esri',
        attribution: 'Powered by Esri · Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
        maxZoom: 18,
    },
    eox: {
        id: 'eox',
        attribution: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0',
        // The 2016 mosaic has 10 m source resolution; higher zooms add no detail.
        maxZoom: 14,
    },
};

export function isFrameImageryProviderId(value: unknown): value is FrameImageryProviderId {
    return value === 'tianditu' || value === 'esri' || value === 'eox';
}

/** A source-selection heuristic shared by imagery and elevation, not an administrative boundary. */
export function isFrameChinaBounds(bounds: { west: number; south: number; east: number; north: number }): boolean {
    const { west, south, east, north } = bounds;
    return [west, south, east, north].every(Number.isFinite)
        && west <= east && south <= north
        && west >= 73.5 && east <= 135.1 && south >= 18 && north <= 53.6;
}

export function orderFrameImageryProviders(
    providers: readonly FrameImageryProvider[],
    bounds: { west: number; south: number; east: number; north: number },
): FrameImageryProvider[] {
    const order: FrameImageryProviderId[] = isFrameChinaBounds(bounds) ? ['tianditu', 'esri', 'eox'] : ['esri', 'eox'];
    return order.flatMap(id => {
        const provider = providers.find(item => item.id === id);
        return provider ? [provider] : [];
    });
}
