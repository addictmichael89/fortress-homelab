"""Part shapes LDraw has not made official yet (https://library.ldraw.org, CC BY 4.0): fetched as one file and put beside the official ones, never over them."""
from __future__ import annotations

import io
import json
import re
import sys
import zipfile
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend import paths  # noqa: E402

URL = "https://library.ldraw.org/library/unofficial/ldrawunf.zip"
NOTE = paths.LDRAW.parent / "unofficial.json"           # which files here came from there, so that a newer drawing replaces the older one


def put(data: bytes) -> dict[str, int]:
    mine, n = set(json.loads(NOTE.read_text())) if NOTE.exists() else set(), {"new": 0, "renewed": 0, "official": 0}
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for i in z.infolist():
            name = i.filename.lower().replace("\\", "/")
            if not re.fullmatch(r"(?:parts|p)/(?:s/|48/|8/)?[\w-]+\.dat", name) or i.file_size > 30_000_000:
                continue
            file = paths.LDRAW / name
            if file.exists() and name not in mine:
                n["official"] += 1
                continue
            body = z.read(i)
            if file.exists() and file.read_bytes() == body:
                continue
            n["renewed" if file.exists() else "new"] += 1
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(body)
            mine.add(name)
    NOTE.write_text(json.dumps(sorted(mine)))
    return n


if __name__ == "__main__":
    print(put(Path(sys.argv[1]).read_bytes() if sys.argv[1:] else httpx.get(URL, timeout=300, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"}).raise_for_status().content))
