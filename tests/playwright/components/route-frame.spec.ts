import { readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "../fixtures";

const baseURL = process.env.TRACEBLOOM_TEST_BASE_URL ?? "http://127.0.0.1:5180";
const routePath = "/";
const toolApiPath = "/tools/route-frame";
const sampleSubtitle = {
    zh: "中国 · 福建省 · 厦门市 · 2026.06.22 · 1 DAY",
    en: "CHINA · FUJIAN · XIAMEN · 2026.06.22 · 1 DAY",
} as const;

test.use({ baseURL, timezoneId: "Asia/Shanghai" });
test.setTimeout(90_000);

const gpxPoints = Array.from({ length: 12 }, (_, index) => {
    const longitude = 106.55 + index * 0.00035;
    const latitude = 29.56 + Math.sin(index / 2) * 0.001;
    return `<trkpt lat="${latitude}" lon="${longitude}"><ele>${210 + index * 7}</ele><time>${new Date(Date.UTC(2026, 10, 28, 1, index)).toISOString()}</time></trkpt>`;
}).join("");

const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="TraceBloom test" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>山脊测试轨迹</name></metadata><trk><name>山脊测试轨迹</name><trkseg>${gpxPoints}</trkseg></trk></gpx>`;

const tcxPoints = Array.from({ length: 12 }, (_, index) => `<Trackpoint><Time>${new Date(Date.UTC(2026, 10, 28, 1, index)).toISOString()}</Time><Position><LatitudeDegrees>${29.56 + index * 0.0002}</LatitudeDegrees><LongitudeDegrees>${106.55 + index * 0.0003}</LongitudeDegrees></Position><AltitudeMeters>${200 + index * 4}</AltitudeMeters></Trackpoint>`).join("");
const tcx = `<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Courses><Course><Name>晨跑测试轨迹</Name><Track>${tcxPoints}</Track></Course></Courses></TrainingCenterDatabase>`;

function measuredGpx(name: string, samples: Array<readonly [metres: number, seconds: number, elevation: number]>) {
    const metresPerDegree = Math.PI * 6_371_008.8 / 180;
    const points = samples.map(([metres, seconds, elevation]) => `<trkpt lat="0" lon="${metres / metresPerDegree}"><ele>${elevation}</ele><time>${new Date(Date.UTC(2026, 10, 28, 1) + seconds * 1000).toISOString()}</time></trkpt>`).join("");
    return `<gpx version="1.1" creator="Synthetic metrics regression" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><trkseg>${points}</trkseg></trk></gpx>`;
}

interface RecordedCanvasText {
    text: string;
    x: number;
    y: number;
    right: number;
    canvasWidth: number;
    canvasHeight: number;
}

async function recordMetricRendering(page: Page) {
    await page.evaluate(() => {
        const state = window as unknown as Window & { __metricText: string[]; __metricDemCalls: number; __metricCanvasText: RecordedCanvasText[] };
        state.__metricText = [];
        state.__metricDemCalls = 0;
        state.__metricCanvasText = [];
        const originalText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args: [number, number, number?]) {
            state.__metricText.push(String(text));
            const transform = this.getTransform();
            state.__metricCanvasText.push({
                text: String(text),
                x: transform.a * args[0] + transform.c * args[1] + transform.e,
                y: transform.b * args[0] + transform.d * args[1] + transform.f,
                right: transform.a * (args[0] + this.measureText(String(text)).width) + transform.c * args[1] + transform.e,
                canvasWidth: this.canvas.width,
                canvasHeight: this.canvas.height,
            });
            return originalText.call(this, text, ...args);
        };
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.startsWith("/elevation-tiles-prod/terrarium/") || new URL(requestUrl, location.href).pathname.startsWith("/tools/route-frame/terrain/terrarium/")) state.__metricDemCalls++;
            return originalFetch(input, init);
        };
    });
}

async function expectRenderedPosterLayout(page: Page, poster: { width: number; height: number; data: Buffer }, language: "zh" | "en" = "zh") {
    const calls = await page.evaluate(({ width, height }) => {
        const state = window as unknown as Window & { __metricCanvasText: RecordedCanvasText[] };
        return state.__metricCanvasText.filter(call => call.canvasWidth === width && call.canvasHeight === height);
    }, { width: poster.width, height: poster.height });
    const findTextRun = (text: string) => {
        const index = calls.findIndex((call, index) => call.text === text ||
            calls.slice(index, index + [...text].length).map(item => item.text).join("") === text);
        return index < 0 ? [] : calls.slice(index, index + (calls[index].text === text ? 1 : [...text].length));
    };
    const findText = (text: string) => findTextRun(text)[0];
    const labels = language === "zh"
        ? ["距离", "运动时长", "配速", "累计爬升", "海拔"]
        : ["DISTANCE", "TIME", "PACE", "ELEV GAIN", "ELEVATION"];
    const untranslatedLabels = language === "zh"
        ? ["DISTANCE", "TIME", "PACE", "ELEV GAIN", "ELEVATION"]
        : ["距离", "运动时长", "配速", "累计爬升", "海拔"];
    const metricDefinitions = [
        { label: labels[0], value: "8.27", unit: "KM" },
        { label: labels[1], value: "3:51:05", unit: "" },
        { label: labels[2], value: "27:56", unit: "/KM" },
        { label: labels[3], value: "240", unit: "M" },
    ];
    const metrics = metricDefinitions.map(metric => {
        const call = findText(metric.value);
        expect(call, `Canvas must draw the complete metric ${metric.value}`).toBeDefined();
        return call!;
    });
    const metricRight = Math.max(...metricDefinitions.map((metric, index) => {
        const unit = calls[calls.indexOf(metrics[index]) + 1];
        return metric.unit && unit?.text === metric.unit ? unit.right : metrics[index].right;
    }));
    const labelRuns = metricDefinitions.map((metric, index) => {
        const glyphs = findTextRun(metric.label);
        expect(glyphs.length, `Canvas must draw the complete label ${metric.label}`).toBeGreaterThan(0);
        if (metric.unit) {
            const unit = calls[calls.indexOf(metrics[index]) + 1];
            expect(unit.text).toBe(metric.unit);
            expect(unit.x).toBeGreaterThan(metrics[index].x);
            expect(Math.abs(unit.y - metrics[index].y)).toBeLessThan(poster.height * 0.005);
        }
        return glyphs;
    });
    for (const label of untranslatedLabels) expect(findTextRun(label), `Canvas must not retain ${label} in ${language}`).toHaveLength(0);
    const expectSingleLineText = (text: string) => {
        const glyphs = findTextRun(text);
        expect(glyphs.length, `Canvas must draw the complete text ${text}`).toBeGreaterThan(0);
        for (let index = 0; index < glyphs.length; index++) {
            expect(Math.abs(glyphs[index].y - glyphs[0].y)).toBeLessThan(poster.height * 0.005);
            if (index) expect(glyphs[index].x).toBeGreaterThan(glyphs[index - 1].x);
        }
        return glyphs[0];
    };
    expect(findText("TRACEBLOOM"), "Export uses the standalone TraceBloom brand").toBeDefined();
    expect(calls.map(call => call.text).join("")).not.toContain("VOYAGETRACK");
    const heading = expectSingleLineText(language === "zh" ? "厦门 · 鼓浪屿" : "GULANGYU");
    const subtitle = expectSingleLineText(sampleSubtitle[language]);
    const elevation = findText(labels[4]);
    expect(findText("-2–68 M"), "Elevation range retains its numeric values and M unit in either language").toBeDefined();
    expect(heading).toBeDefined();
    expect(subtitle).toBeDefined();
    expect(elevation).toBeDefined();
    const wide = poster.width >= poster.height;
    if (wide) {
        expect(Math.max(...metrics.map(call => call.x)) - Math.min(...metrics.map(call => call.x))).toBeLessThan(poster.width * 0.005);
        for (let index = 1; index < metrics.length; index++) expect(metrics[index].y).toBeGreaterThan(metrics[index - 1].y);
        expect(Math.max(...metrics.map(call => call.x))).toBeLessThan(poster.width / 2);
        const metricLabels = labelRuns.map((glyphs, index) => {
            for (let glyph = 0; glyph < glyphs.length; glyph++) {
                expect(Math.abs(glyphs[glyph].y - metrics[index].y)).toBeLessThan(poster.height * 0.005);
                if (glyph) expect(glyphs[glyph].x).toBeGreaterThan(glyphs[glyph - 1].x);
            }
            expect(glyphs[glyphs.length - 1].x).toBeLessThan(metrics[index].x);
            return glyphs[0];
        });
        expect(Math.max(...metricLabels.map(call => call.x)) - Math.min(...metricLabels.map(call => call.x))).toBeLessThan(poster.width * 0.005);
        expect(elevation!.x).toBeGreaterThan(metricRight);
        expect(elevation!.y).toBeGreaterThan(poster.height * 0.65);
    } else {
        expect(Math.max(...metrics.map(call => call.y)) - Math.min(...metrics.map(call => call.y))).toBeLessThan(poster.height * 0.005);
        for (let index = 1; index < metrics.length; index++) expect(metrics[index].x).toBeGreaterThan(metrics[index - 1].x);
        expect(elevation!.y).toBeLessThan(metrics[0].y);
    }
    expect(heading!.y).toBeLessThan(subtitle!.y);
    expect(subtitle!.y).toBeLessThan(metrics[0].y);

    const pixels = await page.evaluate(async ({ source, chartY, subtitleY, chartBottom }) => {
        const image = new Image();
        image.src = source;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const route = { count: 0, sumX: 0 };
        const chart = { count: 0, sumX: 0, minX: canvas.width, maxX: 0 };
        const map = { left: 0, right: 0 };
        // Stay below the subtitle and above the portrait metric row. The
        // ELEVATION baseline separates route geometry from the lower chart.
        for (let y = Math.ceil(subtitleY + canvas.height * 0.01); y < chartBottom; y += 2) {
            for (let x = 0; x < canvas.width; x += 2) {
                const index = (y * canvas.width + x) * 4;
                const r = data[index], g = data[index + 1], b = data[index + 2];
                if (y < chartY) {
                    const building = Math.abs(r - 48) < 3 && Math.abs(g - 53) < 3 && Math.abs(b - 59) < 3;
                    const water = Math.abs(r - 16) < 3 && Math.abs(g - 28) < 3 && Math.abs(b - 39) < 3;
                    if (building || water) map[x < canvas.width / 2 ? "left" : "right"]++;
                }
                if (!(r > 200 && g > 50 && g < 140 && b < 80)) continue;
                if (y < chartY) { route.count++; route.sumX += x; }
                else { chart.count++; chart.sumX += x; chart.minX = Math.min(chart.minX, x); chart.maxX = Math.max(chart.maxX, x); }
            }
        }
        return { route, chart, map };
    }, {
        source: `data:image/png;base64,${poster.data.toString("base64")}`,
        chartY: elevation!.y,
        subtitleY: subtitle!.y,
        chartBottom: wide ? poster.height * 0.95 : metrics[0].y - poster.height * 0.02,
    });
    expect(pixels.route.count).toBeGreaterThan(100);
    expect(pixels.chart.count).toBeGreaterThan(100);
    expect(pixels.chart.maxX - pixels.chart.minX).toBeGreaterThan(poster.width * 0.2);
    if (wide) {
        expect(pixels.route.sumX / pixels.route.count).toBeGreaterThan(poster.width / 2);
        expect(pixels.map.right).toBeGreaterThan(pixels.map.left * 2);
        expect(pixels.chart.minX).toBeGreaterThan(metricRight);
        expect(Math.abs(pixels.chart.minX - elevation!.x)).toBeLessThan(poster.width * 0.02);
        expect(elevation!.x).toBeLessThan(pixels.route.sumX / pixels.route.count);
    }
}

// The default Gulangyu example loads its actual bundled OpenFreeMap tiles.
// For other locations these UI tests reuse real PBF geometry as a deterministic
// network fixture; geographic accuracy is covered by the vector-map unit tests
// and the separate acceptance run with an unmocked imported track.
const vectorTile = readFileSync(new URL("../../../static/route-frame/maps/gulangyu/14-13565-7044.pbf", import.meta.url));

test.beforeEach(async ({ context, page }) => {
    await context.addCookies([{ name: "tracebloom_locale", value: "zh", url: baseURL }]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route(url => url.pathname === `${toolApiPath}/location`, async route => {
        const language = new URL(route.request().url()).searchParams.get("language");
        await route.fulfill({
            json: language === "en"
                ? { country: "CHINA", province: "CHONGQING", city: "CHONGQING" }
                : { country: "中国", province: "重庆市", city: "重庆市" },
        });
    });
    await page.route(url => url.hostname === "tiles.openfreemap.org", async route => {
        const pathname = new URL(route.request().url()).pathname;
        await route.fulfill({
            status: 200,
            contentType: pathname === "/planet" ? "application/json" : "application/x-protobuf",
            headers: { "access-control-allow-origin": "*" },
            body: pathname === "/planet" ? JSON.stringify({ tiles: ["https://tiles.openfreemap.org/planet/ui-fixture/{z}/{x}/{y}.pbf"] }) : vectorTile,
        });
    });
    // Missing imported elevations can fall back without depending on the DEM
    // service; complete file elevations must never need this network fixture.
    await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            const url = new URL(requestUrl, location.href);
            if ((url.hostname === "s3.amazonaws.com" && url.pathname.startsWith("/elevation-tiles-prod/terrarium/")) || url.pathname.startsWith("/tools/route-frame/terrain/terrarium/")) return new Response("", { status: 503 });
            return originalFetch(input, init);
        };
    });
});

async function setSwitch(page: Page, testId: string, checked: boolean) {
    const control = page.getByTestId(testId);
    await expect(control).toHaveAttribute("role", "switch");
    if (await control.getAttribute("aria-checked") !== String(checked)) await control.click();
    await expect(control).toHaveAttribute("aria-checked", String(checked));
}

function sliderThumb(page: Page, testId: string) {
    return page.getByRole("slider").and(page.getByTestId(testId));
}

async function selectFrameSize(page: Page, size: "A3" | "A4") {
    const trigger = page.locator("#frame-size");
    await expect(trigger).toHaveAttribute("role", "combobox");
    await trigger.click();
    await page.getByRole("option", { name: new RegExp(`\\b${size}\\b`) }).click();
    await expect(trigger).toContainText(size);
}

type PosterRatio = "3:4" | "4:3" | "16:9" | "9:16" | "1:1" | "2:3" | "3:2" | "4:5" | "5:4";

async function selectPosterRatio(page: Page, ratio: PosterRatio) {
    const option = page.getByRole("radio").and(page.getByTestId(`poster-ratio-${ratio.replace(":", "x")}`));
    if (await option.getAttribute("aria-checked") !== "true") await option.click();
    await expect(option).toHaveAttribute("aria-checked", "true");
}

async function expectPosterPreviewRatio(page: Page, ratio: PosterRatio) {
    const [width, height] = ratio.split(":").map(Number);
    const preview = page.getByTestId("poster-preview");
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((element, [ratioWidth, ratioHeight]) => {
        const image = element as HTMLImageElement;
        if (!image.naturalWidth || !image.naturalHeight) return Number.POSITIVE_INFINITY;
        return Math.abs(image.naturalWidth * ratioHeight - image.naturalHeight * ratioWidth);
    }, [width, height])).toBeLessThanOrEqual(Math.max(width, height));
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    const box = await preview.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.width * height - box!.height * width)).toBeLessThanOrEqual(Math.max(width, height));
}

async function expectPosterResolution(page: Page, width: number, height: number) {
    await expect(page.getByTestId("poster-width")).toHaveAttribute("type", "number");
    await expect(page.getByTestId("poster-height")).toHaveAttribute("type", "number");
    await expect(page.getByTestId("poster-width")).toHaveValue(String(width));
    await expect(page.getByTestId("poster-height")).toHaveValue(String(height));
    await expect(page.getByTestId("poster-resolution")).toHaveText(`${width} × ${height} px`);
}

async function setPosterPixelDimension(page: Page, edge: "width" | "height", value: number, expectedWidth: number, expectedHeight: number) {
    const input = page.getByTestId(`poster-${edge}`);
    await input.fill(String(value));
    await input.blur();
    await expectPosterResolution(page, expectedWidth, expectedHeight);
}

async function changeStudioLanguage(page: Page, language: "zh" | "en") {
    const previousPreview = await page.getByTestId("poster-preview").getAttribute("src");
    const mobile = await page.getByTestId("mobile-language").isVisible();
    const trigger = mobile ? page.getByTestId("mobile-language") : page.getByRole("button", { name: /^(切换语言|Change language)$/ });
    const nextLanguageLabel = language === "en" ? "中文" : "EN";
    if ((await trigger.innerText()).trim() !== nextLanguageLabel) {
        await trigger.click();
        await expect(trigger).toHaveText(nextLanguageLabel);
        await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", previousPreview!);
    }
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
}

async function selectToggle(page: Page, testId: string) {
    const option = page.getByRole("radio").and(page.getByTestId(testId));
    if (await option.getAttribute("aria-checked") !== "true") await option.click();
    await expect(option).toHaveAttribute("aria-checked", "true");
}

async function closeMobileSettings(page: Page) {
    const sheet = page.getByTestId("mobile-settings-sheet");
    if (await sheet.isVisible()) {
        await page.getByTestId("mobile-settings-close").click();
        await expect(sheet).toBeHidden();
    }
}

async function openMobileTool(page: Page, tool: "source" | "style" | "layers" | "typography" | "settings") {
    await closeMobileSettings(page);
    const trigger = page.getByTestId(`mobile-tool-${tool}`);
    await trigger.click();
    await expect(page.getByTestId("mobile-settings-sheet")).toBeVisible();
    await expect(page.getByTestId("mobile-settings-sheet")).toHaveAttribute("role", "dialog");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
}

async function openStudio(page: Page) {
    const response = await page.goto(routePath);
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("route-frame-studio")).toBeVisible();
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-output-mode", "poster");
    await expect(page.getByTestId("poster-preview")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("poster-preview")).toHaveAttribute("src", /^data:image\/png/);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("mode-poster")).toHaveAttribute("aria-checked", "true");
}

async function showFrame(page: Page) {
    const mobile = await page.getByTestId("mobile-tools").isVisible();
    if (mobile) await closeMobileSettings(page);
    await selectToggle(page, "mode-frame");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-output-mode", "frame");
    await expect(page.getByTestId("frame-preview").locator("canvas")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
}

async function expectFrameReady(page: Page) {
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByTestId("frame-preview")).toHaveAttribute("aria-busy", "false");
}

async function pngDimensions(page: Page, buttonTestId: string) {
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-output-mode", "poster");
    const mobile = await page.getByTestId("mobile-tools").isVisible();
    if (mobile) await closeMobileSettings(page);
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId(mobile ? "mobile-download" : buttonTestId).click();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    const path = await download.path();
    expect(path).not.toBeNull();
    const data = await readFile(path!);
    expect(data.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(data.length).toBeGreaterThan(15_000);
    return {
        width: data.readUInt32BE(16),
        height: data.readUInt32BE(20),
        name: download.suggestedFilename(),
        data,
    };
}

async function mapPixels(page: Page, data: Buffer) {
    return page.evaluate(async (base64) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const counts = { building: 0, water: 0, route: 0 };
        // Read the centre map region so the title, rule, and statistics cannot
        // substitute for actual map geometry and the orange route.
        for (let y = Math.floor(canvas.height * 0.22); y < canvas.height * 0.65; y += 2) {
            for (let x = Math.floor(canvas.width * 0.15); x < canvas.width * 0.85; x += 2) {
                const i = (y * canvas.width + x) * 4;
                const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
                if (Math.abs(r - 48) < 3 && Math.abs(g - 53) < 3 && Math.abs(b - 59) < 3) counts.building++;
                if (Math.abs(r - 16) < 3 && Math.abs(g - 28) < 3 && Math.abs(b - 39) < 3) counts.water++;
                if (r > 200 && g > 50 && g < 140 && b < 80) counts.route++;
            }
        }
        return counts;
    }, data.toString("base64"));
}

async function photoEdgePixels(page: Page) {
    const source = await page.getByTestId("poster-preview").getAttribute("src");
    return page.evaluate(async (src) => {
        const image = new Image();
        image.src = src!;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const values: Array<{ r: number; g: number; b: number; light: number; chroma: number }> = [];
        // The paper edges lie outside the route-fitting box. Sampling here
        // catches photographs accidentally clipped or faded like map layers.
        for (let y = Math.floor(canvas.height * 0.32); y < canvas.height * 0.64; y += 3) {
            for (const fraction of [0.02, 0.035, 0.965, 0.98]) {
                const index = (y * canvas.width + Math.floor(canvas.width * fraction)) * 4;
                const [r, g, b] = data.slice(index, index + 3);
                values.push({ r, g, b, light: (r + g + b) / 3, chroma: Math.max(r, g, b) - Math.min(r, g, b) });
            }
        }
        const average = (key: keyof typeof values[number]) => values.reduce((sum, value) => sum + value[key], 0) / values.length;
        return {
            r: average("r"), g: average("g"), b: average("b"),
            light: average("light"), chroma: average("chroma"),
            variation: Math.max(...values.map(value => value.light)) - Math.min(...values.map(value => value.light)),
        };
    }, source);
}

async function mapPixelDifference(page: Page, before: string, after: string) {
    return page.evaluate(async ({ before, after }) => {
        const read = async (source: string) => {
            const image = new Image();
            image.src = source;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            return { width: canvas.width, height: canvas.height, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data };
        };
        const first = await read(before), second = await read(after);
        if (first.width !== second.width || first.height !== second.height) throw new Error("Contour comparison must use the same canvas size");
        let changed = 0, totalDelta = 0;
        // Restrict the comparison to the map behind the route. A status label,
        // export credit, or heading alone cannot satisfy the contour assertion.
        for (let y = Math.floor(first.height * 0.22); y < first.height * 0.65; y++) {
            for (let x = Math.floor(first.width * 0.1); x < first.width * 0.9; x++) {
                const index = (y * first.width + x) * 4;
                const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(first.pixels[index + channel] - second.pixels[index + channel])));
                if (delta > 2) changed++;
                totalDelta += delta;
            }
        }
        return { changed, totalDelta };
    }, { before, after });
}

async function changedMapPixels(page: Page, before: string, after: string) {
    return (await mapPixelDifference(page, before, after)).changed;
}

async function mapClarityPixels(page: Page, before: string, after: string) {
    return page.evaluate(async ({ before, after }) => {
        const read = async (source: string) => {
            const image = new Image();
            image.src = source;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width; canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
        };
        const first = await read(before), second = await read(after);
        if (first.width !== second.width || first.height !== second.height) throw new Error("Map clarity comparison requires matching canvas dimensions");
        let changed = 0, lightDelta = 0, route = 0, unchangedRoute = 0;
        // Sample actual map geometry, below the title and above the chart.
        // Fully opaque route pixels must retain their original theme colour.
        for (let y = Math.floor(first.height * 0.22); y < first.height * 0.65; y++) {
            for (let x = Math.floor(first.width * 0.1); x < first.width * 0.9; x++) {
                const index = (y * first.width + x) * 4;
                const a = first.data.subarray(index, index + 3), b = second.data.subarray(index, index + 3);
                if (a[0] === 244 && a[1] === 91 && a[2] === 31) {
                    route++;
                    if (b[0] === a[0] && b[1] === a[1] && b[2] === a[2]) unchangedRoute++;
                }
                if (Math.max(...a.map((channel, offset) => Math.abs(channel - b[offset]))) <= 2) continue;
                changed++;
                lightDelta += (b[0] + b[1] + b[2] - a[0] - a[1] - a[2]) / 3;
            }
        }
        return { changed, averageLightDelta: lightDelta / Math.max(1, changed), route, unchangedRoute };
    }, { before, after });
}

async function setMapClarity(page: Page, value: 0 | 50 | 100) {
    const clarity = sliderThumb(page, "map-contrast");
    const previousValue = await clarity.getAttribute("aria-valuenow");
    const studio = page.getByTestId("route-frame-studio");
    const frameMode = await studio.getAttribute("data-output-mode") === "frame";
    const readPreview = () => frameMode
        ? page.getByTestId("frame-webgl-canvas").evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))
        : page.getByTestId("poster-preview").getAttribute("src");
    const previousPreview = await readPreview();
    await clarity.focus();
    await page.keyboard.press(value === 100 ? "End" : "Home");
    if (value === 50) for (let index = 0; index < 10; index++) await page.keyboard.press("ArrowRight");
    await expect(clarity).toHaveAttribute("aria-valuenow", String(value));
    if (previousValue !== String(value)) await expect.poll(readPreview).not.toBe(previousPreview);
    await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
}

type SyntheticImageryProvider = { id: "tianditu" | "esri" | "eox"; attribution: string; maxZoom: number };

async function syntheticSatelliteFixture(page: Page, providers: SyntheticImageryProvider[] = [
    { id: "tianditu", attribution: "© 天地图", maxZoom: 18 },
]) {
    // Deliberately artificial, repeating colour blocks make it possible to
    // prove that raster pixels reach the poster and WebGL texture. These are
    // isolated browser fixtures, never evidence of live satellite geography.
    const base64 = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const context = canvas.getContext("2d")!;
        const colours = ["#ca3ca8", "#2fa9b8", "#559b42", "#cbaa5d"];
        for (let row = 0; row < 8; row++) {
            for (let column = 0; column < 8; column++) {
                context.fillStyle = colours[(row + column) % colours.length];
                context.fillRect(column * 32, row * 32, 32, 32);
            }
        }
        return canvas.toDataURL("image/png").split(",")[1];
    });
    const png = Buffer.from(base64, "base64");
    const requests: string[] = [];
    await page.route(url => url.pathname === `${toolApiPath}/imagery/sources`, async route => {
        await route.fulfill({ json: { providers } });
    });
    await page.route(url => /^\/tools\/route-frame\/imagery\/\d+\/\d+\/\d+$/.test(url.pathname), async route => {
        requests.push(route.request().url());
        await route.fulfill({ status: 200, contentType: "image/png", body: png });
    });
    return { png, requests };
}

async function syntheticMapTilerTerrainFixture(page: Page) {
    const base64 = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 512;
        const context = canvas.getContext("2d")!;
        const image = context.createImageData(512, 512);
        // Encode a known, deliberately artificial elevation field as Mapbox
        // terrain RGB. This proves decoded heights become visible relief.
        for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
            const height = 800 + 180 * Math.sin(x / 40) + 100 * Math.cos(y / 50) + x * 0.3;
            const encoded = Math.round((height + 10_000) * 10);
            const index = (y * 512 + x) * 4;
            image.data[index] = (encoded >> 16) & 255;
            image.data[index + 1] = (encoded >> 8) & 255;
            image.data[index + 2] = encoded & 255;
            image.data[index + 3] = 255;
        }
        context.putImageData(image, 0, 0);
        return canvas.toDataURL("image/png").split(",")[1];
    });
    const png = Buffer.from(base64, "base64");
    // Keep URLs containing the configured public key out of test artifacts.
    const metadataRequests: string[] = [], tileRequests: string[] = [];
    await page.route(url => url.pathname === `${toolApiPath}/terrain/sources`, async route => {
        metadataRequests.push(new URL(route.request().url()).pathname);
        await route.fulfill({
            json: { provider: "maptiler", encoding: "mapbox-rgb", tileSize: 512, minZoom: 0, maxZoom: 14, attribution: "© MapTiler © OpenStreetMap contributors", template: `${toolApiPath}/terrain/maptiler/{z}/{x}/{y}` },
            headers: { "access-control-allow-origin": "*" },
        });
    });
    await page.route(url => /^\/tools\/route-frame\/terrain\/maptiler\/\d+\/\d+\/\d+$/.test(url.pathname), async route => {
        tileRequests.push(new URL(route.request().url()).pathname);
        await route.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: png });
    });
    return { metadataRequests, tileRequests };
}

async function syntheticRasterPixels(page: Page, source: string) {
    return page.evaluate(async src => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const counts = { magenta: 0, cyan: 0 };
        for (let y = Math.floor(canvas.height * 0.22); y < canvas.height * 0.65; y += 2) {
            for (let x = Math.floor(canvas.width * 0.1); x < canvas.width * 0.9; x += 2) {
                const index = (y * canvas.width + x) * 4;
                const r = pixels[index], g = pixels[index + 1], b = pixels[index + 2];
                if (r - g > 35 && b - g > 25) counts.magenta++;
                if (g - r > 35 && b - r > 35) counts.cyan++;
            }
        }
        return counts;
    }, source);
}

async function posterViewportTransform(page: Page) {
    return page.getByTestId("poster-viewport").evaluate(element => ({
        zoom: Number((element as HTMLElement).dataset.zoom),
        panX: Number((element as HTMLElement).dataset.panX),
        panY: Number((element as HTMLElement).dataset.panY),
    }));
}

async function posterPreviewPixels(page: Page) {
    return page.getByTestId("poster-preview").evaluate(element => {
        const image = element as HTMLImageElement;
        return { width: image.naturalWidth, height: image.naturalHeight };
    });
}

test("keeps the desktop canvas free of toolbars and zooms, pans, and resets the poster without resizing its export", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openStudio(page);
    await expectPosterPreviewRatio(page, "2:3");
    const main = page.locator(".preview-column");
    await expect(main.locator(".preview-header, .preview-toolbar, .preview-footer, .view-toolbar, .preview-details")).toHaveCount(0);
    await expect(main.getByTestId("mode-poster")).toHaveCount(0);
    await expect(page.locator(".editor").getByTestId("mode-poster")).toBeVisible();
    const column = (await main.boundingBox())!;
    const viewport = page.getByTestId("poster-viewport");
    const viewportBox = (await viewport.boundingBox())!;
    expect(viewportBox.width).toBeGreaterThan(column.width * 0.95);
    expect(viewportBox.height).toBeGreaterThan(column.height * 0.95);
    await expect(viewport).toHaveAttribute("tabindex", "0");
    await expect(viewport).toHaveAccessibleName(/\S/);
    const image = page.getByTestId("poster-preview");
    const source = (await image.getAttribute("src"))!;
    const initialPixels = await posterPreviewPixels(page);
    expect(initialPixels).toEqual({ width: 1200, height: 1800 });
    const before = (await image.boundingBox())!;
    expect(await posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    const anchor = { x: before.x + before.width * 0.4, y: before.y + before.height * 0.45 };
    await page.mouse.move(anchor.x, anchor.y);
    await page.mouse.wheel(0, -700);
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
    const enlarged = (await image.boundingBox())!;
    const zoom = (await posterViewportTransform(page)).zoom;
    expect(enlarged.width / before.width).toBeCloseTo(zoom, 2);
    expect(enlarged.height / before.height).toBeCloseTo(zoom, 2);
    // The same point in the poster remains beneath the wheel pointer.
    expect(Math.abs(enlarged.x + enlarged.width * 0.4 - anchor.x)).toBeLessThan(3);
    expect(Math.abs(enlarged.y + enlarged.height * 0.45 - anchor.y)).toBeLessThan(3);
    // The centre can be occupied by a draggable waypoint label.
    const stagePosition = { x: viewportBox.width * 0.24, y: viewportBox.height * 0.45 };
    const dragStart = { x: viewportBox.x + stagePosition.x, y: viewportBox.y + stagePosition.y };
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragStart.x + 42, dragStart.y + 28, { steps: 6 });
    await page.mouse.up();
    const panned = (await image.boundingBox())!;
    expect(panned.x - enlarged.x).toBeCloseTo(42, 0);
    expect(panned.y - enlarged.y).toBeCloseTo(28, 0);
    await expect(image).toHaveAttribute("src", source);
    expect(await posterPreviewPixels(page)).toEqual(initialPixels);
    await viewport.focus();
    const beforeKeyPan = await posterViewportTransform(page);
    await page.keyboard.press("ArrowLeft");
    expect((await posterViewportTransform(page)).panX).not.toBe(beforeKeyPan.panX);
    await page.keyboard.press("+");
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(zoom);
    await page.keyboard.press("-");
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeCloseTo(zoom, 5);
    await page.keyboard.press("Home");
    await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    await page.keyboard.press("+");
    await page.keyboard.press("0");
    await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    await page.keyboard.press("+");
    await page.keyboard.press("Escape");
    await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.wheel(0, -700);
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
    await viewport.dblclick({ position: stagePosition });
    await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
    await page.mouse.wheel(0, -700);
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
    const exportTransform = await posterViewportTransform(page);
    await expect(image).toHaveAttribute("src", source);
    const poster = await pngDimensions(page, "export-poster");
    expect([poster.width, poster.height]).toEqual([1200, 1800]);
    await expectPosterResolution(page, 1200, 1800);
    expect(await posterViewportTransform(page)).toEqual(exportTransform);
    await expect(image).toHaveAttribute("src", source);
    expect(await posterPreviewPixels(page)).toEqual(initialPixels);
    await page.screenshot({ path: test.info().outputPath("desktop-canvas-zoom.png"), fullPage: true });
});

test.describe("poster preview pixel density", () => {
    test.use({ viewport: { width: 1800, height: 1400 }, deviceScaleFactor: 2 });

    test("keeps a high-DPR poster static while zooming and fitting a smaller viewport", async ({ page }) => {
        await openStudio(page);
        await expectPosterPreviewRatio(page, "2:3");
        const initialPixels = await posterPreviewPixels(page);
        const image = page.getByTestId("poster-preview");
        const source = (await image.getAttribute("src"))!;
        expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
        expect(initialPixels).toEqual({ width: 1200, height: 1800 });
        await expectPosterResolution(page, 1200, 1800);

        const viewport = page.getByTestId("poster-viewport");
        const box = (await viewport.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, -700);
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
        await viewport.focus();
        await page.keyboard.press("Home");
        await page.setViewportSize({ width: 1100, height: 850 });
        await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
        await expectPosterPreviewRatio(page, "2:3");
        // Observe after input has settled so an accidental delayed render is caught.
        await page.waitForTimeout(600);
        await expect(image).toHaveAttribute("src", source);
        expect(await posterPreviewPixels(page)).toEqual(initialPixels);
        await expectPosterResolution(page, 1200, 1800);
        await page.screenshot({ path: test.info().outputPath("wide-high-dpr-static-preview.png"), fullPage: true });
    });
});

test("zooms the 3D canvas with the wheel and keyboard and keeps view presets in the editor", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openStudio(page);
    await showFrame(page);
    const frame = page.getByTestId("frame-preview");
    const canvas = page.getByTestId("frame-webgl-canvas");
    const readDistance = async () => Number(await frame.getAttribute("data-camera-distance"));
    await expect.poll(readDistance).toBeGreaterThan(0);
    const fittedDistance = await readDistance();
    const fittedImage = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -450);
    await expect.poll(readDistance).toBeLessThan(fittedDistance * 0.9);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(fittedImage);
    await canvas.focus();
    const wheelDistance = await readDistance();
    await page.keyboard.press("+");
    await expect.poll(readDistance).toBeLessThan(wheelDistance * 0.9);
    await page.keyboard.press("Home");
    await expect.poll(readDistance).toBeCloseTo(fittedDistance, 2);
    const main = page.locator(".preview-column");
    await expect(main.locator(".preview-header, .preview-toolbar, .preview-footer, .view-toolbar, .preview-details")).toHaveCount(0);
    await expect(main.getByTestId("view-front")).toHaveCount(0);
    await expect(page.locator(".editor").getByTestId("view-front")).toBeVisible();
    await selectToggle(page, "view-front");
    await expect(page.getByTestId("view-front")).toHaveAttribute("aria-checked", "true");
    await expectFrameReady(page);
    await page.screenshot({ path: test.info().outputPath("desktop-frame-canvas.png"), fullPage: true });
});

test("pinches and drags the poster on a phone while keeping the dock and full-size export", async ({ page, context }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openStudio(page);
    await expectPosterPreviewRatio(page, "2:3");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-poster-ratio", "2:3");
    const viewport = page.getByTestId("poster-viewport");
    const image = page.getByTestId("poster-preview");
    const source = (await image.getAttribute("src"))!;
    expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
    const before = (await image.boundingBox())!;
    const box = (await viewport.boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const client = await context.newCDPSession(page);
    try {
        await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
        const touches = (distance: number) => [
            { x: centre.x - distance, y: centre.y, id: 1 },
            { x: centre.x + distance, y: centre.y, id: 2 },
        ];
        await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touches(35) });
        for (let distance = 40; distance <= 90; distance += 10) {
            await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touches(distance) });
        }
        await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
        const enlarged = (await image.boundingBox())!;
        expect(enlarged.width).toBeGreaterThan(before.width * 1.5);
        const beforePan = await posterViewportTransform(page);
        await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...centre, id: 3 }] });
        await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: centre.x + 35, y: centre.y + 25, id: 3 }] });
        await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        const afterPan = await posterViewportTransform(page);
        expect(afterPan.panX).toBeGreaterThan(beforePan.panX + 20);
        expect(afterPan.panY).toBeGreaterThan(beforePan.panY + 10);
        expect(await page.evaluate(() => ({ scrollY, overflows: document.documentElement.scrollWidth > innerWidth }))).toEqual({ scrollY: 0, overflows: false });
        await expect(page.getByTestId("mobile-tools")).toBeVisible();
        await expect(page.getByTestId("mobile-download")).toBeEnabled();
        await expect(image).toHaveAttribute("src", source);
        const poster = await pngDimensions(page, "export-poster");
        expect([poster.width, poster.height]).toEqual([1200, 1800]);
        expect(poster.name).toMatch(/-2x3-300dpi\.png$/i);
        expect(await posterViewportTransform(page)).toEqual(afterPan);
        await page.screenshot({ path: test.info().outputPath("mobile-canvas-pinch.png"), fullPage: true });
        expect((await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
        for (const id of [4, 5]) {
            await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...centre, id }] });
            await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        }
        await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
        await page.screenshot({ path: test.info().outputPath("mobile-canvas-touch-reset.png"), fullPage: true });
    } finally {
        await client.detach();
    }
});

test("opens anonymously without account or backend requests and renders the recorded Gulangyu default", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const path of ["/settings", "/tools/route-frame/child", "/api/v1/geocoding/reverse"]) {
        expect((await page.request.get(path)).status()).toBe(404);
    }
    const accountRequests: string[] = [];
    page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (/^\/api\//.test(path) || path === "/search/token") accountRequests.push(path);
    });
    await openStudio(page);
    await expect(page).toHaveURL(new URL(routePath, baseURL).href);
    await expect(page.locator(".wordmark strong")).toHaveText("TraceBloom");
    await expect(page).toHaveTitle(/TraceBloom/);
    await expect(page.getByRole("heading", { name: "写下这段旅程", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("track-summary")).toBeVisible();
    await expect(page.getByTestId("frame-title")).toHaveValue("厦门 · 鼓浪屿");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue(sampleSubtitle.zh);
    await expect(page.getByTestId("track-summary")).toContainText("8.27");
    await expect(page.getByTestId("track-summary")).toContainText("240");
    await expect(page.getByTestId("track-summary")).toContainText("3:51:05");
    await expect(page.getByTestId("calculated-duration")).toHaveCount(0);
    await expect(page.getByTestId("recorded-duration")).toHaveCount(0);
    await expect(page.getByTestId("track-metrics-note")).toHaveCount(0);
    await expect(page.getByTestId("exercise-duration-input")).toHaveCount(0);
    await expect(page.getByTestId("track-summary")).toContainText("738");
    await expect(page.getByTestId("map-toggle")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("theme-midnight")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-theme", "midnight");
    expect((await context.cookies()).some(cookie => ["pb_auth", "meilisearch_token"].includes(cookie.name))).toBe(false);
    expect(accountRequests).toEqual([]);

    const editor = page.locator(".editor");
    const editorScroll = page.locator('.editor-scroll > [data-slot="scroll-area-viewport"]');
    const preview = page.locator(".preview-column");
    const editorBox = await editor.boundingBox();
    const previewBox = await preview.boundingBox();
    expect(editorBox!.x + editorBox!.width).toBeLessThanOrEqual(previewBox!.x);
    expect(Math.abs(editorBox!.height - previewBox!.height)).toBeLessThanOrEqual(2);
    const scroll = await editorScroll.evaluate(element => ({
        overflow: getComputedStyle(element).overflowY,
        available: element.scrollHeight - element.clientHeight,
    }));
    expect(["auto", "scroll"]).toContain(scroll.overflow);
    expect(scroll.available).toBeGreaterThan(0);
    const pageScroll = await page.evaluate(() => scrollY);
    await editorScroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
    expect(await editorScroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect((await preview.boundingBox())!.y).toBeCloseTo(previewBox!.y, 0);
    expect(await page.evaluate(() => scrollY)).toBe(pageScroll);
    await editorScroll.evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: "outputs/migration-20261203/desktop.png" });
});

test("restores the Gulangyu default after an import while preserving the selected design", async ({ page }) => {
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseJourneyLocation: () => void; __journeyWaiting: number; __journeyReturned: number };
        state.__journeyWaiting = 0;
        state.__journeyReturned = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname !== "/tools/route-frame/location") return originalFetch(input, init);
            // Simulate a transport which cannot cancel an already received reply.
            const response = await originalFetch(input, { ...init, signal: undefined });
            state.__journeyWaiting++;
            await new Promise<void>(resolve => state.__releaseJourneyLocation = resolve);
            state.__journeyReturned++;
            return response;
        };
    });
    await openStudio(page);
    await page.getByTestId("theme-alpine").click();
    await selectPosterRatio(page, "4:3");
    await page.getByTestId("track-file").setInputFiles({ name: "ridge-test.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("frame-title")).toHaveValue("山脊测试轨迹");
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __journeyWaiting: number }).__journeyWaiting)).toBe(1);
    await page.getByTestId("frame-subtitle").fill("保留我写下的副标题");
    await page.evaluate(() => (window as unknown as Window & { __releaseJourneyLocation: () => void }).__releaseJourneyLocation());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __journeyReturned: number }).__journeyReturned)).toBe(1);
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("保留我写下的副标题");
    const matchingAutomaticCopy = "中国 · 重庆市 · 2026.11.28 · 1 DAY";
    // Explicit editing remains custom even if it happens to match generated copy.
    await page.getByTestId("frame-subtitle").fill(matchingAutomaticCopy);
    await changeStudioLanguage(page, "en");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue(matchingAutomaticCopy);
    await changeStudioLanguage(page, "zh");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue(matchingAutomaticCopy);

    const laterTrack = tcx.replace(/29\.56/g, "29.66");
    await page.getByTestId("track-file").setInputFiles({ name: "later-track.tcx", mimeType: "application/xml", buffer: Buffer.from(laterTrack) });
    await expect(page.getByTestId("frame-title")).toHaveValue("晨跑测试轨迹");
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __journeyWaiting: number }).__journeyWaiting)).toBe(2);
    await page.getByTestId("frame-title").fill("临时标题");
    const localPhoto = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#287eae";
        context.fillRect(0, 0, 16, 16);
        return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.getByTestId("photo-file").setInputFiles({ name: "reset-design.png", mimeType: "image/png", buffer: Buffer.from(localPhoto, "base64") });
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await page.getByTestId("sample-track").click();
    await expect(page.getByTestId("frame-title")).toHaveValue("厦门 · 鼓浪屿");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue(sampleSubtitle.zh);
    await page.evaluate(() => (window as unknown as Window & { __releaseJourneyLocation: () => void }).__releaseJourneyLocation());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __journeyReturned: number }).__journeyReturned)).toBe(2);
    await expect(page.getByTestId("frame-subtitle")).toHaveValue(sampleSubtitle.zh);
    await expect(page.getByTestId("track-summary")).toContainText("8.27");
    await expect(page.getByTestId("track-summary")).toContainText("240");
    await expect(page.getByTestId("track-summary")).toContainText("3:51:05");
    await expect(page.getByTestId("track-summary")).toContainText("738");
    await expect(page.getByTestId("theme-alpine")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("poster-ratio-4x3")).toHaveAttribute("aria-checked", "true");
    await expectPosterPreviewRatio(page, "4:3");
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.getByTestId("remove-photo").click();
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
});

test("edits the poster title and theme, and supports keyboard controls", async ({ page }) => {
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const themeButtons = page.getByRole("button").and(page.getByTestId(/^theme-/));
    await expect(themeButtons).toHaveCount(9);
    expect(await themeButtons.evaluateAll(buttons => buttons.map(button => button.getAttribute("data-testid")))).toEqual([
        "theme-midnight", "theme-alpine", "theme-ember", "theme-noir", "theme-blueprint", "theme-atlas", "theme-forest", "theme-terracotta", "theme-other",
    ]);
    await expect(page.getByTestId("theme-nordic-frost")).toHaveCount(0);
    await page.getByTestId("mode-poster").click();
    await expect(page.getByTestId("mode-poster")).toHaveAttribute("aria-checked", "true");
    await expect(studio).toHaveAttribute("data-output-mode", "poster");
    const title = page.getByTestId("frame-title");
    await title.fill("山野之间 · OUR TRAIL");
    await page.getByTestId("frame-subtitle").fill("2026 · 一段值得珍藏的旅程");
    await page.getByTestId("theme-midnight").click();
    await expect(title).toHaveValue("山野之间 · OUR TRAIL");
    await expect(page.getByTestId("theme-midnight")).toHaveAttribute("aria-pressed", "true");
    const other = page.getByTestId("theme-other");
    const picker = page.getByTestId("theme-picker");
    await other.click();
    await expect(picker).toBeVisible();
    await expect(picker).toHaveAttribute("role", "dialog");
    await expect(picker.locator('button[aria-pressed][data-testid^="theme-"]')).toHaveCount(20);
    await expect(studio).toHaveAttribute("data-theme", "midnight");
    await expect(page.getByTestId("theme-midnight")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(other).toBeFocused();
    await expect(studio).toHaveAttribute("data-theme", "midnight");
    await other.press("Enter");
    await expect(picker).toBeVisible();
    await picker.getByTestId("theme-nordic-frost").focus();
    await page.keyboard.press("Enter");
    await expect(picker).toBeHidden();
    await expect(studio).toHaveAttribute("data-theme", "nordic-frost");
    await expect(page.getByTestId("theme-nordic-frost")).toHaveCount(0);
    await expect(other).toBeFocused();
    await other.press("Enter");
    await expect(picker).toBeVisible();
    await expect(picker.getByTestId("theme-nordic-frost")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("theme-picker-close").click();
    await expect(picker).toBeHidden();
    await expect(studio).toHaveAttribute("data-theme", "nordic-frost");
    await page.getByTestId("theme-midnight").click();
    await expect(page.getByTestId("theme-midnight")).toHaveAttribute("aria-pressed", "true");
    await expect(studio).toHaveAttribute("data-theme", "midnight");
    await expect(title).toHaveValue("山野之间 · OUR TRAIL");
    await showFrame(page);
    await selectToggle(page, "view-front");
    await page.getByTestId("view-front").click();
    await expect(page.getByTestId("view-front")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true");
});

test("imports GPX and TCX locally without uploading file contents", async ({ page }) => {
    const writes: string[] = [];
    const locationRequests: URL[] = [];
    page.on("request", request => {
        if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
        const url = new URL(request.url());
        if (url.pathname === `${toolApiPath}/location`) locationRequests.push(url);
    });
    await page.route(url => url.pathname === `${toolApiPath}/location` && Number(url.searchParams.get("lat")) === 29.66, async route => {
        await route.fulfill({ json: { country: "中国", province: "四川省" } });
    });
    await openStudio(page);
    expect(locationRequests).toHaveLength(0);
    await page.getByTestId("track-file").setInputFiles({ name: "ridge-test.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("frame-title")).toHaveValue("山脊测试轨迹");
    await expect(page.getByTestId("track-summary")).toContainText("12");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("中国 · 重庆市 · 2026.11.28 · 1 DAY");
    await changeStudioLanguage(page, "en");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("CHINA · CHONGQING · 2026.11.28 · 1 DAY");
    await changeStudioLanguage(page, "zh");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("中国 · 重庆市 · 2026.11.28 · 1 DAY");

    let timeIndex = 0;
    const multiDayTcx = tcx.replace(/29\.56/g, "29.66").replace(/<Time>[^<]*<\/Time>/g, time =>
        timeIndex++ === 11 ? "<Time>2026-11-30T01:11:00Z</Time>" : time);
    await page.getByTestId("track-file").setInputFiles({ name: "morning-test.tcx", mimeType: "application/xml", buffer: Buffer.from(multiDayTcx) });
    await expect(page.getByTestId("frame-title")).toHaveValue("晨跑测试轨迹");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("中国 · 四川省 · 2026.11.28–2026.11.30 · 3 DAYS");
    await page.getByTestId("track-file").setInputFiles({ name: "untimed-course.tcx", mimeType: "application/xml", buffer: Buffer.from(multiDayTcx.replace(/<Time>[^<]*<\/Time>/g, "")) });
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("中国 · 四川省");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    expect(locationRequests).not.toHaveLength(0);
    for (const url of locationRequests) {
        expect([...url.searchParams.keys()].sort()).toEqual(["language", "lat", "lon"]);
        expect(url.searchParams.get("lat")).toMatch(/^-?\d+(?:\.\d{1,3})?$/);
        expect(url.searchParams.get("lon")).toMatch(/^-?\d+(?:\.\d{1,3})?$/);
    }
    expect(writes).toEqual([]);
});

test("uses complete TCX activity summaries for recorded statistics rather than sparse coordinate totals", async ({ page }) => {
    await openStudio(page);
    const points = `<Trackpoint><Time>2026-11-28T01:00:00Z</Time><Position><LatitudeDegrees>0</LatitudeDegrees><LongitudeDegrees>0</LongitudeDegrees></Position><AltitudeMeters>100</AltitudeMeters></Trackpoint><Trackpoint><Time>2026-11-28T01:10:00Z</Time><Position><LatitudeDegrees>0</LatitudeDegrees><LongitudeDegrees>0.003597281454898152</LongitudeDegrees></Position><AltitudeMeters>200</AltitudeMeters></Trackpoint>`;
    const source = `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Running"><Id>2026-11-28T01:00:00Z</Id><Lap StartTime="2026-11-28T01:00:00Z"><TotalTimeSeconds>300</TotalTimeSeconds><DistanceMeters>5000</DistanceMeters><Track>${points}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
    await page.getByTestId("track-file").setInputFiles({ name: "device-recording.tcx", mimeType: "application/xml", buffer: Buffer.from(source) });
    await expect(page.getByTestId("frame-title")).toHaveValue("device-recording");
    const summary = page.getByTestId("track-summary");
    await expect(summary.locator("dd").nth(0)).toHaveText(/^5\.00\s*km$/);
    await expect(summary.locator("dd").nth(1)).toHaveText(/^100\s*m$/);
    await expect(summary.locator("dd").nth(2)).toHaveText("0:05:00");
    await expect(summary.locator("dt").nth(2)).toHaveText("运动时长");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
});

