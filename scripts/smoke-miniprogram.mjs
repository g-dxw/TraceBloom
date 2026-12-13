import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

// Exercise the actual packaged entry points, including their CommonJS imports.
// A core-only test cannot catch accidental duplicate runtime state in app.js.
const root = fileURLToPath(new URL('../miniprogram/dist/', import.meta.url));
const trackXml = '<gpx><trk><name>小程序打包验证</name><trkseg><trkpt lat="29" lon="107"><ele>100</ele></trkpt><trkpt lat="29.01" lon="107.01"><ele>120</ele></trkpt></trkseg></trk></gpx>';
let app, pageDefinition;
const files = new Map([['wxfile://local.gpx', new TextEncoder().encode(trackXml).buffer]]);
const nextTicks = [];
let requestCount = 0;
let windowInfo = {
    windowWidth: 375, windowHeight: 667, screenHeight: 667, statusBarHeight: 20,
    safeArea: { top: 20, left: 0, right: 375, bottom: 667, width: 375, height: 647 },
};
let menuButton = { top: 26, bottom: 58, left: 278, right: 365, width: 87, height: 32 };
const wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getWindowInfo: () => structuredClone(windowInfo),
    getMenuButtonBoundingClientRect: () => ({ ...menuButton }),
    nextTick: callback => nextTicks.push(callback),
    hideKeyboard() {},
    showToast() {},
    getFileSystemManager: () => ({
        readFile({ filePath, success, fail }) {
            const data = files.get(filePath);
            if (data) success({ data }); else fail({ errMsg: 'not found' });
        },
    }),
    request() {
        requestCount++;
        throw new Error('The package smoke must not make a network request.');
    },
};
const context = createContext({
    wx, App: definition => { app = definition; }, Page: definition => { pageDefinition = definition; },
    // Keep native file buffers in the host realm like WeChat's file bridge.
    setTimeout, clearTimeout,
});
const modules = new Map();
function load(filename) {
    const absolute = path.resolve(root, filename.endsWith('.js') ? filename : `${filename}.js`);
    assert(absolute.startsWith(root), 'CommonJS import must stay inside the generated package.');
    if (modules.has(absolute)) return modules.get(absolute).exports;
    const module = { exports: {} };
    modules.set(absolute, module);
    const require = request => {
        assert(request.startsWith('.'), `Unexpected external dependency in WeChat package: ${request}`);
        return load(path.relative(root, path.resolve(path.dirname(absolute), request)));
    };
    const wrapper = runInContext(`(function(require,module,exports){${readFileSync(absolute, 'utf8')}\n})`, context);
    wrapper(require, module, module.exports);
    return module.exports;
}

load('app.js');
assert.equal(typeof app?.onLaunch, 'function');
app.onLaunch();
load('pages/index/index.js');
assert.equal(typeof pageDefinition?.onLoad, 'function');
const page = { ...pageDefinition, data: structuredClone(pageDefinition.data), setData(values, callback) { Object.assign(this.data, values); callback?.(); } };
assert.equal(page.data.sheetOpen, false, 'The editor must start with its drawers closed.');
page.onLoad();
page.onShow();
assert.equal(page.data.isSample, true);
assert.equal(page.data.sheetOpen, false, 'Loading the sample must leave the canvas unobstructed.');
assert.equal(page._session.design.posterRatio, '2:3');
assert.equal(page.data.outputWidth, 1200, 'Default export width must remain 1200 px.');
assert.equal(page.data.outputHeight, 1800, 'Default export height must remain 1800 px.');
assert.equal(page.data.outputLongEdge, 1800, 'Default export long edge must remain 1800 px.');

// Keep the real Page methods, including renderPoster and its operation lifecycle.
// A queued native nextTick lets cancellation happen before Canvas or map work starts.
const renderPromises = [];
const packagedRenderPoster = page.renderPoster;
page.renderPoster = function (...args) {
    const result = packagedRenderPoster.apply(this, args);
    renderPromises.push(result);
    return result;
};
page._session.canvas = {};
const choice = id => ({ currentTarget: { dataset: { id } } });
function assertNoRender(action, message) {
    const previousRenders = renderPromises.length, previousRequests = requestCount;
    action();
    assert.equal(renderPromises.length, previousRenders, `${message}: must not regenerate the poster.`);
    assert.equal(requestCount, previousRequests, `${message}: must not request map resources.`);
}
async function settleCancelledRender(promise) {
    assert(nextTicks.length > 0, 'A real poster render must reach its native nextTick boundary.');
    while (nextTicks.length) nextTicks.shift()();
    assert.equal(await promise, false, 'The cancelled packaged render must stop before drawing.');
    assert.equal(requestCount, 0, 'Cancelling before drawing must leave map resources untouched.');
}

