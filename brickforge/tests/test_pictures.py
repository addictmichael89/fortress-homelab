import io

import pytest
from backend import paths
from backend.api import pictures
from fastapi import HTTPException
from PIL import Image


def shot(kind="WEBP", size=(480, 330)):
    f = io.BytesIO()
    Image.new("RGB", size, "red").save(f, kind)
    return f.getvalue()


def test_only_small_webp_pictures_with_plain_names_are_kept(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "PICTURES", tmp_path)
    pictures.keep("3_brick_3001_4.webp", shot())
    assert [p.name for p in tmp_path.iterdir()] == ["3_brick_3001_4.webp"]
    for name, data in (("../x.webp", shot()), ("x.html", shot()), ("a.webp", b"<script>"), ("a.webp", shot("PNG")), ("a.webp", shot(size=(900, 10)))):
        with pytest.raises(HTTPException):
            pictures.keep(name, data)
    assert len(list(tmp_path.iterdir())) == 1


def test_the_oldest_pictures_make_room(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "PICTURES", tmp_path)
    monkeypatch.setattr(pictures, "MOST", 10)
    for n in range(11):
        pictures.keep(f"{n}.webp", shot())
    assert len(list(tmp_path.iterdir())) == 10
