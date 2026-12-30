"""Downloads the CC0 light and surface files the two renderers share (Poly Haven, ambientCG). Files already there are kept."""
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "data"
HDRIS = {"dark_tech": "studio_small_09", "oak_desk": "artist_workshop", "xray": "studio_small_08"}
SURFACES = {"oak": "oak_veneer_01", "slate": "slate_floor_03"}
MAPS = {"Diffuse": "color", "nor_gl": "normal", "Rough": "rough"}
CG = {"fingerprints": "Fingerprints009", "smudges": "Smear007"}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "BrickForge/1.0"}), timeout=90) as r:
        return r.read()


def save(file, url):
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(get(url))
    print(f"{file.relative_to(ROOT)} {file.stat().st_size:,}")


for name, asset in HDRIS.items():
    files = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))["hdri"]
    for res in ("1k", "4k"):
        save(ROOT / "hdri" / f"{name}_{res}.hdr", files[res]["hdr"]["url"])
for name, asset in SURFACES.items():
    files = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))
    for key, short in MAPS.items():
        save(ROOT / "textures" / f"{name}_{short}.jpg", files[key]["2k"]["jpg"]["url"])
for name, asset in CG.items():
    done = list((ROOT / "textures").glob(f"raw_{name}*"))
    if done:
        continue
    try:
        z = zipfile.ZipFile(io.BytesIO(get(f"https://ambientcg.com/get?file={asset}_2K-JPG.zip")))
    except Exception as e:
        print(f"{asset}: {e}", file=sys.stderr)
        continue
    for n in z.namelist():
        base = Path(n).name
        if base.lower().endswith((".jpg", ".png")) and not any(w in base for w in ("NormalDX", "Preview")) and base != f"{asset}.png":
            (ROOT / "textures" / f"raw_{name}_{base.split('_')[-1]}").write_bytes(z.read(n))
            print(name, base)