assert.deepEqual(Array.from(page.data.tools, tool => tool.id), ['source', 'style', 'layers', 'settings']);
for (const tool of page.data.tools) {
    assertNoRender(() => {
        page.onOpenTool(choice(tool.id));
        assert.equal(page.data.sheetOpen, true);
        assert.equal(page.data.activeTool, tool.id);
        const titleKeys = { source: 'route-frame-source', style: 'route-frame-style', layers: 'route-frame-layers', settings: 'route-frame-mobile-settings-title' };
        assert.equal(page.data.sheetTitle, page.data.copy[titleKeys[tool.id]], 'Drawer headings must use the same H5 translation copy.');
        page.onCloseTool();
        assert.equal(page.data.sheetOpen, false);
    }, `Opening and closing the ${tool.id} drawer`);
}

page.onOpenTool(choice('style'));
page.onThemeChange(choice('alpine'));
assert.equal(renderPromises.length, 1, 'Changing a theme must start a poster render.');
assert.equal(page.data.busyKind, 'render');
assert.equal(page.data.blocking, false, 'Poster rendering must not block the editor.');
const cancelledSignal = page._session.controller.signal;
page.onCancel();
assert.equal(cancelledSignal.aborted, true, 'Cancel must abort the actual rendering operation.');
assert.equal(page.data.busy, false);
assert.equal(page.data.dirty, true, 'A cancelled design must remain available for an explicit retry.');
assert.equal(page.data.canSave, false);
assertNoRender(() => page.onCloseTool(), 'Closing the drawer after cancelling a render');
await settleCancelledRender(renderPromises[0]);
for (const tool of page.data.tools) {
    assertNoRender(() => {
        page.onOpenTool(choice(tool.id));
        page.onCloseTool();
    }, `Opening and closing ${tool.id} while the cancelled design is dirty`);
}

page.onOpenTool(choice('source'));
assertNoRender(() => {
    page.onTitleInput({ detail: { value: '我的旅途' } });
    page.onSubtitleInput({ detail: { value: '手动保留的副标题' } });
}, 'Typing poster text before the debounce completes');
assert.equal(page._session.design.title, '我的旅途');
assert.equal(page._session.design.subtitle, '手动保留的副标题');
await new Promise(resolve => setTimeout(resolve, 220));
assert.equal(renderPromises.length, 2, 'Typing must automatically submit a preview update.');
assert.equal(page.data.sheetOpen, true, 'Automatic preview must keep the editor open.');
assert.equal(page.data.blocking, false, 'A preview update must leave the editor interactive.');
page.onCloseTool();
assert.equal(renderPromises.length, 2, 'Closing after an automatic text preview must not render twice.');
assert.equal(page.data.sheetOpen, false);
assertNoRender(() => page.onCloseTool(), 'Closing again while the text preview is rendering');
page.onCancel();
await settleCancelledRender(renderPromises[1]);
assertNoRender(() => {
    page.onOpenTool(choice('source'));
    page.onCloseTool();
}, 'Closing after the text preview was already submitted and cancelled');