test("reads recorded dates and exercise time from a Tbulu KML activity", async ({ page }) => {
    await openStudio(page);
    await recordMetricRendering(page);
    // A small synthetic export exercises Tbulu's document-level extensions.
    // The unrelated waypoint timestamp must not become the activity date.
    const source = `<?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2"><Document id="TbuluKmlVersion2">
            <name>两步路时间回归</name>
            <ExtendedData>
                <Data name="BeginTime"><value>1678504837746</value></Data>
                <Data name="EndTime"><value>1678526237614</value></Data>
                <Data name="TimeUsed"><value>21399000</value></Data>
                <Data name="PauseTime"><value>8798799</value></Data>
            </ExtendedData>
            <Placemark><name>无关拍照点</name><TimeStamp><when>2030-01-01T00:00:00Z</when></TimeStamp>
                <Point><coordinates>106.551,29.561,999</coordinates></Point>
            </Placemark>
            <Placemark><name>两步路时间回归</name><LineString>
                <coordinates>106.55,29.56,210 106.56,29.565,250</coordinates>
            </LineString></Placemark>
        </Document></kml>`;
    await page.getByTestId("track-file").setInputFiles({ name: "tbulu-synthetic-timing.kml", mimeType: "application/vnd.google-earth.kml+xml", buffer: Buffer.from(source) });
    const summary = page.getByTestId("track-summary");
    const subtitle = page.getByTestId("frame-subtitle");
    await expect(summary.locator("dt").nth(2)).toHaveText("运动时长");
    await expect(summary.locator("dd").nth(2)).toHaveText("3:30:00");
    await expect(subtitle).toHaveValue("中国 · 重庆市 · 2023.03.11 · 1 DAY");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const previewText = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText);
    expect(previewText).toContain("3:30:00");
    expect(previewText).not.toContain("5:56:39");
    await changeStudioLanguage(page, "en");
    await expect(subtitle).toHaveValue("CHINA · CHONGQING · 2023.03.11 · 1 DAY");
    await expect(summary.locator("dd").nth(2)).toHaveText("3:30:00");
    await subtitle.fill("保留我的两步路副标题");
    await changeStudioLanguage(page, "zh");
    await expect(subtitle).toHaveValue("保留我的两步路副标题");
    await expect(summary.locator("dd").nth(2)).toHaveText("3:30:00");
    await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText = []);
    const poster = await pngDimensions(page, "export-poster");
    expect([poster.width, poster.height]).toEqual([1200, 1800]);
    const printed = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText);
    expect(printed).toContain("3:30:00");
    expect(printed).not.toContain("5:56:39");
    expect(printed.join("")).toContain("运动时长");
    expect(printed.join("")).toContain("保留我的两步路副标题");
});

