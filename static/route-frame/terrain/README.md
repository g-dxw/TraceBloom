# Route poster terrain data

`gulangyu/elevation-dm.bin` is a 320 by 480 regular EPSG:3857 grid derived from four actual Mapzen Terrain Tiles from the AWS Open Data bucket. The binary contains signed little-endian 16-bit decimetres; `-32768` is reserved for missing data. Bounds, source URLs, SHA256 hashes, download date and processing are in `gulangyu/manifest.json`.

The grid was decoded directly from Terrarium RGB samples, bilinearly resampled and rounded to 0.1 metre. It is a geographic terrain snapshot, not a decorative pattern and not an extrapolation of the recorded route elevations. The original sources and reproducible extraction script are retained in `outputs/route-frame/contours-20261202/terrain-source/` in the local development workspace.

The sample is bundled so the default Gulangyu poster can display contours without an external request. Other viewports use the same public Terrarium tile source only after contours are enabled. Density changes the elevation interval; it does not change the underlying heights or require a fresh download.

Terrain data have their own source-specific attribution requirements; the Joerd software licence does not replace them. The complete upstream attribution text is preserved in [attribution.md](attribution.md). This Chinese coastal sample primarily uses global SRTM / GMTED2010 terrain courtesy of USGS and ETOPO1 bathymetry courtesy of NOAA, distributed as Terrain Tiles by Mapzen / AWS Open Data. The generated poster retains a compact terrain credit; the tool links to the full source attribution.

Source documentation:
- https://github.com/tilezen/joerd/blob/master/docs/formats.md
- https://github.com/tilezen/joerd/blob/master/docs/use-service.md
- https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- https://registry.opendata.aws/terrain-tiles/
