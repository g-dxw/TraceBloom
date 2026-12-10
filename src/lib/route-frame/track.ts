import { DOMParser, type Element as XmlElement } from '@xmldom/xmldom';
import gulangyuDefault from './gulangyu-default.json';
import { computeFrameTrackStatistics } from './metrics';
import { getFramePosterCanvasLayout } from './canvas';
import { extractGpxTrackPhotos, extractKmlTrackPhotos } from './track-photos';
import type { FrameComposition, FrameLayout, FramePoint, FramePosterRatio, FrameSize, FrameTrack, FrameTrackPhoto, FrameTrackWaypoint } from './types';

const MAX_POINTS = 50_000;
const EARTH_RADIUS_M = 6_371_008.8;
const MERCATOR_LIMIT = 85.05112878;
type StoredFrameTrack = Omit<FrameTrack, 'name' | 'segments' | 'measurementSegments' | 'displaySegments' | 'isSample'> & {
    segments: [number, number, number | null][][];
    measurementSegments?: [number, number, number | null][][];
    displayIndices: number[][];
};
type FileMeasurements = Partial<Pick<FrameTrack,
    'distanceKm' | 'distanceSource' | 'durationSeconds' | 'durationSource' | 'elapsedSeconds' | 'recordingTimes'>>;

function children(element: XmlElement, name: string): XmlElement[] {
    const result: XmlElement[] = [];
    for (let node = element.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 1 && (node as XmlElement).localName === name) {
            result.push(node as XmlElement);
        }
    }
    return result;
}

function child(element: XmlElement, name: string): XmlElement | undefined {
    return children(element, name)[0];
}

function textOf(element: XmlElement | undefined): string {
    return element?.textContent?.trim() ?? '';
}

function numberOf(value: string | null | undefined): number | null {
    if (!value?.trim()) return null;
    const trimmed = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : null;
}

/** 2bulu's KML activity summary uses milliseconds, including its pause timer. */
function tbuluMeasurements(document: XmlElement): FileMeasurements {
    if (!/^TbuluKmlVersion\d+$/i.test(document.getAttribute('id') ?? '')) return {};
    const extended = child(document, 'ExtendedData');
    if (!extended) return {};
    const entries = children(extended, 'Data');
    const milliseconds = (name: string): number | null => {
        const fields = entries.filter((entry) => entry.getAttribute('name') === name);
        const value = fields.length === 1 ? numberOf(textOf(child(fields[0], 'value'))) : null;
        return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
    };
    const measurements: FileMeasurements = {};
    const start = milliseconds('BeginTime'), end = milliseconds('EndTime');
    if (start !== null && end !== null && start <= end
        && Number.isFinite(new Date(start).getTime()) && Number.isFinite(new Date(end).getTime())) {
        measurements.recordingTimes = { start, end };
    }
    const elapsed = milliseconds('TimeUsed'), pause = milliseconds('PauseTime');
    if (elapsed !== null) {
        measurements.elapsedSeconds = elapsed / 1000;
        // TimeUsed alone includes stops and is not an exercise timer. Missing
        // pause data must leave timed-point estimation (or unknown time) intact.
        if (pause !== null && pause <= elapsed) {
            measurements.durationSeconds = (elapsed - pause) / 1000;
            measurements.durationSource = 'file';
        }
    }
    return measurements;
}

function point(latText: string | null, lonText: string | null, elevationText: string, timeText: string): FramePoint {
    const lat = numberOf(latText);
    const lon = numberOf(lonText);
    if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        throw new Error('FRAME_INVALID_COORDINATE');
    }
    const elevation = numberOf(elevationText);
    const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timeText) ? Date.parse(timeText) : NaN;
    return {
        lat,
        lon,
        // Match DEM validity so an invalid file value cannot survive in the
        // canonical climb/range when elevation fallback is unavailable.
        elevation: elevation !== null && elevation >= -12_000 && elevation <= 10_000 ? elevation : null,
        time: Number.isFinite(timestamp) ? timestamp : null,
    };
}

function radians(value: number): number {
    return value * Math.PI / 180;
}

