import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5180';

// Small valid 1x1 PNG (sky blue) to exercise full photo-overlay flow locally.
const SKY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(60_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route(url => url.pathname === '/tools/route-frame/location', route => route.fulfill({ json: {} }));
});

test('supports decoupled layout, custom route colour, map+photo blending, text effects, presets, drag repositioning, and PNG export', async ({ page }) => {
    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });

    const preview = page.getByTestId('poster-preview');
    const editorialSrc = (await preview.getAttribute('src'))!;

    // Satellite map entry is available alongside vector map
    await expect(page.getByTestId('map-style-vector')).toBeVisible();
    await expect(page.getByTestId('map-style-satellite')).toBeVisible();
    await expect(page.getByTestId('map-opacity')).toBeVisible();

    // Switch layout explicitly to side-by-side (split) on portrait poster + custom solid route colour + crisp text outline
    await page.getByTestId('layout-split').click();
    await expect(studio).toHaveAttribute('data-typography-layout', 'split');
    await page.getByTestId('route-color-custom').click();
    await expect(studio).toHaveAttribute('data-route-color-mode', 'custom');
    await page.getByTestId('route-swatch-22c55e').click();
    await expect(page.getByTestId('route-swatch-22c55e')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('text-effect-stroke').click();
    await expect(studio).toHaveAttribute('data-text-effect', 'stroke');
    await expect(page.getByTestId('text-effect-strength')).toBeVisible();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', editorialSrc);
    const splitCustomSrc = (await preview.getAttribute('src'))!;

    // Switch back to stacked layout with elevation colour ramp and circle markers
    await page.getByTestId('layout-stacked').click();
    await expect(studio).toHaveAttribute('data-typography-layout', 'stacked');
    await page.getByTestId('route-color-elevation').click();
    await expect(studio).toHaveAttribute('data-route-color-mode', 'elevation');
    await page.getByTestId('overlay-palette-alpine-glacier').click();
    await expect(page.getByTestId('overlay-palette-alpine-glacier')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('overlay-marker-circle').click();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', splitCustomSrc);

    // Toggle standalone difficulty switch and shared auto-calculated stats
    await page.getByTestId('difficulty-toggle').click();
    await expect(page.getByTestId('difficulty-toggle')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('difficulty-toggle').click();
    await expect(page.getByTestId('difficulty-toggle')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('overlay-stat-calories').click();
    await expect(page.getByTestId('overlay-stat-calories')).toHaveAttribute('aria-pressed', 'true');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    const editorialComboSrc = (await preview.getAttribute('src'))!;

    // Upload a photo while vector map stays ON -> both blend together and map controls remain enabled
    await page.getByTestId('photo-file').setInputFiles({
        name: 'sky.png',
        mimeType: 'image/png',
        buffer: Buffer.from(SKY_PNG_BASE64, 'base64'),
    });
    await expect(page.getByTestId('map-toggle')).toBeEnabled();
    await expect(page.getByTestId('map-toggle')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('photo-opacity')).toBeVisible();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', editorialComboSrc);

    // Switch to HUD floating typography while map + photo are active -> HUD is draggable, route stays geo-locked
    await page.getByTestId('layout-hud').click();
    await expect(studio).toHaveAttribute('data-typography-style', 'hud');
    await expect(studio).toHaveAttribute('data-typography-layout', 'hud');
    await expect(page.getByTestId('overlay-stat-calories')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('theme-blueprint')).toBeVisible();
    await expect(page.getByTestId('overlay-drag-hud')).toBeVisible();
    await expect(page.getByTestId('overlay-drag-route')).toHaveCount(0);
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });

    // Apply sky-corner preset (turns map off while keeping uploaded photo) -> route unlocks for free dragging
    await page.getByTestId('studio-preset-sky-corner').click();
    await expect(page.getByTestId('overlay-marker-pin-arrows')).toHaveAttribute('aria-pressed', 'true');
    await expect(studio).toHaveAttribute('data-text-effect', 'shadow');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });

    // Toggle additional auto-calculated stats chip and set optional weather
    const beforeStatsSrc = (await preview.getAttribute('src'))!;
    await page.getByTestId('overlay-weather').fill('晴 15°C');
    await page.getByTestId('overlay-stat-steps').click();
    await expect(page.getByTestId('overlay-stat-steps')).toHaveAttribute('aria-pressed', 'true');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', beforeStatsSrc);

    // Drag route handle on the poster canvas to reposition
    const routeHandle = page.getByTestId('overlay-drag-route');
    await expect(routeHandle).toBeVisible();
    const routeBoxBefore = (await routeHandle.boundingBox())!;
    const beforeDragSrc = (await preview.getAttribute('src'))!;
    await page.mouse.move(routeBoxBefore.x + routeBoxBefore.width / 2, routeBoxBefore.y + routeBoxBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(routeBoxBefore.x + routeBoxBefore.width / 2 - 48, routeBoxBefore.y + routeBoxBefore.height / 2 + 56, { steps: 6 });
    await page.mouse.up();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', beforeDragSrc);
    const routeBoxAfter = (await routeHandle.boundingBox())!;
    expect(routeBoxAfter.x).toBeLessThan(routeBoxBefore.x - 10);
    expect(routeBoxAfter.y).toBeGreaterThan(routeBoxBefore.y + 10);

    // Drag HUD handle on the poster canvas
    const hudHandle = page.getByTestId('overlay-drag-hud');
    const hudBoxBefore = (await hudHandle.boundingBox())!;
    const beforeHudDragSrc = (await preview.getAttribute('src'))!;
    await page.mouse.move(hudBoxBefore.x + hudBoxBefore.width / 2, hudBoxBefore.y + hudBoxBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(hudBoxBefore.x + hudBoxBefore.width / 2 + 30, hudBoxBefore.y + hudBoxBefore.height / 2 + 36, { steps: 6 });
    await page.mouse.up();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', beforeHudDragSrc);
    const hudBoxAfter = (await hudHandle.boundingBox())!;
    expect(hudBoxAfter.y).toBeGreaterThan(hudBoxBefore.y + 10);

    // Export high-res PNG poster
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-poster').click();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const png = await readFile(filePath!);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(png.length).toBeGreaterThan(10_000);

    // Switching to 3D frame mode keeps HUD/elevation scoped to flat posters
    await page.getByTestId('mode-frame').click();
    await expect(studio).toHaveAttribute('data-output-mode', 'frame');
    await expect(studio).toHaveAttribute('data-typography-style', 'editorial');
});

