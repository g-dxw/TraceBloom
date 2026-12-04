import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

// Exercise the actual packaged entry points, including their CommonJS imports.
// A core-only test cannot catch accidental duplicate runtime state in app.js.
const root = fileURLToPath(new URL('../miniprogram/dist/', import.meta.url));
const trackXml = '<gpx><trk><name>小程序打包验证</name><trkseg><trkpt lat="29" lon="107"><ele>100</ele></trkpt><trkpt lat="29.01" lon="107.01"><ele>120</ele></trkpt></trkseg></trk></gpx>';
let app, pageDefinition;
const files = new Map([['wxfile://local.gpx', new TextEncoder().encode(trackXml).buffer]]);
const wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getWindowInfo: () => ({ windowWidth: 375 }),
    getFileSystemManager: () => ({
        readFile({ filePath, success, fail }) {
            const data = files.get(filePath);
            if (data) success({ data }); else fail({ errMsg: 'not found' });
        },
    }),
    request() { throw new Error('The package smoke must not make a network request.'); },
};
const context = createContext({
    wx, App: definition => { app = definition; }, Page: definition => { pageDefinition = definition; },
    setTimeout, clearTimeout, ArrayBuffer, Uint8Array, DataView,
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
page.onLoad();
assert.equal(page.data.isSample, true);
assert.equal(page._session.design.posterRatio, '2:3');
const core = load('core/index.js');
const track = await core.readMiniappTrackFile({ name: '本地.gpx', path: 'wxfile://local.gpx', size: files.get('wxfile://local.gpx').byteLength });
assert.equal(track.name, '小程序打包验证');
assert.equal(track.pointCount, 2);
assert.equal(track.elevationSource, 'file');
assert.equal(core.createMiniappDesign(track).posterRatio, '2:3');
assert.equal(context.document, undefined);
assert.equal(context.fetch, undefined);
console.log('WeChat package smoke passed: App/Page share the configured core, local Chinese GPX parses without browser globals.');
