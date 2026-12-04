import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const terrainPath = '/tools/route-frame/terrain';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(120_000);

function trackFixture(name: string, longitude: number, latitude: number) {
    const points = Array.from({ length: 41 }, (_, index) => {
        const angle = index / 40 * Math.PI * 2;
        return `<trkpt lat="${latitude + 0.0788 * Math.sin(angle)}" lon="${longitude + 0.0952 * Math.cos(angle)}"><ele>${2000 + 400 * Math.sin(angle * 2)}</ele><time>${new Date(Date.UTC(2026, 10, 28, 0, index * 10)).toISOString()}</time></trkpt>`;
    }).join('');
    return Buffer.from(`<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><trkseg>${points}</trkseg></trk></gpx>`);
}

// Authored coordinates approximate Wutai's extent. No private GPX is loaded or uploaded.
const chinaTrack = trackFixture('天地图大范围地形回归', 113.6, 38.99);
const overseasTrack = trackFixture('海外地形回归', 8.5, 46.6);

function geographicTerrain(level: number, tileX: number, tileY: number) {
    const edge = 360 / 2 ** level;
    const bytes = Buffer.alloc(150 * 150 * 2);
    for (let y = 0; y < 150; y++) for (let x = 0; x < 150; x++) {
        const longitude = -180 + (tileX + x / 149) * edge;
        const latitude = 90 - (tileY + y / 149) * edge;
        // Boundary samples coincide across neighbouring geographic tiles.
        const height = Math.round(2100 + 480 * Math.sin(longitude * 25) + 350 * Math.cos(latitude * 30));
        bytes.writeInt16LE(height, (y * 150 + x) * 2);
    }
    return bytes;
}

function globalTerrain() {
    const size = 256, raw = Buffer.alloc(size * (size * 3 + 1));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const height = 1800 + 120 * Math.sin(x / 40) + 80 * Math.cos(y / 50);
        const value = Math.round((height + 10_000) * 10), offset = y * (size * 3 + 1) + 1 + x * 3;
        raw[offset] = value >> 16; raw[offset + 1] = value >> 8 & 255; raw[offset + 2] = value & 255;
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
    const chunk = (name: string, bytes: Uint8Array) => {
        const result = Buffer.alloc(bytes.length + 12);
        result.writeUInt32BE(bytes.length); result.write(name, 4); result.set(bytes, 8);
        return result;
    };
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array()),
    ]);
}

async function installTerrainFixture(page: Page, legacy = false) {
    const requests: string[] = [], sources: string[] = [];
    const globalImage = globalTerrain();
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({ json: {} }));
    await page.route(url => url.hostname === 'tiles.openfreemap.org', route => {
        const metadata = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: metadata ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: metadata ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf'] }) : vectorTile,
        });
    });
    await page.route(url => url.pathname === `${terrainPath}/sources`, route => {
        const url = new URL(route.request().url());
        sources.push(url.href);
        const regional = url.searchParams.get('region') === 'china';
        return route.fulfill({ json: regional ? {
            provider: 'tianditu', encoding: 'tianditu-int16', tileSize: 150, tiling: 'geographic',
            minZoom: 1, maxZoom: 12, attribution: '© 天地图', configuredProvider: 'tianditu',
            template: `${terrainPath}/tianditu/{z}/{x}/{y}`,
        } : {
            provider: 'maptiler', encoding: 'mapbox-rgb', tileSize: 256,
            minZoom: 0, maxZoom: 14, attribution: '© MapTiler © OpenStreetMap contributors',
            template: `${terrainPath}/maptiler/{z}/{x}/{y}`,
        } });
    });
    await page.route(url => /^\/tools\/route-frame\/terrain\/(tianditu|maptiler|terrarium)\/\d+\/\d+\/\d+$/.test(url.pathname), route => {
        const url = new URL(route.request().url()), parts = url.pathname.split('/');
        requests.push(url.href);
        if (parts[4] === 'tianditu') {
            return route.fulfill({ contentType: 'application/octet-stream', body: geographicTerrain(Number(parts[5]), Number(parts[6]), Number(parts[7])) });
        }
        return route.fulfill({ contentType: 'image/png', body: globalImage });
    });
    if (legacy) await page.addInitScript(() => {
        Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined });
        Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined });
        Object.defineProperty(window, 'DecompressionStream', { configurable: true, value: undefined });
        Object.defineProperty(window, 'createImageBitmap', { configurable: true, value: undefined });
    });
    return { requests, sources };
}

async function setSwitch(page: Page, testId: string, checked: boolean) {
    const control = page.getByTestId(testId);
    if (await control.getAttribute('aria-checked') !== String(checked)) await control.click();
    await expect(control).toHaveAttribute('aria-checked', String(checked));
}