test("automatically removes confirmed stops and uses exercise time in the poster download and frame preview", async ({ page }) => {
    await openStudio(page);
    await recordMetricRendering(page);
    // Five noisy positions remain in the same small area and at the same
    // elevation for two minutes, between two one-minute moving edges.
    const source = measuredGpx("自动停留统计回归", [
        [0, 0, 100], [100, 60, 110], [102, 90, 110], [99, 120, 110],
        [101, 150, 110], [100, 180, 110], [200, 240, 120],
    ]);
    await page.getByTestId("track-file").setInputFiles({ name: "automatic-exercise-time.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(source) });
    await expect(page.getByTestId("frame-title")).toHaveValue("自动停留统计回归");
    const summary = page.getByTestId("track-summary");
    await expect(summary.locator("dd").nth(0)).toHaveText(/^0\.21\s*km$/);
    await expect(summary.locator("dd").nth(1)).toHaveText(/^20\s*m$/);
    await expect(summary.locator("dd").nth(2)).toHaveText("0:02:00");
    await expect(summary.locator("dt").nth(2)).toHaveText("运动时长");
    await expect(page.getByTestId("calculated-duration")).toHaveCount(0);
    await expect(page.getByTestId("recorded-duration")).toHaveCount(0);
    await expect(page.getByTestId("track-metrics-note")).toHaveCount(0);
    await expect(page.getByTestId("exercise-duration-input")).toHaveCount(0);
    await expect(page.getByTestId("exercise-duration-error")).toHaveCount(0);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const recorded = await summary.innerText();

    await page.getByTestId("theme-alpine").click();
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(summary).toHaveText(recorded, { useInnerText: true });
    await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText = []);
    const poster = await pngDimensions(page, "export-poster");
    expect(poster.width).toBe(1200);
    expect(poster.height).toBe(1800);
    const printed = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText);
    expect(printed).toEqual(expect.arrayContaining(["0.21", "0:02:00", "9:37", "20"]));
    expect(printed).toEqual(expect.arrayContaining(["KM", "/KM", "M"]));
    for (const label of ["距离", "运动时长", "配速", "累计爬升", "海拔"]) expect(printed.join("")).toContain(label);
    expect(printed).not.toContain("0:04:00");

    await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText = []);
    await showFrame(page);
    await expect(summary).toHaveText(recorded, { useInnerText: true });
    await expect(page.getByTestId("frame-preview")).toHaveAttribute("data-typography-ready", "true");
    const glassText = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText);
    expect(glassText).toEqual(expect.arrayContaining(["0.21", "0:02:00", "9:37", "20"]));
    expect(glassText).toEqual(expect.arrayContaining(["KM", "/KM", "M"]));
    for (const label of ["距离", "运动时长", "配速", "累计爬升", "海拔"]) expect(glassText.join("")).toContain(label);
    expect(glassText).not.toContain("0:04:00");
    expect(await page.evaluate(() => (window as unknown as Window & { __metricDemCalls: number }).__metricDemCalls)).toBe(0);
});

