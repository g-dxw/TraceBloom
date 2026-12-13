import { MiniappTextDecoder, MiniappTextEncoder } from './utf8';

export class MiniappDOMException extends Error {
    constructor(message = '', name = 'Error') { super(message); this.name = name; }
}

type AbortListener = { listener: EventListenerOrEventListenerObject; once: boolean };
class MiniappAbortSignal {
    aborted = false;
    reason: unknown;
    onabort: ((event: Event) => void) | null = null;
    private listeners: AbortListener[] = [];
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        if (type !== 'abort' || !listener || this.listeners.some(entry => entry.listener === listener)) return;
        this.listeners.push({ listener, once: typeof options === 'object' && !!options.once });
    }
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null) {
        if (type === 'abort') this.listeners = this.listeners.filter(entry => entry.listener !== listener);
    }
    throwIfAborted() { if (this.aborted) throw this.reason; }
    abort(reason?: unknown) {
        if (this.aborted) return;
        this.aborted = true;
        this.reason = reason ?? new MiniappDOMException('Aborted', 'AbortError');
        const event = { type: 'abort', target: this, currentTarget: this } as unknown as Event;
        const listeners = this.listeners.slice();
        this.listeners = this.listeners.filter(entry => !entry.once);
        this.onabort?.(event);
        for (const { listener } of listeners) {
            if (typeof listener === 'function') listener(event); else listener.handleEvent(event);
        }
    }
}
export class MiniappAbortController {
    private readonly internal = new MiniappAbortSignal();
    readonly signal = this.internal as unknown as AbortSignal;
    abort(reason?: unknown) { this.internal.abort(reason); }
}

export function bytesOf(value: unknown): Uint8Array {
    if (value instanceof MiniappBlob) return value.bytes.slice();
    // WeChat can return file and request buffers from a different JS context.
    if (value instanceof ArrayBuffer || Object.prototype.toString.call(value) === '[object ArrayBuffer]') {
        return new Uint8Array(value as ArrayBuffer).slice();
    }
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    return new MiniappTextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value) ?? '');
}

export class MiniappBlob {
    readonly bytes: Uint8Array;
    readonly type: string;
    readonly size: number;
    constructor(parts: unknown[] = [], options: { type?: string } = {}) {
        const chunks = parts.map(bytesOf);
        this.size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
        // bytesOf already owns each chunk; the normal one-part XML size check
        // can keep that buffer instead of making another equally large copy.
        this.bytes = chunks.length === 1 ? chunks[0] : new Uint8Array(this.size);
        if (chunks.length === 1) {
            this.type = (options.type ?? '').toLowerCase();
            return;
        }
        let offset = 0;
        for (const chunk of chunks) { this.bytes.set(chunk, offset); offset += chunk.length; }
        this.type = (options.type ?? '').toLowerCase();
    }
    async arrayBuffer(): Promise<ArrayBuffer> { return this.bytes.slice().buffer; }
    async text(): Promise<string> { return new MiniappTextDecoder().decode(this.bytes); }
    slice(start = 0, end = this.size, contentType = '') {
        return new MiniappBlob([this.bytes.slice(start, end)], { type: contentType });
    }
}

export class MiniappHeaders {
    private readonly values = new Map<string, string>();
    constructor(init?: HeadersInit | MiniappHeaders | Record<string, unknown>) {
        if (!init) return;
        if (typeof (init as { forEach?: unknown }).forEach === 'function' && !Array.isArray(init)) {
            (init as Headers).forEach((value, name) => this.set(name, value));
        } else if (Array.isArray(init)) for (const [name, value] of init) this.append(name, value);
        else for (const [name, value] of Object.entries(init)) this.set(name, String(value));
    }
    get(name: string): string | null { return this.values.get(name.toLowerCase()) ?? null; }
    has(name: string): boolean { return this.values.has(name.toLowerCase()); }
    set(name: string, value: string) { this.values.set(name.toLowerCase(), String(value).trim()); }
    append(name: string, value: string) { this.set(name, this.has(name) ? `${this.get(name)}, ${value}` : value); }
    delete(name: string) { this.values.delete(name.toLowerCase()); }
    forEach(callback: (value: string, name: string) => void) { for (const [name, value] of this.values) callback(value, name); }
    entries() { return this.values.entries(); }
    [Symbol.iterator]() { return this.entries(); }
}

export class MiniappResponse {
    readonly headers: MiniappHeaders;
    readonly status: number;
    readonly statusText: string;
    readonly ok: boolean;
    readonly body = { cancel: async () => {} };
    bodyUsed = false;
    private readonly bytes: Uint8Array;
    constructor(body: unknown = null, init: { status?: number; statusText?: string; headers?: HeadersInit | MiniappHeaders | Record<string, unknown> } = {}) {
        this.bytes = body === null || body === undefined ? new Uint8Array(0) : bytesOf(body);
        this.status = init.status ?? 200;
        this.statusText = init.statusText ?? '';
        this.ok = this.status >= 200 && this.status < 300;
        this.headers = new MiniappHeaders(init.headers);
    }
    private consume(): Uint8Array {
        if (this.bodyUsed) throw new TypeError('Response body already consumed');
        this.bodyUsed = true;
        return this.bytes.slice();
    }
    async arrayBuffer(): Promise<ArrayBuffer> { return this.consume().buffer as ArrayBuffer; }
    async text(): Promise<string> { return new MiniappTextDecoder().decode(this.consume()); }
    async json() { return JSON.parse(await this.text()); }
    async blob(): Promise<MiniappBlob> { return new MiniappBlob([this.consume()], { type: this.headers.get('content-type') ?? '' }); }
    clone() {
        if (this.bodyUsed) throw new TypeError('Response body already consumed');
        return new MiniappResponse(this.bytes, { status: this.status, statusText: this.statusText, headers: this.headers });
    }
}
