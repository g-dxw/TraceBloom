/** Small, explicit-language resources shared by flat posters and frame glass. */
interface FrameTypographyLabels {
    distance: string;
    duration: string;
    pace: string;
    ascent: string;
    elevation: string;
    distanceUnit: string;
    elevationUnit: string;
    paceUnit: string;
    elevationSourceTerrain: string;
    elevationSourceFile: string;
    elevationSourceMixed: string;
    sampleRoute: string;
    terrainAttribution: string;
    contourAttribution: string;
}

const labels: Record<'zh' | 'en', Readonly<FrameTypographyLabels>> = {
    zh: {
        distance: '距离',
        duration: '运动时长',
        pace: '配速',
        ascent: '累计爬升',
        elevation: '海拔',
        distanceUnit: 'KM',
        elevationUnit: 'M',
        paceUnit: '/KM',
        elevationSourceTerrain: '高程：公开地形瓦片（Mapzen, AWS Open Data）',
        elevationSourceFile: '高程：轨迹文件 GPX / TCX',
        elevationSourceMixed: '高程：轨迹文件 GPX / TCX + 公开地形补充估算',
        sampleRoute: '原创演示轨迹',
        terrainAttribution: '地形',
        contourAttribution: '等高线',
    },
    en: {
        distance: 'DISTANCE',
        duration: 'TIME',
        pace: 'PACE',
        ascent: 'ELEV GAIN',
        elevation: 'ELEVATION',
        distanceUnit: 'KM',
        elevationUnit: 'M',
        paceUnit: '/KM',
        elevationSourceTerrain: 'Elevation: Terrain Tiles (Mapzen, AWS Open Data)',
        elevationSourceFile: 'Elevation: GPX / TCX',
        elevationSourceMixed: 'Elevation: GPX / TCX + Terrain Tiles (estimated gaps)',
        sampleRoute: 'Synthetic demo route',
        terrainAttribution: 'Terrain',
        contourAttribution: 'Contours',
    },
};

export function getFrameTypographyLabels(language: 'zh' | 'en' = 'en'): Readonly<FrameTypographyLabels> {
    return labels[language];
}
