# Standalone Libya tiles

Run `npm run dev:local-tiles` from the repository root. Open http://127.0.0.1:8081/.
Use Ctrl+C to stop both services. For tiles alone use `npm run tiles:serve`.
The tile endpoint is http://127.0.0.1:18090/tile/6/34/26.png.
If Docker is using that port, stop its sitmap-libya-tiles container first.

## First setup on another machine

1. Install Node 24 and Python with pip (tested with Python 3.14 on Windows). Run `npm ci`.
2. Place a Libya OpenStreetMap PBF extract at `data/osm/libya-latest.osm.pbf`.
3. Run `npm run tiles:setup`. This downloads Python packages into data/tiles/python and builds the index. Allow several minutes.
4. Run `npm run dev:local-tiles`. No network or Docker is needed after setup.

To refresh the extract, stop SitMap, replace the PBF and run `python scripts/build-tiles.py`.
This replaces the generated index and cached images. Force-refresh the browser after rebuilding.
Keep data/tiles/libya.mbtiles and the Python dependencies for offline use. Python packages are platform and Python version specific.

## Coverage

Node serves XYZ PNG tiles on loopback. A Python worker draws selected roads, settlements, buildings, coastline, water and vegetation from indexed OpenStreetMap features.
The simplified style omits administrative boundaries, sea fill and complex multipolygons.
Areas outside the extract can be blank. The first request may take several seconds.
The MBTiles database includes custom spatial indexes and caches only requested images. Its disk usage grows as you browse.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL).
