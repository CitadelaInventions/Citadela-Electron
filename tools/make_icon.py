"""Build Citadela Electron's native icons from the bundled Citadela logo."""

from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw


assets = Path(__file__).resolve().parents[1] / "assets"
logo = Image.open(assets / "citadela-logo.png").convert("RGBA")
size = 1024
image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle(
    (24, 24, size - 24, size - 24),
    radius=220,
    fill="#ffffff",
    outline="#63959e",
    width=10,
)
mark_size = 780
mark = logo.resize((mark_size, mark_size), Image.Resampling.LANCZOS)
image.alpha_composite(mark, ((size - mark_size) // 2, (size - mark_size) // 2))

png_path = assets / "icon.png"
ico_path = assets / "icon.ico"
image.save(png_path, format="PNG")
image.save(ico_path, format="ICO", sizes=[
    (16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)
])
print(png_path)
print(ico_path)

if iconutil := shutil.which("iconutil"):
    with tempfile.TemporaryDirectory() as temporary:
        iconset = Path(temporary) / "icon.iconset"
        iconset.mkdir()
        for icon_size in (16, 32, 128, 256, 512):
            image.resize((icon_size, icon_size), Image.Resampling.LANCZOS).save(
                iconset / f"icon_{icon_size}x{icon_size}.png"
            )
            double = icon_size * 2
            image.resize((double, double), Image.Resampling.LANCZOS).save(
                iconset / f"icon_{icon_size}x{icon_size}@2x.png"
            )
        icns_path = assets / "icon.icns"
        subprocess.run([iconutil, "-c", "icns", "-o", str(icns_path), str(iconset)], check=True)
        print(icns_path)
else:
    print("iconutil is unavailable; generate icon.icns on a Mac.")