export function frameDistanceMeters(a: Pick<FramePoint, 'lat' | 'lon'>, b: Pick<FramePoint, 'lat' | 'lon'>): number {
    const sinLat = Math.sin(radians(b.lat - a.lat) / 2);
    const sinLon = Math.sin(radians(b.lon - a.lon) / 2);
    const h = sinLat * sinLat + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * sinLon * sinLon;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

/** Keep exercise duration separate from the recording's elapsed time. */
export function getFrameDisplayDurationSeconds(track: Pick<FrameTrack, 'durationSeconds' | 'elapsedSeconds'>): number | null {
    const seconds = track.durationSeconds;
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function buildTrack(name: string, inputSegments: FramePoint[][], isSample = false): FrameTrack {
    const segments = inputSegments.filter((segment) => segment.length > 0);
    const pointCount = segments.reduce((total, segment) => total + segment.length, 0);
    if (pointCount < 2) throw new Error('FRAME_NO_POINTS');
    if (pointCount > MAX_POINTS) throw new Error('FRAME_POINT_LIMIT');
    const statistics = computeFrameTrackStatistics(segments);
    return {
        name: name.slice(0, 200), segments, ...statistics, distanceSource: 'coordinates',
        durationSource: statistics.durationSeconds === null ? undefined : 'calculated',
        elevationSource: statistics.minElevation !== null ? 'file' : 'none',
        pointCount, isSample,
    };
}

/** Parse local files without executing markup, resolving entities, or joining independent segments. */
export function parseFrameTrack(source: string, fileName: string): FrameTrack {
    if (source.length > 20 * 1024 * 1024 || new Blob([source]).size > 20 * 1024 * 1024) {
        throw new Error('FRAME_FILE_LIMIT');
    }
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) throw new Error('FRAME_INVALID_XML');
    let root: XmlElement;
    try {
        const document = new DOMParser({ onError: () => { throw new Error('Invalid XML'); } })
            .parseFromString(source.replace(/^\uFEFF/, ''), 'application/xml');
        if (!document.documentElement) throw new Error('No XML root');
        root = document.documentElement;
    } catch {
        throw new Error('FRAME_INVALID_XML');
    }
    const fallbackName = fileName.replace(/\.(?:gpx|tcx|kml|kmz)$/i, '').trim() || 'Route';
    const segments: FramePoint[][] = [];
    let count = 0;
    const addPoint = (segment: FramePoint[], value: FramePoint) => {
        count += 1;
        if (count > MAX_POINTS) throw new Error('FRAME_POINT_LIMIT');
        segment.push(value);
    };
    let name = fallbackName;
    const measurements: FileMeasurements = {};
    const rawWaypoints: FrameTrackWaypoint[] = [];
    let extractedPhotos: FrameTrackPhoto[] = [];
    const addRawWaypoint = (wptName: string, latText: string | null, lonText: string | null, eleText: string) => {
        const cleaned = wptName.trim().slice(0, 40);
        if (!cleaned) return;
        const lat = numberOf(latText);
        const lon = numberOf(lonText);
        if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
        const normalizedName = cleaned.toLowerCase();
        const duplicate = rawWaypoints.some(
            (existing) => existing.name.toLowerCase() === normalizedName && frameDistanceMeters(existing, { lat, lon }) < 30,
        );
        if (duplicate) return;
        const ele = numberOf(eleText);
        rawWaypoints.push({
            name: cleaned,
            lat,
            lon,
            elevation: ele !== null && ele >= -12_000 && ele <= 10_000 ? ele : null,
        });
    };
    if (root.localName === 'gpx') {
        const tracks = children(root, 'trk');
        // GPX has no standard activity timer. Accept explicitly named moving-time
        // summaries in seconds, never generic duration or a description string.
        const movingTime = (owner: XmlElement | undefined): number | null => {
            const extensions = owner && child(owner, 'extensions');
            if (!extensions) return null;
            for (const field of ['movingTimeSeconds', 'moving_time', 'movingTime']) {
                const entry = child(extensions, field);
                const unit = entry?.getAttribute('unit')?.trim().toLowerCase();
                if (unit && !['s', 'sec', 'seconds'].includes(unit)) continue;
                const value = numberOf(textOf(entry));
                if (value !== null && value >= 0) return value;
            }
            return null;
        };
        const wholeDuration = movingTime(child(root, 'metadata')) ?? movingTime(root);
        const records = tracks.some(track => children(track, 'trkseg').some(segment => children(segment, 'trkpt').length))
            ? tracks.filter(track => children(track, 'trkseg').some(segment => children(segment, 'trkpt').length))
            : children(root, 'rte').filter(route => children(route, 'rtept').length);
        const durations = records.map(movingTime);
        const recordedDuration = wholeDuration ?? (durations.length && durations.every(value => value !== null)
            ? durations.reduce<number>((total, value) => total + value!, 0) : null);
        if (recordedDuration !== null && Number.isFinite(recordedDuration)) {
            measurements.durationSeconds = recordedDuration;
            measurements.durationSource = 'file';
        }
        name = textOf(child(child(root, 'metadata') ?? root, 'name')) || textOf(child(tracks[0] ?? root, 'name')) || fallbackName;
        for (const track of tracks) {
            for (const sourceSegment of children(track, 'trkseg')) {
                const segment: FramePoint[] = [];
                for (const p of children(sourceSegment, 'trkpt')) {
                    addPoint(segment, point(p.getAttribute('lat'), p.getAttribute('lon'), textOf(child(p, 'ele')), textOf(child(p, 'time'))));
                }
                segments.push(segment);
            }
        }
        // A route-only GPX is valid; every route remains its own segment.
        if (!segments.some((segment) => segment.length)) {
            for (const route of children(root, 'rte')) {
                const segment: FramePoint[] = [];
                for (const p of children(route, 'rtept')) {
                    addPoint(segment, point(p.getAttribute('lat'), p.getAttribute('lon'), textOf(child(p, 'ele')), textOf(child(p, 'time'))));
                }
                segments.push(segment);
                name = textOf(child(route, 'name')) || name;
            }
        }
        for (const wpt of children(root, 'wpt')) {
            addRawWaypoint(textOf(child(wpt, 'name')), wpt.getAttribute('lat'), wpt.getAttribute('lon'), textOf(child(wpt, 'ele')));
        }
        extractedPhotos = extractGpxTrackPhotos(root);
    } else if (root.localName === 'TrainingCenterDatabase') {
        // Select schema paths explicitly. Courses may coexist with Activities;
        // extension elements with matching local names are not activity records.
        const activities = children(root, 'Activities').flatMap((container) => children(container, 'Activity'));
        const courses = children(root, 'Courses').flatMap((container) => children(container, 'Course'));
        const laps = activities.flatMap((activity) => children(activity, 'Lap'));
        const tracks = activities.length
            ? laps.flatMap((lap) => children(lap, 'Track'))
            : courses.flatMap((course) => children(course, 'Track'));
        if (!activities.length) name = textOf(child(courses[0] ?? root, 'Name')) || fallbackName;
        const summary = (field: string) => {
            if (!laps.length) return null;
            let total = 0;
            for (const lap of laps) {
                const value = numberOf(textOf(child(lap, field)));
                if (value === null || value < 0) return null;
                total += value;
            }
            return Number.isFinite(total) ? total : null;
        };
        const recordedDistance = summary('DistanceMeters');
        const recordedDuration = summary('TotalTimeSeconds');
        if (recordedDistance !== null) {
            measurements.distanceKm = recordedDistance / 1000;
            measurements.distanceSource = 'file';
        }
        if (recordedDuration !== null) {
            measurements.durationSeconds = recordedDuration;
            measurements.durationSource = 'file';
        }
        for (const track of tracks) {
            let segment: FramePoint[] = [];
            for (const p of children(track, 'Trackpoint')) {
                const position = child(p, 'Position');
                // Indoor pauses or records without GPS split the path rather than inventing a bridge.
                if (!position) {
                    if (segment.length) segments.push(segment);
                    segment = [];
                    continue;
                }
                addPoint(segment, point(textOf(child(position, 'LatitudeDegrees')), textOf(child(position, 'LongitudeDegrees')), textOf(child(p, 'AltitudeMeters')), textOf(child(p, 'Time'))));
            }
            if (segment.length) segments.push(segment);
        }
    } else if (root.localName === 'kml') {
        let documentName = '';
        let trackName = '';
        const geometry = (owner: XmlElement) => {
            for (let node = owner.firstChild; node; node = node.nextSibling) {
                if (node.nodeType !== 1) continue;
                const element = node as XmlElement;
                if (element.localName === 'MultiGeometry' || element.localName === 'MultiTrack') {
                    geometry(element);
                } else if (element.localName === 'LineString') {
                    const coordinates = textOf(child(element, 'coordinates'));
                    if (!coordinates) continue;
                    const segment: FramePoint[] = [];
                    for (const tuple of coordinates.replace(/\s*,\s*/g, ',').split(/\s+/)) {
                        // KML stores longitude first, unlike GPX's latitude attribute.
                        const values = tuple.split(',');
                        if (values.length < 2 || values.length > 3) throw new Error('FRAME_INVALID_COORDINATE');
                        addPoint(segment, point(values[1], values[0], values[2] ?? '', ''));
                    }
                    segments.push(segment);
                } else if (element.localName === 'Track') {
                    const coordinates = children(element, 'coord');
                    const times = children(element, 'when');
                    let segment: FramePoint[] = [];
                    for (let index = 0; index < coordinates.length; index++) {
                        const coordinate = textOf(coordinates[index]);
                        // An empty gx:coord is a GPS gap. Keep its time slot, and
                        // never bridge the path or shift subsequent timestamps.
                        if (!coordinate) {
                            if (segment.length) segments.push(segment);
                            segment = [];
                            continue;
                        }
                        const values = coordinate.split(/\s+/);
                        if (values.length < 2 || values.length > 3) throw new Error('FRAME_INVALID_COORDINATE');
                        addPoint(segment, point(values[1], values[0], values[2] ?? '', textOf(times[index])));
                    }
                    if (segment.length) segments.push(segment);
                }
            }
        };
        const features = (owner: XmlElement) => {
            for (let node = owner.firstChild; node; node = node.nextSibling) {
                if (node.nodeType !== 1) continue;
                const element = node as XmlElement;
                if (element.localName === 'Document' || element.localName === 'Folder') {
                    if (element.localName === 'Document') documentName ||= textOf(child(element, 'name'));
                    features(element);
                } else if (element.localName === 'Placemark') {
                    const previousCount = count;
                    geometry(element);
                    const placemarkName = textOf(child(element, 'name'));
                    if (count > previousCount) {
                        trackName ||= placemarkName;
                    } else if (placemarkName) {
                        const pointEl = child(element, 'Point');
                        const coords = pointEl ? textOf(child(pointEl, 'coordinates')) : '';
                        if (coords) {
                            const values = coords.replace(/\s*,\s*/g, ',').split(/\s+/)[0]?.split(',') ?? [];
                            if (values.length >= 2 && values.length <= 3) {
                                addRawWaypoint(placemarkName, values[1], values[0], values[2] ?? '');
                            }
                        }
                    }
                }
            }
        };
        // Point placemarks, polygon rings, descriptions and NetworkLinks are not
        // route geometry. Import only local linework, without fetching links.
        features(root);
        name = documentName || trackName || fallbackName;
        const documents = children(root, 'Document');
        // A whole-activity summary must cover all imported geometry. Never apply
        // one document's timer to unrelated sibling routes or read marker data.
        if (documents.length === 1 && !children(root, 'Folder').length && !children(root, 'Placemark').length) {
            Object.assign(measurements, tbuluMeasurements(documents[0]));
        }
        extractedPhotos = extractKmlTrackPhotos(root).photos;
    } else {
        throw new Error('FRAME_UNSUPPORTED_FORMAT');
    }
    const built = { ...buildTrack(name, segments), ...measurements };
    return {
        ...built,
        ...(rawWaypoints.length ? { waypoints: rawWaypoints } : {}),
        ...(extractedPhotos.length ? { photos: extractedPhotos } : {}),
    };
}

/** User-selected Gulangyu activity, prepared once so the default needs no DEM request. */
export function createSampleTrack(): FrameTrack {
    const { displayIndices, segments: coordinates, measurementSegments: originalCoordinates, ...measurements } = gulangyuDefault as StoredFrameTrack;
    const points = (coordinates: StoredFrameTrack['segments']): FramePoint[][] => coordinates.map((segment) => segment.map(([lat, lon, elevation]) => ({ lat, lon, elevation, time: null })));
    const segments = points(coordinates);
    return {
        ...measurements, name: '厦门 · 鼓浪屿', segments,
        journeyDates: { start: '2026-06-22', end: '2026-06-22' },
        measurementSegments: originalCoordinates ? points(originalCoordinates) : undefined,
        displaySegments: displayIndices.map((indices, segment) => indices.map((index) => segments[segment][index])),
        // Older snapshots contained DEM-calibrated heights without a source field.
        isSample: true, elevationSource: measurements.elevationSource ?? 'terrain',
    };
}

function mercatorY(lat: number): number {
    const clamped = radians(Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, lat)));
    return (1 - Math.log(Math.tan(clamped) + 1 / Math.cos(clamped)) / Math.PI) / 2;
}

