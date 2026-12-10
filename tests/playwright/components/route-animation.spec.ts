import { readFile } from 'node:fs/promises';
import { expect, test } from '../fixtures';

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? 'http://127.0.0.1:5182';

test.use({ baseURL, timezoneId: 'Asia/Shanghai' });
test.setTimeout(90_000);

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: 'tracebloom_locale', value: 'zh', url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.route((url) => url.pathname === '/tools/route-frame/location', (route) => route.fulfill({ json: {} }));
});

test('previews route animation in-place on main canvas and exports MP4 video and Android Motion Photo', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    const studio = page.getByTestId('route-frame-studio');
    await expect(studio).toHaveAttribute('data-ready', 'true', { timeout: 45_000 });

    // Open in-place animation preview on main poster stage
    const animToggle = page.getByTestId('animation-toggle');
    await expect(animToggle).toBeVisible();
    await animToggle.click();

    const animCanvas = page.getByTestId('animation-canvas');
    const animBar = page.getByTestId('animation-bar');
    await expect(animCanvas).toBeVisible({ timeout: 20_000 });
    await expect(animBar).toBeVisible();

    // Live stats toggle defaults to ON and can be toggled cleanly
    const statsToggle = page.getByTestId('animation-stats-toggle');
    await expect(statsToggle).toHaveAttribute('aria-pressed', 'true');

    // Switch duration preset to 1.5s for fast export verification
    const preset15 = page.getByTestId('animation-duration-1.5');
    await preset15.click();
    await expect(preset15).toHaveAttribute('aria-pressed', 'true');

    // Pause, scrub to 0.9s (~60% progress), and verify the canvas has rendered non-empty mid-route pixels
    const scrubber = page.getByTestId('animation-scrubber');
    await scrubber.fill('0.9');
    await scrubber.dispatchEvent('input');
    await page.waitForTimeout(180);

    const canvasDims = await animCanvas.evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        return {
            width: canvas.width,
            height: canvas.height,
            dataUrlLen: canvas.toDataURL('image/png').length,
        };
    });
    expect(canvasDims.width).toBeGreaterThan(200);
    expect(canvasDims.height).toBeGreaterThan(200);
    expect(canvasDims.width % 2).toBe(0);
    expect(canvasDims.height % 2).toBe(0);
    expect(canvasDims.dataUrlLen).toBeGreaterThan(5_000);

    // Capture a screenshot of the in-place animation preview + floating control bar
    await page.screenshot({ path: '/tmp/tracebloom-animation-preview.png' });

    // Export MP4 (or WebM fallback if browser lacks WebCodecs H.264)
    const mp4DownloadPromise = page.waitForEvent('download', { timeout: 45_000 });
    await page.getByTestId('export-animation-mp4').click();
    const mp4Download = await mp4DownloadPromise;
    const mp4FileName = mp4Download.suggestedFilename();
    expect(mp4FileName).toMatch(/\.(mp4|webm)$/);
    const mp4Path = await mp4Download.path();
    expect(mp4Path).toBeTruthy();
    const mp4Bytes = await readFile(mp4Path!);
    expect(mp4Bytes.byteLength).toBeGreaterThan(10_000);

    const isMp4 = mp4FileName.endsWith('.mp4');
    if (isMp4) {
        // Verify ISO BMFF ftyp header
        expect(mp4Bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    }

    // Export Android single-file Motion Photo (.jpg) when H.264 MP4 is supported
    if (isMp4) {
        const motionDownloadPromise = page.waitForEvent('download', { timeout: 45_000 });
        await page.getByTestId('export-motion-photo').click();
        const motionDownload = await motionDownloadPromise;
        expect(motionDownload.suggestedFilename()).toMatch(/-motion\.jpg$/);
        const motionPath = await motionDownload.path();
        expect(motionPath).toBeTruthy();
        const motionBytes = await readFile(motionPath!);

        // Starts with JPEG SOI (FF D8)
        expect(motionBytes[0]).toBe(0xff);
        expect(motionBytes[1]).toBe(0xd8);

        // Contains Google Motion Photo XMP with MicroVideoOffset matching embedded MP4 tail
        const headText = motionBytes.subarray(0, Math.min(motionBytes.byteLength, 8192)).toString('latin1');
        expect(headText).toContain('GCamera:MotionPhoto="1"');
        const offsetMatch = headText.match(/GCamera:MicroVideoOffset="(\d+)"/);
        expect(offsetMatch).not.toBeNull();
        const embeddedMp4Length = Number(offsetMatch![1]);
        expect(embeddedMp4Length).toBeGreaterThan(10_000);

        const mp4Start = motionBytes.byteLength - embeddedMp4Length;
        // JPEG EOI immediately precedes embedded MP4, and embedded MP4 starts with ftyp
        expect(motionBytes[mp4Start - 2]).toBe(0xff);
        expect(motionBytes[mp4Start - 1]).toBe(0xd9);
        expect(motionBytes.subarray(mp4Start + 4, mp4Start + 8).toString('ascii')).toBe('ftyp');

        // Export iOS Live Photo paired ZIP (.jpg + .mov)
        const iosDownloadPromise = page.waitForEvent('download', { timeout: 45_000 });
        await page.getByTestId('export-ios-live-photo').click();
        const iosDownload = await iosDownloadPromise;
        expect(iosDownload.suggestedFilename()).toMatch(/-ios-live\.zip$/);
        const iosPath = await iosDownload.path();
        expect(iosPath).toBeTruthy();
        const iosZipBytes = await readFile(iosPath!);
        // ZIP local file header magic PK\x03\x04
        expect(iosZipBytes[0]).toBe(0x50);
        expect(iosZipBytes[1]).toBe(0x4b);
        expect(iosZipBytes.byteLength).toBeGreaterThan(50_000);
    }

    // Close animation mode and confirm return to static poster preview
    await page.getByTestId('animation-close').click();
    await expect(animCanvas).toHaveCount(0);
    await expect(page.getByTestId('poster-preview')).toBeVisible();
    expect(consoleErrors).toEqual([]);
});
