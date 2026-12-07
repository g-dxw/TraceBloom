// esbuild injects only referenced names into this isolated native bundle.
// Neither the website nor the mini-program's actual globals are modified.
export { MiniappTextEncoder as TextEncoder, MiniappTextDecoder as TextDecoder } from './utf8';
export {
    MiniappAbortController as AbortController, MiniappDOMException as DOMException,
    MiniappBlob as Blob, MiniappResponse as Response, MiniappHeaders as Headers,
} from './primitives';
export {
    miniappFetch as fetch, miniappDocument as document, MiniappImage as Image, miniappURL as URL,
} from './runtime';

// JSZip's browser bundle schedules streaming entry reads through setImmediate.
export const setImmediate = (callback: (...args: unknown[]) => void, ...args: unknown[]) => setTimeout(() => callback(...args), 0);
export const clearImmediate = (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle);

// Three r162 stops its internal animation scheduler during disposal even when
// the scene draws on demand. Keep that browser API local to the native bundle.
export const self = {
    requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 16),
    cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
};