function latitudeFromY(y: number): number {
    return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
}

/** Composition coordinates shared by the map, flat route, and raised mesh, independent of colour. */
export function getFrameLayout(track: FrameTrack, size: FrameSize, composition: FrameComposition = 'classic'): FrameLayout {
    const width = size === 'A3' ? 297 : 210;
    const height = size === 'A3' ? 420 : 297;
    const scale = width / 210;
    const fitBoxes: Record<FrameComposition, readonly [number, number, number, number]> = {
        classic: [22, 58, 166, 148],
        summit: [24, 70, 162, 140],
        ridge: [24, 80, 162, 136],
    };
    const [x, y, boxWidth, boxHeight] = fitBoxes[composition];
    const mapRect = { x: x * scale, y: y * scale, width: boxWidth * scale, height: boxHeight * scale };
    return projectFrameLayout(track, { width, height, mapRect });
}

/** Ratio-based posters share map projection while retaining independent typography regions. */
export function getPosterLayout(
    track: FrameTrack,
    ratio: FramePosterRatio,
    composition: FrameComposition = 'classic',
    showStats = true,
    layoutMode: 'auto' | 'stacked' | 'split' = 'auto',
): FrameLayout {
    return projectFrameLayout(track, getFramePosterCanvasLayout(ratio, composition, showStats, layoutMode));
}

