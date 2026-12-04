/** UTF-8 only: enough for XML, JSON and vector tiles, including streamed KMZ XML. */
export class MiniappTextEncoder {
    readonly encoding = 'utf-8';
    encode(value = ''): Uint8Array {
        const source = String(value);
        let length = 0;
        // Allocate exactly once: a 20 MiB XML file must not first expand into
        // a normal JavaScript array containing millions of boxed byte values.
        for (const character of source) {
            const point = character.codePointAt(0)!;
            length += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const character of source) {
            let point = character.codePointAt(0)!;
            if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
            if (point < 0x80) bytes[offset++] = point;
            else if (point < 0x800) { bytes[offset++] = 0xc0 | point >> 6; bytes[offset++] = 0x80 | point & 63; }
            else if (point < 0x10000) { bytes[offset++] = 0xe0 | point >> 12; bytes[offset++] = 0x80 | point >> 6 & 63; bytes[offset++] = 0x80 | point & 63; }
            else { bytes[offset++] = 0xf0 | point >> 18; bytes[offset++] = 0x80 | point >> 12 & 63; bytes[offset++] = 0x80 | point >> 6 & 63; bytes[offset++] = 0x80 | point & 63; }
        }
        return bytes;
    }
}

export class MiniappTextDecoder {
    readonly encoding = 'utf-8';
    readonly fatal: boolean;
    readonly ignoreBOM: boolean;
    private pending = new Uint8Array(0);
    private atStart = true;
    constructor(label = 'utf-8', options: { fatal?: boolean; ignoreBOM?: boolean } = {}) {
        if (!/^(utf-?8|unicode-1-1-utf-8)$/i.test(label.trim())) throw new RangeError('Unsupported text encoding');
        this.fatal = options.fatal ?? false;
        this.ignoreBOM = options.ignoreBOM ?? false;
    }
    decode(input?: ArrayBuffer | ArrayBufferView, options: { stream?: boolean } = {}): string {
        const chunk = input === undefined ? new Uint8Array(0) : ArrayBuffer.isView(input)
            ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
        const bytes = new Uint8Array(this.pending.length + chunk.length);
        bytes.set(this.pending); bytes.set(chunk, this.pending.length);
        this.pending = new Uint8Array(0);
        const chunks: string[] = [], units: number[] = [];
        let index = 0;
        const flush = () => { if (units.length) { chunks.push(String.fromCharCode(...units)); units.length = 0; } };
        const emit = (point: number) => {
            if (!(this.atStart && !this.ignoreBOM && point === 0xfeff)) {
                if (point <= 0xffff) units.push(point);
                else { const pair = point - 0x10000; units.push(0xd800 | pair >> 10, 0xdc00 | pair & 0x3ff); }
                if (units.length >= 4096) flush();
            }
            this.atStart = false;
        };
        const invalid = () => { if (this.fatal) throw new TypeError('Invalid UTF-8'); emit(0xfffd); };
        while (index < bytes.length) {
            const first = bytes[index];
            if (first < 0x80) { emit(first); index++; continue; }
            const count = first >= 0xc2 && first <= 0xdf ? 2 : first >= 0xe0 && first <= 0xef ? 3 : first >= 0xf0 && first <= 0xf4 ? 4 : 0;
            if (!count) { invalid(); index++; continue; }
            let point = first & (0x7f >> count), consumed = 1, bad = false;
            for (; consumed < count && index + consumed < bytes.length; consumed++) {
                const next = bytes[index + consumed];
                if (next < 0x80 || next > 0xbf || consumed === 1 && (first === 0xe0 && next < 0xa0 || first === 0xed && next > 0x9f || first === 0xf0 && next < 0x90 || first === 0xf4 && next > 0x8f)) {
                    bad = true; break;
                }
                point = point << 6 | next & 63;
            }
            if (!bad && consumed < count && options.stream) { this.pending = bytes.slice(index); break; }
            if (bad || consumed < count) invalid(); else emit(point);
            index += consumed;
        }
        if (!options.stream) { this.pending = new Uint8Array(0); this.atStart = true; }
        flush();
        return chunks.join('');
    }
}
