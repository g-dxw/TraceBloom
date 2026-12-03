import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Run outside the checkout so undeclared node_modules dependencies cannot hide.
const directory = await mkdtemp(join(tmpdir(), 'tracebloom-release-'));
const origin = 'http://127.0.0.1:18581';
let server;
let output = '';
let startupError;
try {
    await cp('build', join(directory, 'build'), { recursive: true });
    await copyFile('package.json', join(directory, 'package.json'));
    await copyFile('package-lock.json', join(directory, 'package-lock.json'));
    server = spawn(process.execPath, ['build/index.js'], {
        cwd: directory,
        env: { ...process.env, HOST: '127.0.0.1', PORT: '18581', ORIGIN: origin },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.on('error', error => { startupError = error; });
    for (const stream of [server.stdout, server.stderr]) {
        stream.on('data', data => { output = (output + data).slice(-20_000); });
    }
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
        if (startupError) throw startupError;
        if (server.exitCode !== null) throw new Error('Production runtime exited');
        if (!output.includes(`Listening on ${origin}`)) { await delay(250); continue; }
        try {
            const response = await fetch(origin, { signal: AbortSignal.timeout(1_000) });
            const html = await response.text();
            if (response.ok && html.includes('TraceBloom')) { ready = true; break; }
        } catch { /* Wait for the listener to start. */ }
        await delay(250);
    }
    assert.ok(ready, 'Standalone production homepage must render');
    const response = await fetch(`${origin}/tools/route-frame/imagery/sources`, { signal: AbortSignal.timeout(2_000) });
    assert.equal(response.status, 200);
    assert.ok((await response.json()).providers.some(provider => provider.id === 'eox'));
    console.log('Standalone release passed: homepage and imagery API, without node_modules');
} catch (error) {
    console.error(output);
    throw error;
} finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
        const exited = once(server, 'exit');
        server.kill();
        const timeout = setTimeout(() => server.kill('SIGKILL'), 5_000);
        try { await exited; } finally { clearTimeout(timeout); }
    }
    await rm(directory, { recursive: true, force: true });
}
