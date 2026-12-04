<h1 align="center">TraceBloom</h1>

<p align="center">
  <strong>Turn your journeys into posters.</strong>
</p>

<p align="center">
  Hiking · Cycling · City walks · Travel keepsakes
</p>

<p align="center">
  <strong>English</strong> | <a href="README_CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://trace-bloom.cqaiclub.online">Live demo</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#features">Features</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#local-development">Local development</a> ·
  <a href="#deployment">Deployment</a>
</p>

TraceBloom is a browser-based tool for creating route posters and 3D frame renders. Import a GPX, TCX, KML, or KMZ file, combine your route with maps, photos, contour lines, and color themes, and turn an activity into something you can share, print, or keep.

No account is required. A built-in Gulangyu sample route lets you try the editor right away.

## Gallery

These are actual exports. Click an image to view a larger preview.

| Yuzhong's 17 Gates, Chongqing | Hongyan Dongzhai Loop, Jiangjin | Hongyan Dongzhai Loop, Jiangjin | Jinshan Lake Loop, Nanchuan |
| :---: | :---: | :---: | :---: |
| <a href="docs/assets/examples/chongqing-yuzhong-dark.webp"><img src="docs/assets/examples/chongqing-yuzhong-dark.webp" alt="Flat poster of Chongqing Yuzhong's 17 gates, nine open and eight closed, with a dark vector map and orange route" width="190" /></a> | <a href="docs/assets/examples/jiangjin-hongyandongzhai-photo.webp"><img src="docs/assets/examples/jiangjin-hongyandongzhai-photo.webp" alt="Hongyan Dongzhai Loop in Jiangjin with a photo background and orange route" width="190" /></a> | <a href="docs/assets/examples/jiangjin-hongyandongzhai-contours.webp"><img src="docs/assets/examples/jiangjin-hongyandongzhai-contours.webp" alt="Hongyan Dongzhai Loop in Jiangjin with orange contour lines and terrain shading" width="190" /></a> | <a href="docs/assets/examples/nanchuan-jinshan-lake.webp"><img src="docs/assets/examples/nanchuan-jinshan-lake.webp" alt="Jinshan Lake Loop in Nanchuan with a light map and orange route" width="190" /></a> |
| Dark vector map · Orange route | Photo background · Orange route | Orange contours · Terrain shading | Light map · Orange route |

| Gulangyu, Xiamen | Gulangyu, Xiamen | Gulangyu, Xiamen | Yuzhong, Chongqing |
| :---: | :---: | :---: | :---: |
| <a href="docs/assets/examples/gulangyu-dark.webp"><img src="docs/assets/examples/gulangyu-dark.webp" alt="Gulangyu route poster with a dark vector map and white route" width="190" /></a> | <a href="docs/assets/examples/xiamen-gulangyu-satellite.webp"><img src="docs/assets/examples/xiamen-gulangyu-satellite.webp" alt="Gulangyu route poster with satellite imagery and a white route" width="190" /></a> | <a href="docs/assets/examples/gulangyu-lavender.webp"><img src="docs/assets/examples/gulangyu-lavender.webp" alt="Gulangyu route poster in lavender" width="190" /></a> | <a href="docs/assets/examples/chongqing-yuzhong-frame.webp"><img src="docs/assets/examples/chongqing-yuzhong-frame.webp" alt="Chongqing Yuzhong route with a dark map and black 3D frame" width="190" /></a> |
| Dark vector map · White route | Satellite imagery · White route | Lavender palette | 3D frame |

The repository uses compressed WebP previews with the original aspect ratios and full compositions preserved. For printing, use the original PNG exported from the editor.

## Features