// Assert visible containment, rather than repeating the Page's layout formula.
// Header buttons occupy 44 px; the packaged dock's controls occupy 60 px.
function assertPosterContained(label) {
    const data = page.data;
    for (const key of ['headerTop', 'headerWidth', 'dockBottom', 'previewWidth', 'previewHeight', 'previewX', 'previewY']) {
        assert(Number.isFinite(data[key]), `${label}: ${key} must be finite.`);
    }
    assert(data.previewWidth > 0 && data.previewHeight > 0, `${label}: the poster must remain visible.`);
    const [posterWidth, posterHeight] = page._session.design.posterRatio.split(':').map(Number);
    const pixelTolerance = 1 / Math.min(data.outputWidth, data.outputHeight);
    assert(Math.abs(data.previewHeight / data.previewWidth - posterHeight / posterWidth) <= pixelTolerance, `${label}: contain must preserve the selected poster ratio within whole-pixel rounding.`);
    assert(data.previewX >= 0 && data.previewX + data.previewWidth <= windowInfo.windowWidth, `${label}: the poster must fit horizontally.`);
    assert(data.previewY >= data.headerTop + 44, `${label}: the poster must sit below the header.`);
    assert(data.previewY + data.previewHeight <= windowInfo.windowHeight - data.dockBottom - 116, `${label}: the poster must sit above the action button and dock.`);
    assert(data.headerWidth > 0 && 16 + data.headerWidth <= menuButton.left, `${label}: the header must avoid WeChat's capsule.`);
    assert(data.dockBottom >= windowInfo.screenHeight - windowInfo.safeArea.bottom, `${label}: the dock must respect the bottom safe area.`);
    assert.equal(data.previewAreaHeight, windowInfo.windowHeight);
}
assertPosterContained('375 × 667 portrait');
assertNoRender(() => {
    page.setData({ previewScale: 2.5, previewX: 100, previewY: 100 });
    page.onResetPreview();
}, 'Resetting a zoomed and panned poster');
assert.equal(page.data.previewScale, 1);
assertPosterContained('375 × 667 after reset');
assertNoRender(() => {
    page.onPreviewChange({ detail: { x: 90, y: 110, source: 'touch' } });
    page.onPreviewScale({ detail: { x: 90, y: 110, scale: 4.5 } });
    assert.equal(page.data.previewScale, 4.5);
    const tap = { touches: [], changedTouches: [{ clientX: 180, clientY: 240 }] };
    page.onPreviewTouchEnd(tap);
    page.onPreviewTouchEnd(tap);
    assert.equal(page.data.previewScale, 1, 'Double tap must fit the existing poster to the canvas.');
}, 'Native pan, pinch and double tap');
assertPosterContained('375 × 667 after double tap');

windowInfo = {
    windowWidth: 667, windowHeight: 375, screenHeight: 375, statusBarHeight: 0,
    safeArea: { top: 0, left: 0, right: 667, bottom: 375, width: 667, height: 375 },
};
menuButton = { top: 6, bottom: 38, left: 570, right: 657, width: 87, height: 32 };
assertNoRender(() => page.onResize({ size: { windowWidth: 667, windowHeight: 375 } }), 'Resizing to landscape');
assertPosterContained('667 × 375 landscape');
assertNoRender(() => page.onResetPreview(), 'Resetting the landscape preview');
assertPosterContained('667 × 375 after reset');
assert.equal(page._session.design.subtitle, '手动保留的副标题', 'Viewport and drawer actions must preserve manual text.');

const packagedMarkup = readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8');
assert.doesNotMatch(packagedMarkup, /disabled="\{\{busy\}\}"/, 'Background rendering must not disable the editor controls.');
for (const tool of page.data.tools) {
    for (const suffix of ['', '-active']) {
        assert.match(readFileSync(path.join(root, `assets/icons/${tool.id}${suffix}.svg`), 'utf8'), /<svg\b/, `The ${tool.id} dock icon must be packaged.`);
    }
}
const nativePreview = packagedMarkup.match(/<movable-view\b[^>]*>/)?.[0];
assert(nativePreview, 'The packaged preview must use a native movable-view.');
assert.match(nativePreview, /\bdirection="all"/, 'Native preview must support panning.');
assert.match(nativePreview, /\bscale="\{\{true\}\}"/, 'Native preview must support pinch zoom.');
assert.match(nativePreview, /\bscale-min="0\.25"/, 'Pinch zoom must retain the H5 minimum.');
assert.match(nativePreview, /\bscale-max="5"/, 'Pinch zoom must retain the H5 maximum.');
assert.doesNotMatch(nativePreview, /\b(?:bind|catch)(?::?)(?:change|scale|touchstart|touchmove|touchend)="(?:renderPoster|onUpdatePreview)"/, 'Preview gestures must not regenerate map resources.');
assert.equal(renderPromises.length, 2, 'Only the explicit theme and text changes should have rendered.');
assert.equal(requestCount, 0);

// A second edit must supersede a pending preview while keeping drawers usable.
page.onThemeChange(choice('alpine'));
const supersededRender = renderPromises.at(-1);
const supersededSignal = page._session.controller.signal;
page.onThemeChange(choice('forest'));
assert.equal(supersededSignal.aborted, true, 'A newer choice must abort the obsolete preview.');
assert.equal(page._session.design.theme, 'forest', 'The latest choice must remain in the design.');
assert.equal(page.data.blocking, false);
assertNoRender(() => {
    page.onOpenTool(choice('layers'));
    assert.equal(page.data.sheetOpen, true, 'The editor must remain available during rendering.');
    page.onCloseTool();
}, 'Opening and closing tools during rendering');
page.onCancel();
await settleCancelledRender(supersededRender);
assert.equal(await renderPromises.at(-1), false);
assert.equal(page._session.design.theme, 'forest', 'Cancellation must preserve the selected settings.');