export function projectFrameLayout(track: FrameTrack, canvas: Pick<FrameLayout, 'width' | 'height' | 'mapRect' | 'poster'>): FrameLayout {
    const { mapRect } = canvas;
    const points = track.segments.flat();
    if (!points.length) throw new Error('FRAME_NO_POINTS');
    const sortedLongitudes = points.map((p) => ((p.lon % 360) + 360) % 360).sort((a, b) => a - b);
    let largestGap = -1;
    let arcStart = sortedLongitudes[0];
    for (let i = 0; i < sortedLongitudes.length; i += 1) {
        const next = i + 1 < sortedLongitudes.length ? sortedLongitudes[i + 1] : sortedLongitudes[0] + 360;
        const gap = next - sortedLongitudes[i];
        if (gap > largestGap) {
            largestGap = gap;
            arcStart = next % 360;
        }
    }
    const arcLength = 360 - largestGap;
    const centerLongitude = arcStart + arcLength / 2;
    const unwrap = (lon: number) => lon + Math.round((centerLongitude - lon) / 360) * 360;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of points) {
        const x = (unwrap(p.lon) + 180) / 360;
        const y = mercatorY(p.lat);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    // A minimum extent keeps stationary recordings and vertical/horizontal paths finite.
    const worldWidth = Math.max(maxX - minX, 0.000015, (maxY - minY) * mapRect.width / mapRect.height) * 1.01;
    const worldHeight = worldWidth * mapRect.height / mapRect.width;
    const left = centerX - worldWidth / 2;
    const top = centerY - worldHeight / 2;
    return {
        ...canvas,
        project: (p) => ({
            x: mapRect.x + (((unwrap(p.lon) + 180) / 360 - left) / worldWidth) * mapRect.width,
            y: mapRect.y + ((mercatorY(p.lat) - top) / worldHeight) * mapRect.height,
        }),
        bounds: { west: left * 360 - 180, east: (left + worldWidth) * 360 - 180, north: latitudeFromY(top), south: latitudeFromY(top + worldHeight) },
    };
}
