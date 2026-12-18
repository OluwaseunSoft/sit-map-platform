"""Create a Web Mercator spatial index and empty raster MBTiles cache."""
from pathlib import Path
import math
import sqlite3
import struct
import sys

root = Path(__file__).resolve().parents[1] / "data"
folder = root / "tiles"
sys.path.insert(0, str(folder / "python"))
import osmium

source = root / "osm/libya-latest.osm.pbf"
target = folder / "libya.mbtiles"
folder.mkdir(exist_ok=True)
temp = target.with_suffix(".building")
temp.unlink(missing_ok=True)
db = sqlite3.connect(temp)
db.executescript("""
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
PRAGMA cache_size=-128000;
CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT);
INSERT INTO metadata VALUES ('name','Libya'),('format','png'),('minzoom','0'),
 ('maxzoom','18'),('attribution','© OpenStreetMap contributors');
CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB,
 PRIMARY KEY(zoom_level,tile_column,tile_row));
CREATE VIRTUAL TABLE features USING rtree(id,x0,x1,y0,y1,+zoom,+kind,+label,+geometry);
""")

def project(lon, lat):
    return (lon+180)/360, (1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2

def save(points, zoom, kind, name=""):
    xs, ys = zip(*points)
    geometry = b"".join(struct.pack("<dd", x, y) for x, y in points)
    db.execute("INSERT INTO features VALUES(NULL,?,?,?,?,?,?,?,?)",
               (min(xs),max(xs),min(ys),max(ys),zoom,kind,name,geometry))

places = {"city":4,"town":7,"village":10,"suburb":12,"hamlet":13}
roads = {"motorway":5,"trunk":5,"primary":6,"secondary":8,"tertiary":10,
         "residential":12,"unclassified":12,"service":14,"track":14}
print("Indexing Libya settlements and ways...", flush=True)
for obj in osmium.FileProcessor(str(source)).with_locations().with_filter(
        osmium.filter.KeyFilter("place","highway","building","natural","landuse","waterway")):
    t = obj.tags
    if obj.is_node():
        zoom = places.get(t.get("place"))
        name = t.get("name:en") or t.get("name")
        if zoom and name:
            save([project(obj.lon,obj.lat)],zoom,"place",name)
        continue
    if not obj.is_way():
        continue
    road = t.get("highway")
    if road in roads:
        kind, zoom = "road", roads[road]
    elif t.get("natural") == "coastline":
        kind, zoom = "coast", 3
    elif t.get("natural") == "water":
        kind, zoom = "water", 10
    elif t.get("landuse") in ("forest","farmland","orchard","grass"):
        kind, zoom = "green", 11
    elif t.get("waterway") == "river":
        kind, zoom = "river", 9
    elif "building" in t:
        kind, zoom = "building", 15
    else:
        continue
    pts = [project(n.lon,n.lat) for n in obj.nodes if n.location.valid()]
    if len(pts)>1:
        save(pts,zoom,kind,t.get("name:en","") if road else "")
db.executescript(Path(__file__).with_name("overview.sql").read_text())
db.commit()
db.close()
temp.replace(target)
print("Ready:",target)