const core = load('core/index.js');
assert.equal(core.FRAME_THEMES.length, 28, 'The package must retain all H5 poster themes.');
for (const theme of core.FRAME_THEMES) {
    assert.match(readFileSync(path.join(root, `assets/themes/${theme}.svg`), 'utf8'), /<svg\b/, `The ${theme} H5 theme artwork must be packaged.`);
}
for (const [, asset] of packagedMarkup.matchAll(/\bsrc="(\/assets\/[^"{}]+)"/g)) {
    assert(readFileSync(path.join(root, asset.slice(1))).byteLength > 0, `Native UI asset must exist: ${asset}`);
}
assert.deepEqual(
    brotliDecompressSync(readFileSync(path.join(root, 'assets/fonts/BigShoulders-Variable.ttf.br'))),
    readFileSync(path.join(root, '../../static/fonts/route-frame/BigShoulders-Variable.ttf')),
    'The H5 poster display font must be available without a network request.',
);
assert.match(readFileSync(path.join(root, 'assets/ui-tokens.wxss'), 'utf8'), /--ui-accent\s*:/, 'The native stylesheet must receive the H5 design tokens.');

const expectedRatios = ['3:4', '4:3', '16:9', '9:16', '1:1', '2:3', '3:2', '4:5', '5:4'];
assert.deepEqual(Array.from(page.data.formatPresets, preset => preset.ratio), expectedRatios, 'All nine poster ratios must be offered by the Page.');

async function changeAndCancel(action, label) {
    const previousRenders = renderPromises.length;
    action();
    assert.equal(renderPromises.length, previousRenders + 1, `${label}: committing a change must update the poster once.`);
    assert.equal(page.data.busyKind, 'render', `${label}: must use the real poster rendering lifecycle.`);
    page.onCancel();
    await settleCancelledRender(renderPromises.at(-1));
}

await changeAndCancel(() => page.onThemeChange(choice('nordic-frost')), 'Selecting a map theme');
assert.equal(page._session.design.theme, 'nordic-frost', 'Map themes must be selectable through the packaged Page.');
await changeAndCancel(() => page.onTerrainChange(choice('layered')), 'Selecting layered terrain');
await changeAndCancel(() => page.onContoursChange({ detail: { value: true } }), 'Enabling contours over terrain');
assert.equal(page._session.design.showContours, true);
assert.equal(page._session.design.showTerrainOverlay, true, 'Enabling contours must preserve the terrain overlay.');
assert.equal(page._session.design.terrainStyle, 'layered');

const detailEvent = (field, value) => ({ detail: { value }, currentTarget: { dataset: { field } } });
// Photo controls require an explicitly selected local background. Rendering is
// cancelled at the native nextTick boundary, before this fixture could be read.
page._session.design.photoDataUrl = 'data:image/png;base64,c21va2U=';
page.setData({ photoPath: 'wxfile://smoke-photo.png' });
for (const [field, value] of [
    ['mapContrast', 75], ['contourDensity', 4], ['terrainShading', 5],
    ['photoSaturation', 110], ['photoOpacity', 70], ['maskOpacity', 60], ['routeWidth', 2.3],
]) {
    // A photo replaces the map, so exercise map clarity before restoring the photo.
    if (field === 'mapContrast') { page._session.design.photoDataUrl = null; page.setData({ photoPath: '' }); }
    else if (field === 'photoSaturation') { page._session.design.photoDataUrl = 'data:image/png;base64,c21va2U='; page.setData({ photoPath: 'wxfile://smoke-photo.png' }); }
    assertNoRender(() => page.onDetailChanging(detailEvent(field, value)), `Dragging ${field}`);
    await changeAndCancel(() => page.onDetailChange(detailEvent(field, value)), `Committing ${field}`);
    assert.equal(page._session.design[field], value, `${field}: the committed setting must reach the render design.`);
}
page._session.design.photoDataUrl = null;
page.setData({ photoPath: '' });
await changeAndCancel(() => page.onTerrainChange(choice('hillshade')), 'Switching terrain style');
assert.equal(page._session.design.showContours, true, 'Changing terrain style must preserve independent contours.');
assert.equal(page._session.design.terrainShading, 5, 'Changing terrain style must preserve the chosen shading strength.');
await changeAndCancel(() => page.onTerrainChange(choice('none')), 'Disabling terrain');
assert.equal(page._session.design.showContours, true, 'Disabling terrain must leave independent contours enabled.');

