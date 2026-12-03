import { BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three';
import ClipperLib from 'clipper-lib';
import type { FrameTerrainTriangulation } from './terrain-surface';
import type { FrameLayout, FrameTrack } from './types';

export interface ReliefOptions {
    relief: number;
    routeWidth: number;
    /** Optional final terrain surface in page millimetres; route thickness stays uniform. */
    surfaceHeightAt?: (x: number, y: number) => number;
    /** Cut each route face along the uploaded DEM triangles for exact surface contact. */
    surfaceTriangulation?: FrameTerrainTriangulation;
}

interface ReliefPoint {
    x: number;
    y: number;
    height: number;
}

export interface ReliefMeshData {
    positions: number[];
    indices: number[];
    centreline: ReliefPoint[];
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const MAX_SOURCE_POINTS = 50_000;
export const RELIEF_MAX_CENTRELINE_POINTS = 60_000;
export const RELIEF_MAX_OUTLINE_POINTS = RELIEF_MAX_CENTRELINE_POINTS * 4;
// Every subdivided boundary face adds at most one interior fan vertex.
export const RELIEF_MAX_MESH_VERTICES = RELIEF_MAX_OUTLINE_POINTS * 4;
/** Bound worst-case clipping work independently from the resulting mesh size. */
export const RELIEF_MAX_TERRAIN_CELL_TESTS = 2_000_000;
const CLIPPER_SCALE = 1_000;

interface TerrainMeshBudget { vertices: number; cells: number }

function gridInterval(values: readonly number[], value: number): number {
    let left = 0, right = values.length - 1;
    while (left + 1 < right) {
        const middle = Math.floor((left + right) / 2);
        if (value < values[middle]) right = middle;
        else left = middle;
    }
    return Math.min(values.length - 2, left);
}

/** Clip a convex polygon against a linear half-plane without dropping edge samples. */
function clipTerrainPolygon(points: Vector2[], distance: (point: Vector2) => number): Vector2[] {
    const result: Vector2[] = [];
    for (let index = 0; index < points.length; index++) {
        const a = points[index], b = points[(index + 1) % points.length];
        const da = distance(a), db = distance(b);
        const insideA = da <= 0, insideB = db <= 0;
        if (insideA) result.push(a);
        if (insideA !== insideB) result.push(a.clone().lerp(b, da / (da - db)));
    }
    return result;
}

/**
 * Each output top/bottom face lies entirely within one actual terrain triangle.
 * Matching only boundary vertex heights is insufficient: Earcut may leave a long
 * diagonal through a narrow mountain peak. The shared grid cuts remove that
 * interpolation error. XY deduplication rounds at 1e-7 mm, far below the final
 * Float32 upload precision; top/bottom retain the same constant thickness.
 */
function buildTerrainRouteMesh(
    footprints: Footprint[], layout: FrameLayout, options: ReliefOptions,
    contourPoints: (contour: ClipperLib.Path, hole: boolean) => Vector2[],
    budget: TerrainMeshBudget,
): Pick<ReliefMeshData, 'positions' | 'indices'> {
    const grid = options.surfaceTriangulation!;
    const { xs, ys } = grid;
    if (xs.length < 2 || ys.length < 2 || grid.diagonal !== 'top-right-to-bottom-left' ||
        ![xs, ys].every(values => values.every((value, index) => Number.isFinite(value) && (!index || value > values[index - 1])))) {
        throw new Error('FRAME_TERRAIN_ROUTE_GRID');
    }
    const vertices: Vector2[] = [];
    const lookup = new Map<string, number>();
    const topFaces: number[] = [];
    const vertex = (point: Vector2) => {
        const x = Math.round(point.x * 1e7) / 1e7, y = Math.round(point.y * 1e7) / 1e7;
        const key = `${x},${y}`;
        const existing = lookup.get(key);
        if (existing !== undefined) return existing;
        if (budget.vertices + 2 > RELIEF_MAX_MESH_VERTICES) throw new Error('FRAME_TERRAIN_ROUTE_LIMIT');
        budget.vertices += 2;
        const index = vertices.length;
        vertices.push(new Vector2(x, y));
        lookup.set(key, index);
        return index;
    };
    const addPolygon = (points: Vector2[]) => {
        const loop: number[] = [];
        for (const point of points) {
            const index = vertex(point);
            if (loop.at(-1) !== index) loop.push(index);
        }
        if (loop.length > 1 && loop[0] === loop.at(-1)) loop.pop();
        if (loop.length < 3) return;
        let area = 0;
        for (let index = 0; index < loop.length; index++) {
            const a = vertices[loop[index]], b = vertices[loop[(index + 1) % loop.length]];
            area += a.x * b.y - b.x * a.y;
        }
        if (Math.abs(area) < 1e-12) return;
        if (area < 0) loop.reverse();
        // A centre fan preserves collinear grid intersections shared by adjacent
        // clipped polygons, avoiding T-junctions and maintaining a closed solid.
        const centre = vertex(loop.reduce((sum, index) => sum.add(vertices[index]), new Vector2()).multiplyScalar(1 / loop.length));
        for (let index = 0; index < loop.length; index++) {
            const a = loop[index], b = loop[(index + 1) % loop.length];
            if (centre !== a && centre !== b) topFaces.push(centre, a, b);
        }
    };
    for (const footprint of footprints) {
        const outer = contourPoints(footprint.outer, false);
        const holes = footprint.holes.map(hole => contourPoints(hole, true));
        const points = [outer, ...holes].flat();
        const integerContour = (contour: Vector2[]) => contour.map(point =>
            new Vector2(Math.round(point.x * CLIPPER_SCALE), Math.round(point.y * CLIPPER_SCALE)));
        for (const face of ShapeUtils.triangulateShape(integerContour(outer), holes.map(integerContour))) {
            const triangle = face.map(index => points[index]);
            const pageX = triangle.map(point => point.x + layout.width / 2);
            const pageY = triangle.map(point => layout.height / 2 - point.y);
            const minX = Math.min(...pageX), maxX = Math.max(...pageX), minY = Math.min(...pageY), maxY = Math.max(...pageY);
            if (maxX < xs[0] || minX > xs.at(-1)! || maxY < ys[0] || minY > ys.at(-1)!) continue;
            const firstX = gridInterval(xs, minX), lastX = gridInterval(xs, maxX);
            const firstY = gridInterval(ys, minY), lastY = gridInterval(ys, maxY);
            for (let row = firstY; row <= lastY; row++) for (let column = firstX; column <= lastX; column++) {
                if (++budget.cells > RELIEF_MAX_TERRAIN_CELL_TESTS) throw new Error('FRAME_TERRAIN_ROUTE_LIMIT');
                const left = xs[column] - layout.width / 2, right = xs[column + 1] - layout.width / 2;
                const top = layout.height / 2 - ys[row], bottom = layout.height / 2 - ys[row + 1];
                let clipped = clipTerrainPolygon(triangle, point => left - point.x);
                clipped = clipTerrainPolygon(clipped, point => point.x - right);
                clipped = clipTerrainPolygon(clipped, point => bottom - point.y);
                clipped = clipTerrainPolygon(clipped, point => point.y - top);
                if (clipped.length < 3) continue;
                const diagonal = (point: Vector2) => (point.x - left) / (right - left) + (top - point.y) / (top - bottom) - 1;
                addPolygon(clipTerrainPolygon(clipped, diagonal));
                addPolygon(clipTerrainPolygon(clipped, point => -diagonal(point)));
            }
        }
    }
    const positions: number[] = [], indices: number[] = [];
    const thickness = 1.2 * clamp(options.relief, 0.5, 2);
    for (const point of vertices) positions.push(point.x, point.y,
        options.surfaceHeightAt!(point.x + layout.width / 2, layout.height / 2 - point.y) + thickness);
    for (const point of vertices) positions.push(point.x, point.y,
        options.surfaceHeightAt!(point.x + layout.width / 2, layout.height / 2 - point.y));
    const edges = new Map<string, { a: number; b: number; count: number }>();
    const count = vertices.length;
    for (let index = 0; index < topFaces.length; index += 3) {
        const [a, b, c] = topFaces.slice(index, index + 3);
        indices.push(a, b, c, count + a, count + c, count + b);
        for (const [a, b] of [[topFaces[index], topFaces[index + 1]], [topFaces[index + 1], topFaces[index + 2]], [topFaces[index + 2], topFaces[index]]]) {
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            const existing = edges.get(key);
            if (existing) existing.count++;
            else edges.set(key, { a, b, count: 1 });
        }
    }
    for (const { a, b, count: edgeCount } of edges.values()) {
        if (edgeCount > 2) throw new Error('FRAME_TERRAIN_ROUTE_TOPOLOGY');
        if (edgeCount === 1) indices.push(a + count, b + count, b, a + count, b, a);
    }
    return { positions, indices };
}

interface Footprint {
    outer: ClipperLib.Path;
    holes: ClipperLib.Paths;
}

interface HeightEdge {
    a: ReliefPoint;
    b: ReliefPoint;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

interface HeightNode {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    edges?: HeightEdge[];
    left?: HeightNode;
    right?: HeightNode;
}

/** A spatial hierarchy avoids scanning the complete GPX for every outline sample. */
function heightSampler(points: ReliefPoint[]): (x: number, y: number) => number {
    const unique = new Map<string, HeightEdge>();
    for (let index = 1; index < points.length; index++) {
        let a = points[index - 1];
        let b = points[index];
        if (a.x > b.x || (a.x === b.x && a.y > b.y)) [a, b] = [b, a];
        // Exact retracing at the same elevation needs only one spatial entry.
        const key = `${a.x},${a.y},${a.height}:${b.x},${b.y},${b.height}`;
        if (!unique.has(key)) unique.set(key, {
            a, b, minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
            maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y),
        });
    }
    function build(edges: HeightEdge[]): HeightNode {
        const node: HeightNode = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
        for (const edge of edges) {
            node.minX = Math.min(node.minX, edge.minX);
            node.minY = Math.min(node.minY, edge.minY);
            node.maxX = Math.max(node.maxX, edge.maxX);
            node.maxY = Math.max(node.maxY, edge.maxY);
        }
        if (edges.length <= 8) node.edges = edges;
        else {
            const xAxis = node.maxX - node.minX >= node.maxY - node.minY;
            edges.sort((a, b) => xAxis ? a.minX + a.maxX - b.minX - b.maxX : a.minY + a.maxY - b.minY - b.maxY);
            const middle = Math.floor(edges.length / 2);
            node.left = build(edges.slice(0, middle));
            node.right = build(edges.slice(middle));
        }
        return node;
    }
    const root = build([...unique.values()]);
    return (x, y) => {
        let nearest = Infinity;
        let height = points[0].height;
        const distanceToNode = (node: HeightNode) => {
            const dx = Math.max(node.minX - x, 0, x - node.maxX);
            const dy = Math.max(node.minY - y, 0, y - node.maxY);
            return dx * dx + dy * dy;
        };
        const stack = [root];
        while (stack.length > 0) {
            const node = stack.pop()!;
            if (distanceToNode(node) > nearest + 1e-8) continue;
            if (node.edges) {
                for (const { a, b } of node.edges) {
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const lengthSquared = dx * dx + dy * dy;
                    const fraction = lengthSquared > 0 ? clamp(((x - a.x) * dx + (y - a.y) * dy) / lengthSquared, 0, 1) : 0;
                    const distance = (x - a.x - dx * fraction) ** 2 + (y - a.y - dy * fraction) ** 2;
                    const candidateHeight = a.height + (b.height - a.height) * fraction;
                    if (distance < nearest - 1e-8) height = candidateHeight;
                    else if (Math.abs(distance - nearest) <= 1e-8) height = Math.max(height, candidateHeight);
                    nearest = Math.min(nearest, distance);
                }
            } else if (node.left && node.right) {
                // Visit the nearest child first so distant boxes can be pruned immediately.
                if (distanceToNode(node.left) < distanceToNode(node.right)) stack.push(node.right, node.left);
                else stack.push(node.left, node.right);
            }
        }
        return height;
    };
}

function strokeFootprint(points: ReliefPoint[], width: number, tolerance: number): Footprint[] {
    const offset = new ClipperLib.ClipperOffset(2, width * CLIPPER_SCALE / 128);
    const seen = new Set<string>();
    let path: ClipperLib.Path = [];
    const finish = () => {
        if (path.length >= 2) offset.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
        path = [];
    };
    for (let index = 1; index < points.length; index++) {
        const a = { X: Math.round(points[index - 1].x * CLIPPER_SCALE), Y: Math.round(points[index - 1].y * CLIPPER_SCALE) };
        const b = { X: Math.round(points[index].x * CLIPPER_SCALE), Y: Math.round(points[index].y * CLIPPER_SCALE) };
        const first = `${a.X},${a.Y}`;
        const second = `${b.X},${b.Y}`;
        if (first === second) continue;
        const key = first < second ? `${first}:${second}` : `${second}:${first}`;
        // A round stroke is the union of its edge capsules. Repeated edges add no footprint,
        // and omitting them prevents long out-and-back recordings from bloating Clipper.
        if (seen.has(key)) { finish(); continue; }
        seen.add(key);
        if (path.length === 0) path.push(a);
        path.push(b);
    }
    finish();
    const paths: ClipperLib.Paths = [];
    offset.Execute(paths, width * CLIPPER_SCALE / 2);
    const clean = ClipperLib.Clipper.CleanPolygons(paths, tolerance * CLIPPER_SCALE);
    const union = new ClipperLib.Clipper();
    union.AddPaths(clean.filter((contour) => contour.length >= 3), ClipperLib.PolyType.ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    union.Execute(ClipperLib.ClipType.ctUnion, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
    const result: Footprint[] = [];
    const nodes = [...tree.Childs()];
    while (nodes.length > 0) {
        const node = nodes.pop()!;
        if (!node.IsHole() && node.Contour().length >= 3) result.push({
            outer: node.Contour(),
            holes: node.Childs().filter((child) => child.IsHole() && child.Contour().length >= 3).map((child) => child.Contour()),
        });
        nodes.push(...node.Childs());
    }
    return result;
}

/** Build each GPX segment separately so an interrupted recording never gains a connecting bridge. */
export function buildReliefMeshData(
    track: FrameTrack,
    layout: FrameLayout,
    options: ReliefOptions,
): ReliefMeshData[] {
    const width = clamp(options.routeWidth, 0.8, 3);
    const relief = clamp(options.relief, 0.5, 2);
    let minimum = Infinity;
    let maximum = -Infinity;
    let sourceCount = 0;
    for (const segment of track.segments) for (const point of segment) {
        // Match the parser boundary even if a caller supplies a hand-built FrameTrack.
        if (++sourceCount > MAX_SOURCE_POINTS) throw new Error('FRAME_POINT_LIMIT');
        if (point.elevation === null || !Number.isFinite(point.elevation)) continue;
        minimum = Math.min(minimum, point.elevation);
        maximum = Math.max(maximum, point.elevation);
    }
    if (!Number.isFinite(minimum)) minimum = maximum = 0;
    const range = maximum - minimum;
    const base = 2.4;
    const amplitude = range > 0 ? Math.min(9.5, clamp(range / 40, 2.2, 5.6) * relief) : 0;
    const result: ReliefMeshData[] = [];
    const projectedSegments: ReliefPoint[][] = [];
    let sourceVertexCount = 0;
    let totalLength = 0;

    let displaySourceCount = 0;
    for (const [segmentIndex, segment] of (track.displaySegments ?? track.segments).entries()) {
        displaySourceCount += segment.length;
        if (displaySourceCount > MAX_SOURCE_POINTS) throw new Error('FRAME_POINT_LIMIT');
        const hasCompleteElevation = (track.segments[segmentIndex] ?? segment).every((point) => point.elevation !== null && Number.isFinite(point.elevation));
        const points: ReliefPoint[] = [];
        for (const point of segment) {
            const projected = layout.project(point);
            if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) continue;
            const last = points.at(-1);
            if (last && Math.hypot(projected.x - last.x, projected.y - last.y) < 0.025) continue;
            const elevation = point.elevation;
            points.push({
                x: projected.x,
                y: projected.y,
                height: options.surfaceHeightAt ? options.surfaceHeightAt(projected.x, projected.y) + 1.2 * relief
                    : hasCompleteElevation && elevation !== null && Number.isFinite(elevation) && range > 0
                    ? base + amplitude * clamp((elevation - minimum) / range, 0, 1)
                    : base,
            });
        }
        if (points.length < 2) continue;
        projectedSegments.push(points);
        sourceVertexCount += points.length;
        for (let index = 1; index < points.length; index++) {
            totalLength += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
        }
    }

    // The validated 50k source points fit within this global budget without removing a turn.
    // Extra interpolation is shared by every segment according to the total paper-space arc
    // length, rather than allowing each long edge to create an unbounded number of rings.
    let remainingInsertions = Math.max(0, RELIEF_MAX_CENTRELINE_POINTS - sourceVertexCount);
    const interpolationStep = remainingInsertions > 0
        ? Math.max(1.1, totalLength / remainingInsertions * (1 + Number.EPSILON * 16))
        : Infinity;

    const pending: { points: ReliefPoint[]; centreline: ReliefPoint[]; footprints: Footprint[] }[] = [];
    for (const points of projectedSegments) {
        // Interpolate only real endpoint heights. This also bounds long triangles on sparse tracks.
        const centreline: ReliefPoint[] = [];
        for (let index = 0; index < points.length - 1; index++) {
            const current = points[index];
            const next = points[index + 1];
            const length = Math.hypot(next.x - current.x, next.y - current.y);
            const insertions = Math.min(remainingInsertions, Math.floor(length / interpolationStep));
            const steps = 1 + insertions;
            remainingInsertions -= insertions;
            for (let step = 0; step < steps; step++) {
                const fraction = step / steps;
                centreline.push({
                    x: current.x + (next.x - current.x) * fraction,
                    y: current.y + (next.y - current.y) * fraction,
                    height: options.surfaceHeightAt
                        ? options.surfaceHeightAt(current.x + (next.x - current.x) * fraction, current.y + (next.y - current.y) * fraction) + 1.2 * relief
                        : current.height + (next.height - current.height) * fraction,
                });
            }
        }
        centreline.push(points[points.length - 1]);

        pending.push({ points, centreline, footprints: strokeFootprint(points, width, 0.001) });
    }

    const countOutline = () => pending.reduce((count, entry) => count + entry.footprints.reduce((total, polygon) =>
        total + polygon.outer.length + polygon.holes.reduce((sum, hole) => sum + hole.length, 0), 0), 0);
    let outlineCount = countOutline();
    // Very dense inputs may have more join vertices than the mesh budget allows. Cleaning
    // occurs before the final union, so simplification cannot leave crossing contour edges.
    let tolerance = 0.001;
    while (outlineCount > RELIEF_MAX_OUTLINE_POINTS) {
        tolerance *= 2;
        for (const entry of pending) entry.footprints = strokeFootprint(entry.points, width, tolerance);
        outlineCount = countOutline();
    }
    let outlineLength = 0;
    for (const { footprints } of pending) for (const polygon of footprints) for (const contour of [polygon.outer, ...polygon.holes]) {
        for (let index = 0; index < contour.length; index++) {
            const next = contour[(index + 1) % contour.length];
            outlineLength += Math.hypot(next.X - contour[index].X, next.Y - contour[index].Y) / CLIPPER_SCALE;
        }
    }
    let remainingOutlineInsertions = Math.max(0, RELIEF_MAX_OUTLINE_POINTS - outlineCount);
    const outlineStep = remainingOutlineInsertions > 0
        ? Math.max(1.1, outlineLength / remainingOutlineInsertions * (1 + Number.EPSILON * 16))
        : Infinity;
    const contourPoints = (contour: ClipperLib.Path, hole: boolean): Vector2[] => {
        // Layout uses page coordinates; Three uses +Y upwards, centred on the page.
        const points = contour.map((point) => new Vector2(point.X / CLIPPER_SCALE - layout.width / 2,
            layout.height / 2 - point.Y / CLIPPER_SCALE));
        if ((ShapeUtils.area(points) < 0) !== hole) points.reverse();
        return points;
    };

    const terrainBudget: TerrainMeshBudget = { vertices: 0, cells: 0 };
    for (const { points, centreline, footprints } of pending) {
        if (options.surfaceHeightAt && options.surfaceTriangulation) {
            result.push({ ...buildTerrainRouteMesh(footprints, layout, options, contourPoints, terrainBudget), centreline });
            continue;
        }
        const sampleHeight = options.surfaceHeightAt
            ? (x: number, y: number) => options.surfaceHeightAt!(x, y) + 1.2 * relief
            : heightSampler(points);
        const positions: number[] = [];
        const indices: number[] = [];
        for (const polygon of footprints) {
            const outer = contourPoints(polygon.outer, false);
            const holes = polygon.holes.map((hole) => contourPoints(hole, true));
            const contours = [outer, ...holes];
            const vertices = contours.flat();
            const boundaryEdges = new Map<string, number[]>();
            const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
            const loops: number[][] = [];
            let contourStart = 0;
            for (const contour of contours) {
                const loop: number[] = [];
                for (let index = 0; index < contour.length; index++) {
                    const a = contourStart + index;
                    const b = contourStart + (index + 1) % contour.length;
                    const length = vertices[a].distanceTo(vertices[b]);
                    const insertions = Math.min(remainingOutlineInsertions, Math.floor(length / outlineStep));
                    remainingOutlineInsertions -= insertions;
                    const edge = [a];
                    for (let step = 1; step <= insertions; step++) {
                        edge.push(vertices.length);
                        vertices.push(vertices[a].clone().lerp(vertices[b], step / (insertions + 1)));
                    }
                    loop.push(...edge);
                    edge.push(b);
                    boundaryEdges.set(edgeKey(a, b), edge);
                }
                loops.push(loop);
                contourStart += contour.length;
            }
            const topFaces: number[] = [];
            // Keep Earcut's collinearity predicates in Clipper's integer coordinate space.
            // Converting to millimetres first can turn an exactly collinear hole bridge
            // into a spurious near-zero-area face through floating-point cancellation.
            const integerContour = (contour: Vector2[]) => contour.map((point) =>
                new Vector2(Math.round(point.x * CLIPPER_SCALE), Math.round(point.y * CLIPPER_SCALE)));
            for (const triangle of ShapeUtils.triangulateShape(integerContour(outer), holes.map(integerContour))) {
                let [a, b, c] = triangle;
                const cross = (vertices[b].x - vertices[a].x) * (vertices[c].y - vertices[a].y)
                    - (vertices[b].y - vertices[a].y) * (vertices[c].x - vertices[a].x);
                if (cross === 0) continue;
                if (cross < 0) [b, c] = [c, b];
                const perimeter: number[] = [];
                for (const [from, to] of [[a, b], [b, c], [c, a]]) {
                    const edge = boundaryEdges.get(edgeKey(from, to));
                    if (!edge) perimeter.push(from);
                    else if (edge[0] === from) perimeter.push(...edge.slice(0, -1));
                    else perimeter.push(...edge.slice(1).reverse());
                }
                if (perimeter.length === 3) topFaces.push(a, b, c);
                else {
                    // Triangulate the clean integer contour first. Subdividing a boundary
                    // beforehand lets Earcut drop collinear height samples and opens tiny
                    // seams. A fan inside each original triangle retains every sample.
                    const centre = vertices.length;
                    vertices.push(vertices[a].clone().add(vertices[b]).add(vertices[c]).multiplyScalar(1 / 3));
                    for (let index = 0; index < perimeter.length; index++) {
                        topFaces.push(centre, perimeter[index], perimeter[(index + 1) % perimeter.length]);
                    }
                }
            }
            const vertexCount = vertices.length;
            const start = positions.length / 3;
            for (const vertex of vertices) positions.push(vertex.x, vertex.y,
                sampleHeight(vertex.x + layout.width / 2, layout.height / 2 - vertex.y));
            for (const vertex of vertices) positions.push(vertex.x, vertex.y,
                options.surfaceHeightAt?.(vertex.x + layout.width / 2, layout.height / 2 - vertex.y) ?? 0);
            for (let index = 0; index < topFaces.length; index += 3) {
                const [a, b, c] = topFaces.slice(index, index + 3);
                indices.push(start + a, start + b, start + c,
                    start + vertexCount + a, start + vertexCount + c, start + vertexCount + b);
            }
            for (const loop of loops) {
                for (let index = 0; index < loop.length; index++) {
                    const a = start + loop[index];
                    const b = start + loop[(index + 1) % loop.length];
                    indices.push(a + vertexCount, b + vertexCount, b, a + vertexCount, b, a);
                }
            }
        }
        result.push({ positions, indices, centreline });
    }
    return result;
}

export function createReliefGeometries(track: FrameTrack, layout: FrameLayout, options: ReliefOptions): BufferGeometry[] {
    return buildReliefMeshData(track, layout, options).map((data) => {
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
        geometry.setIndex(data.indices);
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        return geometry;
    });
}
