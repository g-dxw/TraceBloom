import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));
const surfaces = [
    { name: 'desktop', width: 1440, height: 1000, mobile: false },
    { name: 'phone', width: 375, height: 812, mobile: true },
] as const;
const labels = {
    zh: {
        language: '切换语言', purchase: '购买实物相框', medal: '徒步奖牌相框定制', about: '关于作者',
        building: '正在建设中', shipping: '由人工确认订单并安排发货',
        contact: /微信好友码/, support: /微信.*收款码/,
    },
    en: {
        language: 'Change language', purchase: 'Order a physical frame', medal: 'Custom hiking medal frames', about: 'About the creator',
        building: 'Under construction', shipping: 'shipping is arranged manually',
        contact: /WeChat contact QR code/, support: /WeChat payment QR code/,
    },
} as const;

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({
        json: { country: '中国', province: '重庆市', city: '重庆市' },
    }));
    await page.route(url => url.hostname === 'tiles.openfreemap.org', route => {
        const index = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: index ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: index ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/creator-fixture/{z}/{x}/{y}.pbf'] }) : vectorTile,
        });
    });
});

async function openStudio(page: Page) {
    expect((await page.goto('/'))?.status()).toBe(200);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-output-mode', 'poster');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

async function expectFrameActions(page: Page) {
    await expect(page.getByTestId('export-scene')).toHaveCount(0);
    await expect(page.getByTestId('export-poster')).toHaveCount(0);
    await expect(page.getByTestId('mobile-download')).toHaveCount(0);
    await expect(page.getByTestId('purchase-frame')).toBeVisible();
    await expect(page.getByTestId('purchase-frame')).toBeEnabled();
    await expect(page.getByTestId('medal-frame')).toBeVisible();
    await expect(page.getByTestId('medal-frame')).toBeEnabled();
}

async function expectNoOverflow(page: Page, dialogId?: 'purchase-dialog' | 'medal-dialog' | 'about-dialog') {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (dialogId) {
        const dialog = page.getByTestId(dialogId);
        const box = (await dialog.boundingBox())!;
        const viewport = page.viewportSize()!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
        expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
}

async function expectQr(page: Page, id: 'purchase-contact-qr' | 'support-payment-qr', alt: RegExp) {
    const qr = page.getByTestId(id);
    await qr.scrollIntoViewIfNeeded();
    await expect(qr).toBeVisible();
    await expect(qr).toHaveAttribute('alt', alt);
    await expect(qr).toHaveAttribute('src', id === 'purchase-contact-qr'
        ? '/route-frame/creator/wechat-contact-qr.png' : '/route-frame/creator/wechat-support.jpg');
    await expect.poll(() => qr.evaluate(element => {
        const image = element as HTMLImageElement;
        return image.complete && image.naturalWidth > 100 && image.naturalHeight > 100;
    })).toBe(true);
    if (id === 'purchase-contact-qr') {
        expect(await qr.evaluate(element => {
            const image = element as HTMLImageElement;
            return [image.naturalWidth, image.naturalHeight];
        })).toEqual([660, 660]);
    }
}

async function downloadPoster(page: Page, mobile: boolean) {
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-output-mode', 'poster');
    const button = page.getByTestId(mobile ? 'mobile-download' : 'export-poster');
    await expect(button).toBeEnabled();
    const downloadPromise = page.waitForEvent('download');
    await button.click();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    const path = await download.path();
    expect(path).not.toBeNull();
    const data = await readFile(path!);
    expect(data.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([1200, 1800]);
    expect(data.length).toBeGreaterThan(15_000);
    expect(download.suggestedFilename()).toMatch(/-2x3-300dpi\.png$/i);
}

for (const surface of surfaces) for (const language of ['zh', 'en'] as const) {
    test(`shows ordering and creator dialogs on ${surface.name} in ${language} while keeping poster downloads`, async ({ context, page }) => {
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await context.addCookies([{ name: 'tracebloom_locale', value: language, url: baseURL }]);
        const copy = labels[language];
        const downloads: string[] = [];
        page.on('download', download => downloads.push(download.suggestedFilename()));
        await openStudio(page);

        const about = page.getByTestId('about-author');
        const languageButton = surface.mobile ? page.getByTestId('mobile-language') : page.getByRole('button', { name: copy.language, exact: true });
        await expect(about).toHaveAccessibleName(copy.about);
        const aboutBox = (await about.boundingBox())!;
        const languageBox = (await languageButton.boundingBox())!;
        expect(aboutBox.x).toBeGreaterThanOrEqual(languageBox.x + languageBox.width - 1);
        expect(aboutBox.x - languageBox.x - languageBox.width).toBeLessThanOrEqual(24);
        expect(Math.abs(aboutBox.y + aboutBox.height / 2 - languageBox.y - languageBox.height / 2)).toBeLessThanOrEqual(2);

        await about.focus();
        await about.press('Enter');
        const aboutDialog = page.getByTestId('about-dialog');
        await expect(aboutDialog).toHaveRole('dialog');
        await expect(aboutDialog).toHaveAccessibleName(copy.about);
        await expect(aboutDialog).toHaveAttribute('lang', language === 'zh' ? 'zh-CN' : 'en');
        const project = aboutDialog.getByTestId('creator-project-link');
        await expect(project).toHaveAttribute('href', 'https://github.com/g-dxw/TraceBloom');
        await expect(project).toHaveAttribute('target', '_blank');
        await expect(project).toHaveAttribute('rel', /noopener/);
        await expect(aboutDialog.getByTestId('creator-homepage-link')).toHaveAttribute('href', 'https://cqaiclub.online/');
        await expectQr(page, 'support-payment-qr', copy.support);
        await expectNoOverflow(page, 'about-dialog');
        await page.screenshot({ path: test.info().outputPath(`about-${surface.name}-${language}.png`) });
        await page.keyboard.press('Escape');
        await expect(aboutDialog).toBeHidden();
        await expect(about).toBeFocused();
        await about.press('Enter');
        await page.getByTestId('about-dialog-close').click();
        await expect(aboutDialog).toBeHidden();
        await expect(about).toBeFocused();

        await page.getByTestId('mode-frame').click();
        await expectFrameActions(page);
        const purchase = page.getByTestId('purchase-frame');
        await expect(purchase).toHaveAccessibleName(copy.purchase);
        await purchase.focus();
        await purchase.press('Enter');
        const purchaseDialog = page.getByTestId('purchase-dialog');
        await expect(purchaseDialog).toHaveRole('dialog');
        await expect(purchaseDialog).toHaveAccessibleName(copy.purchase);
        await expect(purchaseDialog).toContainText(copy.building);
        await expect(purchaseDialog).toContainText(copy.shipping);
        await expect(purchaseDialog).toHaveAttribute('lang', language === 'zh' ? 'zh-CN' : 'en');
        await expectQr(page, 'purchase-contact-qr', copy.contact);
        await expectNoOverflow(page, 'purchase-dialog');
        await page.screenshot({ path: test.info().outputPath(`purchase-${surface.name}-${language}.png`) });
        await page.keyboard.press('Escape');
        await expect(purchaseDialog).toBeHidden();
        await expect(purchase).toBeFocused();
        await purchase.press('Enter');
        await page.getByTestId('purchase-dialog-close').click();
        await expect(purchaseDialog).toBeHidden();
        await expect(purchase).toBeFocused();
        const medal = page.getByTestId('medal-frame');
        await expect(medal).toHaveAccessibleName(copy.medal);
        await medal.click();
        const gallery = page.getByTestId('medal-dialog');
        await expect(gallery).toHaveAccessibleName(copy.medal);
        const thumbnails = gallery.getByRole('tab');
        await expect(thumbnails).toHaveCount(4);
        const preview = gallery.getByRole('tabpanel').getByRole('img');
        for (const [index, frame] of ['chongqing', 'alpine', 'unboxing', 'assembly'].entries()) {
            if (index > 0) await thumbnails.nth(index).click();
            await expect(thumbnails.nth(index)).toHaveAttribute('aria-selected', 'true');
            await expect(preview).toHaveAttribute('src', `/route-frame/creator/medal-frames/${frame}.webp`);
            await expect(preview).toHaveAccessibleName(/\S/);
            await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
            await expect(preview).toHaveCSS('object-fit', 'contain');
        }
        await page.keyboard.press('ArrowLeft');
        await expect(thumbnails.nth(2)).toHaveAttribute('aria-selected', 'true');
        await expectQr(page, 'purchase-contact-qr', copy.contact);
        await expectNoOverflow(page, 'medal-dialog');
        await page.keyboard.press('Escape');
        await expect(gallery).toBeHidden();
        await expect(medal).toBeFocused();
        expect(downloads).toEqual([]);

        await page.getByTestId('mode-poster').click();
        await expect(page.getByTestId('purchase-frame')).toHaveCount(0);
        await expect(page.getByTestId('medal-frame')).toHaveCount(0);
        await downloadPoster(page, surface.mobile);
        expect(downloads).toHaveLength(1);
        await expectNoOverflow(page);
    });
}

for (const surface of surfaces) {
    test(`opens frame ordering without WebGL on ${surface.name}`, async ({ context, page }) => {
        await page.setViewportSize({ width: surface.width, height: surface.height });
        const language = surface.mobile ? 'en' : 'zh';
        await context.addCookies([{ name: 'tracebloom_locale', value: language, url: baseURL }]);
        await page.addInitScript(() => {
            const originalGetContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, contextId: string, ...options: unknown[]) {
                if (/webgl/i.test(contextId)) return null;
                return originalGetContext.apply(this, [contextId, ...options] as Parameters<typeof originalGetContext>);
            } as typeof originalGetContext;
        });
        await openStudio(page);
        await page.getByTestId('mode-frame').click();
        await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-webgl', 'unavailable', { timeout: 30_000 });
        await expectFrameActions(page);
        const purchase = page.getByTestId('purchase-frame');
        await purchase.click();
        await expect(page.getByTestId('purchase-dialog')).toContainText(labels[language].building);
        await expectQr(page, 'purchase-contact-qr', labels[language].contact);
        await expectNoOverflow(page, 'purchase-dialog');
        await page.getByTestId('purchase-dialog-close').click();
        await expect(page.getByTestId('purchase-dialog')).toBeHidden();
        await expect(purchase).toBeFocused();
        await page.getByTestId('mode-poster').click();
        await downloadPoster(page, surface.mobile);
    });
}

test('opens frame ordering while the map is loading or unavailable', async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseCreatorMap: () => void; __creatorMapWaiting: number };
        state.__creatorMapWaiting = 0;
        const pending = new Promise<void>(resolve => { state.__releaseCreatorMap = resolve; });
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.hostname === 'tiles.openfreemap.org') {
                state.__creatorMapWaiting++;
                await pending;
                return new Response('Synthetic map unavailable', { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await page.getByTestId('mode-frame').click();
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    const gpx = '<gpx version="1.1"><trk><name>购买入口地图回归</name><trkseg><trkpt lat="29.56" lon="106.55"><ele>210</ele></trkpt><trkpt lat="29.57" lon="106.56"><ele>250</ele></trkpt></trkseg></trk></gpx>';
    await page.getByTestId('track-file').setInputFiles({ name: 'creator-map.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __creatorMapWaiting: number }).__creatorMapWaiting)).toBeGreaterThan(0);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-map-status', 'loading');
    await expectFrameActions(page);
    await page.getByTestId('purchase-frame').click();
    await expect(page.getByTestId('purchase-dialog')).toBeVisible();
    await page.getByTestId('purchase-dialog-close').click();
    await page.evaluate(() => (window as unknown as Window & { __releaseCreatorMap: () => void }).__releaseCreatorMap());
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-map-status', 'unavailable', { timeout: 60_000 });
    await expectFrameActions(page);
    await page.getByTestId('purchase-frame').click();
    await expect(page.getByTestId('purchase-dialog')).toContainText(labels.zh.building);
    await expectQr(page, 'purchase-contact-qr', labels.zh.contact);
    await page.getByTestId('purchase-dialog-close').click();
    await expect(page.getByTestId('purchase-frame')).toBeFocused();
});

test('keeps the medal button between the frame and the toolbar on a short phone screen', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await context.addCookies([{ name: 'tracebloom_locale', value: 'en', url: baseURL }]);
    await openStudio(page);
    await page.getByTestId('mode-frame').click();
    const medal = page.getByTestId('medal-frame');
    await expect(page.getByTestId('frame-webgl-canvas')).toBeVisible();
    const canvasBox = (await page.getByTestId('frame-webgl-canvas').boundingBox())!;
    const medalBox = (await medal.boundingBox())!;
    const dockBox = (await page.getByTestId('mobile-tools').boundingBox())!;
    expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(medalBox.y);
    expect(medalBox.y + medalBox.height).toBeLessThanOrEqual(dockBox.y);
    await medal.click();
    await expectNoOverflow(page, 'medal-dialog');
    await expect(page.getByTestId('purchase-contact-qr')).toBeInViewport({ ratio: 1 });
    await page.getByTestId('medal-dialog-close').click();
    await expect(medal).toBeFocused();
});

test('keeps the English language and About controls separate at 320 pixels', async ({ context, page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await context.addCookies([{ name: 'tracebloom_locale', value: 'en', url: baseURL }]);
    await openStudio(page);
    const about = page.getByTestId('about-author');
    const language = page.getByTestId('mobile-language');
    await expect(about).toBeVisible();
    await expect(about).toHaveText('');
    await expect(about.locator('svg')).toBeVisible();
    await expect(about).toHaveAccessibleName('About the creator');
    await expect(language).toHaveAccessibleName('Change language');
    const modeBox = (await page.getByTestId('mobile-mode-switch').boundingBox())!;
    const languageBox = (await language.boundingBox())!;
    const aboutBox = (await about.boundingBox())!;
    expect(modeBox.x + modeBox.width).toBeLessThanOrEqual(languageBox.x);
    expect(languageBox.x + languageBox.width).toBeLessThanOrEqual(aboutBox.x);
    expect(aboutBox.x + aboutBox.width).toBeLessThanOrEqual(320);
    await expectNoOverflow(page);
    await page.screenshot({ path: test.info().outputPath('english-320-header.png') });
    await about.click();
    await expectQr(page, 'support-payment-qr', labels.en.support);
    await expectNoOverflow(page, 'about-dialog');
    await page.getByTestId('about-dialog-close').click();
    await expect(about).toBeFocused();
});
