/** Scope the site's protocol module; Node process permissions are configured by Python. */
import { createContext, runInContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createInterface } from 'node:readline';

let runtime;
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    try {
        const message = JSON.parse(line);
        if (message.action === 'init') {
            runtime = createContext({
                TextEncoder, TextDecoder, URL, WebAssembly, crypto: webcrypto,
                console: { log() {}, warn() {}, error() {} },
                wasmBytes: new Uint8Array(Buffer.from(message.wasm, 'base64')),
            });
            runInContext('globalThis.window = globalThis; globalThis.self = globalThis; globalThis.Window = Object; globalThis.location = { hostname: "www.2bulu.com" };', runtime, { timeout: 1000 });
            runInContext(Buffer.from(message.javascript, 'base64').toString('utf8'), runtime, { timeout: 1000 });
            runInContext('wasm_bindgen.initSync({ module: wasmBytes });', runtime, { timeout: 1000 });
            process.stdout.write('{"ok":true}\n');
        } else if (message.action === 'sign' && runtime) {
            runtime.query = message.query;
            const signed = runInContext('wasm_bindgen.sign_v1(query)', runtime, { timeout: 1000 });
            if (typeof signed?.signature !== 'string' || typeof signed?.cnonce !== 'string' || signed?.timestamp === undefined) throw new Error();
            process.stdout.write(JSON.stringify({ ok: true, headers: {
                'x-web-signature': signed.signature,
                'x-web-cnonce': signed.cnonce,
                'x-web-timestamp': String(signed.timestamp),
            } }) + '\n');
        } else if (message.action === 'decrypt' && runtime) {
            runtime.body = new Uint8Array(Buffer.from(message.body, 'base64'));
            runInContext('wasm_bindgen.decrypt_v1(body)', runtime, { timeout: 1000 });
            const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(runtime.body));
            runtime.body = undefined;
            process.stdout.write(JSON.stringify({ ok: true, data }) + '\n');
        } else {
            throw new Error();
        }
    } catch {
        process.stdout.write('{"ok":false}\n');
    }
}