test("rejects an invalid file without losing the current design", async ({ page }) => {
    await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
            if (url.pathname === "/tools/route-frame/location") return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await page.getByTestId("frame-title").fill("保留我的设计");
    await page.getByTestId("track-file").setInputFiles({ name: "invalid.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from("<gpx><trk></trk></gpx>") });
    await expect(page.getByTestId("upload-error")).toBeVisible();
    await expect(page.getByTestId("frame-title")).toHaveValue("保留我的设计");
    await expect(page.getByTestId("poster-preview")).toBeVisible();
    await page.getByTestId("track-file").setInputFiles({ name: "location-offline.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("frame-title")).toHaveValue("山脊测试轨迹");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("2026.11.28 · 1 DAY");
    await expect(page.getByTestId("upload-error")).toHaveCount(0);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.getByTestId("frame-subtitle").fill("我自己补充地点");
    await changeStudioLanguage(page, "en");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("我自己补充地点");
});

test("waits for imported elevations before completing the frame preview or downloading the poster", async ({ page }) => {
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseFrameTerrain: () => void };
        const pending = new Promise<void>(resolve => state.__releaseFrameTerrain = resolve);
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.startsWith("/elevation-tiles-prod/terrarium/") || new URL(requestUrl, location.href).pathname.startsWith("/tools/route-frame/terrain/terrarium/")) await pending;
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    const loading = page.getByTestId("preview-loading");
    const canvas = page.getByTestId("preview-canvas");
    const missingElevations = gpx.replace(/<ele>[^<]*<\/ele>/g, "");
    await page.getByTestId("track-file").setInputFiles({ name: "pending.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(missingElevations) });
    await expect(loading).toBeVisible();
    await expect(loading).toContainText("正在补全缺失海拔…");
    await expect(loading.locator("svg.loading-spinner")).toBeVisible();
    await expect(canvas).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    await selectToggle(page, "mode-frame");
    await expect(loading).toHaveCount(1);
    await expect(loading).toBeVisible();
    await expect(canvas.locator("svg.loading-spinner")).toHaveCount(1);
    await expect(page.getByTestId("frame-preview").getByRole("status")).toHaveCount(0);
    await expect(canvas).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("purchase-frame")).toBeEnabled();
    await page.evaluate(() => (window as unknown as Window & { __releaseFrameTerrain: () => void }).__releaseFrameTerrain());
    await expect(page.getByTestId("frame-title")).toHaveValue("山脊测试轨迹");
    await expectFrameReady(page);
    await expect(loading).toBeHidden();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
    await expect(loading).toBeHidden();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
});

test("composites a full-bleed local photo in all themes and preserves it between poster and frame", async ({ page }) => {
    const photoAdjustmentPixels = async () => {
        const source = await page.getByTestId("poster-preview").getAttribute("src");
        return page.evaluate(async (src) => {
            const image = new Image();
            image.src = src!;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const values: Array<{ r: number; g: number; b: number; light: number; chroma: number }> = [];
            // Stay between the title/footer fades and outside the route-fitting box,
            // so these pixels measure the photo rather than theme typography.
            for (let y = Math.floor(canvas.height * 0.36); y < canvas.height * 0.56; y += 3) {
                for (const fraction of [0.02, 0.035, 0.965, 0.98]) {
                    const index = (y * canvas.width + Math.floor(canvas.width * fraction)) * 4;
                    const [r, g, b] = data.slice(index, index + 3);
                    values.push({ r, g, b, light: (r + g + b) / 3, chroma: Math.max(r, g, b) - Math.min(r, g, b) });
                }
            }
            const average = (key: keyof typeof values[number]) => values.reduce((sum, value) => sum + value[key], 0) / values.length;
            return {
                r: average("r"), g: average("g"), b: average("b"),
                light: average("light"), chroma: average("chroma"),
                variation: Math.max(...values.map(value => value.light)) - Math.min(...values.map(value => value.light)),
            };
        }, source);
    };
    const setPhotoAdjustment = async (testId: "photo-saturation" | "photo-opacity", value: number) => {
        const slider = sliderThumb(page, testId);
        const previousValue = Number(await slider.getAttribute("aria-valuenow"));
        const previousSource = await page.getByTestId("poster-preview").getAttribute("src");
        await slider.focus();
        if (value === Number(await slider.getAttribute("aria-valuemax"))) {
            await slider.press("End");
        } else {
            await slider.press("Home");
            for (let step = 0; step < value / 5; step++) await slider.press("ArrowRight");
        }
        await expect(slider).toHaveAttribute("aria-valuenow", String(value));
        if (previousValue !== value) await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", previousSource!);
        await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        await expect(page.getByTestId("export-poster")).toBeEnabled();
    };
    const writes: string[] = [];
    page.on("request", request => {
        if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
    });
    await openStudio(page);
    await setSwitch(page, "map-toggle", false);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "off");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true");
    const localPhoto = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 420;
        canvas.height = 594;
        const context = canvas.getContext("2d")!;
        const colors = ["#18341c", "#f2d198", "#264878", "#fbead0"];
        for (let row = 0; row < 12; row++) {
            for (let column = 0; column < 8; column++) {
                context.fillStyle = colors[(row + column) % colors.length];
                context.fillRect(column * canvas.width / 8, row * canvas.height / 12, canvas.width / 8 + 1, canvas.height / 12 + 1);
            }
        }
        return canvas.toDataURL("image/png").split(",")[1];
    });
    const beforePhoto = await page.getByTestId("poster-preview").getAttribute("src");
    await page.getByTestId("photo-file").setInputFiles({
        name: "local-photo.png",
        mimeType: "image/png",
        buffer: Buffer.from(localPhoto, "base64"),
    });
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", beforePhoto!);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    for (const [testId, maximum] of [["photo-saturation", 120], ["photo-opacity", 100]] as const) {
        await expect(sliderThumb(page, testId)).toHaveAttribute("aria-valuenow", "50");
        await expect(sliderThumb(page, testId)).toHaveAttribute("aria-valuemin", "0");
        await expect(sliderThumb(page, testId)).toHaveAttribute("aria-valuemax", String(maximum));
    }
    await setPhotoAdjustment("photo-saturation", 100);
    await setPhotoAdjustment("photo-opacity", 100);
    const original = await photoAdjustmentPixels();
    expect(original.variation).toBeGreaterThan(10);
    expect(original.chroma).toBeGreaterThan(25);

    await setPhotoAdjustment("photo-saturation", 0);
    expect((await photoAdjustmentPixels()).chroma).toBeLessThanOrEqual(2);
    await setPhotoAdjustment("photo-saturation", 120);
    expect((await photoAdjustmentPixels()).chroma - original.chroma).toBeGreaterThan(3);
    await setPhotoAdjustment("photo-saturation", 100);

    const paper = { r: 17, g: 19, b: 22 };
    await setPhotoAdjustment("photo-opacity", 0);
    const hiddenPhoto = await photoAdjustmentPixels();
    for (const channel of ["r", "g", "b"] as const) expect(Math.abs(hiddenPhoto[channel] - paper[channel])).toBeLessThanOrEqual(2);
    await setPhotoAdjustment("photo-opacity", 50);
    const translucentPhoto = await photoAdjustmentPixels();
    for (const channel of ["r", "g", "b"] as const) {
        expect(Math.abs(translucentPhoto[channel] - (original[channel] + paper[channel]) / 2)).toBeLessThanOrEqual(3);
    }
    expect(translucentPhoto.light).toBeGreaterThan(hiddenPhoto.light);
    expect(translucentPhoto.light).toBeLessThan(original.light);
    await setPhotoAdjustment("photo-opacity", 100);
    const restoredPhoto = await photoAdjustmentPixels();
    for (const channel of ["r", "g", "b", "chroma"] as const) expect(Math.abs(restoredPhoto[channel] - original[channel])).toBeLessThanOrEqual(2);

    for (const theme of ["alpine", "ember", "noir", "blueprint", "atlas", "forest", "terracotta"] as const) {
        const previous = await page.getByTestId("poster-preview").getAttribute("src");
        await page.getByTestId(`theme-${theme}`).click();
        await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", previous!);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const pixels = await photoAdjustmentPixels();
        expect(pixels.variation).toBeGreaterThan(5);
        expect(pixels.chroma).toBeGreaterThan(25);
        for (const channel of ["r", "g", "b", "chroma"] as const) expect(Math.abs(pixels[channel] - original[channel])).toBeLessThanOrEqual(2);
    }

    const photoPoster = await page.getByTestId("poster-preview").getAttribute("src");
    await showFrame(page);
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expectFrameReady(page);
    await expect(sliderThumb(page, "photo-saturation")).toHaveAttribute("aria-valuenow", "100");
    await expect(sliderThumb(page, "photo-opacity")).toHaveAttribute("aria-valuenow", "100");
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByTestId("poster-preview")).toHaveAttribute("src", photoPoster!);

    await page.getByTestId("theme-alpine").click();
    await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", photoPoster!);
    const beforeTransparentPhoto = await page.getByTestId("poster-preview").getAttribute("src");
    const transparentPhoto = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 420;
        canvas.height = 594;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#000000";
        context.fillRect(canvas.width * 0.2, canvas.height * 0.3, canvas.width * 0.6, canvas.height * 0.2);
        return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.getByTestId("photo-file").setInputFiles({
        name: "transparent-photo.png",
        mimeType: "image/png",
        buffer: Buffer.from(transparentPhoto, "base64"),
    });
    await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", beforeTransparentPhoto!);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const transparentEdges = await photoEdgePixels(page);
    // Alpha must survive local image preparation: an empty pixel reveals the
    // warm paper, rather than becoming a black pixel during photo adjustments.
    expect(Math.abs(transparentEdges.r - 242)).toBeLessThanOrEqual(2);
    expect(Math.abs(transparentEdges.g - 240)).toBeLessThanOrEqual(2);
    expect(Math.abs(transparentEdges.b - 234)).toBeLessThanOrEqual(2);
    const opaqueContent = await page.getByTestId("poster-preview").evaluate((element) => {
        const image = element as HTMLImageElement;
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(Math.floor(canvas.width * 0.25), Math.floor(canvas.height * 0.35), 10, 10).data;
        let light = 0;
        for (let index = 0; index < pixels.length; index += 4) light += (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 3;
        return light / (pixels.length / 4);
    });
    expect(opaqueContent).toBeLessThan(190);

    await page.getByTestId("theme-midnight").click();
    await page.getByTestId("remove-photo").click();
    await expect(page.getByTestId("remove-photo")).toBeHidden();
    await setSwitch(page, "map-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const poster = await pngDimensions(page, "export-poster");
    const map = await mapPixels(page, poster.data);
    expect(map.building).toBeGreaterThan(100);
    expect(map.water).toBeGreaterThan(100);
    expect(writes).toEqual([]);
});

test("downloads print-sized posters and preserves the frame preview and design", async ({ page }) => {
    await openStudio(page);
    await recordMetricRendering(page);
    await expect(page.locator("#frame-size")).toHaveCount(0);
    await expect(page.getByRole("radio").and(page.getByTestId(/^poster-ratio-/))).toHaveCount(9);
    await expect(page.getByTestId("poster-ratio-2x3")).toHaveAttribute("aria-checked", "true");
    await expectPosterPreviewRatio(page, "2:3");
    await expectPosterResolution(page, 1200, 1800);
    const defaultPoster = await pngDimensions(page, "export-poster");
    expect([defaultPoster.width, defaultPoster.height]).toEqual([1200, 1800]);
    expect(defaultPoster.name).toMatch(/-2x3-300dpi\.png$/i);
    await expectRenderedPosterLayout(page, defaultPoster);
    // The initial download uses the compact default; print exports remain
    // available after explicitly increasing the selected resolution.
    await setPosterPixelDimension(page, "height", 3600, 2400, 3600);
    for (const expected of [
        { ratio: "3:4", width: 2700, height: 3600 },
        { ratio: "16:9", width: 3600, height: 2025 },
        { ratio: "1:1", width: 3600, height: 3600 },
    ] as const) {
        await selectPosterRatio(page, expected.ratio);
        await expectPosterPreviewRatio(page, expected.ratio);
        await expectPosterResolution(page, expected.width, expected.height);
        await page.evaluate(() => (window as unknown as Window & { __metricCanvasText: RecordedCanvasText[] }).__metricCanvasText = []);
        const poster = await pngDimensions(page, "export-poster");
        expect(poster.width).toBe(expected.width);
        expect(poster.height).toBe(expected.height);
        expect(poster.name).toMatch(new RegExp(`-${expected.ratio.replace(":", "x")}-300dpi\\.png$`, "i"));
        await expectRenderedPosterLayout(page, poster);
        if (expected.ratio === "3:4") {
            const pixels = await mapPixels(page, poster.data);
            expect(pixels.building).toBeGreaterThan(100);
            expect(pixels.water).toBeGreaterThan(100);
            expect(pixels.route).toBeGreaterThan(100);
        }
    }
    await selectPosterRatio(page, "3:4");
    await expectPosterResolution(page, 2700, 3600);
    await setPosterPixelDimension(page, "width", 1800, 1800, 2400);
    await setPosterPixelDimension(page, "height", 2000, 1500, 2000);
    await selectPosterRatio(page, "16:9");
    await expectPosterPreviewRatio(page, "16:9");
    await expectPosterResolution(page, 2000, 1125);
    await changeStudioLanguage(page, "en");
    await expect(page.getByTestId("frame-title")).toHaveValue("GULANGYU");
    await expect(page.getByRole("group", { name: "Poster ratio", exact: true })).toBeVisible();
    await expectPosterResolution(page, 2000, 1125);
    await page.evaluate(() => (window as unknown as Window & { __metricCanvasText: RecordedCanvasText[] }).__metricCanvasText = []);
    const englishPoster = await pngDimensions(page, "export-poster");
    expect([englishPoster.width, englishPoster.height]).toEqual([2000, 1125]);
    expect(englishPoster.name).toMatch(/-16x9-300dpi\.png$/i);
    await expectRenderedPosterLayout(page, englishPoster, "en");
    await changeStudioLanguage(page, "zh");
    await expect(page.getByTestId("frame-title")).toHaveValue("厦门 · 鼓浪屿");
    await expect(page.getByRole("group", { name: "海报比例", exact: true })).toBeVisible();
    await selectPosterRatio(page, "1:1");
    await expectPosterResolution(page, 2000, 2000);
    await expectPosterPreviewRatio(page, "1:1");
    await page.evaluate(() => (window as unknown as Window & { __metricCanvasText: RecordedCanvasText[] }).__metricCanvasText = []);
    const chinesePoster = await pngDimensions(page, "export-poster");
    expect([chinesePoster.width, chinesePoster.height]).toEqual([2000, 2000]);
    await expectRenderedPosterLayout(page, chinesePoster, "zh");
    await changeStudioLanguage(page, "en");
    await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText = []);
    await showFrame(page);
    await expect(page.locator("#frame-size")).toContainText("A4");
    await expect(page.getByRole("radio").and(page.getByTestId(/^poster-ratio-/))).toHaveCount(0);
    await expect(page.getByTestId("poster-width")).toHaveCount(0);
    await expect(page.getByTestId("poster-height")).toHaveCount(0);
    await selectFrameSize(page, "A3");
    await expectFrameReady(page);
    const englishGlass = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText);
    for (const label of ["DISTANCE", "TIME", "PACE", "ELEV GAIN", "ELEVATION"]) expect(englishGlass.join("")).toContain(label);
    expect(englishGlass).toEqual(expect.arrayContaining(["KM", "/KM", "M"]));
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("poster-ratio-1x1")).toHaveAttribute("aria-checked", "true");
    await expectPosterPreviewRatio(page, "1:1");
    await expectPosterResolution(page, 2000, 2000);
    await changeStudioLanguage(page, "zh");
    await showFrame(page);
    await expect(page.locator("#frame-size")).toContainText("A3");
    // Paper sizes and mode switches must leave the interactive frame usable.
    await selectToggle(page, "view-side");
    await expect(page.getByTestId("frame-preview").locator("canvas")).toBeVisible();
});

test("keeps poster downloads and manual resolution when WebGL is unavailable", async ({ page }) => {
    await page.addInitScript(() => {
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, contextId: string, ...options: unknown[]) {
            if (/webgl/i.test(contextId)) return null;
            return originalGetContext.apply(this, [contextId, ...options] as Parameters<typeof originalGetContext>);
        } as typeof originalGetContext;
    });
    await openStudio(page);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expectPosterPreviewRatio(page, "2:3");
    expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
    await expectPosterResolution(page, 1200, 1800);
    await setPosterPixelDimension(page, "width", 1800, 1800, 2700);
    await selectToggle(page, "mode-frame");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-webgl", "unavailable", { timeout: 30_000 });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    const fallbackPixels = await posterPreviewPixels(page);
    expect(Math.max(fallbackPixels.width, fallbackPixels.height)).toBe(1800);
    const fallbackSource = (await page.getByTestId("poster-preview").getAttribute("src"))!;
    const fallbackViewport = page.getByTestId("poster-viewport");
    const fallbackBox = (await fallbackViewport.boundingBox())!;
    await page.mouse.move(fallbackBox.x + fallbackBox.width / 2, fallbackBox.y + fallbackBox.height / 2);
    await page.mouse.wheel(0, -700);
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
    await page.waitForTimeout(600);
    await expect(page.getByTestId("poster-preview")).toHaveAttribute("src", fallbackSource);
    expect(await posterPreviewPixels(page)).toEqual(fallbackPixels);
    await expect(page.getByTestId("export-scene")).toHaveCount(0);
    await expect(page.getByTestId("export-poster")).toHaveCount(0);
    await expect(page.getByTestId("purchase-frame")).toBeEnabled();
    await page.getByTestId("frame-title").fill("平面海报仍可使用");
    await selectToggle(page, "mode-poster");
    await expectPosterPreviewRatio(page, "2:3");
    await expectPosterResolution(page, 1800, 2700);
    const poster = await pngDimensions(page, "export-poster");
    expect(poster.width).toBe(1800);
    expect(poster.height).toBe(2700);
    expect(poster.name).toMatch(/-2x3-300dpi\.png$/i);
});

test("blocks poster downloads after map failure and keeps the frame preview recoverable", async ({ page }) => {
    // A synthetic fetch response exercises the provider's HTTP failure path
    // without adding Chromium's expected network-error console messages.
    // The strict application console/page-error guard remains enabled.
    await page.addInitScript(() => {
        const fixtureState = window as unknown as Window & { __routeFrameTileFailures: number };
        fixtureState.__routeFrameTileFailures = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).hostname === "tiles.openfreemap.org") {
                fixtureState.__routeFrameTileFailures += 1;
                return new Response("Map service unavailable", { status: 503, statusText: "Service Unavailable" });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    // A real import outside the bundled Gulangyu coverage exercises the online
    // request path; the initial map remains a complete real local snapshot.
    await page.getByTestId("track-file").setInputFiles({ name: "map-failure-test.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByText("地图加载失败，请重试；地图就绪后才能导出。", { exact: false })).toBeVisible();
    await expect(page.getByTestId("retry-map")).toBeVisible();
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    const failures = await page.evaluate(() => (window as unknown as Window & { __routeFrameTileFailures: number }).__routeFrameTileFailures);
    expect(failures).toBeGreaterThan(0);
    await page.getByTestId("retry-map").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __routeFrameTileFailures: number }).__routeFrameTileFailures)).toBeGreaterThan(failures);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    await selectToggle(page, "mode-frame");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByTestId("frame-webgl-canvas")).toBeVisible();
    await setSwitch(page, "map-toggle", false);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "off");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expectFrameReady(page);
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
    const poster = await pngDimensions(page, "export-poster");
    expect(poster.width).toBe(1200);
    expect(poster.height).toBe(1800);
});

test("toggles real local contours, changes their density without reloading terrain, and preserves the frame preview", async ({ page }) => {
    test.setTimeout(150_000);
    const terrainRequests: string[] = [];
    page.on("request", request => {
        const url = new URL(request.url());
        if (url.pathname.includes("/route-frame/terrain/") || url.pathname.includes("/elevation-tiles-prod/terrarium/")) terrainRequests.push(url.href);
    });
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const poster = page.getByTestId("poster-preview");
    await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("contour-density")).toBeHidden();
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    await expect(page.getByTestId("terrain-overlay-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    expect(terrainRequests).toHaveLength(0);
    await page.getByTestId("frame-title").fill("等高线 · 山野纪念");
    await page.getByTestId("frame-subtitle").fill("GULANGYU · 2026");
    // Keep the real DEM regression within the bundled geographic coverage.
    await selectPosterRatio(page, "3:4");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const plainSource = (await poster.getAttribute("src"))!;
    const statistics = await page.getByTestId("track-summary").innerText();

    await setSwitch(page, "contour-toggle", true);
    await expect(studio).toHaveAttribute("data-contour-status", "ready", { timeout: 60_000 });
    await expect(sliderThumb(page, "contour-density")).toHaveAttribute("aria-valuenow", "3");
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    await expect(page.getByTestId("contour-status")).toContainText(/\d+/);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const defaultSource = (await poster.getAttribute("src"))!;
    expect(await changedMapPixels(page, plainSource, defaultSource)).toBeGreaterThan(100);
    const terrainRequestCount = terrainRequests.length;
    expect(terrainRequestCount).toBeGreaterThan(0);
    expect(terrainRequests.every(url => new URL(url).origin === new URL(baseURL).origin)).toBe(true);

    // Contours have their own switch; no hillshade may substitute for lines.
    const linesOnlySource = defaultSource;
    expect(await changedMapPixels(page, plainSource, linesOnlySource)).toBeGreaterThan(100);
    await sliderThumb(page, "contour-density").focus();
    await page.keyboard.press("Home");
    await expect(sliderThumb(page, "contour-density")).toHaveAttribute("aria-valuenow", "1");
    await expect(poster).not.toHaveAttribute("src", linesOnlySource);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const sparseSource = (await poster.getAttribute("src"))!;
    await page.keyboard.press("End");
    await expect(sliderThumb(page, "contour-density")).toHaveAttribute("aria-valuenow", "5");
    await expect(poster).not.toHaveAttribute("src", sparseSource);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const denseSource = (await poster.getAttribute("src"))!;
    expect(await changedMapPixels(page, sparseSource, denseSource)).toBeGreaterThan(100);
    const sparseContourPixels = await changedMapPixels(page, plainSource, sparseSource);
    const denseContourPixels = await changedMapPixels(page, plainSource, denseSource);
    expect(denseContourPixels).toBeGreaterThan(sparseContourPixels);
    await page.getByTestId("theme-other").click();
    await expect(page.getByTestId("theme-picker")).toBeVisible();
    await page.getByTestId("theme-picker").getByTestId("theme-nordic-frost").click();
    await expect(page.getByTestId("theme-picker")).toBeHidden();
    await expect(studio).toHaveAttribute("data-theme", "nordic-frost");
    await expect(poster).not.toHaveAttribute("src", denseSource);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.getByTestId("theme-midnight").click();
    await expect(poster).toHaveAttribute("src", denseSource);
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    expect(terrainRequests).toHaveLength(terrainRequestCount);
    await expect(page.getByTestId("frame-title")).toHaveValue("等高线 · 山野纪念");
    await expect(page.getByTestId("frame-subtitle")).toHaveValue("GULANGYU · 2026");
    await expect.poll(() => page.getByTestId("track-summary").innerText()).toBe(statistics);
    await expect(page.getByTestId("poster-ratio-3x4")).toHaveAttribute("aria-checked", "true");
    const printed = await pngDimensions(page, "export-poster");
    expect(printed.width).toBe(1350);
    expect(printed.height).toBe(1800);
    expect(printed.name).toMatch(/-3x4-300dpi\.png$/i);

    await showFrame(page);
    await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "true");
    await expect(sliderThumb(page, "contour-density")).toHaveAttribute("aria-valuenow", "5");
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    await expect(studio).toHaveAttribute("data-contour-status", "ready");
    await expectFrameReady(page);
    expect(terrainRequests).toHaveLength(terrainRequestCount);
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(poster).toHaveAttribute("src", denseSource);
    await setSwitch(page, "contour-toggle", false);
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expect(page.getByTestId("contour-density")).toBeHidden();
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    await expect(poster).toHaveAttribute("src", plainSource);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
});

