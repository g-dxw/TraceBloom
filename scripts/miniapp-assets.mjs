import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const lucideIcons = {
    source: 'map-pin', style: 'swatch-book', layers: 'layers', settings: 'panels-top-left',
    download: 'download', info: 'info', chevron: 'chevron-down', link: 'link',
    'arrow-up-right': 'arrow-up-right', 'message-circle': 'message-circle',
    'loader-circle': 'loader-circle', 'swatch-book': 'swatch-book', 'shopping-bag': 'shopping-bag',
    medal: 'medal', play: 'play',
};
const escapeAttribute = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** Native image components consume the very same H5 artwork, serialized at build time. */
export async function writeMiniappAssets(root, output) {
    const stylesheet = await readFile(path.join(root, 'src/css/shadcn.css'), 'utf8');
    const tokenBlock = stylesheet.match(/\.route-frame-ui\s*\{([^}]+)\}/)?.[1];
    if (!tokenBlock) throw new Error('The shared H5 .route-frame-ui design tokens are missing.');
    const tokens = new Map([...tokenBlock.matchAll(/(--ui-[a-z-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
    const resolveToken = name => {
        let value = tokens.get(name);
        for (let depth = 0; depth < tokens.size && /^var\(--ui-[a-z-]+\)$/.test(value ?? ''); depth++) {
            value = tokens.get(value.slice(4, -1));
        }
        if (!value || value.startsWith('var(')) throw new Error(`Unable to resolve shared H5 token ${name}`);
        return value;
    };
    const activeColor = resolveToken('--ui-primary-text');
    const mutedColor = resolveToken('--ui-muted-foreground');
    const whiteColor = resolveToken('--ui-primary-foreground');
    await mkdir(path.join(output, 'assets'), { recursive: true });
    await writeFile(path.join(output, 'assets/ui-tokens.wxss'), `/* Generated from the H5 .route-frame-ui tokens. */\npage {\n${[...tokens]
        .map(([name, value]) => `  ${name}: ${value.replace(/([\d.]+)rem\b/g, (_, size) => `${Number(size) * 16}px`)};`).join('\n')}\n}\n`);
    const shared = await build({
        stdin: {
            contents: `export { FRAME_THEMES } from './src/lib/route-frame/themes';
export { FRAME_UI_ICON_MARKUP, getFrameThemeArtwork } from './src/lib/route-frame/presentation';
export { FRAME_DISPLAY_FONT_FILE } from './src/lib/route-frame/display-font';`,
            resolveDir: root, sourcefile: 'miniapp-shared-assets.ts', loader: 'ts',
        },
        bundle: true, write: false, platform: 'node', format: 'esm',
    });
    const presentation = await import(`data:text/javascript;base64,${Buffer.from(shared.outputFiles[0].text).toString('base64')}`);
    const icons = { ...presentation.FRAME_UI_ICON_MARKUP };
    const lucideRoot = path.join(root, 'node_modules/@lucide/svelte');
    for (const [name, source] of Object.entries(lucideIcons)) {
        const component = await readFile(path.join(lucideRoot, `dist/icons/${source}.svelte`), 'utf8');
        const data = component.match(/export const __iconData = (\{[^\n]+\});/);
        if (!data) throw new Error(`The H5 Lucide source no longer exposes icon data: ${source}`);
        icons[name] = JSON.parse(data[1]).node.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes)
            .map(([key, value]) => `${key}="${escapeAttribute(value)}"`).join(' ')}/>`).join('');
    }
    const iconDirectory = path.join(output, 'assets/icons');
    await mkdir(iconDirectory, { recursive: true });
    for (const [name, markup] of Object.entries(icons)) {
        for (const [suffix, color] of Object.entries({ '': name === 'swatch-book' ? activeColor : mutedColor, '-active': activeColor, '-white': whiteColor })) {
            const strokeWidth = name === 'download' && suffix === '-white' ? 2.2 : name in lucideIcons ? 1.7 : 1.6;
            await writeFile(path.join(iconDirectory, `${name}${suffix}.svg`),
                `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${markup}</svg>`);
        }
    }
    await cp(path.join(lucideRoot, 'LICENSE'), path.join(iconDirectory, 'Lucide-ISC.txt'));
    const themesDirectory = path.join(output, 'assets/themes');
    await mkdir(themesDirectory, { recursive: true });
    for (const theme of presentation.FRAME_THEMES) {
        await writeFile(path.join(themesDirectory, `${theme}.svg`), presentation.getFrameThemeArtwork(theme));
    }
    const fontsDirectory = path.join(output, 'assets/fonts');
    await mkdir(fontsDirectory, { recursive: true });
    // DevTools filters raw .ttf files out of the uploaded package. WeChat can
    // read Brotli assets directly, including on the first offline launch.
    const font = await readFile(path.join(root, 'static/fonts/route-frame', presentation.FRAME_DISPLAY_FONT_FILE));
    await writeFile(path.join(fontsDirectory, `${presentation.FRAME_DISPLAY_FONT_FILE}.br`), brotliCompressSync(font));
    await cp(path.join(root, 'static/fonts/route-frame/OFL-BigShoulders.txt'), path.join(fontsDirectory, 'OFL-BigShoulders.txt'));
    const creatorDirectory = path.join(output, 'assets/creator');
    await mkdir(creatorDirectory, { recursive: true });
    // Native-sized copies preserve QR modules while leaving room for the shared
    // Three renderer under WeChat's main-package limit. H5 keeps its originals.
    for (const file of ['wechat-contact-qr.png']) {
        await cp(path.join(root, 'miniprogram/src/assets/creator', file), path.join(creatorDirectory, file));
    }
}
