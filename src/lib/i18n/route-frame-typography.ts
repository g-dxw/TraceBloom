/** Small, explicit-language resources shared by flat posters and frame glass. */
interface FrameTypographyLabels {
    distance: string;
    duration: string;
    pace: string;
    ascent: string;
    elevation: string;
    overlayDuration: string;
    overlayPace: string;
    avgSpeed: string;
    maxSpeed: string;
    maxElevation: string;
    minElevation: string;
    calories: string;
    steps: string;
    difficulty: string;
    difficultyLevels: readonly [string, string, string, string, string];
    elevationLow: string;
    elevationHigh: string;
    startBadge: string;
    endBadge: string;
    distanceUnit: string;
    elevationUnit: string;
    paceUnit: string;
    speedUnit: string;
    caloriesUnit: string;
    stepsUnit: string;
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
        overlayDuration: '运动时长',
        overlayPace: '平均配速',
        avgSpeed: '平均速度',
        maxSpeed: '最快速度',
        maxElevation: '最高海拔',
        minElevation: '最低海拔',
        calories: '消耗热量',
        steps: '步数',
        difficulty: '路线难度',
        difficultyLevels: ['休闲强度', '初级强度', '中级强度', '大强度', '超大强度'],
        elevationLow: '低',
        elevationHigh: '高',
        startBadge: '起',
        endBadge: '终',
        distanceUnit: 'KM',
        elevationUnit: 'M',
        paceUnit: '/KM',
        speedUnit: 'KM/H',
        caloriesUnit: 'KCAL',
        stepsUnit: '步',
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
        overlayDuration: 'TIME',
        overlayPace: 'AVG PACE',
        avgSpeed: 'AVG SPEED',
        maxSpeed: 'MAX SPEED',
        maxElevation: 'MAX ELEV',
        minElevation: 'MIN ELEV',
        calories: 'CALORIES',
        steps: 'STEPS',
        difficulty: 'DIFFICULTY',
        difficultyLevels: ['LEISURE', 'BEGINNER', 'MODERATE', 'HARD', 'EXTREME'],
        elevationLow: 'LOW',
        elevationHigh: 'HIGH',
        startBadge: 'S',
        endBadge: 'E',
        distanceUnit: 'KM',
        elevationUnit: 'M',
        paceUnit: '/KM',
        speedUnit: 'KM/H',
        caloriesUnit: 'KCAL',
        stepsUnit: '',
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
