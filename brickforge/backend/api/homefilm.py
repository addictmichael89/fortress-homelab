"""The film of a set you really own: Jeebes builds it, then the camera goes over to the spot where the real one stands.

The screen films the building. Here that is cut to a length one wants to watch, the finished build melts into the real one on
your own photo, at the same place and size, and the picture pulls back until the whole room is seen.
"""
from __future__ import annotations

import io
import json
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageOps

from backend import paths
from backend.ledger.ledger import LedgerError

FPS, BUILD, MOST = 30, 45.0, 1_500_000_000          # the building takes at most this many seconds in the film
MELT, LOOK, BACK, REST = 1.0, 0.9, 3.6, 2.2         # seconds: into the photo, close by, pulling back, the room
CODE = ["-c:v", "libx264", "-crf", "17", "-preset", "fast", "-pix_fmt", "yuv420p", "-r", str(FPS), "-video_track_timescale", "15360"]


def room(pid: str) -> Path:
    return paths.PROJECTS / pid


def keep_photo(pid: str, body: bytes) -> dict:
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(body))).convert("RGB")
    except (OSError, ValueError, Image.DecompressionBombError) as e:
        raise LedgerError("That is not a picture I can open.") from e
    if min(im.size) < 200:
        raise LedgerError("That picture is too small. Take one of the room.")
    im.thumbnail((5000, 5000))
    room(pid).mkdir(parents=True, exist_ok=True)
    im.save(room(pid) / "home.jpg", quality=93)              # saved anew, so the place it was taken does not come along
    (room(pid) / "home.json").unlink(missing_ok=True)
    return home(pid)


def home(pid: str) -> dict:
    file, spot = room(pid) / "home.jpg", room(pid) / "home.json"
    return {"photo": int(file.stat().st_mtime) if file.exists() else None, "spot": json.loads(spot.read_text()) if spot.exists() else None}


def _ease(t: float) -> float:
    t = min(1.0, max(0.0, t))
    return t * t * t * (t * (6 * t - 15) + 10)


def shots(photo: Image.Image, spot: dict, build: dict, size: tuple[int, int]):
    """The part of the photo that is seen, from close by until the whole room: (left, top, right, bottom) for a time from 0 to 1.
    `spot` is where the real one stands on the photo and `build` where the finished one stands on the screen: middle and half width, as parts of the width and height."""
    (w, h), (pw, ph) = size, photo.size
    wide = min(pw, ph * w / h)                                # the most of the photo that fills the screen
    near = min(wide, max(wide / 9, spot["r"] * pw / max(0.05, build["r"])))
    x, y = spot["x"] * pw, spot["y"] * ph

    def at(t: float) -> tuple[float, float, float, float]:
        k = _ease(t)
        see = near * (wide / near) ** k                       # the same speed to the eye all the way
        tall = see * h / w
        left = (x - build["x"] * see) * (1 - k) + (x - 0.5 * see) * k
        top = (y - build["y"] * tall) * (1 - k) + (y - 0.5 * tall) * k
        left, top = min(max(0.0, left), pw - see), min(max(0.0, top), ph - tall)
        return left, top, left + see, top + tall
    return at


def _run(args: list, **more) -> bytes:
    got = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *map(str, args)], capture_output=True, timeout=1800, **more)
    if got.returncode:
        raise RuntimeError(got.stderr.decode()[-300:])
    return got.stdout


def make(pid: str, job: str, raw: Path, cut: float, tall: bool, build: dict, spot: dict, tune: Path | None, tell) -> Path:
    """Cuts the film. `cut` is the second in which the last brick went in: up to there it is sped up, after it nothing is."""
    size = (1080, 1920) if tall else (1920, 1080)
    work, out = raw.parent, room(pid) / "renders" / f"{job}.mp4"
    out.parent.mkdir(parents=True, exist_ok=True)
    fast, fill = max(1.0, cut / BUILD), f"scale={size[0]}:{size[1]}:force_original_aspect_ratio=increase:flags=lanczos,crop={size[0]}:{size[1]},setsar=1"
    parts = [f"[0:v]trim=0:{cut:.3f},setpts=(PTS-STARTPTS)/{fast:.5f},fps={FPS},{fill}[a]", f"[0:v]trim={cut:.3f},setpts=PTS-STARTPTS,fps={FPS},{fill}[b]", "[a][b]concat=n=2[v]"]
    tell(0, 3)
    _run(["-i", raw, "-filter_complex", ";".join(parts), "-map", "[v]", "-an", *CODE, work / "build.mp4"])
    tell(1, 3)
    last = Image.open(io.BytesIO(_run(["-sseof", "-0.5", "-i", work / "build.mp4", "-update", "1", "-f", "image2pipe", "-c:v", "png", "-"]))).convert("RGB")
    photo = Image.open(room(pid) / "home.jpg").convert("RGB")
    see = shots(photo, spot, build, size)
    enc = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{size[0]}x{size[1]}", "-r", str(FPS), "-i", "-", *CODE, str(work / "home.mp4")], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    end = None
    for k in range(round((MELT + LOOK + BACK + REST) * FPS)):
        t = k / FPS
        far = (t - MELT - LOOK) / BACK
        if far < 1 or end is None:
            end = photo.resize(size, Image.Resampling.LANCZOS, box=see(far)) if 0 < far or end is None else end
        enc.stdin.write((Image.blend(last, end, _ease(t / MELT)) if t < MELT else end).tobytes())
    enc.stdin.close()
    if enc.wait(120):
        raise RuntimeError(enc.stderr.read().decode()[-300:])
    tell(2, 3)
    (work / "list.txt").write_text("file 'build.mp4'\nfile 'home.mp4'\n")
    args = ["-f", "concat", "-safe", "0", "-i", work / "list.txt"]
    if tune:
        long = min(cut, BUILD) + _seconds(raw, cut) + MELT + LOOK + BACK + REST
        args += ["-stream_loop", "-1", "-i", tune, "-map", "0:v", "-map", "1:a", "-map_metadata", "-1", "-af", f"afade=t=in:d=0.6,afade=t=out:st={long - 2.8:.2f}:d=2.8", "-c:a", "aac", "-b:a", "192k", "-t", f"{long:.2f}"]
    _run([*args, "-c:v", "copy", "-movflags", "+faststart", out.with_suffix(".part.mp4")])
    out.with_suffix(".part.mp4").replace(out)
    shutil.rmtree(work, ignore_errors=True)
    return out


def _seconds(raw: Path, cut: float) -> float:
    """What the camera filmed after the last brick."""
    got = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(raw.parent / "build.mp4")], capture_output=True, text=True, timeout=60).stdout.strip()
    return max(0.0, float(got or 0) - min(cut, BUILD))
