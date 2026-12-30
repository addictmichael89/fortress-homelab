"""Official set models from the LDraw Official Model Repository (CC BY 4.0, https://library.ldraw.org/omr)."""
from __future__ import annotations

import html
import json
import re
import urllib.request

from backend import paths
from backend.ledger.ledger import LedgerError

SITE = "https://library.ldraw.org"


def _get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "BrickForge/1.0"}), timeout=40) as r:
        return r.read()


def index() -> dict[str, dict]:
    file = paths.OMR / "index.json"
    return json.loads(file.read_text()) if file.exists() else {}


def models(set_num: str) -> list[dict]:
    """The model files of a set, downloaded once and then read from disk."""
    entry = index().get(set_num)
    if not entry:
        return []
    folder = paths.OMR / re.sub(r"[^\w.-]", "_", set_num)
    if not (folder / "done").exists():
        page = html.unescape(_get(f"{SITE}/omr/sets/{entry['site_id']}").decode("utf-8", "replace"))
        found = sorted(set(re.findall(r"/media/omr_models/(\d+)/([\w.\- ]+)\.png", page)))
        if not found:
            raise LedgerError(f"The LDraw repository lists {set_num} but shows no model file for it.")
        folder.mkdir(parents=True, exist_ok=True)
        for number, name in found:
            data = _get(f"{SITE}/media/omr_models/{number}/{name.replace(' ', '%20')}.mpd")
            if not data.lstrip(b"\xef\xbb\xbf \r\n").startswith(b"0"):
                raise LedgerError(f"The file for {name} is not an LDraw model.")
            (folder / f"{name}.mpd").write_bytes(data)
        (folder / "done").touch()
    out = []
    for f in sorted(folder.glob("*.mpd")):
        text = f.read_text("utf-8", "replace")
        about = next((ln[2:].strip() for ln in text.splitlines()[1:4] if ln.startswith("0 ") and not re.match(r"0 (FILE|Name:|Author)", ln)), f.stem)
        author = re.search(r"^0 Author:\s*(.+)$", text, re.M)
        out.append({"file": f.name, "path": str(f), "title": about, "author": author[1].strip() if author else ""})
    return out
