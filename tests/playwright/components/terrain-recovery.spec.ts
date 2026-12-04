import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const terrainPath = '/tools/route-frame/terrain';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));
const points = Array.from({ length: 41 }, (_, index) => {
    const angle = index / 40 * Math.PI * 2;
    return `<trkpt lat="${38.99 + 0.0788 * Math.sin(angle)}" lon="${113.6 + 0.0952 * Math.cos(angle)}"><ele>${2000 + 400 * Math.sin(angle * 2)}</ele><time>${new Date(Date.UTC(2026, 10, 28, 0, index * 10)).toISOString()}</time></trkpt>`;
}).join('');
// Synthetic coordinates approximate the Wutai file's extent. The private GPX is
// never a repository fixture or a network request body.
const largeGpx = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>大范围地形网络回归</name><trkseg>${points}</trkseg></trk></gpx>`;

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(90_000);

function terrainPng(size = 256) {
    const raw = new Uint8Array(size * (size * 3 + 1));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const height = 1600 + 160 * Math.sin(x / 40) + 120 * Math.cos(y / 50) + x * 0.5;
        const value = Math.round((height + 10_000) * 10);
        const offset = y * (size * 3 + 1) + 1 + x * 3;
        raw[offset] = value >> 16; raw[offset + 1] = (value >> 8) & 255; raw[offset + 2] = value & 255;
    }
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = 2;
    const chunk = (name: string, bytes: Uint8Array) => {
        const result = new Uint8Array(bytes.length + 12);
        new DataView(result.buffer).setUint32(0, bytes.length);
        result.set([...name].map(character => character.charCodeAt(0)), 4);
        result.set(bytes, 8);
        return result;
    };
    return Buffer.concat([
        Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array()),
    ]);
}

// Authored lossless VP8L fixture: 256×256 opaque pixels encoding 1600 + 2*x + y metres.
const losslessWebp = Buffer.from(
    'UklGRpgAAABXRUJQVlA4TIsAAAAv/8A/ALkKRPQ/FkBC+H9fifnvf8p+OGokyZEy+eNaavZMvborhARpqJMdYChy27ZJB6/KN47p7NhFw2sRf78bZ0f4wBH+fveDhV7b7v93138HgIiv6r/zX8RX9d/9R8RX9d/9R8RX9d/5L+Kr+u/+I+Kr+u/8F/FV/Xf/EfFV/Xf/EfFV/Xf+i/gKAA==',
    'base64',
);

interface TerrainState {
    __terrainMode: 'once' | 'all' | 'none';
    __terrainCalls: Record<string, number>;
    __terrainSourceCalls: number;
    __terrainRelease: () => void;
}

async function installFixture(page: Page, options: { legacy?: boolean; mode: TerrainState['__terrainMode']; gated?: boolean; webp?: boolean }) {
    const image = options.webp ? losslessWebp : terrainPng();
    const requests: string[] = [];
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({ json: {} }));
    await page.route(url => url.hostname === 'tiles.openfreemap.org', route => {
        const metadata = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: metadata ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: metadata ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf'] }) : vectorTile,
        });
    });
    await page.route(url => url.pathname === `${terrainPath}/sources`, route => route.fulfill({ json: {
        provider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 256,
        minZoom: 0, maxZoom: 14, attribution: '© MapTiler © OpenStreetMap contributors',
        template: `${terrainPath}/maptiler/{z}/{x}/{y}`,
    } }));
    await page.route(url => /^\/tools\/route-frame\/terrain\/(maptiler|terrarium)\/\d+\/\d+\/\d+$/.test(url.pathname), route => {
        requests.push(route.request().url());
        return route.fulfill({ contentType: options.webp ? 'image/webp' : 'image/png', body: image });
    });
    await page.addInitScript(({ legacy, mode, gated }) => {
        if (legacy) {
            Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined });
            Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined });
            Object.defineProperty(window, 'DecompressionStream', { configurable: true, value: undefined });
            Object.defineProperty(window, 'createImageBitmap', { configurable: true, value: undefined });
        }
        const state = window as unknown as TerrainState;
        state.__terrainMode = mode;
        state.__terrainCalls = {};
        state.__terrainSourceCalls = 0;
        const gate = new Promise<void>(resolve => state.__terrainRelease = resolve);
        const originalFetch = window.fetch.bind(window);
        let failedOnce = false;
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname === '/tools/route-frame/terrain/sources') state.__terrainSourceCalls++;
            if (/^\/tools\/route-frame\/terrain\/(maptiler|terrarium)\/\d+\/\d+\/\d+$/.test(url.pathname)) {
                state.__terrainCalls[url.pathname] = (state.__terrainCalls[url.pathname] ?? 0) + 1;
                if (gated) await gate;
                if (state.__terrainMode === 'all') return new Response('Synthetic provider outage', { status: 503 });
                if (state.__terrainMode === 'once' && !failedOnce) {
                    failedOnce = true;
                    return new Response('Synthetic transient outage', { status: 503 });
                }
            }
            return originalFetch(input, init);
        };
    }, options);
    return { requests };
}

async function openLargeTrack(page: Page) {
    await page.goto('/');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    const map = page.getByTestId('map-toggle');
    if (await map.getAttribute('aria-checked') === 'true') await map.click();
    await page.getByTestId('track-file').setInputFiles({ name: 'synthetic-wutai-extent.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(largeGpx) });
    await expect(page.getByTestId('frame-title')).toHaveValue('大范围地形网络回归');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

async function setSwitch(page: Page, testId: string, checked: boolean) {
    const control = page.getByTestId(testId);
    if (await control.getAttribute('aria-checked') !== String(checked)) await control.click();
    await expect(control).toHaveAttribute('aria-checked', String(checked));
}

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('recovers a large terrain poster on a legacy browser, shares loading across edits, and keeps zoom static', async ({ page }) => {
    const fixture = await installFixture(page, { legacy: true, mode: 'once', gated: true });
    await openLargeTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    const statistics = await page.getByTestId('track-summary').innerText();
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as TerrainState).__terrainCalls).length)).toBeGreaterThan(0);
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'loading');
    await expect(page.getByTestId('preview-loading')).toBeVisible();
    await page.getByTestId('frame-title').fill('等待中的新标题');
    await page.getByTestId('frame-title').fill('保留手动标题');
    await page.evaluate(() => (window as unknown as TerrainState).__terrainRelease());
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    await expect(studio).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('frame-title')).toHaveValue('保留手动标题');
    await expect(page.getByTestId('export-poster')).toBeEnabled();
    const calls = await page.evaluate(() => (window as unknown as TerrainState).__terrainCalls);
    const entries = Object.entries(calls);
    expect(entries.length).toBeGreaterThanOrEqual(12);
    expect(entries.length).toBeLessThanOrEqual(30);
    expect(entries.filter(([, attempts]) => attempts === 2)).toHaveLength(1);
    expect(entries.every(([, attempts]) => attempts <= 2)).toBe(true);
    expect(await page.evaluate(() => (window as unknown as TerrainState).__terrainSourceCalls)).toBe(1);
    expect(fixture.requests.every(url => new URL(url).origin === new URL(baseURL).origin)).toBe(true);
    const count = fixture.requests.length;
    await setSwitch(page, 'contour-toggle', true);
    await expect(studio).toHaveAttribute('data-contour-status', 'ready', { timeout: 60_000 });
    await expect(studio).toHaveAttribute('data-ready', 'true');
    expect(fixture.requests).toHaveLength(count);
    const preview = page.getByTestId('poster-preview');
    const source = await preview.getAttribute('src');
    const viewport = page.getByTestId('poster-viewport');
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -600);
    await expect.poll(async () => Number(await viewport.getAttribute('data-zoom'))).toBeGreaterThan(1.5);
    await page.waitForTimeout(300);
    await expect(preview).toHaveAttribute('src', source!);
    expect(fixture.requests).toHaveLength(count);
    expect(await page.getByTestId('track-summary').innerText()).toBe(statistics);
    await page.screenshot({ path: test.info().outputPath('synthetic-wutai-legacy-terrain-recovery.png'), fullPage: true });
});

test('reports a provider outage and recovers after explicit retry without changing the imported activity', async ({ page }) => {
    await installFixture(page, { mode: 'all' });
    await openLargeTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    const statistics = await page.getByTestId('track-summary').innerText();
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'unavailable', { timeout: 60_000 });
    const status = page.getByTestId('terrain-overlay-status');
    await expect(status).toHaveAttribute('data-error', 'source');
    await expect(page.getByTestId('retry-terrain-overlay')).toBeVisible();
    await expect(page.getByTestId('export-poster')).toBeDisabled();
    await page.evaluate(() => (window as unknown as TerrainState).__terrainMode = 'none');
    await page.getByTestId('retry-terrain-overlay').click();
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    await expect(page.getByTestId('export-poster')).toBeEnabled();
    expect(await page.getByTestId('track-summary').innerText()).toBe(statistics);
});


test('decodes lossless WebP terrain without createImageBitmap in legacy embedded browsers', async ({ page }) => {
    const fixture = await installFixture(page, { legacy: true, mode: 'none', webp: true });
    await openLargeTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    const statistics = await page.getByTestId('track-summary').innerText();
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    await expect(page.getByTestId('export-poster')).toBeEnabled();
    expect(fixture.requests.length).toBeGreaterThan(0);
    expect(await page.evaluate(() => typeof createImageBitmap)).toBe('undefined');
    expect(await page.getByTestId('track-summary').innerText()).toBe(statistics);
});