- **Import your own routes** — Open or drag and drop GPX / TCX / KML / KMZ files.
- **Import a 2bulu link** — Paste a public track URL or the full share text to fetch the route directly.
- **28 color themes** — Switch between light minimal styles, dark maps, and warm outdoor palettes with live previews.
- **Map and photo backgrounds** — Adjust vector map contrast, or add a local JPEG / PNG / WebP photo with saturation and opacity controls. Satellite imagery controls are temporarily hidden.
- **Contours and terrain** — Toggle contour lines and terrain shading independently, or preview 3D terrain built from real elevation data in frame mode.
- **Editable text** — Customize titles, subtitles, and text-area gradient overlays. Manual edits to an automatically generated subtitle are preserved.
- **Activity statistics and elevation profiles** — Show distance, moving time, pace, and elevation gain, or hide the statistics section.
- **Flat posters and 3D frames** — Download a poster as PNG, or preview a frame and contact the author on WeChat to order a physical piece with manual fulfillment.
- **About the author** — Find the GitHub project and an optional WeChat tip QR code beside the language switch.
- **English and Chinese interface** — Edit and preview on desktop or mobile browsers.

### Output options

| | Flat poster | 3D frame |
| --- | --- | --- |
| Composition | Route, map, photo, contours, and activity statistics | Frame render with a raised route and optional 3D terrain |
| Aspect ratio / size | 3:4, 4:3, 16:9, 9:16, 1:1, 2:3, 3:2, 4:5, 5:4 | A4 / A3 frame layouts |
| Controls | Default 2:3 at 1200 × 1800 px; linked width and height; long edge from 600–6000 px | Black / oak / white frames; front / perspective / side views; drag to adjust |
| Download / order | PNG with 300 DPI metadata | Purchase dialog with the author's WeChat contact QR code; online ordering is under construction |

## Getting started

1. **Import a route** — Paste a public 2bulu track link, open a track file, or try the built-in Gulangyu sample.
2. **Choose a style** — Pick a theme and background, then add contours, terrain, or a photo as needed.
3. **Refine the design** — Edit the title and subtitle, set the poster ratio and resolution, or switch to a frame view.
4. **Download or order** — Download a flat poster for sharing or printing. For a physical frame, select Purchase and add the author on WeChat to discuss the design and arrange delivery.

Track files are limited to 20 MB and 50,000 points. KMZ import reads the KML track inside the archive without loading externally linked resources.

## Data and privacy

Tracks and photos are parsed, processed, and rendered in your browser. Original files are not uploaded to the server.

When you import a 2bulu link, the server uses a temporary Python requests session to fetch the public track and return GPX data to your browser. Tracks, cookies, and login sessions are not saved. Private or login-only tracks cannot be imported this way.

Maps, terrain, automatic place names, and satellite imagery still require external data requests as needed. Vector maps come from OpenFreeMap. The bundled sample area reuses local terrain data; elsewhere, rendered terrain prefers configured Tianditu elevation for China-region viewports and MapTiler Terrain RGB v2 globally through the same-origin terrain endpoint, with automatic fallback and attribution to the actual source. Missing recorded elevations are filled separately from Terrarium through the same endpoint. The server shares duplicate requests and keeps a bounded memory cache. Place lookup sends a single representative coordinate rounded to three decimal places to Nominatim through the server. The retained satellite tile endpoints use a server proxy. Map and elevation requests reveal the area containing the route.

Statistics are calculated separately from the displayed route. Moving time from the file takes priority and is estimated only when missing. File elevations are preserved, with terrain data used to fill gaps. Display simplification and smoothing do not change activity statistics.

## Local development