test("toggles real DEM hillshade and adjusts its strength independently of contours without refetching terrain", async ({ page }) => {
    const terrainRequests: string[] = [];
    page.on("request", request => {
        const url = new URL(request.url());
        if (url.pathname.includes("/route-frame/terrain/") || url.pathname.includes("/elevation-tiles-prod/terrarium/")) terrainRequests.push(url.href);
    });
    await openStudio(page);
    const poster = page.getByTestId("poster-preview");
    const shading = sliderThumb(page, "terrain-shading");
    const statistics = await page.getByTestId("track-summary").innerText();
    const plain = (await poster.getAttribute("src"))!;
    const studio = page.getByTestId("route-frame-studio");
    await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "false");
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expect(page.getByTestId("contour-density")).toBeHidden();
    await expect(shading).toHaveAttribute("aria-valuenow", "3");
    await expect(shading).toHaveAttribute("aria-valuemin", "0");
    await expect(shading).toHaveAttribute("aria-valuemax", "5");
    await expect(shading).toHaveAttribute("role", "slider");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const strength3 = (await poster.getAttribute("src"))!;
    const terrainRequestCount = terrainRequests.length;
    expect(terrainRequestCount).toBeGreaterThan(0);

    await shading.focus();
    await shading.press("Home");
    await expect(shading).toHaveAttribute("aria-valuenow", "0");
    await expect(poster).not.toHaveAttribute("src", strength3);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const strength0 = (await poster.getAttribute("src"))!;
    await shading.press("End");
    await expect(shading).toHaveAttribute("aria-valuenow", "5");
    await expect(poster).not.toHaveAttribute("src", strength0);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const strength5 = (await poster.getAttribute("src"))!;
    const normal = await mapPixelDifference(page, strength0, strength3);
    const strong = await mapPixelDifference(page, strength0, strength5);
    expect(normal.changed).toBeGreaterThan(1_000);
    expect(strong.changed).toBeGreaterThan(1_000);
    expect(strong.totalDelta).toBeGreaterThan(normal.totalDelta);
    expect(await changedMapPixels(page, strength3, strength5)).toBeGreaterThan(1_000);
    await expect(page.getByTestId("contour-density")).toBeHidden();
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expect.poll(() => page.getByTestId("track-summary").innerText()).toBe(statistics);
    expect(terrainRequests).toHaveLength(terrainRequestCount);

    // Returning to the same strength must reproduce the same terrain texture.
    await shading.press("ArrowLeft");
    await shading.press("ArrowLeft");
    await expect(shading).toHaveAttribute("aria-valuenow", "3");
    await expect(poster).toHaveAttribute("src", strength3);
    expect(terrainRequests).toHaveLength(terrainRequestCount);

    await setSwitch(page, "contour-toggle", true);
    await expect(studio).toHaveAttribute("data-contour-status", "ready");
    await expect(poster).not.toHaveAttribute("src", strength3);
    await expect(shading).toHaveAttribute("aria-valuenow", "3");
    await setSwitch(page, "contour-toggle", false);
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expect(poster).toHaveAttribute("src", strength3);
    expect(terrainRequests).toHaveLength(terrainRequestCount);
    await setSwitch(page, "terrain-overlay-toggle", false);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "off");
    await expect(shading).toBeHidden();
    await expect(poster).toHaveAttribute("src", plain);
});

test("keeps contours independent of the vector map and local photo background on phones", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const writes: string[] = [];
    page.on("request", request => { if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url()); });
    await openStudio(page);
    await openMobileTool(page, "layers");
    await setSwitch(page, "map-toggle", false);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-map-status", "off");
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const plain = (await page.getByTestId("poster-preview").getAttribute("src"))!;
    await setSwitch(page, "contour-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "ready");
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const withContours = (await page.getByTestId("poster-preview").getAttribute("src"))!;
    expect(await changedMapPixels(page, plain, withContours)).toBeGreaterThan(100);
    for (const testId of ["contour-density"]) {
        const control = sliderThumb(page, testId);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toHaveAccessibleName(/\S/);
        const layout = await control.evaluate(element => ({
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
        }));
        expect(layout.width).toBeGreaterThanOrEqual(44);
        expect(layout.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByTestId("terrain-shading")).toBeHidden();
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expect(sliderThumb(page, "terrain-shading")).toHaveAttribute("aria-valuenow", "3");
    const hillshade = sliderThumb(page, "terrain-shading");
    await hillshade.scrollIntoViewIfNeeded();
    await expect(hillshade).toHaveAccessibleName(/\S/);
    const hillshadeBox = (await hillshade.boundingBox())!;
    expect(hillshadeBox.width).toBeGreaterThanOrEqual(44);
    expect(hillshadeBox.height).toBeGreaterThanOrEqual(44);

    const photo = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 420; canvas.height = 594;
        const context = canvas.getContext("2d")!;
        const shade = context.createLinearGradient(0, 0, 420, 594);
        shade.addColorStop(0, "#305b6b"); shade.addColorStop(1, "#e8d5a8");
        context.fillStyle = shade; context.fillRect(0, 0, 420, 594);
        return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.getByTestId("photo-file").setInputFiles({ name: "contour-background.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", withContours);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const photoContours = (await page.getByTestId("poster-preview").getAttribute("src"))!;
    await setSwitch(page, "contour-toggle", false);
    await expect(page.getByTestId("poster-preview")).not.toHaveAttribute("src", photoContours);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    await expect(page.getByTestId("terrain-overlay-toggle")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-terrain-overlay-status", "ready");
    await setSwitch(page, "terrain-overlay-toggle", false);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const photoOnly = (await page.getByTestId("poster-preview").getAttribute("src"))!;
    expect(await changedMapPixels(page, photoOnly, photoContours)).toBeGreaterThan(100);
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await closeMobileSettings(page);
    await expect(page.getByTestId("mobile-download")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(writes).toEqual([]);
});

test("blocks incomplete contour exports, retries terrain failure, and supports an explicit contour opt-out", async ({ page }) => {
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __contourFixtureFails: boolean; __contourFixtureAttempts: number };
        state.__contourFixtureFails = true;
        state.__contourFixtureAttempts = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.includes("/route-frame/terrain/")) {
                state.__contourFixtureAttempts++;
                if (state.__contourFixtureFails) return new Response("Terrain unavailable", { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await setSwitch(page, "contour-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "unavailable");
    await expect(page.getByTestId("contour-status")).toBeVisible();
    await expect(page.getByTestId("retry-contours")).toBeVisible();
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    const failures = await page.evaluate(() => (window as unknown as Window & { __contourFixtureAttempts: number }).__contourFixtureAttempts);
    expect(failures).toBeGreaterThan(0);
    await page.getByTestId("retry-contours").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __contourFixtureAttempts: number }).__contourFixtureAttempts)).toBeGreaterThan(failures);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "unavailable");
    await selectToggle(page, "mode-frame");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "unavailable");
    await expect(page.getByTestId("frame-webgl-canvas")).toBeVisible();
    await setSwitch(page, "contour-toggle", false);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "off");
    await expectFrameReady(page);
    await page.evaluate(() => (window as unknown as Window & { __contourFixtureFails: boolean }).__contourFixtureFails = false);
    await setSwitch(page, "contour-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-contour-status", "ready");
    await expectFrameReady(page);
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
});

