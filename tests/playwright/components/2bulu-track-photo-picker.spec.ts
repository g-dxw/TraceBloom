import { readFileSync } from 'node:fs';
import { expect, test } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';
const vectorTile = readFileSync(new URL('../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf', import.meta.url));

// Valid 16x4 widescreen asymmetric PNG fixture (left half orange, right half blue) for horizontal pan tests.
const SAMPLE_PHOTO_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAECAIAAAAI1ii7AAAAFklEQVR4nGP4Ei2PFcn63cCKGAafBgA+s1YhSPfZ4gAAAABJRU5ErkJggg==',
    'base64',
);
// Valid 4x4 teal PNG fixture for switching photos.
const SECOND_PHOTO_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGNgYGCQZmBgYGBgYAAABaABAcJ6lO4AAAAASUVORK5CYII=',
    'base64',
);

const TRACK_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="2bulu" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>五台山顺朝测试</name></metadata>
  <wpt lat="39.0556" lon="113.6564">
    <ele>2528</ele>
    <name>起点·鸿门岩</name>
    <desc>https://down-files.2bulu.com/f/d1?downParams=PHOTO_ONE</desc>
    <link href="https://down-files.2bulu.com/f/d1?downParams=PHOTO_ONE"><text>媒体文件</text></link>
  </wpt>
  <wpt lat="39.0534" lon="113.6584">
    <ele>2548</ele>
    <name>日出风景</name>
    <link href="https://down-files.2bulu.com/f/d1?downParams=PHOTO_TWO"><text>媒体文件</text></link>
  </wpt>
  <wpt lat="39.0520" lon="113.6590">
    <ele>2560</ele>
    <name>失效图片</name>
    <link href="https://down-files.2bulu.com/f/d1?downParams=PHOTO_BROKEN"><text>媒体文件</text></link>
  </wpt>
  <trk><name>五台山顺朝测试</name><trkseg>
    <trkpt lat="39.0556" lon="113.6564"><ele>2528</ele><time>2026-07-07T20:34:00Z</time></trkpt>
    <trkpt lat="39.0545" lon="113.6574"><ele>2538</ele><time>2026-07-07T20:36:00Z</time></trkpt>
    <trkpt lat="39.0534" lon="113.6584"><ele>2548</ele><time>2026-07-07T20:38:00Z</time></trkpt>
    <trkpt lat="39.0520" lon="113.6590"><ele>2560</ele><time>2026-07-07T20:40:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route((url) => url.pathname === '/tools/route-frame/location', (route) =>
        route.fulfill({ json: { country: '中国', province: '山西省', city: '忻州市' } }),
    );
    await page.route((url) => url.hostname === 'tiles.openfreemap.org', (route) => {
        const isTileIndex = new URL(route.request().url()).pathname === '/planet';
        return route.fulfill({
            contentType: isTileIndex ? 'application/json' : 'application/x-protobuf',
            headers: { 'access-control-allow-origin': '*' },
            body: isTileIndex
                ? JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/photo-fixture/{z}/{x}/{y}.pbf'] })
                : vectorTile,
        });
    });
});

