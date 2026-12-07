import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const endpoint = '/tools/route-frame/import/2bulu';
const trackUrl = 'https://www.2bulu.com/track/track_detail.htm?trackId=37073726';
const name = '两步路链接测试轨迹';
const points = Array.from({ length: 12 }, (_, index) => `<trkpt lat="${29.56 + index * 0.0002}" lon="${106.55 + index * 0.0003}"><ele>${200 + index * 4}</ele><time>${new Date(Date.UTC(2026, 10, 28, 1, index)).toISOString()}</time></trkpt>`).join('');
// The explicit 65-second moving time deliberately differs from the 11-minute
// elapsed time so this checks reuse of the established activity import rules.
const gpx = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><extensions><moving_time unit="seconds">65</moving_time></extensions><trk><name>${name}</name><trkseg>${points}</trkseg></trk></gpx>`;
const response = { gpx, fileName: `${name}.gpx` };
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({ json: { country: '中国', province: '重庆市', city: '重庆市' } }));
    await page.route(url => url.hostname === 'tiles.openfreemap.org', route => {
        const isTileIndex = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: isTileIndex ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: isTileIndex ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/link-fixture/{z}/{x}/{y}.pbf'] }) : vectorTile,
        });
    });
});

async function openSource(page: Page) {
    expect((await page.goto('/'))?.status()).toBe(200);
    await expect(page.getByTestId('route-frame-studio')).toBeVisible();
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });
    if (await page.getByTestId('mobile-tools').isVisible()) {
        await page.getByTestId('mobile-tool-source').click();
        await expect(page.getByTestId('mobile-settings-sheet')).toBeVisible();
    }
    await expect(page.getByTestId('source-tab-upload')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('track-link')).toBeHidden();
    await page.getByTestId('source-tab-link').click();
    await expect(page.getByTestId('source-tab-link')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('track-link')).toBeVisible();
}

async function expectImportedSummary(page: Page) {
    const summary = page.getByTestId('track-summary');
    await expect(summary).toContainText(name);
    await expect(summary).toContainText('12');
    await expect(summary).toContainText('0:01:05');
    // The established statistics filter accumulates this fixture as 40 metres.
    await expect(summary).toContainText('40');
}

async function expectImported(page: Page) {
    await expect(page.getByTestId('frame-title')).toHaveValue(name);
    await expectImportedSummary(page);
}

test('imports a pasted share message with Enter and preserves source moving time and elevation', async ({ page }) => {
    let requests = 0;
    await page.route(url => url.pathname === endpoint, async route => {
        requests++;
        expect(route.request().method()).toBe('POST');
        const submitted = route.request().postDataJSON() as { url: string };
        expect(submitted.url).toContain('2bulu.com/track/track_detail.htm');
        expect(submitted.url).toContain('trackId=37073726');
        await route.fulfill({ json: response });
    });
    await openSource(page);
    await page.getByTestId('track-link').fill(`分享一条精彩轨迹：${trackUrl} 一起去徒步！`);
    await page.getByTestId('track-link').press('Enter');
    await expectImported(page);
    expect(requests).toBe(1);
    await expect(page.getByTestId('track-link-error')).toBeHidden();
    await page.getByTestId('frame-subtitle').fill('保留手动副标题');
    await page.getByRole('button', { name: '切换语言' }).click();
    await expect(page.getByTestId('frame-subtitle')).toHaveValue('保留手动副标题');
    await expect(page.getByTestId('track-summary')).toContainText('12 track points');
});

test('rejects unrelated links before issuing an import request', async ({ page }) => {
    let requests = 0;
    await page.route(url => url.pathname === endpoint, route => {
        requests++;
        return route.fulfill({ json: response });
    });
    await openSource(page);
    const initialSummary = await page.getByTestId('track-summary').innerText();
    await page.getByTestId('track-link').fill('https://2bulu.com.example.org/track/track_detail.htm?trackId=1');
    await page.getByTestId('track-link').press('Enter');
    await expect(page.getByTestId('track-link-error')).toBeVisible();
    await expect(page.getByTestId('track-summary')).toHaveText(initialSummary, { useInnerText: true });
    expect(requests).toBe(0);
});

test('keeps the current track on an upstream error and allows a successful retry', async ({ page }) => {
    await page.addInitScript(({ endpoint, response }) => {
        const originalFetch = window.fetch.bind(window);
        let attempts = 0;
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname !== endpoint) return originalFetch(input, init);
            attempts++;
            return new Response(JSON.stringify(attempts === 1 ? { code: 'challenge_required' } : response), {
                status: attempts === 1 ? 502 : 200, headers: { 'content-type': 'application/json' },
            });
        };
    }, { endpoint, response });
    await openSource(page);
    const initialTitle = await page.getByTestId('frame-title').inputValue();
    await page.getByTestId('track-link').fill(trackUrl);
    await page.getByTestId('import-track-link').click();
    await expect(page.getByTestId('track-link-error')).toBeVisible();
    await expect(page.getByTestId('frame-title')).toHaveValue(initialTitle);
    await expect(page.getByTestId('import-track-link')).toBeEnabled();
    await page.getByTestId('import-track-link').click();
    await expectImported(page);
    await expect(page.getByTestId('track-link-error')).toBeHidden();
});

test('preserves title and subtitle edited while the requested track is downloading', async ({ page }) => {
    await page.addInitScript(({ endpoint, response }) => {
        const originalFetch = window.fetch.bind(window);
        const state = window as unknown as Window & { __buluWaiting: boolean; __releaseBulu: () => void };
        state.__buluWaiting = false;
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname !== endpoint) return originalFetch(input, init);
            state.__buluWaiting = true;
            await new Promise<void>(resolve => state.__releaseBulu = resolve);
            return new Response(JSON.stringify(response), { headers: { 'content-type': 'application/json' } });
        };
    }, { endpoint, response });
    await openSource(page);
    await page.getByTestId('track-link').fill(trackUrl);
    await page.getByTestId('import-track-link').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __buluWaiting: boolean }).__buluWaiting)).toBe(true);
    await page.getByTestId('frame-title').fill('下载时写下的标题');
    await page.getByTestId('frame-subtitle').fill('下载时写下的副标题');
    await page.evaluate(() => (window as unknown as Window & { __releaseBulu: () => void }).__releaseBulu());
    await expect(page.getByTestId('track-summary')).toContainText(name);
    await expect(page.getByTestId('track-summary')).toContainText('12 个轨迹点');
    await expect(page.getByTestId('track-summary')).toContainText('0:01:05');
    await expect(page.getByTestId('frame-title')).toHaveValue('下载时写下的标题');
    await expect(page.getByTestId('frame-subtitle')).toHaveValue('下载时写下的副标题');
    await page.getByRole('button', { name: '切换语言' }).click();
    await expect(page.getByTestId('track-summary')).toContainText('12 track points');
    await expect(page.getByTestId('frame-title')).toHaveValue('下载时写下的标题');
    await expect(page.getByTestId('frame-subtitle')).toHaveValue('下载时写下的副标题');
});

test('prevents duplicate submissions and ignores late replies after cancellation or sample reset', async ({ page }) => {
    await page.addInitScript(({ endpoint, response }) => {
        const originalFetch = window.fetch.bind(window);
        const state = window as unknown as Window & { __buluRequests: number; __buluReturned: number; __releaseBulu: () => void };
        state.__buluRequests = 0;
        state.__buluReturned = 0;
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname !== endpoint) return originalFetch(input, init);
            state.__buluRequests++;
            // Deliberately ignore AbortSignal to exercise the stale-result guard.
            await new Promise<void>(resolve => state.__releaseBulu = resolve);
            state.__buluReturned++;
            return new Response(JSON.stringify(response), { headers: { 'content-type': 'application/json' } });
        };
    }, { endpoint, response });
    await openSource(page);
    const initialTitle = await page.getByTestId('frame-title').inputValue();
    await page.getByTestId('track-link').fill(trackUrl);
    await page.getByTestId('import-track-link').click();
    await expect(page.getByTestId('import-track-link')).toBeDisabled();
    await expect(page.getByTestId('track-link-status')).toBeVisible();
    await page.getByTestId('track-link').press('Enter');
    expect(await page.evaluate(() => (window as unknown as Window & { __buluRequests: number }).__buluRequests)).toBe(1);
    await page.getByTestId('cancel-track-link').click();
    await expect(page.getByTestId('import-track-link')).toBeEnabled();
    await page.evaluate(() => (window as unknown as Window & { __releaseBulu: () => void }).__releaseBulu());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __buluReturned: number }).__buluReturned)).toBe(1);
    await expect(page.getByTestId('frame-title')).toHaveValue(initialTitle);

    await page.getByTestId('import-track-link').click();
    await expect(page.getByTestId('cancel-track-link')).toBeVisible();
    await page.getByTestId('sample-track').click();
    await page.evaluate(() => (window as unknown as Window & { __releaseBulu: () => void }).__releaseBulu());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __buluReturned: number }).__buluReturned)).toBe(2);
    await expect(page.getByTestId('frame-title')).toHaveValue('厦门 · 鼓浪屿');
    await expect(page.getByTestId('import-track-link')).toBeEnabled();
});

test('offers the same import flow in the mobile source sheet without horizontal overflow', async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'en', url: baseURL }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(url => url.pathname === endpoint, route => route.fulfill({ json: response }));
    await openSource(page);
    await expect(page.getByTestId('track-link')).toHaveAccessibleName(/2bulu/i);
    await page.getByTestId('track-link').fill(trackUrl);
    await page.getByTestId('import-track-link').click();
    await expectImportedSummary(page);
    await expect(page.getByTestId('track-summary')).toContainText('12 track points');
    const controls = [page.getByTestId('track-link'), page.getByTestId('import-track-link')];
    for (const control of controls) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(391);
        expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath('mobile-2bulu-import.png'), fullPage: true });

    await page.getByTestId('mobile-settings-close').click();
    await page.getByTestId('mobile-tool-typography').click();
    await expect(page.getByTestId('frame-title')).toHaveValue(name);
});