test("keeps the editor usable at mobile width without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openStudio(page);
    await expectPosterPreviewRatio(page, "2:3");
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-poster-ratio", "2:3");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const previewBox = await page.locator(".preview-column").boundingBox();
    expect(previewBox!.width).toBeCloseTo(375, 0);
    expect(previewBox!.height).toBeCloseTo(812, 0);
    await expect(page.getByTestId("mobile-settings-sheet")).toBeHidden();
    await expect(page.getByTestId("mode-poster")).toBeVisible();
    await expect(page.getByTestId("mode-frame")).toBeVisible();
    const modeSwitch = page.getByTestId("mobile-mode-switch");
    const languageButton = page.getByTestId("mobile-language");
    await expect(modeSwitch).toBeVisible();
    await expect(languageButton).toBeVisible();
    await expect(languageButton).toHaveAccessibleName(/\S/);
    const modeBox = await modeSwitch.boundingBox();
    const languageBox = await languageButton.boundingBox();
    expect(modeBox!.x).toBeLessThan(375 / 4);
    expect(modeBox!.y).toBeLessThan(812 / 10);
    expect(languageBox!.x + languageBox!.width).toBeGreaterThan(375 * 3 / 4);
    expect(languageBox!.x + languageBox!.width).toBeLessThanOrEqual(375);
    expect(languageBox!.y).toBeLessThan(812 / 10);
    expect(modeBox!.x + modeBox!.width).toBeLessThanOrEqual(languageBox!.x);
    await expect(page.getByTestId("frame-title")).toHaveCount(0);
    await expect(page.getByTestId("mobile-tools")).toBeVisible();
    for (const tool of ["source", "style", "layers", "typography", "settings"]) {
        const button = page.getByTestId(`mobile-tool-${tool}`);
        await expect(button).toHaveAccessibleName(/\S/);
        const box = await button.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
    await expect(page.getByTestId("mobile-download")).toBeVisible();
    await expect(page.getByTestId("mobile-download")).toHaveAccessibleName(/\S/);
    await page.screenshot({ path: "outputs/migration-20261203/mobile.png" });
    await openMobileTool(page, "source");
    await expect(page.getByTestId("track-summary")).toContainText("8.27");
    await openMobileTool(page, "typography");
    await page.getByTestId("frame-title").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("frame-title")).toBeVisible();
    expect(await page.getByTestId("frame-title").evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
    await page.getByTestId("frame-title").fill("我的山野纪念");
    await openMobileTool(page, "layers");
    await expect(page.getByTestId("frame-title")).toHaveCount(0);
    await page.getByTestId("theme-midnight").click();
    await expect(page.getByTestId("map-toggle")).toBeVisible();
    await expect(page.getByTestId("contour-toggle")).toBeVisible();
    await openMobileTool(page, "typography");
    await expect(page.getByTestId("frame-title")).toHaveValue("我的山野纪念");
    await openMobileTool(page, "settings");
    await expect(page.locator("#frame-size")).toHaveCount(0);
    await expect(page.getByTestId("poster-ratio-2x3")).toHaveAttribute("aria-checked", "true");
    await expectPosterResolution(page, 1200, 1800);
    const ratioOption = page.getByTestId("poster-ratio-16x9");
    await ratioOption.scrollIntoViewIfNeeded();
    await expect(ratioOption).toHaveAccessibleName(/16:9/);
    const ratioBox = await ratioOption.boundingBox();
    expect(ratioBox!.width).toBeGreaterThanOrEqual(44);
    expect(ratioBox!.height).toBeGreaterThanOrEqual(44);
    await selectPosterRatio(page, "16:9");
    await expectPosterResolution(page, 1800, 1013);
    await setPosterPixelDimension(page, "width", 1920, 1920, 1080);
    await closeMobileSettings(page);
    await expectPosterPreviewRatio(page, "16:9");
    await changeStudioLanguage(page, "en");
    await expect(languageButton).toHaveAccessibleName("Change language");
    await changeStudioLanguage(page, "zh");
    await expect(languageButton).toHaveAccessibleName("切换语言");
    await expect(page.getByTestId("mobile-download")).toBeVisible();
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const mobilePoster = await pngDimensions(page, "export-poster");
    expect([mobilePoster.width, mobilePoster.height]).toEqual([1920, 1080]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await showFrame(page);
    await expect(page.getByTestId("mobile-settings-sheet")).toBeHidden();
    await openMobileTool(page, "settings");
    await expect(page.locator("#frame-size")).toContainText("A4");
    await expect(page.getByRole("radio").and(page.getByTestId(/^poster-ratio-/))).toHaveCount(0);
    const sizeTrigger = page.locator("#frame-size");
    await sizeTrigger.scrollIntoViewIfNeeded();
    await expect(sizeTrigger).toHaveAccessibleName(/\S/);
    const sizeBox = await sizeTrigger.boundingBox();
    expect(sizeBox!.width).toBeGreaterThanOrEqual(44);
    expect(sizeBox!.height).toBeGreaterThanOrEqual(44);
    await selectFrameSize(page, "A3");
    await closeMobileSettings(page);
    await expect(page.getByTestId("mobile-download")).toHaveCount(0);
    await expect(page.getByTestId("purchase-frame")).toBeVisible();
    await expect(page.getByTestId("purchase-frame")).toBeEnabled();
    await selectToggle(page, "mode-poster");
    await expectPosterPreviewRatio(page, "16:9");
    await openMobileTool(page, "settings");
    await expectPosterResolution(page, 1920, 1080);
    await closeMobileSettings(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("adjusts vector clarity in both themes and frame textures and adds real 3D terrain without refetching", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const terrainRequests: string[] = [];
    const mapRequests: string[] = [];
    page.on("request", request => {
        const url = new URL(request.url());
        if (url.pathname.includes("/route-frame/terrain/") || url.pathname.includes("/elevation-tiles-prod/terrarium/")) terrainRequests.push(url.href);
        if (url.pathname.endsWith(".pbf") || url.hostname === "tiles.openfreemap.org") mapRequests.push(url.href);
    });
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const poster = page.getByTestId("poster-preview");
    const clarity = sliderThumb(page, "map-contrast");
    await expect(clarity).toHaveAttribute("aria-valuenow", "50");
    await expect(clarity).toHaveAccessibleName("地图清晰度");
    await expect(clarity).toHaveAttribute("aria-valuetext", "地图清晰度 50%");
    await changeStudioLanguage(page, "en");
    await expect(clarity).toHaveAccessibleName("Map clarity");
    await expect(clarity).toHaveAttribute("aria-valuetext", "Map clarity 50%");
    await changeStudioLanguage(page, "zh");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    const statistics = await page.getByTestId("track-summary").innerText();
    const defaultPoster = (await poster.getAttribute("src"))!;
    const cachedMapRequests = mapRequests.length;
    expect(cachedMapRequests).toBeGreaterThan(0);
    await poster.screenshot({ path: "outputs/map-contrast-20261203/midnight-before-50.png" });
    await clarity.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "outputs/map-contrast-20261203/desktop-controls-before-50.png" });

    for (const theme of ["midnight", "alpine"] as const) {
        if (theme === "alpine") await page.getByTestId("theme-alpine").click();
        await setMapClarity(page, 0);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const low = (await poster.getAttribute("src"))!;
        await poster.screenshot({ path: `outputs/map-contrast-20261203/${theme}-before-0.png` });
        await setMapClarity(page, 100);
        await expect(poster).not.toHaveAttribute("src", low);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const high = (await poster.getAttribute("src"))!;
        const pixels = await mapClarityPixels(page, low, high);
        expect(pixels.changed).toBeGreaterThan(1_000);
        if (theme === "midnight") expect(pixels.averageLightDelta).toBeGreaterThan(2);
        else expect(pixels.averageLightDelta).toBeLessThan(-2);
        expect(pixels.route).toBeGreaterThan(100);
        expect(pixels.unchangedRoute).toBe(pixels.route);
        await poster.screenshot({ path: `outputs/map-contrast-20261203/${theme}-after-100.png` });
        if (theme === "midnight") {
            await clarity.scrollIntoViewIfNeeded();
            await page.screenshot({ path: "outputs/map-contrast-20261203/desktop-controls-after-100.png" });
        }
        await expect(page.getByTestId("track-summary")).toHaveText(statistics, { useInnerText: true });
        expect(mapRequests).toHaveLength(cachedMapRequests);
    }
    await setMapClarity(page, 50);
    await page.getByTestId("theme-midnight").click();
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const originalPoster = (await poster.getAttribute("src"))!;
    expect(await changedMapPixels(page, defaultPoster, originalPoster)).toBe(0);
    await expect(page.getByTestId("terrain3d-toggle")).toBeHidden();
    expect(terrainRequests).toHaveLength(0);
    await showFrame(page);
    const frame = page.getByTestId("frame-preview");
    const canvas = page.getByTestId("frame-webgl-canvas");
    await expect(page.getByTestId("terrain3d-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("terrain-overlay-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("terrain3d-strength")).toBeHidden();
    await expect(studio).toHaveAttribute("data-terrain3d-status", "off");
    await expect(frame).toHaveAttribute("data-typography-layer", "paper");
    await expect(frame).toHaveAttribute("data-typography-z", "2.3");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    const flatFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));

    const frameMapRequestCount = mapRequests.length;
    await setMapClarity(page, 0);
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(flatFrame);
    const lowFlatFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await setMapClarity(page, 100);
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(lowFlatFrame);
    expect(await changedMapPixels(page, lowFlatFrame, await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png")))).toBeGreaterThan(100);
    expect(mapRequests).toHaveLength(frameMapRequestCount);
    await setMapClarity(page, 50);
    await expectFrameReady(page);

    // Exercise the real bundled DEM with the independent 2D contours and
    // baked hillshade disabled; typography moves in front of the terrain.
    await setSwitch(page, "terrain3d-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain3d-status", "ready", { timeout: 60_000 });
    await expect(frame).toHaveAttribute("data-terrain3d", "ready");
    await expect(sliderThumb(page, "terrain3d-strength")).toHaveAttribute("aria-valuenow", "3");
    await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expectFrameReady(page);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-z", "24.08");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    const defaultHeight = Number(await frame.getAttribute("data-terrain3d-max-height"));
    await expect(frame).toHaveAttribute("data-terrain3d-max-rise", /^\d+(?:\.\d+)?$/);
    const heightBudget = Number(await frame.getAttribute("data-terrain3d-max-rise"));
    expect(defaultHeight).toBeGreaterThan(0);
    expect(defaultHeight).toBeLessThanOrEqual(heightBudget + 0.01);
    const vertices = Number(await frame.getAttribute("data-terrain3d-vertices"));
    expect(vertices).toBeGreaterThan(4);
    expect(vertices).toBeLessThanOrEqual(40_000);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(flatFrame);
    const terrainRequestCount = terrainRequests.length;
    expect(terrainRequestCount).toBeGreaterThan(0);
    expect(terrainRequests.every(url => new URL(url).origin === new URL(baseURL).origin)).toBe(true);

    const litTerrain = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(page.getByTestId("terrain-shading")).toBeVisible();
    await expect(page.getByTestId("terrain-style-hillshade")).toBeVisible();
    await expect(page.getByTestId("terrain-style-layered")).toBeVisible();
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(litTerrain);
    expect(terrainRequests).toHaveLength(terrainRequestCount);
    await setSwitch(page, "terrain-overlay-toggle", false);
    await expectFrameReady(page);

    // Changing only vector clarity must rebuild the draped terrain texture
    // while leaving the DEM mesh and glass text intact.
    const terrainMapRequestCount = mapRequests.length;
    await setMapClarity(page, 0);
    await expectFrameReady(page);
    const lowTerrainFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await frame.screenshot({ path: "outputs/map-contrast-20261203/terrain-before-0.png" });
    await setMapClarity(page, 100);
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(lowTerrainFrame);
    await frame.screenshot({ path: "outputs/map-contrast-20261203/terrain-after-100.png" });
    const highTerrainFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    expect(await changedMapPixels(page, lowTerrainFrame, highTerrainFrame)).toBeGreaterThan(100);
    expect(Number(await frame.getAttribute("data-terrain3d-max-height"))).toBeCloseTo(defaultHeight, 2);
    expect(Number(await frame.getAttribute("data-terrain3d-vertices"))).toBe(vertices);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    await expect(page.getByTestId("track-summary")).toHaveText(statistics, { useInnerText: true });
    expect(mapRequests).toHaveLength(terrainMapRequestCount);
    expect(terrainRequests).toHaveLength(terrainRequestCount);
    await setMapClarity(page, 50);
    await expectFrameReady(page);

    const originalTitle = await page.getByTestId("frame-title").inputValue();
    const initialGlassFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await page.getByTestId("frame-title").fill("立体地形 · 山野纪念");
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(initialGlassFrame);
    await expectFrameReady(page);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    const editedGlassFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await page.getByTestId("frame-title").fill(originalTitle);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(editedGlassFrame);
    await expectFrameReady(page);

    const strength = sliderThumb(page, "terrain3d-strength");
    await strength.focus();
    await page.keyboard.press("Home");
    await expect(strength).toHaveAttribute("aria-valuenow", "1");
    await expect.poll(async () => Number(await frame.getAttribute("data-terrain3d-max-height"))).toBeLessThan(defaultHeight);
    await expectFrameReady(page);
    const subtleFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await page.keyboard.press("End");
    await expect(strength).toHaveAttribute("aria-valuenow", "5");
    await expect.poll(async () => Number(await frame.getAttribute("data-terrain3d-max-height"))).toBeGreaterThanOrEqual(defaultHeight);
    await expectFrameReady(page);
    const strongHeight = Number(await frame.getAttribute("data-terrain3d-max-height"));
    expect(strongHeight).toBeLessThanOrEqual(heightBudget + 0.01);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(subtleFrame);

    const darkFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    await page.getByTestId("theme-alpine").click();
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(darkFrame);
    await expectFrameReady(page);
    expect(Number(await frame.getAttribute("data-terrain3d-max-height"))).toBeCloseTo(strongHeight, 2);
    const lightFrame = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    expect(terrainRequests).toHaveLength(terrainRequestCount);

    await page.getByTestId("theme-midnight").click();
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(lightFrame);
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByTestId("terrain3d-toggle")).toBeHidden();
    await expect(page.getByTestId("poster-preview")).toHaveAttribute("src", originalPoster);
    await showFrame(page);
    await expect(page.getByTestId("terrain3d-toggle")).toHaveAttribute("aria-checked", "true");
    await expect(strength).toHaveAttribute("aria-valuenow", "5");
    await expect(studio).toHaveAttribute("data-terrain3d-status", "ready");
    expect(terrainRequests).toHaveLength(terrainRequestCount);

    await page.setViewportSize({ width: 375, height: 812 });
    await openMobileTool(page, "layers");
    await page.getByTestId("terrain3d-toggle").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("terrain3d-toggle")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("terrain3d-toggle")).toHaveAccessibleName(/\S/);
    await strength.scrollIntoViewIfNeeded();
    await expect(strength).toHaveAttribute("aria-valuenow", "5");
    await expect(strength).toHaveAccessibleName(/\S/);
    const toggleBox = await page.getByTestId("terrain3d-toggle").boundingBox();
    const sliderBox = await strength.boundingBox();
    expect(toggleBox!.width).toBeGreaterThanOrEqual(44);
    expect(toggleBox!.height).toBeGreaterThanOrEqual(44);
    expect(sliderBox!.width).toBeGreaterThanOrEqual(44);
    expect(sliderBox!.height).toBeGreaterThanOrEqual(44);
    await closeMobileSettings(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("drapes both terrain styles over the existing 3D sandbox and keeps relief within the glass budget", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await syntheticMapTilerTerrainFixture(page);
    let navigations = 0;
    page.on("request", request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
    });
    await openStudio(page);
    await page.getByTestId("track-file").setInputFiles({ name: "terrain-sandbox.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const statistics = await page.getByTestId("track-summary").innerText();
    const studio = page.getByTestId("route-frame-studio");
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
    await page.getByTestId("terrain-style-layered").click();
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const tileCount = fixture.tileRequests.length;
    expect(tileCount).toBeGreaterThan(0);

    await showFrame(page);
    await setSwitch(page, "terrain3d-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain3d-status", "ready", { timeout: 60_000 });
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expectFrameReady(page);
    const frame = page.getByTestId("frame-preview");
    const canvas = page.getByTestId("frame-webgl-canvas");
    const readCanvas = () => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    const readHeight = async () => Number(await frame.getAttribute("data-terrain3d-max-height"));
    const readBudget = async () => Number(await frame.getAttribute("data-terrain3d-max-rise"));
    await expect(frame).toHaveAttribute("data-terrain3d-max-rise", /^\d+(?:\.\d+)?$/);
    const originalHeight = await readHeight();
    const originalVertices = await frame.getAttribute("data-terrain3d-vertices");
    const loadedNavigations = navigations;
    expect(loadedNavigations).toBeGreaterThan(0);
    expect(originalHeight).toBeGreaterThan(0);
    expect(originalHeight).toBeLessThanOrEqual(await readBudget() + 0.01);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    await expect(page.getByTestId("terrain-style-layered")).toHaveAttribute("aria-pressed", "true");
    await expect(sliderThumb(page, "terrain-shading")).toBeVisible();
    const expectSameSurface = async () => {
        expect(await readHeight()).toBeCloseTo(originalHeight, 2);
        await expect(frame).toHaveAttribute("data-terrain3d-vertices", originalVertices!);
        expect(fixture.tileRequests).toHaveLength(tileCount);
        expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);
    };
    await expectSameSurface();

    const layered = await readCanvas();
    await page.getByTestId("terrain-style-hillshade").click();
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expectFrameReady(page);
    await expect.poll(readCanvas).not.toBe(layered);
    const hillshade = await readCanvas();
    expect(await changedMapPixels(page, layered, hillshade)).toBeGreaterThan(100);
    await expectSameSurface();
    await page.getByTestId("terrain-style-layered").click();
    await expectFrameReady(page);
    await expect.poll(readCanvas).not.toBe(hillshade);
    const density = sliderThumb(page, "terrain-layer-density");
    await density.focus();
    await density.press("Home");
    await expect(density).toHaveAttribute("aria-valuenow", "1");
    await expectFrameReady(page);
    const sparse = await readCanvas();
    await density.press("End");
    await expect(density).toHaveAttribute("aria-valuenow", "5");
    await expectFrameReady(page);
    await expect.poll(readCanvas).not.toBe(sparse);
    expect(await changedMapPixels(page, sparse, await readCanvas())).toBeGreaterThan(100);
    await expectSameSurface();

    const beforeView = await readCanvas();
    await selectToggle(page, "view-side");
    await expect.poll(readCanvas).not.toBe(beforeView);
    await expectFrameReady(page);
    const beforeRotation = await readCanvas();
    await canvas.focus();
    await canvas.press("ArrowLeft");
    await expect.poll(readCanvas).not.toBe(beforeRotation);
    await expectSameSurface();

    const strength = sliderThumb(page, "terrain3d-strength");
    await strength.focus();
    await strength.press("End");
    await expect(strength).toHaveAttribute("aria-valuenow", "5");
    await expectFrameReady(page);
    expect(await readHeight()).toBeLessThanOrEqual(await readBudget() + 0.01);
    const relief = page.locator('#relief[role="slider"]');
    await relief.focus();
    await relief.press("End");
    await expect(relief).toHaveAttribute("aria-valuenow", "2");
    await expectFrameReady(page);
    const thickRouteBudget = await readBudget();
    expect(thickRouteBudget).toBeCloseTo(17, 2);
    expect(await readHeight()).toBeLessThanOrEqual(thickRouteBudget + 0.01);
    expect(await readHeight() + 2.38 + 1.2 * 2).toBeLessThan(22);
    await relief.press("Home");
    await expect(relief).toHaveAttribute("aria-valuenow", "0.5");
    await expectFrameReady(page);
    const thinRouteBudget = await readBudget();
    expect(thinRouteBudget).toBeGreaterThan(thickRouteBudget);
    expect(thinRouteBudget).toBeCloseTo(18.8, 2);
    expect(await readHeight()).toBeLessThanOrEqual(thinRouteBudget + 0.01);
    expect(await readHeight() + 2.38 + 1.2 * 0.5).toBeLessThan(22);
    expect(fixture.metadataRequests).toHaveLength(1);
    expect(fixture.tileRequests).toHaveLength(tileCount);
    expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);
    expect(navigations).toBe(loadedNavigations);
    await frame.screenshot({ path: test.info().outputPath("synthetic-layered-3d-sandbox.png") });
});

test("reports unavailable 3D terrain without a WebGL fallback, allows opt-out, and retries", async ({ page }) => {
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __terrain3dFails: boolean; __terrain3dAttempts: number };
        state.__terrain3dFails = true;
        state.__terrain3dAttempts = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.endsWith("/route-frame/terrain/gulangyu/elevation-dm.bin")) {
                state.__terrain3dAttempts++;
                if (state.__terrain3dFails) return new Response("Terrain unavailable", { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await showFrame(page);
    const studio = page.getByTestId("route-frame-studio");
    await setSwitch(page, "terrain3d-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain3d-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByTestId("terrain3d-status")).toHaveAttribute("data-state", "unavailable");
    await expect(page.getByTestId("retry-terrain3d")).toBeVisible();
    await expect(studio).toHaveAttribute("data-webgl", "available");
    await expect(page.getByTestId("frame-webgl-canvas")).toBeVisible();
    await expect(studio).toHaveAttribute("data-ready", "false");

    await setSwitch(page, "terrain3d-toggle", false);
    await expect(studio).toHaveAttribute("data-terrain3d-status", "off");
    await expectFrameReady(page);
    await setSwitch(page, "terrain3d-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain3d-status", "unavailable");
    const failedAttempts = await page.evaluate(() => (window as unknown as Window & { __terrain3dAttempts: number }).__terrain3dAttempts);
    expect(failedAttempts).toBeGreaterThanOrEqual(2);
    await page.evaluate(() => (window as unknown as Window & { __terrain3dFails: boolean }).__terrain3dFails = false);
    await page.getByTestId("retry-terrain3d").click();
    await expect(studio).toHaveAttribute("data-terrain3d-status", "ready", { timeout: 60_000 });
    await expectFrameReady(page);
    expect(await page.evaluate(() => (window as unknown as Window & { __terrain3dAttempts: number }).__terrain3dAttempts)).toBeGreaterThan(failedAttempts);
    await expect(studio).toHaveAttribute("data-webgl", "available");
});

for (const mobile of [false, true]) {
    test(`shows independent terrain and satellite controls on ${mobile ? "phones" : "desktop"}`, async ({ page }) => {
        await page.setViewportSize(mobile ? { width: 375, height: 812 } : { width: 1440, height: 1000 });
        const terrainRequests: string[] = [];
        page.on("request", request => {
            const url = new URL(request.url());
            if (url.hostname === "api.maptiler.com" || url.pathname.includes("/route-frame/terrain/")) terrainRequests.push(url.pathname);
        });
        await openStudio(page);
        if (mobile) await openMobileTool(page, "layers");
        await expect(page.getByTestId("map-style-satellite")).toBeVisible();
        await expect(page.getByTestId("satellite-opacity")).toHaveCount(0);
        for (const id of ["contour-toggle", "terrain-overlay-toggle"]) {
            const control = page.getByTestId(id);
            await control.scrollIntoViewIfNeeded();
            await expect(control).toHaveAttribute("aria-checked", "false");
            await expect(control).toHaveAccessibleName(/\S/);
            const box = (await control.boundingBox())!;
            if (mobile) {
                expect(box.width).toBeGreaterThanOrEqual(44);
                expect(box.height).toBeGreaterThanOrEqual(44);
            }
        }
        await expect(page.getByTestId("terrain-shading")).toBeHidden();
        await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-terrain-overlay-status", "off");
        expect(terrainRequests).toEqual([]);
    });
}

test("renders MapTiler terrain independently and keeps its poster static across zoom, viewport, and DPR changes", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await syntheticMapTilerTerrainFixture(page);
    const client = await context.newCDPSession(page);
    try {
        await openStudio(page);
        await page.getByTestId("track-file").setInputFiles({ name: "maptiler-ridge.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
        const studio = page.getByTestId("route-frame-studio");
        await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        const preview = page.getByTestId("poster-preview");
        const plain = (await preview.getAttribute("src"))!;
        const statistics = await page.getByTestId("track-summary").innerText();
        expect(fixture.metadataRequests).toHaveLength(0);
        expect(fixture.tileRequests).toHaveLength(0);
        await recordMetricRendering(page);
        await setSwitch(page, "terrain-overlay-toggle", true);
        await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
        await expect(studio).toHaveAttribute("data-contour-status", "off");
        await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "false");
        await expect(page.getByTestId("terrain-overlay-status")).toHaveAttribute("data-state", "ready");
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const terrain = (await preview.getAttribute("src"))!;
        expect(await changedMapPixels(page, plain, terrain)).toBeGreaterThan(1_000);
        expect(fixture.metadataRequests).toHaveLength(1);
        const tileCount = fixture.tileRequests.length;
        expect(tileCount).toBeGreaterThan(0);
        expect(fixture.tileRequests.every(path => Number(path.split("/")[5]) <= 14)).toBe(true);
        const drawnText = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText.join(""));
        expect(drawnText).toContain("MapTiler");
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });

        const viewport = page.getByTestId("poster-viewport");
        const box = (await viewport.boundingBox())!;
        const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await page.mouse.move(centre.x, centre.y);
        await page.mouse.wheel(0, -700);
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
        await page.mouse.down();
        await page.mouse.move(centre.x + 42, centre.y + 28, { steps: 6 });
        await page.mouse.up();
        const transform = await posterViewportTransform(page);
        await page.waitForTimeout(600);
        expect(await posterViewportTransform(page)).toEqual(transform);
        await expect(preview).toHaveAttribute("src", terrain);
        expect(fixture.tileRequests).toHaveLength(tileCount);
        await viewport.focus();
        await page.keyboard.press("Home");
        await page.keyboard.press("-");
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeLessThan(1);
        await page.keyboard.press("Home");
        await page.setViewportSize({ width: 1100, height: 850 });
        await client.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 850, deviceScaleFactor: 3, mobile: false });
        await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(3);
        await page.waitForTimeout(600);
        await expect(preview).toHaveAttribute("src", terrain);
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
        expect(fixture.metadataRequests).toHaveLength(1);
        expect(fixture.tileRequests).toHaveLength(tileCount);
        expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);

        await setPosterPixelDimension(page, "width", 1800, 1800, 2700);
        await expect.poll(() => posterPreviewPixels(page), { timeout: 60_000 }).toEqual({ width: 1800, height: 2700 });
        await expect(preview).not.toHaveAttribute("src", terrain);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        expect(fixture.tileRequests).toHaveLength(tileCount);
        await setSwitch(page, "contour-toggle", true);
        await expect(studio).toHaveAttribute("data-contour-status", "ready");
        await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
        expect(fixture.tileRequests).toHaveLength(tileCount);
        await setSwitch(page, "contour-toggle", false);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const exported = await pngDimensions(page, "export-poster");
        expect([exported.width, exported.height]).toEqual([1800, 2700]);
        expect(fixture.tileRequests).toHaveLength(tileCount);
        await page.screenshot({ path: test.info().outputPath("synthetic-maptiler-terrain-static-poster.png"), fullPage: true });
    } finally {
        await client.send("Emulation.clearDeviceMetricsOverride");
        await client.detach();
    }
});

