"""A set's building books, as LEGO offers them for download: fetched once, then shown page by page."""
from __future__ import annotations

import io
import json
import re
import subprocess
import uuid
from html import unescape
from urllib.parse import unquote

import httpx
from PIL import Image

from backend import paths

HOME = "https://www.lego.com/en-us/service/building-instructions/"
FILE = re.compile(r"https://(?:www\.lego\.com|assets\.prod\.dbix\.i\.lego\.com)/[^\"'\s<>\\]+?\.pdf")
AGENT = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)"}
SHELF = paths.SHARED / "books"
# What is on which page, where somebody has looked it up.
CONTENTS = {("10698-1", "6517266"): [("Camera", 8), ("Digger", 16), ("Frog", 26), ("House", 32), ("Stork", 56), ("Scooter", 62), ("Parts list", 80)],
            ("10698-1", "6517268"): [("Teddy bear", 2), ("Castle", 12), ("City building", 36)]}


def _pages(file) -> int:
    out = subprocess.run(["pdfinfo", str(file)], capture_output=True, text=True).stdout
    found = re.search(r"Pages:\s+(\d+)", out)
    return int(found[1]) if found else 0


def shelf(set_num: str) -> list[dict]:
    """The books that are here already."""
    index = SHELF / set_num / "books.json"
    return json.loads(index.read_text()) if index.exists() else []


BOX = re.compile(r"https://[\w.-]+\.lego\.com/[^\"'\s<>\\]+?/(\d+)_Box\d[^\"'\s<>\\/]*?\.(?:png|jpe?g|webp)", re.I)


def _keep(set_num: str, books: list[dict]) -> None:
    (SHELF / set_num / "books.json").write_text(json.dumps(books))


def look(set_num: str) -> dict:
    """What LEGO's own page has for a set: the picture of its box, and which books there are. The books themselves are fetched when they are opened."""
    folder, number = SHELF / set_num, set_num.split("-")[0]
    seen = folder / "look.json"
    if not seen.exists() and number.isdigit():
        with httpx.Client(follow_redirects=True, timeout=30, headers=AGENT) as web:
            r = web.get(HOME + number)
            if r.status_code not in (200, 404):
                raise httpx.HTTPError(f"LEGO's site answered {r.status_code}")
            said = unescape(r.text) if r.status_code == 200 else ""
            links = [u for u in dict.fromkeys(FILE.findall(said)) if f"/{number}/" in u or re.search(r"/\d{7}\.pdf$", u)][:24]
            books, n = shelf(set_num), 0
            if not books:
                for url in links:
                    name = unquote(url.rsplit("/", 1)[-1])[:-4]
                    safe, bonus = re.sub(r"[^\w-]", "_", name), re.match(rf"{number}_X_(.+)", name)
                    n += not bonus
                    books.append({"id": safe, "title": bonus[1].replace("_", " ") if bonus else f"Book {n}", "bonus": bool(bonus), "pages": 0, "url": url,
                                  "contents": [{"name": a, "page": p} for a, p in CONTENTS.get((set_num, safe), [])]})
            box = next((m[0] for m in BOX.finditer(said) if m[1] == number), None)
            folder.mkdir(parents=True, exist_ok=True)
            if box and (got := web.get(box)).status_code == 200:
                with Image.open(io.BytesIO(got.content)) as im:
                    im.thumbnail((1400, 1400))
                    im.convert("RGBA").save(folder / "box.webp", quality=86)
            _keep(set_num, books)
            seen.write_text(json.dumps({"box": (folder / "box.webp").exists()}))
    return {"box": (folder / "box.webp").exists(), "books": shelf(set_num)}


def open_book(set_num: str, book: str) -> dict | None:
    """One book, fetched if it is not here yet."""
    books = shelf(set_num)
    b = next((b for b in books if b["id"] == book), None)
    if not b or b["pages"]:
        return b
    file = SHELF / set_num / f"{book}.pdf"
    if not file.exists():
        with httpx.stream("GET", b["url"], follow_redirects=True, timeout=120, headers=AGENT) as r:
            part = file.with_suffix(f".{uuid.uuid4().hex[:6]}")
            with part.open("wb") as f:
                for some in r.iter_bytes():
                    f.write(some)
            if r.status_code != 200 or part.open("rb").read(4) != b"%PDF":
                part.unlink()
                return None
            part.replace(file)
    b["pages"] = _pages(file)
    _keep(set_num, [b if x["id"] == book else x for x in shelf(set_num)])
    return b


def fetch(set_num: str) -> list[dict]:
    """All the books of a set."""
    return [got for b in look(set_num)["books"] if (got := open_book(set_num, b["id"]))]


def page(set_num: str, book: str, number: int):
    """One page as a picture, drawn the first time it is opened."""
    if not any(b["id"] == book and 1 <= number <= b["pages"] for b in shelf(set_num)):
        return None
    folder = SHELF / set_num / "pages"
    folder.mkdir(exist_ok=True)
    file = folder / f"{book}-{number}.jpg"
    if not file.exists():
        subprocess.run(["pdftoppm", "-jpeg", "-r", "150", "-f", str(number), "-l", str(number), "-singlefile", str(SHELF / set_num / f"{book}.pdf"), str(file)[:-4]], check=True, timeout=60)
    return file
