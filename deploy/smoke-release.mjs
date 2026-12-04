import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
    const helperDirectory = join(directory, 'scripts/2bulu');
    await mkdir(helperDirectory, { recursive: true });
    for (const asset of ['import_track.py', 'runtime.mjs', 'requirements.txt', 'NOTICE.md']) {
        await copyFile(join('scripts/2bulu', asset), join(helperDirectory, asset));
    }
    // Isolate Python from site-packages to verify a missing optional dependency
    // produces the documented JSON failure without contacting the upstream site.
    const helperCheck = spawnSync('python3', ['-S', join(helperDirectory, 'import_track.py')], {
        input: JSON.stringify({ url: 'https://www.2bulu.com/track/track_detail.htm?trackId=37073726' }),
        encoding: 'utf8', timeout: 5_000,
    });
    assert.ifError(helperCheck.error);
    const helperFailure = JSON.parse(helperCheck.stdout);
    assert.equal(helperFailure.ok, false);
    assert.equal(helperFailure.code, 'missing_dependency');
    const missingDependencyPython = join(directory, 'python-without-site-packages');
    await writeFile(missingDependencyPython, '#!/bin/sh\nexec python3 -S "$@"\n', { mode: 0o700 });
    server = spawn(process.execPath, ['build/index.js'], {
        cwd: directory,
        env: {
            ...process.env, HOST: '127.0.0.1', PORT: '18581', ORIGIN: origin,
            TRACEBLOOM_2BULU_PYTHON: missingDependencyPython,
            TRACEBLOOM_2BULU_SCRIPT: join(helperDirectory, 'import_track.py'),
        },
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
    // These request-only checks need no browser installation and validate the
    // same isolated production runtime that will be shipped by CI.
    const seoCheck = spawnSync(process.execPath, [
        'node_modules/@playwright/test/cli.js', 'test', '--project=components', 'seo.spec.ts',
    ], {
        env: { ...process.env, TRACEBLOOM_TEST_BASE_URL: origin },
        encoding: 'utf8', timeout: 30_000,
    });
    assert.ifError(seoCheck.error);
    assert.equal(seoCheck.status, 0, `SEO smoke checks failed:\n${seoCheck.stdout}\n${seoCheck.stderr}`);
    const response = await fetch(`${origin}/tools/route-frame/imagery/sources`, { signal: AbortSignal.timeout(2_000) });
    assert.equal(response.status, 200);
    assert.ok((await response.json()).providers.some(provider => provider.id === 'eox'));
    const importResponse = await fetch(`${origin}/tools/route-frame/import/2bulu`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ url: 'https://www.2bulu.com/track/track_detail.htm?trackId=37073726' }),
        signal: AbortSignal.timeout(5_000),
    });
    assert.equal(importResponse.status, 503);
    assert.equal((await importResponse.json()).code, 'missing_dependency');
    console.log('Standalone release passed: SSR SEO, robots/sitemap, homepage, imagery API, helper assets and controlled missing-dependency response, without runtime node_modules');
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
