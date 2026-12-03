declare module 'clipper-lib' {
    namespace ClipperLib {
        interface IntPoint { X: number; Y: number }
        type Path = IntPoint[];
        type Paths = Path[];
        class PolyNode {
            Childs(): PolyNode[];
            Contour(): Path;
            IsHole(): boolean;
        }
        class PolyTree extends PolyNode {}
        enum JoinType { jtSquare, jtRound, jtMiter }
        enum EndType { etOpenSquare, etOpenRound, etOpenButt, etClosedLine, etClosedPolygon }
        enum PolyType { ptSubject, ptClip }
        enum ClipType { ctIntersection, ctUnion, ctDifference, ctXor }
        enum PolyFillType { pftEvenOdd, pftNonZero, pftPositive, pftNegative }
        class ClipperOffset {
            constructor(miterLimit?: number, arcTolerance?: number);
            AddPath(path: Path, join: JoinType, end: EndType): void;
            Execute(solution: Paths, delta: number): void;
        }
        class Clipper {
            AddPaths(paths: Paths, type: PolyType, closed: boolean): boolean;
            Execute(type: ClipType, solution: PolyTree, subjectFill: PolyFillType, clipFill: PolyFillType): boolean;
            static CleanPolygons(paths: Paths, distance?: number): Paths;
        }
    }
    export = ClipperLib;
}