for (const ratio of expectedRatios) {
    await changeAndCancel(() => page.onPosterRatioChange(choice(ratio)), `Selecting ratio ${ratio}`);
    assert.equal(page._session.design.posterRatio, ratio);
    assert.equal(page.data.outputLongEdge, 1800, 'Changing ratio must preserve the current output long edge.');
    assertPosterContained(`667 × 375 with ${ratio} poster`);
}
await changeAndCancel(() => page.onPosterRatioChange(choice('2:3')), 'Returning to 2:3');
const resolutionEvent = (axis, value) => ({ detail: { value }, currentTarget: { dataset: { axis } } });
for (const [axis, value, width, height] of [
    ['width', '1600', 1600, 2400],
    ['height', '300', 400, 600],
    ['height', '9999', 1600, 2400],
]) {
    assertNoRender(() => page.onResolutionInput(resolutionEvent(axis, value)), `Typing export ${axis}`);
    await changeAndCancel(() => page.onResolutionCommit(), `Committing export ${axis}=${value}`);
    assert.equal(page.data.outputWidth, width, 'Export width must follow the ratio and native limits.');
    assert.equal(page.data.outputHeight, height, 'Export height must follow the ratio and native limits.');
    assert.equal(page.data.outputLongEdge, Math.max(width, height));
    assertNoRender(() => page.onResolutionCommit(), 'Repeated blur/confirm for the same export size');
    assertPosterContained(`667 × 375 at ${width} × ${height}`);
}
assert.equal(page._session.design.subtitle, '手动保留的副标题', 'Detail, theme, layer and format changes must preserve manual text.');
assert.equal(requestCount, 0, 'Cancelled control smoke must never reach map requests.');

const track = await core.readMiniappTrackFile({ name: '本地.gpx', path: 'wxfile://local.gpx', size: files.get('wxfile://local.gpx').byteLength });
assert.equal(track.name, '小程序打包验证');
assert.equal(track.pointCount, 2);
assert.equal(track.elevationSource, 'file');
assert.equal(core.createMiniappDesign(track).posterRatio, '2:3');
const config = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8'));
const subpagePaths = config.subPackages.flatMap(pkg => pkg.pages.map(name => `/${pkg.root}/${name}`));
const events = new Map();
const eventChannel = {
    emit: (name, value) => events.set(name, value),
    on: (name, receive) => receive(events.get(name)),
    off: name => events.delete(name),
};
let destination;
wx.navigateTo = ({ url, success }) => { destination = url; success?.({ eventChannel }); };
wx.setNavigationBarTitle = () => {};
function openSubpage() {
    const [url, query] = destination.split('?');
    assert(subpagePaths.includes(url), `Undeclared subpackage entry: ${url}`);
    load(url.slice(1));
    const subpage = {
        ...pageDefinition, data: structuredClone(pageDefinition.data), setData: page.setData,
        getOpenerEventChannel: () => eventChannel,
    };
    subpage.onLoad(Object.fromEntries(new URLSearchParams(query)));
    return subpage;
}
// A supported recorder must be visible via the runtime configured by app.js.
wx.createMediaRecorder = wx.getVideoInfo = wx.createOffscreenCanvas = () => {};
page.onOpenMotion();
assert.equal(destination, '/motion/index');
const motion = openSubpage();
assert(motion.data.hasInput && motion.data.videoSupported);
assert.equal(motion._session.input.design.subtitle, '手动保留的副标题');
assert.equal(motion.data.track, undefined);
motion.onUnload();
page.setData({ outputMode: 'frame', language: 'en' });
page.onOpenMedals();
assert.equal(destination, '/medals/index?lang=en');
const medals = openSubpage();
assert.equal(medals.data.frames.length, 4);
for (const [index, frame] of medals.data.frames.entries()) {
    medals.onSelectFrame(choice(frame.id));
    assert.equal(medals.data.activeIndex, index);
    assert.equal(readFileSync(path.join(root, frame.src)).readUInt16BE(0), 0xffd8);
}
assert(readFileSync(path.join(root, medals.data.qrSource)).byteLength > 0);
assert.equal(context.document, undefined);
assert.equal(context.fetch, undefined);
console.log('WeChat package smoke passed: shared core and local Chinese GPX; packaged Page drawers, nonblocking superseded previews and debounced text, 28 themes, independent terrain/contours, detail controls, nine ratios, bounded linked resolution, and native zoom without map reloads.');