test("renders layered terrain with independent density controls and reuses the same DEM when switching styles", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await syntheticMapTilerTerrainFixture(page);
    await openStudio(page);
    await page.getByTestId("track-file").setInputFiles({ name: "layered-ridge.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    const studio = page.getByTestId("route-frame-studio");
    const preview = page.getByTestId("poster-preview");
    await expect(page.getByTestId("track-summary")).toContainText("12");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const statistics = await page.getByTestId("track-summary").innerText();
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(page.getByTestId("terrain-style-hillshade")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("terrain-layer-density")).toBeHidden();
    const hillshade = (await preview.getAttribute("src"))!;
    const tileCount = fixture.tileRequests.length;
    expect(tileCount).toBeGreaterThan(0);
    expect(fixture.metadataRequests).toHaveLength(1);

    await page.getByTestId("terrain-style-layered").click();
    await expect(page.getByTestId("terrain-style-layered")).toHaveAttribute("aria-pressed", "true");
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const density = sliderThumb(page, "terrain-layer-density");
    await expect(density).toHaveAttribute("aria-valuenow", "3");
    await expect(density).toHaveAttribute("aria-valuemin", "1");
    await expect(density).toHaveAttribute("aria-valuemax", "5");
    await expect(sliderThumb(page, "terrain-shading")).toHaveAttribute("aria-valuenow", "3");
    const layered = (await preview.getAttribute("src"))!;
    expect(await changedMapPixels(page, hillshade, layered)).toBeGreaterThan(1_000);
    await expect(page.getByTestId("contour-toggle")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("contour-density")).toBeHidden();
    await expect(studio).toHaveAttribute("data-contour-status", "off");

    await density.focus();
    await density.press("Home");
    await expect(density).toHaveAttribute("aria-valuenow", "1");
    await expect(preview).not.toHaveAttribute("src", layered);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const sparse = (await preview.getAttribute("src"))!;
    await density.press("End");
    await expect(density).toHaveAttribute("aria-valuenow", "5");
    await expect(preview).not.toHaveAttribute("src", sparse);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const dense = (await preview.getAttribute("src"))!;
    // Compare the actual map region so a slider value or attribution change
    // cannot substitute for changing elevation bands in the terrain image.
    expect(await changedMapPixels(page, sparse, dense)).toBeGreaterThan(1_000);
    await density.press("ArrowLeft");
    await density.press("ArrowLeft");
    await expect(density).toHaveAttribute("aria-valuenow", "3");
    await expect(preview).toHaveAttribute("src", layered);
    await page.getByTestId("terrain-style-hillshade").click();
    await expect(page.getByTestId("terrain-style-hillshade")).toHaveAttribute("aria-pressed", "true");
    await expect(preview).toHaveAttribute("src", hillshade);
    await page.getByTestId("terrain-style-layered").click();
    await expect(preview).toHaveAttribute("src", layered);
    expect(fixture.metadataRequests).toHaveLength(1);
    expect(fixture.tileRequests).toHaveLength(tileCount);
    expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await page.screenshot({ path: test.info().outputPath("synthetic-layered-terrain-density.png"), fullPage: true });
});

for (const theme of ["midnight", "alpine"] as const) {
    test(`masks layered terrain behind poster text in ${theme} without changing central terrain or refetching DEM`, async ({ page }) => {
        test.setTimeout(150_000);
        await page.setViewportSize({ width: 1440, height: 1000 });
        const fixture = await syntheticMapTilerTerrainFixture(page);
        await openStudio(page);
        await page.getByTestId("track-file").setInputFiles({ name: "masked-layered-ridge.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
        await expect(page.getByTestId("track-summary")).toContainText("12");
        await page.getByTestId(`theme-${theme}`).click();
        await expect(page.getByTestId(`theme-${theme}`)).toHaveAttribute("aria-pressed", "true");
        await expectPosterPreviewRatio(page, "2:3");
        await setSwitch(page, "terrain-overlay-toggle", true);
        const studio = page.getByTestId("route-frame-studio");
        await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
        await page.getByTestId("terrain-style-layered").click();
        await expect(page.getByTestId("terrain-style-layered")).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        const statistics = await page.getByTestId("track-summary").innerText();
        const tileCount = fixture.tileRequests.length;
        expect(tileCount).toBeGreaterThan(0);
        expect(fixture.metadataRequests).toHaveLength(1);
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });

        const preview = page.getByTestId("poster-preview");
        const mask = sliderThumb(page, "mask-opacity");
        const images: Array<{ value: number; preview: string; exported: string }> = [];
        for (const value of [0, 50, 100]) {
            const previous = (await preview.getAttribute("src"))!;
            await mask.focus();
            await mask.press(value === 100 ? "End" : "Home");
            if (value === 50) for (let step = 0; step < 10; step++) await mask.press("ArrowRight");
            await expect(mask).toHaveAttribute("aria-valuenow", String(value));
            await expect(preview).not.toHaveAttribute("src", previous);
            await expect(page.getByTestId("export-poster")).toBeEnabled();
            await expect(studio).toHaveAttribute("data-ready", "true");
            const source = (await preview.getAttribute("src"))!;
            const exported = await pngDimensions(page, "export-poster");
            expect([exported.width, exported.height]).toEqual([1200, 1800]);
            await writeFile(test.info().outputPath(`synthetic-layered-${theme}-mask-${value}.png`), exported.data);
            images.push({ value, preview: source, exported: `data:image/png;base64,${exported.data.toString("base64")}` });
            expect(fixture.metadataRequests).toHaveLength(1);
            expect(fixture.tileRequests).toHaveLength(tileCount);
            expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);
        }

        const pixels = await page.evaluate(async ({ images, paper }) => {
            const read = async (source: string) => {
                const image = new Image();
                image.src = source;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.width; canvas.height = image.height;
                const context = canvas.getContext("2d")!;
                context.drawImage(image, 0, 0);
                return { width: canvas.width, height: canvas.height, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
            };
            const sources = await Promise.all(images.map(async image => ({ value: image.value, preview: await read(image.preview), exported: await read(image.exported) })));
            const first = sources[0].preview;
            // Narrow patches outside the typography measure the actual
            // top/bottom paper wash without glyph or chart pixels.
            const regions = {
                top: { left: 0.945, right: 0.975, top: 0.04, bottom: 0.08 },
                bottom: { left: 0.945, right: 0.975, top: 0.85, bottom: 0.90 },
                centre: { left: 0.1, right: 0.9, top: 0.3, bottom: 0.6 },
            };
            const sample = (data: Uint8ClampedArray, region: typeof regions.top) => {
                let count = 0, distance = 0, changed = 0;
                const colours = new Set<number>();
                for (let y = Math.floor(first.height * region.top); y < first.height * region.bottom; y++) {
                    for (let x = Math.floor(first.width * region.left); x < first.width * region.right; x++) {
                        const offset = (y * first.width + x) * 4;
                        distance += Math.abs(data[offset] - paper[0]) + Math.abs(data[offset + 1] - paper[1]) + Math.abs(data[offset + 2] - paper[2]);
                        if (data[offset] !== first.data[offset] || data[offset + 1] !== first.data[offset + 1] || data[offset + 2] !== first.data[offset + 2]) changed++;
                        colours.add((data[offset] << 16) | (data[offset + 1] << 8) | data[offset + 2]);
                        count++;
                    }
                }
                return { distance: distance / (count * 3), changed, colours: colours.size };
            };
            return sources.map(({ value, preview, exported }) => {
                if (preview.width !== exported.width || preview.height !== exported.height) throw new Error("Mask preview/export dimensions differ");
                let exportChangedPixels = 0;
                // Include both text areas as well as terrain, rather than only
                // comparing the map centre used by other terrain assertions.
                for (let offset = 0; offset < preview.data.length; offset += 4) {
                    if ([0, 1, 2, 3].some(channel => preview.data[offset + channel] !== exported.data[offset + channel])) exportChangedPixels++;
                }
                return { value, exportChangedPixels, top: sample(preview.data, regions.top), bottom: sample(preview.data, regions.bottom), centre: sample(preview.data, regions.centre) };
            });
        }, { images, paper: theme === "midnight" ? [17, 19, 22] : [242, 240, 234] });

        for (const result of pixels) {
            expect(result.exportChangedPixels, `${theme} mask ${result.value}: every preview/export pixel agrees`).toBe(0);
            expect(result.centre.changed, `${theme} mask ${result.value}: central terrain remains unchanged`).toBe(0);
            expect(result.centre.colours, "The unchanged centre contains visible terrain variation").toBeGreaterThan(32);
        }
        for (const region of ["top", "bottom"] as const) {
            const distances = pixels.map(result => result[region].distance);
            expect(distances[0], `${theme} ${region}: unmasked terrain is visible`).toBeGreaterThan(5);
            expect(distances[1]).toBeLessThan(distances[0] * 0.7);
            expect(distances[2]).toBeLessThan(distances[1] * 0.4);
            // A paper wash deliberately retains a little of the map. Its
            // remaining contrast must be below 12% of the unmasked terrain.
            expect(distances[2]).toBeLessThan(distances[0] * 0.12);
            expect(distances[2], `${theme} ${region}: full mask approaches paper colour`).toBeLessThan(10);
            expect(pixels[2][region].changed).toBeGreaterThan(1_000);
        }
        await page.screenshot({ path: test.info().outputPath(`synthetic-layered-terrain-mask-${theme}.png`), fullPage: true });
    });
}

test("keeps the layered terrain poster static during phone zoom and pan and exports the same pixels", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const fixture = await syntheticMapTilerTerrainFixture(page);
    await openStudio(page);
    await openMobileTool(page, "source");
    await page.getByTestId("track-file").setInputFiles({ name: "layered-phone-ridge.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("track-summary")).toContainText("12");
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const statistics = await page.getByTestId("track-summary").innerText();
    await openMobileTool(page, "layers");
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
    await page.getByTestId("terrain-style-layered").click();
    await expect(page.getByTestId("terrain-style-layered")).toHaveAttribute("aria-pressed", "true");
    const density = sliderThumb(page, "terrain-layer-density");
    await density.scrollIntoViewIfNeeded();
    await expect(density).toHaveAccessibleName(/\S/);
    const densityBox = (await density.boundingBox())!;
    expect(densityBox.width).toBeGreaterThanOrEqual(44);
    expect(densityBox.height).toBeGreaterThanOrEqual(44);
    await density.focus();
    await density.press("End");
    await expect(density).toHaveAttribute("aria-valuenow", "5");
    await closeMobileSettings(page);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const preview = page.getByTestId("poster-preview");
    const layered = (await preview.getAttribute("src"))!;
    const tileCount = fixture.tileRequests.length;
    expect(tileCount).toBeGreaterThan(0);
    expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });

    const viewport = page.getByTestId("poster-viewport");
    const box = (await viewport.boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(centre.x, centre.y);
    await page.mouse.wheel(0, -700);
    await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
    const beforeDrag = await posterViewportTransform(page);
    await page.mouse.down();
    await page.mouse.move(centre.x + 35, centre.y + 24, { steps: 6 });
    await page.mouse.up();
    const transform = await posterViewportTransform(page);
    expect(Math.hypot(transform.panX - beforeDrag.panX, transform.panY - beforeDrag.panY)).toBeGreaterThan(1);
    await page.waitForTimeout(600);
    expect(await posterViewportTransform(page)).toEqual(transform);
    await expect(preview).toHaveAttribute("src", layered);
    await viewport.focus();
    await page.keyboard.press("Home");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    await expect(preview).toHaveAttribute("src", layered);
    expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
    const exported = await pngDimensions(page, "export-poster");
    expect([exported.width, exported.height]).toEqual([1200, 1800]);
    expect(await changedMapPixels(page, layered, `data:image/png;base64,${exported.data.toString("base64")}`)).toBe(0);
    expect(fixture.metadataRequests).toHaveLength(1);
    expect(fixture.tileRequests).toHaveLength(tileCount);
    await openMobileTool(page, "source");
    expect(await page.getByTestId("track-summary").innerText()).toBe(statistics);
    await closeMobileSettings(page);
    await page.screenshot({ path: test.info().outputPath("synthetic-layered-terrain-phone.png"), fullPage: true });
});

test("blocks incomplete terrain overlay exports, retries failure, and allows independent opt-out", async ({ page }) => {
    await syntheticMapTilerTerrainFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __terrainOverlayFails: boolean; __terrainOverlayAttempts: number };
        state.__terrainOverlayFails = true;
        state.__terrainOverlayAttempts = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.startsWith("/tools/route-frame/terrain/")) {
                state.__terrainOverlayAttempts++;
                if (state.__terrainOverlayFails) return new Response("Synthetic terrain outage", { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await page.getByTestId("track-file").setInputFiles({ name: "terrain-failure.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const studio = page.getByTestId("route-frame-studio");
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "unavailable", { timeout: 60_000 });
    await expect(studio).toHaveAttribute("data-contour-status", "off");
    await expect(page.getByTestId("terrain-overlay-status")).toHaveAttribute("data-state", "unavailable");
    await expect(page.getByTestId("retry-terrain-overlay")).toBeVisible();
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    const attempts = await page.evaluate(() => (window as unknown as Window & { __terrainOverlayAttempts: number }).__terrainOverlayAttempts);
    expect(attempts).toBeGreaterThan(0);
    await page.getByTestId("retry-terrain-overlay").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __terrainOverlayAttempts: number }).__terrainOverlayAttempts)).toBeGreaterThan(attempts);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "unavailable");
    await setSwitch(page, "terrain-overlay-toggle", false);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "off");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "unavailable");
    await page.evaluate(() => { (window as unknown as Window & { __terrainOverlayFails: boolean }).__terrainOverlayFails = false; });
    await page.getByTestId("retry-terrain-overlay").click();
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
});

test("discards late terrain overlay loading after opt-out and can load it again", async ({ page }) => {
    await syntheticMapTilerTerrainFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseTerrainOverlay: () => void; __terrainOverlayWaiting: number; __terrainOverlayFinished: number };
        state.__terrainOverlayWaiting = state.__terrainOverlayFinished = 0;
        const gate = new Promise<void>(resolve => { state.__releaseTerrainOverlay = resolve; });
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (new URL(requestUrl, location.href).pathname.startsWith("/tools/route-frame/terrain/")) {
                state.__terrainOverlayWaiting++;
                await gate;
                try { return await originalFetch(input, init); }
                finally { state.__terrainOverlayFinished++; }
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await page.getByTestId("track-file").setInputFiles({ name: "late-terrain.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(gpx) });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const studio = page.getByTestId("route-frame-studio");
    const preview = page.getByTestId("poster-preview");
    const plain = (await preview.getAttribute("src"))!;
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __terrainOverlayWaiting: number }).__terrainOverlayWaiting)).toBeGreaterThan(0);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "loading");
    await expect(preview).toHaveAttribute("src", plain);
    await setSwitch(page, "terrain-overlay-toggle", false);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.evaluate(() => (window as unknown as Window & { __releaseTerrainOverlay: () => void }).__releaseTerrainOverlay());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __terrainOverlayFinished: number }).__terrainOverlayFinished)).toBeGreaterThan(0);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "off");
    await expect(preview).toHaveAttribute("src", plain);
    await setSwitch(page, "terrain-overlay-toggle", true);
    await expect(studio).toHaveAttribute("data-terrain-overlay-status", "ready", { timeout: 60_000 });
    await expect(preview).not.toHaveAttribute("src", plain);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
});

// Satellite rendering remains covered by its unit tests. These historical
// browser scenarios require a product entry that is currently unpublished.
test.describe.skip("unpublished satellite UI", () => {

test("keeps a satellite poster static across zoom, pan, viewport, and DPR changes until its resolution is edited", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await syntheticSatelliteFixture(page);
    const client = await context.newCDPSession(page);
    try {
        await openStudio(page);
        // A broad route leaves room below the provider's maximum zoom, so an
        // accidental resolution upgrade would need more satellite tiles.
        const points = Array.from({ length: 12 }, (_, index) =>
            `<trkpt lat="${29.56 + Math.sin(index / 2) * 0.01}" lon="${106.55 + index * 0.04}"><ele>${210 + index * 7}</ele><time>${new Date(Date.UTC(2026, 10, 28, 1, index)).toISOString()}</time></trkpt>`,
        ).join("");
        const broadGpx = `<gpx version="1.1" creator="Satellite quality regression" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>BROAD RIDGE</name><trkseg>${points}</trkseg></trk></gpx>`;
        await page.getByTestId("track-file").setInputFiles({ name: "broad-ridge.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(broadGpx) });
        const studio = page.getByTestId("route-frame-studio");
        await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        const summary = await page.getByTestId("track-summary").innerText();
        await page.getByTestId("map-style-satellite").click();
        await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        const preview = page.getByTestId("poster-preview");
        const originalSource = (await preview.getAttribute("src"))!;
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
        expect((await syntheticRasterPixels(page, originalSource)).magenta).toBeGreaterThan(1_000);
        const originalRequests = fixture.requests.length;
        expect(originalRequests).toBeGreaterThan(0);

        const viewport = page.getByTestId("poster-viewport");
        const box = (await viewport.boundingBox())!;
        const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await page.mouse.move(centre.x, centre.y);
        await page.mouse.wheel(0, -700);
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeGreaterThan(1.5);
        await page.mouse.down();
        await page.mouse.move(centre.x + 42, centre.y + 28, { steps: 6 });
        await page.mouse.up();
        const transform = await posterViewportTransform(page);
        expect(transform.panX).toBeGreaterThan(0);
        expect(transform.panY).toBeGreaterThan(0);
        // Observe after input has settled so an accidental delayed render is caught.
        await page.waitForTimeout(600);
        expect(await posterViewportTransform(page)).toEqual(transform);
        expect(fixture.requests).toHaveLength(originalRequests);
        await expect(preview).toBeVisible();
        await expect(preview).toHaveAttribute("src", originalSource);
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });

        await viewport.focus();
        await page.keyboard.press("Home");
        await page.keyboard.press("-");
        await expect.poll(async () => (await posterViewportTransform(page)).zoom).toBeLessThan(1);
        await page.keyboard.press("Home");
        await page.setViewportSize({ width: 1100, height: 850 });
        await client.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 850, deviceScaleFactor: 3, mobile: false });
        await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(3);
        await page.waitForTimeout(600);
        await expect.poll(() => posterViewportTransform(page)).toEqual({ zoom: 1, panX: 0, panY: 0 });
        await expect(preview).toHaveAttribute("src", originalSource);
        expect(await posterPreviewPixels(page)).toEqual({ width: 1200, height: 1800 });
        expect(fixture.requests).toHaveLength(originalRequests);
        await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        expect(await page.getByTestId("track-summary").innerText()).toBe(summary);
        await expectPosterResolution(page, 1200, 1800);

        await setPosterPixelDimension(page, "width", 1800, 1800, 2700);
        await expect(preview).not.toHaveAttribute("src", originalSource);
        await expect.poll(() => posterPreviewPixels(page), { timeout: 60_000 }).toEqual({ width: 1800, height: 2700 });
        await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        expect((await syntheticRasterPixels(page, (await preview.getAttribute("src"))!)).magenta).toBeGreaterThan(1_000);
        const requestsAfterResolutionEdit = fixture.requests.length;
        const opacity = sliderThumb(page, "satellite-opacity");
        for (const key of ["Home", "End"]) {
            const source = (await preview.getAttribute("src"))!;
            await opacity.focus();
            await page.keyboard.press(key);
            await expect(preview).not.toHaveAttribute("src", source);
            await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
            expect(fixture.requests).toHaveLength(requestsAfterResolutionEdit);
        }
        await page.screenshot({ path: test.info().outputPath("satellite-static-poster-resolution.png"), fullPage: true });
    } finally {
        await client.send("Emulation.clearDeviceMetricsOverride");
        await client.detach();
    }
});

test("composites satellite raster pixels, adjusts opacity without refetching, and exports on phones", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 375, height: 812 });
    const fixture = await syntheticSatelliteFixture(page);
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const preview = page.getByTestId("poster-preview");
    const vectorPoster = (await preview.getAttribute("src"))!;
    await openMobileTool(page, "layers");
    await expect(page.getByTestId("map-style-vector")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("satellite-opacity")).toBeHidden();
    const clarity = sliderThumb(page, "map-contrast");
    await expect(clarity).toHaveAttribute("aria-valuenow", "50");
    await expect(clarity).toHaveAccessibleName("地图清晰度");
    await clarity.scrollIntoViewIfNeeded();
    const clarityBox = await clarity.boundingBox();
    expect(clarityBox!.width).toBeGreaterThanOrEqual(44);
    expect(clarityBox!.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: "outputs/map-contrast-20261203/mobile-before-50.png" });
    await setMapClarity(page, 0);
    const faintVectorPoster = (await preview.getAttribute("src"))!;
    await setMapClarity(page, 100);
    expect(await changedMapPixels(page, faintVectorPoster, (await preview.getAttribute("src"))!)).toBeGreaterThan(1_000);
    await page.screenshot({ path: "outputs/map-contrast-20261203/mobile-after-100.png" });
    await setMapClarity(page, 50);
    await setSwitch(page, "map-toggle", false);
    await expect(clarity).toBeHidden();
    await setSwitch(page, "map-toggle", true);
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(clarity).toHaveAttribute("aria-valuenow", "50");
    expect(fixture.requests).toHaveLength(0);

    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(studio).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
    await expect(page.getByTestId("map-style-satellite")).toHaveAttribute("aria-pressed", "true");
    await expect(clarity).toBeHidden();
    const opacity = sliderThumb(page, "satellite-opacity");
    await expect(opacity).toHaveAttribute("aria-valuenow", "85");
    const satellitePoster = (await preview.getAttribute("src"))!;
    expect(await changedMapPixels(page, vectorPoster, satellitePoster)).toBeGreaterThan(20_000);
    const colours = await syntheticRasterPixels(page, satellitePoster);
    expect(colours.magenta).toBeGreaterThan(1_000);
    expect(colours.cyan).toBeGreaterThan(1_000);
    const previewRequests = fixture.requests.length;
    expect(previewRequests).toBeGreaterThan(0);
    expect(fixture.requests.every(url => new URL(url).origin === new URL(baseURL).origin)).toBe(true);

    await opacity.focus();
    await page.keyboard.press("End");
    await expect(opacity).toHaveAttribute("aria-valuenow", "100");
    await expect(preview).not.toHaveAttribute("src", satellitePoster);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const opaquePoster = (await preview.getAttribute("src"))!;
    await page.keyboard.press("Home");
    await expect(opacity).toHaveAttribute("aria-valuenow", "0");
    await expect(preview).not.toHaveAttribute("src", opaquePoster);
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const transparentPoster = (await preview.getAttribute("src"))!;
    expect(await changedMapPixels(page, opaquePoster, transparentPoster)).toBeGreaterThan(20_000);
    expect(await syntheticRasterPixels(page, transparentPoster)).toEqual({ magenta: 0, cyan: 0 });
    expect(fixture.requests).toHaveLength(previewRequests);

    await page.keyboard.press("End");
    await expect(preview).not.toHaveAttribute("src", transparentPoster);
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    const exported = await pngDimensions(page, "export-poster");
    expect(exported.name).toMatch(/-2x3-300dpi\.png$/i);
    expect(exported.width).toBe(1200);
    expect(exported.height).toBe(1800);
    const exportedColours = await syntheticRasterPixels(page, `data:image/png;base64,${exported.data.toString("base64")}`);
    expect(exportedColours.magenta).toBeGreaterThan(1_000);
    expect(exportedColours.cyan).toBeGreaterThan(1_000);
    // A print-sized export may select a different tile zoom from the preview.
    const requestsAfterExport = fixture.requests.length;

    await openMobileTool(page, "layers");
    for (const testId of ["map-style-vector", "map-style-satellite", "satellite-opacity"]) {
        const control = testId === "satellite-opacity" ? sliderThumb(page, testId) : page.getByTestId(testId);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toHaveAccessibleName(/\S/);
        const box = await control.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await closeMobileSettings(page);
    await page.screenshot({ path: test.info().outputPath("synthetic-satellite-mobile.png"), fullPage: true });
    await openMobileTool(page, "layers");
    await page.getByTestId("map-style-vector").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    // Export waits for every page font. A late footer font can change the PNG
    // bytes while the restored map and route remain exactly the same pixels.
    expect(await changedMapPixels(page, vectorPoster, (await preview.getAttribute("src"))!)).toBe(0);
    await expect(opacity).toBeHidden();
    await expect(clarity).toHaveAttribute("aria-valuenow", "50");
    await page.getByTestId("photo-file").setInputFiles({ name: "clarity-photo.png", mimeType: "image/png", buffer: fixture.png });
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expect(clarity).toBeDisabled();
    await expect(opacity).toBeHidden();
    await expect(page.getByTestId("mobile-download")).toBeEnabled();
    await page.getByTestId("remove-photo").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(clarity).toBeEnabled();
    await expect(clarity).toHaveAttribute("aria-valuenow", "50");
    await closeMobileSettings(page);
    expect(fixture.requests).toHaveLength(requestsAfterExport);
});

