"""Serve line-delimited XYZ requests from the Node launcher."""
import base64
import io
import sqlite3
import struct
import sys
import traceback
from pathlib import Path

folder = Path(__file__).resolve().parents[1] / "data/tiles"
sys.path.insert(0, str(folder / "python"))
from PIL import Image, ImageDraw, ImageFont

db = sqlite3.connect((folder / "libya.mbtiles").as_uri()+"?mode=rw", uri=True)
db.execute("SELECT id FROM features LIMIT 1")
try:
    font = ImageFont.truetype("arial.ttf", 13)
except OSError:
    font = ImageFont.load_default(size=13)

fills = {"green":"#c8dcb0","water":"#97cee1","building":"#ccbfb4"}
order = ["green","water","building","river","coast","road","place"]

def render(z, x, y):
    n = 1 << z
    key = (z, x, n-1-y)
    cached = db.execute("SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?", key).fetchone()
    if cached:
        return cached[0]
    image = Image.new("RGB",(256,256),"#f5efdf")
    draw = ImageDraw.Draw(image)
    table = "overview" if z <= 11 else "features"
    rows = db.execute(f"""SELECT kind,zoom,label,geometry FROM {table}
        WHERE x0<=? AND x1>=? AND y0<=? AND y1>=? AND zoom<=?""",
        ((x+1.35)/n,(x-.35)/n,(y+1.35)/n,(y-.35)/n,z))
    labels = []
    for kind,zoom,label,geom in sorted(rows,key=lambda r:(order.index(r[0]),-r[1])):
        pts = [(round((a*n-x)*256),round((b*n-y)*256)) for a,b in struct.iter_unpack("<dd",geom)]
        if kind in fills:
            if len(pts)>2 and pts[0]==pts[-1]:
                draw.polygon(pts,fills[kind])
        elif kind == "road":
            width = min(9,1+(z-zoom)//2)
            draw.line(pts,"#cabda6",width+1)
            draw.line(pts,"#ffca74" if zoom<=8 else "white",width)
            if label and z>=16 and len(pts)>3:
                labels.append((pts[len(pts)//2],label))
        elif kind == "place":
            a,b = pts[0]
            draw.ellipse((a-2,b-2,a+2,b+2),"#233445")
            labels.append(((a,b-10),label))
        else:
            draw.line(pts,"#61a9cb",3 if kind=="coast" else 1)
    occupied = []
    for (a,b),name in reversed(labels):
        if any(abs(a-u)<74 and abs(b-v)<16 for u,v in occupied):
            continue
        draw.text((a,b),name,font=font,anchor="mm",fill="#263647",stroke_width=2,stroke_fill="white")
        occupied.append((a,b))
    buf = io.BytesIO()
    image.save(buf,"PNG")
    data = buf.getvalue()
    with db:
        db.execute("INSERT INTO tiles VALUES(?,?,?,?)",(*key,data))
    return data

print("ready",flush=True)
for line in sys.stdin:
    try:
        print(base64.b64encode(render(*map(int,line.split()))).decode(),flush=True)
    except Exception:
        traceback.print_exc()
        print("error",flush=True)
