"""Pictures for menus: taken by the first browser that needs one, kept here for all of them."""

import io
import os
import re
import tempfile

from fastapi import HTTPException
from PIL import Image

from backend import paths

NAME = re.compile(r"[\w.-]{1,180}\.webp")
LARGEST = 300_000
MOST = 20_000  # about 300 MB; past that the ones taken longest ago go


def keep(name: str, data: bytes) -> None:
    if not NAME.fullmatch(name) or len(data) > LARGEST:
        raise HTTPException(400, "Not a picture of ours.")
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.format != "WEBP" or max(im.size) > 640:
                raise ValueError("wrong kind or size")
            im.load()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as e:
        raise HTTPException(400, "Not a picture of ours.") from e
    paths.PICTURES.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=paths.PICTURES, delete=False) as f:
        f.write(data)
    os.replace(f.name, paths.PICTURES / name)
    kept = list(paths.PICTURES.glob("*.webp"))
    if len(kept) > MOST:
        for old in sorted(kept, key=lambda p: p.stat().st_mtime)[: MOST // 10]:
            old.unlink(missing_ok=True)
