export interface FrameTerrainTimeoutOptions {
    signal?: AbortSignal;
    timeoutMs: number;
}

export interface FrameTerrainRequestOptions {
    signal?: AbortSignal;
    fetcher?: typeof fetch;
    attempts?: number;
    timeoutMs?: number;
    cache?: RequestCache;
}

const REQUEST_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 150;
const namedError = (name: string, message: string) => Object.assign(new Error(message), { name });
const abortError = () => namedError('AbortError', 'Aborted');
const errorName = (error: unknown) => error !== null && typeof error === 'object' && 'name' in error ? error.name : '';

/** A deadline also settles operations whose platform implementation ignores abort. */
export async function withFrameTerrainTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    options: FrameTerrainTimeoutOptions,
): Promise<T> {
    if (options.signal?.aborted) throw abortError();
    const controller = new AbortController();
    const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : REQUEST_TIMEOUT_MS;
    let interruption: Error | undefined;
    let rejectBoundary!: (reason: Error) => void;
    const boundary = new Promise<never>((_, reject) => { rejectBoundary = reject; });
    const cancel = () => {
        const error = abortError();
        interruption = error;
        rejectBoundary(error);
        controller.abort(error);
    };
    const timer = setTimeout(() => {
        const error = namedError('TimeoutError', 'FRAME_TERRAIN_TIMEOUT');
        interruption = error;
        rejectBoundary(error);
        controller.abort(error);
    }, timeoutMs);
    options.signal?.addEventListener('abort', cancel, { once: true });
    try {
        return await Promise.race([Promise.resolve().then(() => {
            if (interruption) throw interruption;
            return operation(controller.signal);
        }), boundary]);
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
    }
}

function retryWait(signal: AbortSignal | undefined, duration: number): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            if (error) reject(error);
            else resolve();
        };
        const cancel = () => finish(abortError());
        const timer = setTimeout(() => finish(), duration);
        signal?.addEventListener('abort', cancel, { once: true });
    });
}

class TerrainNetworkFailure extends Error {
    constructor() { super('FRAME_TERRAIN_NETWORK'); this.name = 'TypeError'; }
}

const retryableStatus = (status: number) => status === 408 || status === 429 || status >= 500 && status <= 599;

/** Fetch and consume the complete body under one per-attempt deadline. */
export async function fetchFrameTerrainResource(
    url: string,
    options: FrameTerrainRequestOptions = {},
): Promise<Response> {
    const attempts = Number.isFinite(options.attempts) ? Math.min(2, Math.max(1, Math.floor(options.attempts!))) : 2;
    const fetcher = options.fetcher ?? fetch;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (options.signal?.aborted) throw abortError();
        let result: { response: Response; bytes: ArrayBuffer };
        try {
            result = await withFrameTerrainTimeout(async (signal) => {
                try {
                    const response = await fetcher(url, { signal, ...(options.cache ? { cache: options.cache } : {}) });
                    if (!response.ok) {
                        // A known HTTP failure must not turn into a retryable body timeout.
                        void response.body?.cancel().catch(() => {});
                        return { response, bytes: new ArrayBuffer(0) };
                    }
                    const bytes = await response.arrayBuffer();
                    return { response, bytes };
                } catch (error) {
                    if (signal.aborted || errorName(error) === 'AbortError') throw error;
                    throw new TerrainNetworkFailure();
                }
            }, { signal: options.signal, timeoutMs: options.timeoutMs ?? REQUEST_TIMEOUT_MS });
        } catch (error) {
            if (options.signal?.aborted) throw abortError();
            if (errorName(error) === 'AbortError') throw abortError();
            const retryable = error instanceof TerrainNetworkFailure || errorName(error) === 'TimeoutError';
            if (!retryable || attempt + 1 === attempts) throw error;
            await retryWait(options.signal, RETRY_DELAY_MS * 2 ** attempt);
            continue;
        }
        if (retryableStatus(result.response.status) && attempt + 1 < attempts) {
            await retryWait(options.signal, RETRY_DELAY_MS * 2 ** attempt);
            continue;
        }
        if (!result.response.ok) throw Object.assign(new Error('FRAME_TERRAIN_HTTP'), { status: result.response.status });
        return new Response(result.bytes.byteLength ? result.bytes : null, {
            status: result.response.status,
            statusText: result.response.statusText,
            headers: result.response.headers,
        });
    }
    throw new Error('FRAME_TERRAIN_NETWORK');
}
