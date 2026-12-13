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
    const subPackages = config.subPackages ?? [];
    const pages = [
        'app', ...config.pages,
        ...subPackages.flatMap(pkg => pkg.pages.map(page => `${pkg.root}/${page}`)),
    ];
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    const options = {
        absWorkingDir: root,
        bundle: true,
        platform: 'browser', format: 'cjs', target: ['es2020'], minify: true,
        sourcemap: false, legalComments: 'eof', metafile: true,
        // Use the WebGL1-compatible renderer in the native bundles only.
        alias: { three: 'three-miniapp', '$lib': path.join(root, 'src/lib'), '$app/paths': path.join(source, 'core/app-paths.ts') },
        define: {
            __TRACEBLOOM_API_BASE__: JSON.stringify(apiUrl.origin),
            'process.env.NODE_ENV': '"production"',
        },
    };
    const inject = [path.join(source, 'core/browser-globals.ts')];
    const coreOutput = path.join(output, 'core/index.js');
    const core = await build({
        ...options, inject,
        entryPoints: [path.join(source, 'core/index.ts')],
        outfile: coreOutput,
    });
    const pageBuilds = await Promise.all(pages.map(page => {
        const outfile = path.join(output, `${page}.js`);
        // Imports from the bundled animation renderer and its injected globals
        // must resolve relative to the generated page, not to their TS source.
        const corePath = path.relative(path.dirname(outfile), coreOutput).split(path.sep).join('/');
        return build({
            ...options, outfile,
            entryPoints: [path.join(source, `${page}.ts`)],
            inject: page.startsWith('motion/') ? inject : [],
            plugins: [{
                name: 'shared-miniapp-runtime',
                setup(pluginBuild) {
                    pluginBuild.onResolve({ filter: /\/(index|runtime|primitives)(\.ts)?$/ }, args => {
                        if (args.kind === 'entry-point') return;
                        const full = path.resolve(args.resolveDir, args.path);
                        if (path.dirname(full) !== path.join(source, 'core')) return;
                        return { path: corePath.startsWith('.') ? corePath : `./${corePath}`, external: true };
                    });
                },
            }],
        });
    }));
    for (const file of await filesIn(source)) {
        if (!/\.(?:json|wxss|wxml|svg|png|jpg)$/.test(file)) continue;
        const destination = path.join(output, path.relative(source, file));
        await mkdir(path.dirname(destination), { recursive: true });
        await cp(file, destination);
    }
    await writeMiniappAssets(root, output);
    const outputFiles = await filesIn(output);
    const packageBytes = { main: 0, ...Object.fromEntries(subPackages.map(pkg => [pkg.root, 0])) };
    const sizes = await Promise.all(outputFiles.map(file => stat(file)));
    outputFiles.forEach((file, index) => {
        const folder = path.relative(output, file).split(path.sep)[0];
        packageBytes[Object.hasOwn(packageBytes, folder) ? folder : 'main'] += sizes[index].size;
    });
    // Leave room for WeChat's compiler metadata in each 2 MiB package.
    for (const [name, size] of Object.entries(packageBytes)) {
        if (size > 1_900_000) throw new Error(`Mini program package ${name} is too large: ${size} bytes.`);
    }
    const bytes = Object.values(packageBytes).reduce((sum, size) => sum + size, 0);
    const inputs = Object.assign({}, core.metafile.inputs, ...pageBuilds.map(page => page.metafile.inputs));
    await mkdir(path.join(root, 'outputs/miniapp'), { recursive: true });
    await writeFile(path.join(root, 'outputs/miniapp/bundle-meta.json'), JSON.stringify({
        bytes, packageBytes, apiBase: apiUrl.origin, inputs,
    }, null, 2));
    console.log('Mini program built: miniprogram/dist', packageBytes, 'API:', apiUrl.origin);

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