test("drapes satellite imagery over real DEM terrain while keeping both glass text areas", async ({ page }) => {
    test.setTimeout(150_000);
    const fixture = await syntheticSatelliteFixture(page);
    const terrainRequests: string[] = [];
    page.on("request", request => {
        if (new URL(request.url()).pathname.includes("/route-frame/terrain/")) terrainRequests.push(request.url());
    });
    await openStudio(page);
    await showFrame(page);
    await setSwitch(page, "terrain3d-toggle", true);
    const studio = page.getByTestId("route-frame-studio");
    const frame = page.getByTestId("frame-preview");
    const canvas = page.getByTestId("frame-webgl-canvas");
    await expect(studio).toHaveAttribute("data-terrain3d-status", "ready", { timeout: 60_000 });
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    await expectFrameReady(page);
    const vectorTerrain = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    const height = Number(await frame.getAttribute("data-terrain3d-max-height"));
    expect(height).toBeGreaterThan(0);
    expect(Number(await frame.getAttribute("data-terrain3d-vertices"))).toBeGreaterThan(4);
    const demRequestCount = terrainRequests.length;
    expect(demRequestCount).toBeGreaterThan(0);

    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(vectorTerrain);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-z", "24.08");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    expect(Number(await frame.getAttribute("data-terrain3d-max-height"))).toBeCloseTo(height, 2);
    expect(fixture.requests.length).toBeGreaterThan(0);
    const satelliteTerrain = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    const terrainColours = await syntheticRasterPixels(page, satelliteTerrain);
    expect(terrainColours.magenta).toBeGreaterThan(100);
    expect(terrainColours.cyan).toBeGreaterThan(100);
    await page.getByTestId("frame-title").fill("卫星地形 · 玻璃标题");
    await page.getByTestId("frame-subtitle").fill("GLASS LETTERING · ABOVE THE LANDSCAPE");
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(satelliteTerrain);
    const titledTerrain = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"));
    const opacity = sliderThumb(page, "satellite-opacity");
    await opacity.focus();
    await page.keyboard.press("Home");
    await expect(opacity).toHaveAttribute("aria-valuenow", "0");
    await expectFrameReady(page);
    await expect.poll(() => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL("image/png"))).not.toBe(titledTerrain);
    await page.keyboard.press("End");
    await page.getByTestId("theme-alpine").click();
    await expectFrameReady(page);
    await expect(frame).toHaveAttribute("data-typography-layer", "glass");
    await expect(frame).toHaveAttribute("data-typography-ready", "true");
    expect(terrainRequests).toHaveLength(demRequestCount);
    await page.screenshot({ path: test.info().outputPath("synthetic-satellite-real-dem-glass.png"), fullPage: true });
});

for (const esriUnavailable of [false, true]) {
    test(esriUnavailable
        ? "falls back from Esri to EOX for an overseas route and exports the actual source credit"
        : "renders and exports an overseas satellite route with the keyless EOX source", async ({ page }) => {
        test.setTimeout(120_000);
        const eoxCredit = "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), CC BY 4.0";
        const providers: SyntheticImageryProvider[] = esriUnavailable ? [
            { id: "tianditu", attribution: "© 天地图", maxZoom: 18 },
            { id: "esri", attribution: "Tiles © Esri", maxZoom: 18 },
            { id: "eox", attribution: eoxCredit, maxZoom: 14 },
        ] : [{ id: "eox", attribution: eoxCredit, maxZoom: 14 }];
        const fixture = await syntheticSatelliteFixture(page, providers);
        await page.addInitScript(({ failEsri }) => {
            const state = window as unknown as Window & { __imageryProviderAttempts: string[] };
            state.__imageryProviderAttempts = [];
            const originalFetch = window.fetch.bind(window);
            window.fetch = async (input, init) => {
                const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                const url = new URL(requestUrl, location.href);
                if (/^\/tools\/route-frame\/imagery\/\d+\/\d+\/\d+$/.test(url.pathname)) {
                    const provider = url.searchParams.get("provider") ?? "tianditu";
                    state.__imageryProviderAttempts.push(provider);
                    if (failEsri && provider === "esri") return new Response("Synthetic Esri outage", { status: 503 });
                }
                return originalFetch(input, init);
            };
        }, { failEsri: esriUnavailable });
        await page.route(url => url.pathname === `${toolApiPath}/location`, async route => {
            await route.fulfill({ json: { country: "法国", province: "奥弗涅-罗讷-阿尔卑斯", city: "霞慕尼" } });
        });
        await openStudio(page);
        const points = Array.from({ length: 12 }, (_, index) =>
            `<trkpt lat="${45.92 + Math.sin(index / 2) * 0.002}" lon="${6.86 + index * 0.0007}"><ele>${1040 + index * 12}</ele><time>${new Date(Date.UTC(2026, 10, 28, 1, index)).toISOString()}</time></trkpt>`,
        ).join("");
        const overseasGpx = `<gpx version="1.1" creator="Overseas imagery regression" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>ALPINE ROUTE</name><trkseg>${points}</trkseg></trk></gpx>`;
        await page.getByTestId("track-file").setInputFiles({ name: "alpine-route.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(overseasGpx) });
        await expect(page.getByTestId("frame-title")).toHaveValue("ALPINE ROUTE");
        await expect(page.getByTestId("route-frame-studio")).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        await recordMetricRendering(page);
        await page.getByTestId("map-style-satellite").click();
        const studio = page.getByTestId("route-frame-studio");
        const preview = page.getByTestId("poster-preview");
        await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
        await expect(studio).toHaveAttribute("data-map-provider", "eox");
        await expect(page.getByTestId("satellite-source")).toContainText("EOX");
        await expect(page.getByTestId("satellite-source")).toContainText("细节有限");
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        expect(fixture.requests.length).toBeGreaterThan(0);
        expect(fixture.requests.every(request => new URL(request).searchParams.get("provider") === "eox")).toBe(true);
        expect(fixture.requests.every(request => Number(new URL(request).pathname.split("/")[4]) <= 14)).toBe(true);
        const attempts = await page.evaluate(() => (window as unknown as Window & { __imageryProviderAttempts: string[] }).__imageryProviderAttempts);
        expect(attempts).not.toContain("tianditu");
        expect(attempts.includes("esri")).toBe(esriUnavailable);
        const sourceCredit = await page.evaluate(() => (window as unknown as Window & { __metricText: string[] }).__metricText.join(""));
        expect(sourceCredit).toContain(eoxCredit);
        expect(sourceCredit).not.toContain("天地图");
        expect(sourceCredit).not.toContain("Tiles © Esri");
        const initialPreview = (await preview.getAttribute("src"))!;
        const colours = await syntheticRasterPixels(page, initialPreview);
        expect(colours.magenta).toBeGreaterThan(1_000);
        expect(colours.cyan).toBeGreaterThan(1_000);

        const requestsBeforeEdit = fixture.requests.length;
        await page.getByTestId("frame-title").fill("ALPINE MEMORIES");
        await expect(preview).not.toHaveAttribute("src", initialPreview);
        await expect(page.getByTestId("export-poster")).toBeEnabled();
        expect(fixture.requests).toHaveLength(requestsBeforeEdit);

        const exported = await pngDimensions(page, "export-poster");
        expect(exported.width).toBe(1200);
        expect(exported.height).toBe(1800);
        const exportCredit = await page.evaluate(({ width, height }) =>
            (window as unknown as Window & { __metricCanvasText: RecordedCanvasText[] }).__metricCanvasText
                .filter(call => call.canvasWidth === width && call.canvasHeight === height)
                .map(call => call.text).join(""), { width: exported.width, height: exported.height });
        expect(exportCredit).toContain(eoxCredit);
        expect(exportCredit).not.toContain("天地图");
        expect(exportCredit).not.toContain("Tiles © Esri");
        const exportColours = await syntheticRasterPixels(page, `data:image/png;base64,${exported.data.toString("base64")}`);
        expect(exportColours.magenta).toBeGreaterThan(1_000);
        expect(exportColours.cyan).toBeGreaterThan(1_000);
    });
}

test("blocks incomplete satellite exports even at zero opacity, recovers through vector mode, and retries", async ({ page }) => {
    await syntheticSatelliteFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __satelliteFails: boolean; __satelliteAttempts: number };
        state.__satelliteFails = true; state.__satelliteAttempts = 0;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (/^\/tools\/route-frame\/imagery\/\d+\/\d+\/\d+$/.test(new URL(requestUrl, location.href).pathname)) {
                state.__satelliteAttempts++;
                if (state.__satelliteFails) return new Response("Synthetic imagery unavailable", { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByTestId("preview-loading")).toBeHidden();
    await expect(page.getByTestId("preview-canvas")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    await expect(page.getByTestId("retry-map")).toBeVisible();
    await sliderThumb(page, "satellite-opacity").focus();
    await page.keyboard.press("Home");
    await expect(sliderThumb(page, "satellite-opacity")).toHaveAttribute("aria-valuenow", "0");
    await expect(studio).toHaveAttribute("data-map-status", "unavailable");
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    await selectToggle(page, "mode-frame");
    await expect(studio).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(page.getByTestId("preview-loading")).toBeHidden();
    await expect(page.getByTestId("preview-canvas")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("frame-webgl-canvas")).toBeVisible();

    await page.getByTestId("map-style-vector").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expectFrameReady(page);
    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "unavailable");
    await setSwitch(page, "map-toggle", false);
    await expect(studio).toHaveAttribute("data-map-status", "off");
    await expectFrameReady(page);
    await setSwitch(page, "map-toggle", true);
    await expect(studio).toHaveAttribute("data-map-status", "unavailable");
    const failedAttempts = await page.evaluate(() => (window as unknown as Window & { __satelliteAttempts: number }).__satelliteAttempts);
    expect(failedAttempts).toBeGreaterThan(0);
    await page.evaluate(() => (window as unknown as Window & { __satelliteFails: boolean }).__satelliteFails = false);
    await page.getByTestId("retry-map").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expectFrameReady(page);
    expect(await page.evaluate(() => (window as unknown as Window & { __satelliteAttempts: number }).__satelliteAttempts)).toBeGreaterThan(failedAttempts);
    await selectToggle(page, "mode-poster");
    await expect(page.getByTestId("export-poster")).toBeEnabled({ timeout: 60_000 });
    await expect(studio).toHaveAttribute("data-map-status", "ready");
});

test("shows a mobile loading spinner, respects reduced motion, and stops after satellite failure", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await syntheticSatelliteFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseMobileSatellite: () => void; __mobileSatelliteWaiting: number };
        state.__mobileSatelliteWaiting = 0;
        const pending = new Promise<void>(resolve => { state.__releaseMobileSatellite = resolve; });
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (/^\/tools\/route-frame\/imagery\/\d+\/\d+\/\d+$/.test(new URL(requestUrl, location.href).pathname)) {
                state.__mobileSatelliteWaiting++;
                await pending;
                return new Response("Synthetic imagery unavailable", { status: 503 });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    await openMobileTool(page, "layers");
    await page.getByTestId("map-style-satellite").click();
    await closeMobileSettings(page);
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __mobileSatelliteWaiting: number }).__mobileSatelliteWaiting)).toBeGreaterThan(0);

    const studio = page.getByTestId("route-frame-studio");
    const canvas = page.getByTestId("preview-canvas");
    const loading = page.getByTestId("preview-loading");
    const spinner = loading.locator("svg.loading-spinner");
    await expect(studio).toHaveAttribute("data-map-status", "loading");
    await expect(loading).toHaveCount(1);
    await expect(loading).toBeVisible();
    await expect(spinner).toBeVisible();
    await expect(canvas).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("mobile-download")).toBeDisabled();
    await expect(spinner).toHaveCSS("animation-name", "none");

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(() => spinner.evaluate(element => element.getAnimations().some(animation => animation.playState === "running"))).toBe(true);
    const initialRotation = await spinner.evaluate(element => getComputedStyle(element).transform);
    await expect.poll(() => spinner.evaluate(element => getComputedStyle(element).transform)).not.toBe(initialRotation);
    await page.screenshot({ path: "test-results/loading-mobile.png" });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(spinner).toHaveCSS("animation-name", "none");
    await expect(spinner).toBeVisible();

    await page.evaluate(() => (window as unknown as Window & { __releaseMobileSatellite: () => void }).__releaseMobileSatellite());
    await expect(studio).toHaveAttribute("data-map-status", "unavailable", { timeout: 60_000 });
    await expect(loading).toBeHidden();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("retry-map")).toBeVisible();
    await expect(page.getByTestId("mobile-download")).toBeDisabled();
});

test("discards late satellite loading after vector selection and preserves photo priority and the imagery cache", async ({ page }) => {
    const fixture = await syntheticSatelliteFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __releaseSatellite: () => void; __satelliteWaiting: number; __satelliteFinished: number };
        state.__satelliteWaiting = 0; state.__satelliteFinished = 0;
        const pending = new Promise<void>(resolve => { state.__releaseSatellite = resolve; });
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            if (/^\/tools\/route-frame\/imagery\/\d+\/\d+\/\d+$/.test(new URL(requestUrl, location.href).pathname)) {
                state.__satelliteWaiting++;
                await pending;
                try { return await originalFetch(input, init); }
                finally { state.__satelliteFinished++; }
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const preview = page.getByTestId("poster-preview");
    const loading = page.getByTestId("preview-loading");
    const canvas = page.getByTestId("preview-canvas");
    const vectorPoster = (await preview.getAttribute("src"))!;
    await page.getByTestId("map-style-satellite").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __satelliteWaiting: number }).__satelliteWaiting)).toBeGreaterThan(0);
    await expect(studio).toHaveAttribute("data-map-status", "loading");
    await expect(loading).toHaveCount(1);
    await expect(loading).toBeVisible();
    await expect(canvas.locator("svg.loading-spinner")).toHaveCount(1);
    await expect(canvas).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("export-poster")).toBeDisabled();
    await page.screenshot({ path: "test-results/loading-desktop.png" });
    await page.getByTestId("map-style-vector").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(loading).toBeHidden();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
    await expect(preview).toHaveAttribute("src", vectorPoster);
    await page.evaluate(() => (window as unknown as Window & { __releaseSatellite: () => void }).__releaseSatellite());
    await expect.poll(() => page.evaluate(() => (window as unknown as Window & { __satelliteFinished: number }).__satelliteFinished)).toBeGreaterThan(0);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByTestId("map-style-vector")).toHaveAttribute("aria-pressed", "true");
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await expect(loading).toBeHidden();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
    await expect(preview).toHaveAttribute("src", vectorPoster);

    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const requestsBeforePhoto = fixture.requests.length;
    expect(requestsBeforePhoto).toBeGreaterThan(0);
    await page.getByTestId("photo-file").setInputFiles({ name: "synthetic-photo.png", mimeType: "image/png", buffer: fixture.png });
    await expect(page.getByTestId("remove-photo")).toBeVisible();
    await expect(studio).toHaveAttribute("data-map-status", "off");
    await expect(page.getByTestId("map-toggle")).toBeDisabled();
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await page.getByTestId("theme-alpine").click();
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(studio).toHaveAttribute("data-map-status", "off");
    expect(fixture.requests).toHaveLength(requestsBeforePhoto);
    await page.getByTestId("remove-photo").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("map-style-satellite")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    expect(fixture.requests).toHaveLength(requestsBeforePhoto);
});

test("falls back from missing satellite coverage to usable imagery and remembers the available zoom for design edits", async ({ page }) => {
    test.setTimeout(150_000);
    const fixture = await syntheticSatelliteFixture(page);
    await page.addInitScript(() => {
        const state = window as unknown as Window & { __satelliteCoverage: { highestZoom: number; attempts: number[] } };
        state.__satelliteCoverage = { highestZoom: -1, attempts: [] };
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
            const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
            const match = new URL(requestUrl, location.href).pathname.match(/^\/tools\/route-frame\/imagery\/(\d+)\/\d+\/\d+$/);
            if (match) {
                const zoom = Number(match[1]);
                const coverage = state.__satelliteCoverage;
                if (coverage.highestZoom < 0) coverage.highestZoom = zoom;
                coverage.attempts.push(zoom);
                // A coverage miss is distinct from a transient service failure.
                // Lower zooms are fulfilled with recognizable synthetic PNGs.
                if (zoom >= coverage.highestZoom) return new Response(JSON.stringify({ code: "imagery_outside_coverage" }), {
                    status: 422, headers: { "content-type": "application/json" },
                });
            }
            return originalFetch(input, init);
        };
    });
    await openStudio(page);
    const studio = page.getByTestId("route-frame-studio");
    const preview = page.getByTestId("poster-preview");
    await page.getByTestId("map-style-satellite").click();
    await expect(studio).toHaveAttribute("data-map-status", "ready", { timeout: 60_000 });
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const coverage = await page.evaluate(() => (window as unknown as Window & { __satelliteCoverage: { highestZoom: number; attempts: number[] } }).__satelliteCoverage);
    expect(coverage.highestZoom).toBeGreaterThan(0);
    const missingAttempts = coverage.attempts.filter(zoom => zoom >= coverage.highestZoom).length;
    expect(missingAttempts).toBeGreaterThan(0);
    expect(coverage.attempts.some(zoom => zoom < coverage.highestZoom)).toBe(true);
    expect(fixture.requests.length).toBeGreaterThan(0);
    expect(fixture.requests.every(url => Number(new URL(url).pathname.split("/")[4]) < coverage.highestZoom)).toBe(true);
    const initialPoster = (await preview.getAttribute("src"))!;
    const initialColours = await syntheticRasterPixels(page, initialPoster);
    expect(initialColours.magenta).toBeGreaterThan(1_000);
    expect(initialColours.cyan).toBeGreaterThan(1_000);

    await page.getByTestId("theme-alpine").click();
    await expect(preview).not.toHaveAttribute("src", initialPoster);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const themedPoster = (await preview.getAttribute("src"))!;
    const opacity = sliderThumb(page, "satellite-opacity");
    await opacity.focus();
    await page.keyboard.press("Home");
    await expect(opacity).toHaveAttribute("aria-valuenow", "0");
    await expect(preview).not.toHaveAttribute("src", themedPoster);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    const transparentPoster = (await preview.getAttribute("src"))!;
    await page.keyboard.press("End");
    await expect(opacity).toHaveAttribute("aria-valuenow", "100");
    await expect(preview).not.toHaveAttribute("src", transparentPoster);
    await expect(page.getByTestId("export-poster")).toBeEnabled();
    const attemptsAfterEdits = await page.evaluate(() => (window as unknown as Window & { __satelliteCoverage: { highestZoom: number; attempts: number[] } }).__satelliteCoverage.attempts);
    expect(attemptsAfterEdits.filter(zoom => zoom >= coverage.highestZoom)).toHaveLength(missingAttempts);

    const exported = await pngDimensions(page, "export-poster");
    expect(exported.name).toMatch(/-2x3-300dpi\.png$/i);
    expect(exported.width).toBe(1200);
    expect(exported.height).toBe(1800);
    const exportedColours = await syntheticRasterPixels(page, `data:image/png;base64,${exported.data.toString("base64")}`);
    expect(exportedColours.magenta).toBeGreaterThan(1_000);
    expect(exportedColours.cyan).toBeGreaterThan(1_000);
    await expect(studio).toHaveAttribute("data-map-status", "ready");
    await page.screenshot({ path: test.info().outputPath("synthetic-satellite-coverage-fallback.png"), fullPage: true });
});

});
