import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '../fixtures';

const { readPsd } = createRequire(import.meta.url)('ag-psd') as typeof import('ag-psd');
const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));
const wechatUserAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.62';

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({
        json: { country: '中国', province: '福建省', city: '厦门市' },
    }));
    await page.route(url => url.hostname === 'tiles.openfreemap.org', route => {
        const index = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: index ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: index ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/export-fixture/{z}/{x}/{y}.pbf'] }) : vectorTile,
        });
    });
});

async function openStudio(page: Page) {
    expect((await page.goto('/'))?.status()).toBe(200);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-output-mode', 'poster');
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });
}

function expectPrintablePng(data: Buffer, width: number, height: number) {
    expect(data.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([width, height]);
    expect(data.length).toBeGreaterThan(15_000);
    const densities: Array<[number, number, number]> = [];
    for (let offset = 8; offset + 12 <= data.length;) {
        const length = data.readUInt32BE(offset);
        const type = data.toString('ascii', offset + 4, offset + 8);
        expect(offset + length + 12).toBeLessThanOrEqual(data.length);
        if (type === 'pHYs') {
            expect(length).toBe(9);
            densities.push([data.readUInt32BE(offset + 8), data.readUInt32BE(offset + 12), data[offset + 16]]);
        }
        offset += length + 12;
    }
    expect(densities).toEqual([[11811, 11811, 1]]);
}

async function expectOriginalPreview(page: Page, width: number, height: number) {
    const image = page.getByTestId('save-image-preview');
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('alt', /\S/);
    await expect(image).toHaveAttribute('src', /^data:image\/png;base64,/);
    await expect.poll(() => image.evaluate(element => {
        const current = element as HTMLImageElement;
        return current.complete ? [current.naturalWidth, current.naturalHeight] : [0, 0];
    })).toEqual([width, height]);
    const source = (await image.getAttribute('src'))!;
    expectPrintablePng(Buffer.from(source.split(',')[1], 'base64'), width, height);
    return source;
}

test('automatically dismisses successful downloads and gives a new export its own four seconds', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openStudio(page);
    const downloadPoster = async () => {
        const pending = page.waitForEvent('download');
        await page.getByTestId('export-poster').click();
        const download = await pending;
        expect(await download.failure()).toBeNull();
        const filePath = await download.path();
        expect(filePath).not.toBeNull();
        expectPrintablePng(await readFile(filePath!), 1200, 1800);
    };
    await downloadPoster();
    const notice = page.getByTestId('export-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('已开始下载');
    await expect(page.getByTestId('save-image-dialog')).toBeHidden();
    await page.clock.fastForward(3_000);
    await expect(notice).toBeVisible();
    await downloadPoster();
    await expect(notice).toBeVisible();
    await page.clock.fastForward(1_500);
    // The first download's timer would have expired by now.
    await expect(notice).toBeVisible();
    await page.clock.fastForward(2_600);
    await expect(notice).toBeHidden();
});

test('exports a layered 300 dpi PSD with named groups, waypoints, and embedded blueprint XMP', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openStudio(page);
    const pending = page.waitForEvent('download');
    await page.getByTestId('export-psd').click();
    const download = await pending;
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toMatch(/-300dpi\.psd$/);
    const filePath = await download.path();
    expect(filePath).not.toBeNull();

    const buffer = await readFile(filePath!);
    expect(buffer.subarray(0, 4).toString('ascii')).toBe('8BPS');
    expect(buffer.length).toBeGreaterThan(20_000);

    const parsed = readPsd(buffer, {
        skipLayerImageData: true,
        skipCompositeImageData: true,
        skipThumbnail: true,
    });
    expect([parsed.width, parsed.height]).toEqual([1200, 1800]);
    expect(parsed.imageResources?.resolutionInfo?.horizontalResolution).toBe(300);
    expect(parsed.imageResources?.resolutionInfo?.verticalResolution).toBe(300);

    const groupNames = parsed.children?.map(group => group.name) ?? [];
    expect(groupNames).toContain('01_Background');
    expect(groupNames).toContain('03_Route');
    expect(groupNames).toContain('04_Waypoints');
    expect(groupNames).toContain('05_Typography');

    const bgLayers = parsed.children?.find(g => g.name === '01_Background')?.children?.map(l => l.name) ?? [];
    expect(bgLayers).toContain('Paper');
    const wpLayers = parsed.children?.find(g => g.name === '04_Waypoints')?.children?.map(l => l.name) ?? [];
    expect(wpLayers.length).toBeGreaterThan(0);
    expect(wpLayers[0]).toMatch(/^WP_01_/);

    const xmp = parsed.imageResources?.xmpMetadata ?? '';
    expect(xmp).toContain('<tracebloom:blueprint>');

    const notice = page.getByTestId('export-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('PSD');
});

test('preserves landmark categories and color in the preview, PNG and layered PSD', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    type LandmarkPaint = { text: string; color: string | CanvasGradient | CanvasPattern };
    await page.addInitScript(() => {
        const state = window as Window & { landmarkText?: LandmarkPaint[] };
        state.landmarkText = [];
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
            if (this.strokeStyle === '#20252b' || this.strokeStyle === '#f7f5ee') state.landmarkText!.push({ text, color: this.fillStyle });
            return fillText.call(this, text, ...args);
        };
    });
    await openStudio(page);

    const switchControl = page.getByRole('switch', { name: '地标名称' });
    const preview = page.getByTestId('poster-preview');
    const labels = () => page.evaluate(() => (window as Window & { landmarkText?: LandmarkPaint[] }).landmarkText!.splice(0));
    const changeAndWait = async (change: () => Promise<void>) => {
        const before = await preview.getAttribute('src');
        await labels();
        await change();
        await expect(preview).not.toHaveAttribute('src', before!);
        await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true');
        return labels();
    };

    await expect(switchControl).not.toBeChecked();
    expect(await labels()).toEqual([]);
    const defaultLabels = await changeAndWait(() => switchControl.click());
    expect(defaultLabels).toContainEqual({ text: '日光岩', color: '#aeb7bd' });
    for (const category of ['water', 'places', 'attractions']) {
        await page.getByTestId(`map-landmark-category-${category}`).click();
    }
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true');
    await expect(page.getByTestId('map-landmark-category-terrain')).toHaveAttribute('aria-pressed', 'true');

    expect(await changeAndWait(() => switchControl.click())).toEqual([]);
    const selected = (await changeAndWait(() => switchControl.click())).map(item => item.text);
    expect(selected).toContain('龙头山');
    expect(selected).not.toContain('日光岩');
    expect(new Set(selected).size).toBe(selected.length);

    const color = page.getByLabel('地标颜色', { exact: true });
    const resetColor = page.getByRole('button', { name: '恢复默认地标颜色' });
    await expect(color).toHaveValue('#aeb7bd');
    await expect(resetColor).toBeDisabled();
    const customLabels = selected.map(text => ({ text, color: '#7fe2c3' }));
    expect(await changeAndWait(() => color.fill('#7fe2c3'))).toEqual(customLabels);

    const pngPending = page.waitForEvent('download');
    await page.getByTestId('export-poster').click();
    const png = await pngPending;
    expect(await png.failure()).toBeNull();
    expectPrintablePng(await readFile((await png.path())!), 1200, 1800);
    expect(await labels()).toEqual(customLabels);

    const psdPending = page.waitForEvent('download');
    await page.getByTestId('export-psd').click();
    const psd = await psdPending;
    expect(await psd.failure()).toBeNull();
    const document = readPsd(await readFile((await psd.path())!), {
        skipLayerImageData: true,
        skipCompositeImageData: true,
        skipThumbnail: true,
    });
    const group = document.children?.find(layer => layer.name === '02_Map_Landmarks');
    expect(group?.children?.map(layer => layer.name)).toEqual(['Map_Landmarks']);
    expect(await labels()).toEqual(customLabels);

    expect(await changeAndWait(() => resetColor.click())).toEqual(selected.map(text => ({ text, color: '#aeb7bd' })));
    await expect(resetColor).toBeDisabled();
    const lightThemeLabels = await changeAndWait(() => page.getByTestId('theme-alpine').click());
    await expect(color).toHaveValue('#626e77');
    expect(lightThemeLabels).toContainEqual({ text: '龙头山', color: '#626e77' });
});

