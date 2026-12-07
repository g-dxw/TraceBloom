import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { writeMiniappAssets } from './miniapp-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const miniapp = path.join(root, 'miniprogram');
const source = path.join(miniapp, 'src');
const output = path.join(miniapp, 'dist');
const watch = process.argv.includes('--watch');
const apiUrl = new URL(process.env.TRACEBLOOM_MINIAPP_API_BASE || 'https://trace-bloom.cqaiclub.online');
if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password || apiUrl.pathname !== '/' || apiUrl.search || apiUrl.hash) {
    throw new Error('TRACEBLOOM_MINIAPP_API_BASE must be a public HTTPS origin without a path or credentials.');
}

async function filesIn(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    return (await Promise.all(entries.map(async entry => {
        const fullPath = path.join(directory, entry.name);
        return entry.isDirectory() ? filesIn(fullPath) : [fullPath];
    }))).flat();
}

async function compile() {
    const config = JSON.parse(await readFile(path.join(source, 'app.json'), 'utf8'));
    const entryPoints = { app: path.join(source, 'app.ts') };
    for (const page of config.pages) entryPoints[page] = path.join(source, `${page}.ts`);
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    const result = await build({
        absWorkingDir: root,
        entryPoints,
        outdir: output,
        bundle: true,
        platform: 'browser',
        format: 'cjs',
        target: ['es2020'],
        minify: true,
        sourcemap: false,
        legalComments: 'eof',
        metafile: true,
        alias: {
            '$lib': path.join(root, 'src/lib'),
            '$app/paths': path.join(source, 'core/app-paths.ts'),
        },
        define: {
            __TRACEBLOOM_API_BASE__: JSON.stringify(apiUrl.origin),
            'process.env.NODE_ENV': '"production"',
        },
        // A single runtime module holds the wx API, canvas factory and local caches.
        // Page and app bundles must share it instead of creating independent states.
        plugins: [{
            name: 'shared-miniapp-runtime',
            setup(pluginBuild) {
                pluginBuild.onResolve({ filter: /(?:^|\/)core\/index(?:\.ts)?$/ }, args => {
                    if (args.kind === 'entry-point' || args.importer.includes(`${path.sep}core${path.sep}`)) return;
                    const full = path.resolve(args.resolveDir, args.path.replace(/\.ts$/, ''));
                    if (full !== path.join(source, 'core/index')) return;
                    const importerOutput = args.importer === path.join(source, 'app.ts')
                        ? output
                        : path.join(output, path.dirname(path.relative(source, args.importer)));
                    let relative = path.relative(importerOutput, path.join(output, 'core/index.js')).split(path.sep).join('/');
                    if (!relative.startsWith('.')) relative = `./${relative}`;
                    return { path: relative, external: true };
                });
            },
        }],
    });
    const core = await build({
        absWorkingDir: root,
        entryPoints: [path.join(source, 'core/index.ts')],
        outfile: path.join(output, 'core/index.js'),
        bundle: true,
        platform: 'browser', format: 'cjs', target: ['es2020'], minify: true,
        sourcemap: false, legalComments: 'eof', metafile: true,
        inject: [path.join(source, 'core/browser-globals.ts')],
        // Native WeChat exposes WebGL1 on devices where the H5 renderer's
        // WebGL2 context is unavailable. Use the last compatible renderer only
        // inside this bundle, including its shared geometry constructors.
        alias: { three: 'three-miniapp', '$lib': path.join(root, 'src/lib'), '$app/paths': path.join(source, 'core/app-paths.ts') },
        define: { 'process.env.NODE_ENV': '"production"' },
    });
    for (const file of await filesIn(source)) {
        if (!/\.(?:json|wxss|wxml|svg|png|jpg)$/.test(file)) continue;
        const destination = path.join(output, path.relative(source, file));
        await mkdir(path.dirname(destination), { recursive: true });
        await cp(file, destination);
    }
    await writeMiniappAssets(root, output);
    const outputFiles = await filesIn(output);
    const bytes = (await Promise.all(outputFiles.map(async file => (await stat(file)).size))).reduce((a, b) => a + b, 0);
    // Leave room for the WeChat compiler and its generated metadata in the 2 MiB main package.
    if (bytes > 1_900_000) throw new Error(`Mini program is too large: ${bytes} bytes. Split a subpackage before upload.`);
    await mkdir(path.join(root, 'outputs/miniapp'), { recursive: true });
    await writeFile(path.join(root, 'outputs/miniapp/bundle-meta.json'), JSON.stringify({
        bytes, apiBase: apiUrl.origin, inputs: { ...result.metafile.inputs, ...core.metafile.inputs },
    }, null, 2));
    console.log(`Mini program built: miniprogram/dist (${(bytes / 1024).toFixed(0)} KiB). API: ${apiUrl.origin}`);
}

await compile();
if (watch) {
    const { watch: watchFiles } = await import('node:fs');
    let pending;
    let running = false;
    let queued = false;
    const rebuild = async () => {
        if (running) { queued = true; return; }
        running = true;
        try { await compile(); } catch (error) { console.error(error.message); }
        finally {
            running = false;
            if (queued) { queued = false; void rebuild(); }
        }
    };
    for (const directory of [source, path.join(root, 'src/lib/route-frame'), path.join(root, 'src/lib/models'), path.join(root, 'src/css')]) {
        watchFiles(directory, { recursive: true }, () => { clearTimeout(pending); pending = setTimeout(rebuild, 180); });
    }
    console.log('Watching mini program sources. Open the miniprogram directory in WeChat DevTools.');
}