test('picks 2bulu track photos as background, switches/clears cleanly, handles failed links, and exports PNG poster', async ({ page }) => {
    const proxiedUrls: string[] = [];
    await page.route((url) => url.pathname === '/tools/route-frame/photo', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        proxiedUrls.push(target);
        if (target.includes('PHOTO_ONE')) {
            await route.fulfill({ status: 200, contentType: 'image/png', body: SAMPLE_PHOTO_PNG });
            return;
        }
        if (target.includes('PHOTO_TWO')) {
            await route.fulfill({ status: 200, contentType: 'image/png', body: SECOND_PHOTO_PNG });
            return;
        }
        // Return invalid image bytes with HTTP 200 so browser image decode fails without spurious 404 console errors.
        await route.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from('corrupt-image-bytes') });
    });

    expect((await page.goto('/'))?.status()).toBe(200);
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });
    // Default sample track has no photo links: picker trigger stays hidden.
    await expect(page.getByTestId('track-photo-picker-open')).toBeHidden();

    // Import 2bulu GPX with 3 photo waypoints (including duplicate <desc>+<link> on the first one).
    await page.getByTestId('track-file').setInputFiles({
        name: 'wutai-2bulu.gpx',
        mimeType: 'application/gpx+xml',
        buffer: Buffer.from(TRACK_GPX, 'utf8'),
    });

    // Open the track photo picker modal.
    const trigger = page.getByTestId('track-photo-picker-open');
    await expect(trigger).toBeVisible({ timeout: 15_000 });
    await expect(trigger).toContainText('3');
    await trigger.click();

    const picker = page.getByTestId('track-photo-picker');
    await expect(picker).toBeVisible();
    await expect(page.getByTestId('track-photo-option-1')).toContainText('起点·鸿门岩');
    await expect(page.getByTestId('track-photo-option-2')).toContainText('日出风景');
    await expect(page.getByTestId('track-photo-option-3')).toContainText('失效图片');

    // Select first track photo as poster background; dialog closes automatically on success.
    await page.getByTestId('track-photo-option-1').click();
    await expect(picker).toBeHidden();
    await expect(page.getByTestId('track-photo-active')).toContainText('起点·鸿门岩');
    await expect(page.getByTestId('photo-opacity')).toBeVisible();
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });

    // Verify requests went through our same-origin proxy.
    expect(proxiedUrls.some((u) => u.includes('PHOTO_ONE'))).toBe(true);

    // Widescreen background photo enables horizontal framing drag & slider; dragging updates the rendered poster.
    await expect(page.getByTestId('photo-pan-toggle')).toBeVisible();
    await expect(page.getByTestId('photo-offset-x')).toBeVisible();
    const previewImg = page.getByTestId('poster-preview');
    const posterBeforePan = (await previewImg.getAttribute('src'))!;
    await page.getByTestId('photo-pan-toggle').click();
    const panSurface = page.getByTestId('photo-pan-surface');
    await expect(panSurface).toBeVisible();
    const panBox = (await panSurface.boundingBox())!;
    await page.mouse.move(panBox.x + panBox.width * 0.5, panBox.y + panBox.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(panBox.x + panBox.width * 0.85, panBox.y + panBox.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(previewImg).not.toHaveAttribute('src', posterBeforePan);
    await expect(page.getByTestId('photo-pan-reset')).toBeVisible();
    await page.getByTestId('photo-pan-toggle').click();

    // Drag the route difficulty badge on the poster canvas and verify it repositions and can reset.
    const diffHandle = page.getByTestId('overlay-drag-difficulty');
    await expect(diffHandle).toBeVisible();
    const diffBefore = (await diffHandle.boundingBox())!;
    const posterBeforeDiffDrag = (await previewImg.getAttribute('src'))!;
    await page.mouse.move(diffBefore.x + diffBefore.width / 2, diffBefore.y + diffBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(diffBefore.x + diffBefore.width / 2 - 90, diffBefore.y + diffBefore.height / 2 + 70, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId('route-frame-studio')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(previewImg).not.toHaveAttribute('src', posterBeforeDiffDrag);
    const diffAfter = (await diffHandle.boundingBox())!;
    expect(diffAfter.x).toBeLessThan(diffBefore.x - 20);
    expect(diffAfter.y).toBeGreaterThan(diffBefore.y + 20);
    await expect(page.getByTestId('difficulty-pos-reset')).toBeVisible();
    await page.getByTestId('difficulty-pos-reset').click();

    // Export PNG poster with the track photo active (proves canvas is untainted).
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-poster').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/i);
    await expect(page.getByTestId('export-notice')).toBeVisible();

    // Reopen modal and switch to second track photo.
    await trigger.click();
    await expect(picker).toBeVisible();
    await expect(page.getByTestId('track-photo-option-1')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('track-photo-option-2').click();
    await expect(picker).toBeHidden();
    await expect(page.getByTestId('track-photo-active')).toContainText('日出风景');

    // Reopen modal, click broken photo: stays open and shows error alert without crashing.
    await trigger.click();
    await expect(picker).toBeVisible();
    await page.getByTestId('track-photo-option-3').click();
    await expect(picker).toBeVisible();
    await expect(page.getByTestId('track-photo-error')).toBeVisible();

    // Restore/clear background photo cleanly from modal footer.
    await page.getByTestId('track-photo-clear').click();
    await expect(picker).toBeHidden();
    await expect(page.getByTestId('remove-photo')).toBeHidden();
});