async function importTrack(page: Page, buffer: Buffer, name: string) {
    await page.getByTestId('track-file').setInputFiles({ name: `${name}.gpx`, mimeType: 'application/gpx+xml', buffer });
    await expect(page.getByTestId('frame-title')).toHaveValue(name);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('shares Tianditu geographic terrain across legacy poster layers and keeps poster zoom static', async ({ page }) => {
    const fixture = await installTerrainFixture(page, true);
    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await setSwitch(page, 'map-toggle', false);
    await importTrack(page, chinaTrack, '天地图大范围地形回归');
    const statistics = await page.getByTestId('track-summary').innerText();
    await page.getByTestId('frame-title').fill('保留手动标题');
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    await expect(studio).toHaveAttribute('data-ready', 'true');
    expect(fixture.sources).toHaveLength(1);
    expect(new URL(fixture.sources[0]).searchParams.get('region')).toBe('china');
    expect(fixture.requests.length).toBeGreaterThan(1);
    expect(fixture.requests.length).toBeLessThanOrEqual(30);
    expect(fixture.requests.every(url => new URL(url).pathname.startsWith(`${terrainPath}/tianditu/`))).toBe(true);
    expect(fixture.requests.every(url => new URL(url).origin === new URL(baseURL).origin)).toBe(true);
    const count = fixture.requests.length;
    await page.getByTestId('terrain-style-layered').click();
    await expect(studio).toHaveAttribute('data-ready', 'true');
    await setSwitch(page, 'contour-toggle', true);
    await expect(studio).toHaveAttribute('data-contour-status', 'ready', { timeout: 60_000 });
    await expect(studio).toHaveAttribute('data-ready', 'true');
    expect(fixture.requests).toHaveLength(count);
    const preview = page.getByTestId('poster-preview'), source = await preview.getAttribute('src');
    const viewport = page.getByTestId('poster-viewport'), box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -600);
    await expect.poll(async () => Number(await viewport.getAttribute('data-zoom'))).toBeGreaterThan(1.5);
    await expect(preview).toHaveAttribute('src', source!);
    expect(fixture.requests).toHaveLength(count);
    await expect(page.getByTestId('frame-title')).toHaveValue('保留手动标题');
    expect(await page.getByTestId('track-summary').innerText()).toBe(statistics);
    await expect(page.getByTestId('export-poster')).toBeEnabled();
    expect(await page.evaluate(() => typeof createImageBitmap)).toBe('undefined');
    await page.screenshot({ path: test.info().outputPath('tianditu-layered-poster.png'), fullPage: true });
});

test('builds the frame sand table from Tianditu heights within its physical height budget', async ({ page }) => {
    const fixture = await installTerrainFixture(page);
    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await setSwitch(page, 'map-toggle', false);
    await importTrack(page, chinaTrack, '天地图大范围地形回归');
    const statistics = await page.getByTestId('track-summary').innerText();
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await page.getByTestId('terrain-style-layered').click();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await page.getByTestId('mode-frame').click();
    await expect(page.getByTestId('frame-webgl-canvas')).toBeVisible({ timeout: 30_000 });
    await setSwitch(page, 'terrain3d-toggle', true);
    await expect(studio).toHaveAttribute('data-terrain3d-status', 'ready', { timeout: 60_000 });
    const frame = page.getByTestId('frame-preview');
    await expect(frame).toHaveAttribute('data-terrain3d', 'ready');
    const maxHeight = Number(await frame.getAttribute('data-terrain3d-max-height'));
    const maxRise = Number(await frame.getAttribute('data-terrain3d-max-rise'));
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThanOrEqual(maxRise + 1e-5);
    expect(Number(await frame.getAttribute('data-terrain3d-range-m'))).toBeGreaterThan(0);
    expect(Number(await frame.getAttribute('data-terrain3d-vertices'))).toBeGreaterThan(4);
    expect(fixture.requests.every(url => new URL(url).pathname.startsWith(`${terrainPath}/tianditu/`))).toBe(true);
    expect(await page.getByTestId('track-summary').innerText()).toBe(statistics);
    await expect(page.getByTestId('terrain-style-layered')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: test.info().outputPath('tianditu-frame-sand-table.png'), fullPage: true });
});

test('selects the global source after importing an overseas track in the same session', async ({ page }) => {
    const fixture = await installTerrainFixture(page);
    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await setSwitch(page, 'map-toggle', false);
    await importTrack(page, chinaTrack, '天地图大范围地形回归');
    await setSwitch(page, 'terrain-overlay-toggle', true);
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    const chinaCount = fixture.requests.filter(url => new URL(url).pathname.startsWith(`${terrainPath}/tianditu/`)).length;
    expect(chinaCount).toBeGreaterThan(0);
    await importTrack(page, overseasTrack, '海外地形回归');
    await expect(studio).toHaveAttribute('data-terrain-overlay-status', 'ready', { timeout: 60_000 });
    expect(fixture.sources.some(url => new URL(url).searchParams.get('region') !== 'china')).toBe(true);
    expect(fixture.requests.filter(url => new URL(url).pathname.startsWith(`${terrainPath}/tianditu/`))).toHaveLength(chinaCount);
    expect(fixture.requests.some(url => new URL(url).pathname.startsWith(`${terrainPath}/maptiler/`))).toBe(true);
    await expect(page.getByTestId('frame-title')).toHaveValue('海外地形回归');
});
