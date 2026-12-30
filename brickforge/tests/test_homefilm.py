import io
import subprocess

import pytest
from PIL import Image

from backend import paths
from backend.api import homefilm
from backend.ledger.ledger import LedgerError

SPOT, BUILD = {"x": 0.7, "y": 0.5, "r": 0.05}, {"x": 0.45, "y": 0.6, "r": 0.2}


def test_the_real_one_takes_the_place_of_the_built_one():
    see = homefilm.shots(Image.new("RGB", (4000, 3000)), SPOT, BUILD, (1920, 1080))
    left, top, right, low = see(0)
    assert (0.7 * 4000 - left) / (right - left) == pytest.approx(0.45) and (0.5 * 3000 - top) / (low - top) == pytest.approx(0.6)
    assert 0.05 * 4000 / (right - left) == pytest.approx(0.2)            # as wide as it was on the screen
    assert see(1)[0] == pytest.approx(0) and see(1)[2] == pytest.approx(4000)
    for spot in ({"x": 0, "y": 0, "r": 0.5}, {"x": 1, "y": 1, "r": 0.01}):       # never past the edge of the photo
        for k in range(11):
            a, b, c, d = homefilm.shots(Image.new("RGB", (1000, 3000)), spot, BUILD, (1920, 1080))(k / 10)
            assert a >= 0 and b >= 0 and c <= 1000.001 and d <= 3000.001 and (c - a) / (d - b) == pytest.approx(16 / 9)


def test_a_film_is_cut_and_nothing_stays_behind(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "PROJECTS", tmp_path / "projects")
    photo = io.BytesIO()
    Image.new("RGB", (900, 700), (0, 0, 250)).save(photo, "JPEG")
    assert homefilm.keep_photo("p1", photo.getvalue())["photo"]
    with pytest.raises(LedgerError):
        homefilm.keep_photo("p1", b"no picture")
    raw = tmp_path / "reel" / "raw"
    raw.parent.mkdir()
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=320x180:d=4:r=15", "-f", "matroska", str(raw)], check=True)
    film = homefilm.make("p1", "a" * 12, raw, 3.0, True, BUILD, SPOT, None, lambda *a: None)
    said = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height:format=duration", "-of", "csv=p=0", str(film)], capture_output=True, text=True).stdout.split()
    assert said[0] == "1080,1920" and float(said[1]) == pytest.approx(4 + homefilm.MELT + homefilm.LOOK + homefilm.BACK + homefilm.REST, abs=0.3)
    end = subprocess.run(["ffmpeg", "-loglevel", "error", "-sseof", "-0.2", "-i", str(film), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    assert end[2] > 200 > end[0] and not raw.parent.exists()
