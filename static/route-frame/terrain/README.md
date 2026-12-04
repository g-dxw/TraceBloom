# Route poster terrain data

`gulangyu/elevation-dm.bin` is a 320 by 480 regular EPSG:3857 grid derived from four actual Mapzen Terrain Tiles from the AWS Open Data bucket. The binary contains signed little-endian 16-bit decimetres; `-32768` is reserved for missing data. Bounds, source URLs, SHA256 hashes, download date and processing are in `gulangyu/manifest.json`.

The grid was decoded directly from Terrarium RGB samples, bilinearly resampled and rounded to 0.1 metre. It is a geographic terrain snapshot, not a decorative pattern and not an extrapolation of the recorded route elevations. The original sources and reproducible extraction script are retained in `outputs/route-frame/contours-20261202/terrain-source/` in the local development workspace.

The sample is bundled so the default Gulangyu poster can display contours without an external request. Other viewports fetch elevation only when a terrain layer, contours, or the frame sand table needs it. China-region viewports prefer configured Tianditu elevation; other regions use configured MapTiler Terrain RGB v2, with public Terrarium fallback. All remote DEM requests use the fixed-provider same-origin terrain endpoints, and rendered output retains the actual source attribution. Density changes the elevation interval; it does not change the underlying heights or require a fresh download.

Tianditu uses geographic tiles with 150×150 edge-inclusive signed metre samples, rather than Mercator RGB pixels. The server validates and decompresses its zlib payload; the browser interpolates the 149 intervals per tile onto the shared Mercator viewport. The API level is capped at 12, verified against the Wutai viewport. Failed coverage first tries one lower Tianditu level, then global providers. Tianditu output is credited as `© 天地图`; MapTiler output uses its supplied attribution. The Terrarium attribution below applies to the bundled sample and Terrarium data, not to those separate services. Render-grid selection does not replace recorded track elevations or alter activity statistics.

Terrain data have their own source-specific attribution requirements; the Joerd software licence does not replace them. The complete upstream attribution text is preserved in [attribution.md](attribution.md). This Chinese coastal sample primarily uses global SRTM / GMTED2010 terrain courtesy of USGS and ETOPO1 bathymetry courtesy of NOAA, distributed as Terrain Tiles by Mapzen / AWS Open Data. The generated poster retains a compact terrain credit; the tool links to the full source attribution.

Source documentation:
- https://github.com/tilezen/joerd/blob/master/docs/formats.md
- https://github.com/tilezen/joerd/blob/master/docs/use-service.md
- https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- https://registry.opendata.aws/terrain-tiles/