Requires **Node.js 22.12.0 or later** and npm. From the project directory, run:

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5180/](http://127.0.0.1:5180/). The compatibility path `/tools/route-frame` redirects to the home page.

### Enable 2bulu link import

With Python 3.10+ installed, run this once from the project directory:

```sh
npm run setup:2bulu
npm run test:2bulu
```

The optional helper uses **SafeLine-WAF-Bypass's protocol approach + Python requests**, with an independent implementation, no browser or imported cookies, and the site's own WASM for request signing and decoding. It has no dependency on an adjacent exporter project. See [helper details](scripts/2bulu/README.md). Requests, verification time, track size, and concurrent imports are bounded. If 2bulu changes its interfaces or requires interactive verification or login, the editor reports the failure and still accepts local track files.

The helper scripts must be deployed alongside `build/`. Set `TRACEBLOOM_2BULU_PYTHON` to the production virtual environment's absolute Python path; see [deployment instructions](docs/deployment.md). File import works without the optional Python setup.

### Available commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server on port 5180 |
| `npm run check` | Run Svelte and TypeScript checks |
| `npm test` | Run unit tests |
| `npm run build` | Build for production |
| `npm run preview` | Preview the production build on port 5181 |
| `npm start` | Start the production Node server |
| `npm run test:e2e` | Run Playwright browser tests |
| `npm run miniapp:check` | Check the native WeChat mini program and its shared core |
| `npm run miniapp:build` | Bundle the mini program into `miniprogram/dist` |
| `npm run miniapp:dev` | Watch and rebuild mini program sources |
| `npm run miniapp:smoke` | Verify the actual packaged App/Page and shared runtime without a browser |

Browser tests require an already running app and use port 5180 by default. Install Chromium before the first run if needed. To test the preview server on port 5181:

```sh
npx playwright install chromium
TRACEBLOOM_TEST_BASE_URL=http://127.0.0.1:5181 npm run test:e2e
```

### Native WeChat mini program

The native client in `miniprogram/` reuses local track parsing, statistics, terrain and poster rendering. Run `npm run miniapp:build`, then import the `miniprogram` directory in official WeChat DevTools. It supports local files and photos, editable 2D posters, and saving 1200 × 1800 PNG images. Development configuration, privacy declarations and release verification are documented in [docs/wechat-miniapp.md](docs/wechat-miniapp.md). An account and a successful local bundle are not a published mini program; domain configuration, device verification, filing and platform review still apply.

### Environment variables

Basic maps, the sample route, poster creation, and the EOX satellite fallback do not require an API key. To customize services or enable additional satellite sources, copy the example configuration:

```sh
cp .env.example .env
```

| Variable | Description |
| --- | --- |
| `NOMINATIM_URL` | Optional place lookup service URL; defaults to public Nominatim |
| `TRACEBLOOM_2BULU_PYTHON` | Optional Python executable for 2bulu link import; defaults to local `.venv-2bulu/bin/python3`, then `python3` |
| `TRACEBLOOM_2BULU_PROXY` | Optional HTTP(S) proxy for 2bulu requests; standard `HTTPS_PROXY` is also supported |
| `MAPTILER_KEY` | Optional server key for MapTiler Terrain RGB v2; legacy `PUBLIC_MAPTILER_KEY` remains supported, with the private key taking precedence |
| `TIANDITU_KEY` | Optional Tianditu elevation and satellite imagery for China-region routes; enable the 3D terrain service and whitelist the server outbound public IP; server-only key |
| `ARCGIS_API_KEY` | Optional Esri World Imagery for higher-detail global satellite imagery; server-only ArcGIS API key with basemap tiles access |
| `ORIGIN` | Public production URL, such as `https://your-domain.example` |
| `HOST` | Node server listening address |
| `PORT` | Node server listening port |

The terrain overlay is independent of contour lines. Outside the bundled sample area, terrain uses the same-origin `/tools/route-frame/terrain/` endpoints. With `TIANDITU_KEY`, China-region viewports prefer Tianditu elevation. The server decompresses and validates 150×150 height samples; the browser resamples geographic tiles into the shared Mercator grid for contours, shading, layered terrain, and the frame sand table. Tianditu requests are conservatively capped at verified API level 12; missing coverage first tries a lower Tianditu level, then global sources. Overseas viewports and installations without a Tianditu key retain configured MapTiler Terrain RGB v2 with lower-zoom Terrarium fallback. The server resolves fixed-provider tiles without returning authenticated upstream URLs. Completed terrain and in-flight requests are reused during edits, and zooming the poster does not fetch terrain again. Older engines do not require `AbortSignal.any`, `AbortSignal.timeout`, or `DecompressionStream`. Terrain rendering retains source attribution and does not replace file elevations or change activity statistics.

The same-origin endpoint reduces mobile requests to overseas domains, but the server still needs upstream access. Verify both mainland users reaching the app and the deployed server reaching Tianditu / MapTiler / AWS. Tianditu requires the actual server outbound public IP in its whitelist, including any proxy exit used. The memory cache is cleared on server restart.

Satellite controls are currently hidden in the editor. The retained satellite sources are selected from the route's map area. Tianditu is preferred for the China region when configured; overseas routes use configured Esri imagery, then fall back to **EOX Sentinel-2 cloudless 2016** without a key. EOX also provides the fallback when other sources fail. Source changes apply to the complete map, and preview and PNG exports retain the actual source attribution.

The EOX fallback is a roughly 10 m historical mosaic, so it has less fine detail than high-resolution imagery. The pinned 2016 layer permits commercial use under **CC BY 4.0**; newer free EOX layers have different, non-commercial terms and are not used here. Its public endpoints are subject to fair use and provide no availability guarantee. See the [EOX usage and attribution terms](https://cloudless.eox.at/documentation/faq). Esri requires your own key and remains subject to [ArcGIS Location Platform quotas and pricing](https://developers.arcgis.com/pricing/).

## Deployment

The project uses SvelteKit's `adapter-node` and can run on a server with Node.js:

```sh
npm ci
npm run build
HOST=127.0.0.1 PORT=5180 ORIGIN=https://your-domain.example npm start
```

Replace `ORIGIN` with your actual public URL and point your reverse proxy to the Node service. `npm start` automatically loads `.env` from the current directory. Environment variables can also be supplied by your process manager or deployment platform.

This repository also includes a GitHub Actions workflow that builds and deploys pushes to `main`. See [docs/deployment.md](docs/deployment.md) for the systemd, Nginx, and deployment account setup.

## Stack and structure

TraceBloom is a standalone **SvelteKit / Svelte 5 / TypeScript** application using **Tailwind CSS, shadcn-svelte, Canvas 2D, and Three.js**. It was extracted from VoyageTrack's poster tool and can be installed, run, and deployed independently of the neighboring project, a database, or an account service.

```text
src/
├── routes/+page.svelte          # Editor interface
├── routes/tools/route-frame/    # Compatibility route, place lookup, and satellite APIs
└── lib/
    ├── route-frame/            # Track parsing, statistics, maps, terrain, and poster rendering
    ├── components/route-frame/ # Three.js frame and terrain previews
    ├── components/ui/          # shadcn-svelte components
    ├── models/gpx/             # Core track statistics algorithms
    └── server/                 # Place lookup and satellite tile proxy
static/
├── route-frame/                # Bundled map and terrain data, attribution
└── fonts/                      # Fonts and their licenses
docs/assets/examples/           # README gallery previews
```

See [docs/migration.md](docs/migration.md) for migration scope and provenance.

## Acknowledgments and license

- **VoyageTrack** — Source of the route poster, frame, and statistics implementation.
- **[maptoposter-online](https://github.com/ianho7/maptoposter-online)** — Reference for color themes and this README's presentation. Adapted themes retain their [MIT license](static/route-frame/licenses/maptoposter-online-MIT.txt).
- **OpenStreetMap / OpenFreeMap** — Vector map data and services; **Nominatim** — Place lookup.
- **Tianditu / Esri World Imagery / EOX Sentinel-2 cloudless 2016** — Satellite imagery. EOX imagery contains modified Copernicus Sentinel data and retains its CC BY 4.0 attribution in previews and exports.
- **Tianditu elevation / MapTiler Terrain RGB v2 / Terrain Tiles / Terrarium** — Terrain rendering and elevation data. Tianditu, MapTiler, and Terrarium use the same-origin server endpoint; recorded elevation completion retains Terrarium data. See the [data sources](static/route-frame/terrain/README.md) and [attribution](static/route-frame/terrain/attribution.md).
- **Big Shoulders / IBM Plex Sans** — Fonts with their respective [OFL](static/fonts/route-frame/OFL-BigShoulders.txt) and [OFL](static/fonts/IBMPlexSans/OFL.txt) licenses.

This project is licensed under **AGPL-3.0-only**. See [LICENSE](LICENSE). Maps, imagery, terrain, and fonts remain subject to their respective licenses and attribution requirements.
