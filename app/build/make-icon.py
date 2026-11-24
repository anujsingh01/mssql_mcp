# Draws the Vaani icon (a sound wave that rises like a chart) and builds build/vaani.icns.
import os, subprocess, shutil
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__))
S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
m = 100  # macOS icons leave a margin around the tile
d.rounded_rectangle([m, m, S - m, S - m], radius=185, fill=(38, 33, 92, 255))
bars = [(0.22, 0.17), (0.35, 0.27), (0.48, 0.37), (0.61, 0.47)]
w = 66
base = 0.725 * S
for x, h in bars:
    cx = m + x * (S - 2 * m) - 17
    d.rounded_rectangle([cx, base - h * S, cx + w, base], radius=w // 2, fill=(159, 225, 203, 255))
cx = m + 0.74 * (S - 2 * m) - 17
d.rounded_rectangle([cx, base - 0.53 * S, cx + w, base], radius=w // 2, fill=(239, 159, 39, 255))
img.save(os.path.join(here, "vaani.png"))
iconset = os.path.join(here, "vaani.iconset")
if os.path.isdir(iconset): shutil.rmtree(iconset)
os.makedirs(iconset)
for size in [16, 32, 128, 256, 512]:
    img.resize((size, size), Image.LANCZOS).save(os.path.join(iconset, f"icon_{size}x{size}.png"))
    img.resize((size * 2, size * 2), Image.LANCZOS).save(os.path.join(iconset, f"icon_{size}x{size}@2x.png"))
subprocess.run(["iconutil", "-c", "icns", iconset, "-o", os.path.join(here, "vaani.icns")], check=True)
shutil.rmtree(iconset)
print("icon ready")