test('defaults start + end + peak waypoints, supports quick toggles, canvas pick snapping, and anchor/label dragging', async ({ page }) => {
    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });

    const preview = page.getByTestId('poster-preview');
    const initialSrc = (await preview.getAttribute('src'))!;

    // Default quick waypoints: start + end + peak ON, low OFF
    await expect(page.getByTestId('waypoint-quick-start')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('waypoint-quick-end')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('waypoint-quick-peak')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('waypoint-quick-low')).toHaveAttribute('aria-pressed', 'false');

    // Start & end default to circle-only (no label handle until named), while peak already has a draggable label
    await expect(page.getByTestId('waypoint-drag-label-builtin-start')).toHaveCount(0);
    await expect(page.getByTestId('waypoint-drag-label-builtin-peak')).toBeVisible();

    // Naming start pulls out a draggable callout label
    await page.getByTestId('waypoint-name-0').fill('钢琴码头');
    await expect(page.getByTestId('waypoint-drag-label-builtin-start')).toBeVisible();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', initialSrc);

    // Toggle lowest point quick chip on
    await page.getByTestId('waypoint-quick-low').click();
    await expect(page.getByTestId('waypoint-quick-low')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('waypoint-drag-label-builtin-low')).toBeVisible();

    // Add a custom waypoint (snapped onto track) and rename it
    await page.getByTestId('waypoint-add').click();
    const customItem = page.locator('[data-waypoint-kind="custom"]').first();
    await expect(customItem).toBeVisible();
    await customItem.locator('input[type="text"], input:not([type])').first().fill('观景台');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });

    // Drag the custom waypoint's label callout to adjust its display offset
    const labelHandle = page.locator('[data-testid^="waypoint-drag-label-wpt-"]').first();
    await expect(labelHandle).toBeVisible();
    const labelBefore = (await labelHandle.boundingBox())!;
    const beforeLabelDrag = (await preview.getAttribute('src'))!;
    await page.mouse.move(labelBefore.x + labelBefore.width / 2, labelBefore.y + labelBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(labelBefore.x + labelBefore.width / 2 + 44, labelBefore.y + labelBefore.height / 2 - 32, { steps: 6 });
    await page.mouse.up();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', beforeLabelDrag);
    const labelAfter = (await labelHandle.boundingBox())!;
    expect(labelAfter.x).toBeGreaterThan(labelBefore.x + 10);

    // Drag the custom waypoint's anchor dot along the route to slide to a different track point
    const anchorHandle = page.locator('[data-testid^="waypoint-drag-anchor-wpt-"]').first();
    await expect(anchorHandle).toBeVisible();
    const anchorBefore = (await anchorHandle.boundingBox())!;
    const beforeAnchorDrag = (await preview.getAttribute('src'))!;
    await page.mouse.move(anchorBefore.x + anchorBefore.width / 2, anchorBefore.y + anchorBefore.height / 2);
    await page.mouse.down();
    await page.mouse.move(anchorBefore.x + anchorBefore.width / 2 - 70, anchorBefore.y + anchorBefore.height / 2 + 90, { steps: 6 });
    await page.mouse.up();
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
    await expect(preview).not.toHaveAttribute('src', beforeAnchorDrag);
    const anchorAfter = (await anchorHandle.boundingBox())!;
    expect(Math.hypot(anchorAfter.x - anchorBefore.x, anchorAfter.y - anchorBefore.y)).toBeGreaterThan(8);

    // Pick-on-canvas mode snaps a click directly onto the track and adds a second custom waypoint
    await page.getByTestId('waypoint-pick-toggle').click();
    const pickSurface = page.getByTestId('waypoint-pick-surface');
    await expect(pickSurface).toBeVisible();
    const surfaceBox = (await pickSurface.boundingBox())!;
    await page.mouse.click(surfaceBox.x + surfaceBox.width * 0.52, surfaceBox.y + surfaceBox.height * 0.48);
    await expect(page.locator('[data-waypoint-kind="custom"]')).toHaveCount(2);
    await expect(pickSurface).toHaveCount(0);
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });

    // Importing a GPX with dense embedded <wpt> markers keeps them opt-in via the picker dialog
    const denseGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="39.0431" lon="113.6606"><ele>2764</ele><name>风景</name></wpt>
  <wpt lat="39.04311" lon="113.66061"><ele>2764</ele><name>风景</name></wpt>
  <wpt lat="39.0431" lon="113.6606"><ele>2764</ele><name>东台·望海寺</name></wpt>
  <wpt lat="39.0900" lon="113.6600"><ele>3061</ele><name>北台顶</name></wpt>
  <trk><name>五台山测试</name><trkseg>
    <trkpt lat="39.0400" lon="113.6600"><ele>2528</ele></trkpt>
    <trkpt lat="39.0431" lon="113.6606"><ele>2764</ele></trkpt>
    <trkpt lat="39.0900" lon="113.6600"><ele>3061</ele></trkpt>
  </trkseg></trk>
</gpx>`;
    await page.getByTestId('track-file').setInputFiles({
        name: 'wutai.gpx',
        mimeType: 'application/gpx+xml',
        buffer: Buffer.from(denseGpx, 'utf-8'),
    });
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
    // None of the embedded <wpt> markers are auto-dumped onto the canvas
    await expect(page.locator('[data-waypoint-kind="custom"]')).toHaveCount(0);
    // Picker button shows the 3 deduplicated candidates and lets the user search & check landmarks
    const pickerTrigger = page.getByTestId('waypoint-file-picker-open');
    await expect(pickerTrigger).toBeVisible();
    await expect(pickerTrigger).toContainText('3');
    await pickerTrigger.click();
    await expect(page.getByTestId('waypoint-file-picker-dialog')).toBeVisible();
    await page.getByTestId('waypoint-file-search').fill('北台');
    await expect(page.locator('[data-testid^="waypoint-file-option-"]')).toHaveCount(1);
    await page.getByTestId('waypoint-file-option-0').click();
    await expect(page.getByTestId('waypoint-file-option-0')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-waypoint-kind="custom"]')).toHaveCount(1);
});
