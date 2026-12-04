import type { FrameTerrainFailure } from './types';

/** Stable, non-sensitive categories; never surface upstream URLs or raw errors. */
export function classifyFrameTerrainFailure(error: unknown): FrameTerrainFailure {
    const detail = error as { name?: string; message?: string; status?: number } | null;
    const message = detail?.message ?? '';
    if (detail?.status === 429) return 'rate-limit';
    if (detail?.status === 408 || detail?.status === 504 || detail?.name === 'TimeoutError' || /TIMEOUT/.test(message)) return 'timeout';
    if (/BUDGET/.test(message)) return 'complexity';
    if (/COVERAGE|EMPTY_DATA|NODATA|NO_DATA/.test(message)) return 'coverage';
    if (detail?.name === 'NotSupportedError' || /UNSUPPORTED/.test(message)) return 'unsupported';
    if (/PNG|IMAGE|DECODE/.test(message)) return 'decode';
    if (detail?.status || /HTTP|SOURCE/.test(message)) return 'source';
    return 'network';
}