test.describe('WeChat image saving', () => {
    test.use({ userAgent: wechatUserAgent, isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });

    test('shows the printable original without downloading and clears it before another export', async ({ page }) => {
        const downloads: string[] = [];
        page.on('download', download => downloads.push(download.suggestedFilename()));
        await openStudio(page);
        await page.getByTestId('mobile-tool-settings').click();
        await expect(page.getByTestId('mobile-settings-sheet')).toBeVisible();
        await page.getByTestId('poster-height').fill('2400');
        await page.getByTestId('poster-height').blur();
        await expect(page.getByTestId('poster-resolution')).toHaveText('1600 × 2400 px');
        await page.getByTestId('mobile-settings-close').click();
        await expect(page.getByTestId('mobile-download')).toBeEnabled();
        await page.getByTestId('mobile-download').click();
        const dialog = page.getByTestId('save-image-dialog');
        await expect(dialog).toHaveRole('dialog');
        await expect(dialog).toHaveAccessibleName('图片已生成');
        await expect(dialog).toContainText('长按');
        await expect(dialog).toContainText('保存图片');
        await expect(dialog).toContainText('浏览器');
        const firstSource = await expectOriginalPreview(page, 1600, 2400);
        expect(downloads).toEqual([]);
        await page.getByTestId('save-image-close').click();
        await expect(dialog).toBeHidden();
        await expect(page.locator('[data-testid="save-image-preview"][src^="data:"]')).toHaveCount(0);
        await expect(page.getByTestId('mobile-download')).toBeEnabled();
        await expect(page.getByTestId('mobile-download')).toBeFocused();

        await page.getByTestId('mobile-tool-typography').click();
        await page.getByTestId('frame-title').fill('微信内再次生成的作品');
        await page.getByTestId('mobile-settings-close').click();
        await expect(page.getByTestId('mobile-download')).toBeEnabled();
        await page.getByTestId('mobile-download').click();
        await expect(dialog).toBeVisible();
        const secondSource = await expectOriginalPreview(page, 1600, 2400);
        expect(secondSource).not.toBe(firstSource);
        expect(downloads).toEqual([]);
        await page.getByTestId('save-image-close').click();
        await expect(dialog).toBeHidden();
        await expect(page.locator('[data-testid="save-image-preview"][src^="data:"]')).toHaveCount(0);
    });

    test('offers English long-press saving at phone width with no download or horizontal overflow', async ({ context, page }) => {
        await context.addCookies([{ name: 'tracebloom_locale', value: 'en', url: baseURL }]);
        await page.setViewportSize({ width: 320, height: 720 });
        const downloads: string[] = [];
        page.on('download', download => downloads.push(download.suggestedFilename()));
        await openStudio(page);
        await page.getByTestId('mobile-download').click();
        const dialog = page.getByTestId('save-image-dialog');
        await expect(dialog).toHaveRole('dialog');
        await expect(dialog).toHaveAccessibleName(/image|poster/i);
        await expect(dialog).toContainText(/(?:press|touch) and hold|long.press/i);
        await expect(dialog).toContainText(/save (?:the )?image/i);
        await expect(dialog).toContainText(/browser/i);
        await expectOriginalPreview(page, 1200, 1800);
        const dialogBox = (await dialog.boundingBox())!;
        const imageBox = (await page.getByTestId('save-image-preview').boundingBox())!;
        expect(dialogBox.x).toBeGreaterThanOrEqual(0);
        expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(321);
        expect(imageBox.x).toBeGreaterThanOrEqual(dialogBox.x);
        expect(imageBox.x + imageBox.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(downloads).toEqual([]);
        await page.getByTestId('save-image-close').click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('mobile-download')).toBeFocused();
    });
});
