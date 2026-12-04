import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));
const points = Array.from({ length: 12 }, (_, index) => `<trkpt lat="${29.56 + Math.sin(index / 2) * 0.001}" lon="${106.55 + index * 0.00035}"><ele>${210 + index * 7}</ele></trkpt>`).join('');
const gpx = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>地图恢复回归</name><trkseg>${points}</trkseg></trk></gpx>`;

interface MapFixtureState {
    mode: 'stale-template' | 'transient' | 'outage';
    failed: boolean;
    metadataCalls: number;
    tileCalls: number;
    oldTemplateCalls: number;
    transientFailures: number;
}

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({ json: {} }));
});

async function installMapFixture(page: Page, mode: MapFixtureState['mode']) {
    // Return synthetic responses in fetch so the browser error guard still catches
    // genuine application errors without expected HTTP failures in its console.
    await page.addInitScript(({ mode, bytes }) => {
        const state: MapFixtureState = { mode, failed: true, metadataCalls: 0, tileCalls: 0, oldTemplateCalls: 0, transientFailures: 0 };
        (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture = state;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.hostname !== 'tiles.openfreemap.org') return originalFetch(input, init);
            if (url.pathname === '/planet') {
                state.metadataCalls++;
                const version = mode === 'stale-template' && state.metadataCalls === 1 ? 'old' : 'fresh';
                return new Response(JSON.stringify({ tiles: [`https://tiles.openfreemap.org/fixture/${version}/{z}/{x}/{y}.pbf`] }), {
                    headers: { 'content-type': 'application/json' },
                });
            }
            state.tileCalls++;
            if (url.pathname.includes('/old/')) {
                state.oldTemplateCalls++;
                return new Response('Retired map version', { status: 404 });
            }
            if (mode === 'outage' && state.failed) return new Response('Synthetic map outage', { status: 503 });
            if (mode === 'transient' && !state.transientFailures) {
                state.transientFailures++;
                return new Response('Synthetic transient map outage', { status: 503 });
            }
            return new Response(new Uint8Array(bytes), { headers: { 'content-type': 'application/x-protobuf' } });
        };
    }, { mode, bytes: Array.from(vectorTile) });
}

async function openImportedTrack(page: Page) {
    await page.goto('/');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });
    await page.getByTestId('track-file').setInputFiles({ name: 'map-recovery.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
    await expect(page.getByTestId('frame-title')).toHaveValue('地图恢复回归');
}

async function expectRecoveredDownload(page: Page) {
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('retry-map')).toBeHidden();
    await expect(page.locator('.map-warning')).toHaveCount(0);
    const button = page.getByTestId('export-poster');
    await expect(button).toBeEnabled();
    const pending = page.waitForEvent('download');
    await button.click();
    const download = await pending;
    expect(await download.failure()).toBeNull();
    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const png = await readFile(filePath!);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 1800]);
    expect(png.length).toBeGreaterThan(15_000);
    await expect(page.getByTestId('export-notice')).toContainText('已开始下载');
}

test('refreshes a retired cached map template on retry and restores real poster downloads', async ({ page }) => {
    await installMapFixture(page, 'stale-template');
    await openImportedTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-map-status', 'unavailable');
    await expect(page.getByTestId('export-poster')).toBeDisabled();
    await expect(page.getByTestId('retry-map')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.metadataCalls)).toBe(1);
    await page.getByTestId('retry-map').click();
    await expect(studio).toHaveAttribute('data-map-status', 'ready', { timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.metadataCalls)).toBeGreaterThan(1);
    await expectRecoveredDownload(page);
});

test('automatically retries a transient tile failure and restores downloads without changing the design', async ({ page }) => {
    await installMapFixture(page, 'transient');
    await openImportedTrack(page);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-map-status', 'ready', { timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.transientFailures)).toBe(1);
    await expect(page.getByTestId('frame-title')).toHaveValue('地图恢复回归');
    await expectRecoveredDownload(page);
});

test('retries a failed map when the network comes online and clears the stale warning', async ({ page }) => {
    await installMapFixture(page, 'outage');
    await openImportedTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-map-status', 'unavailable');
    await expect(page.getByTestId('export-poster')).toBeDisabled();
    const previousCalls = await page.evaluate(() => (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.tileCalls);
    await page.evaluate(() => {
        (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.failed = false;
        window.dispatchEvent(new Event('online'));
    });
    await expect(studio).toHaveAttribute('data-map-status', 'ready', { timeout: 10_000 });
    expect(await page.evaluate(() => (window as unknown as { __mapFixture: MapFixtureState }).__mapFixture.tileCalls)).toBeGreaterThan(previousCalls);
    await expectRecoveredDownload(page);
});

test('allows a complete route-only download after turning off a failed map', async ({ page }) => {
    await installMapFixture(page, 'outage');
    await openImportedTrack(page);
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-map-status', 'unavailable');
    await expect(page.getByTestId('export-poster')).toBeDisabled();
    await page.getByTestId('map-toggle').click();
    await expect(studio).toHaveAttribute('data-map-status', 'off');
    await expectRecoveredDownload(page);
});

test('clears an obsolete export error when a new preview succeeds and permits another real download', async ({ page }) => {
    await installMapFixture(page, 'transient');
    await openImportedTrack(page);
    await expect(page.getByTestId('export-poster')).toBeEnabled({ timeout: 15_000 });
    await page.evaluate(() => {
        const original = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (callback) {
            HTMLCanvasElement.prototype.toBlob = original;
            callback(null);
        };
    });
    await page.getByTestId('export-poster').click();
    await expect(page.getByTestId('export-notice')).toBeVisible();
    await expect(page.getByTestId('export-notice')).not.toContainText('已开始下载');
    await page.getByTestId('frame-title').fill('重新生成后可下载');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('export-notice')).toBeHidden();
    await expectRecoveredDownload(page);
});
