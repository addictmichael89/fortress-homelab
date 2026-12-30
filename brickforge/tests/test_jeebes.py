"""LEGO Jeebes: his clothes are kept, his own builds are small and leave nothing behind, and he never speaks with another voice."""
import json
from json import dumps

import httpx
import pytest

from backend import paths
from backend.agents import jeebes


def test_clothes_are_kept_and_nothing_else(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "DATA", tmp_path)
    assert jeebes.wearing() == {}
    jeebes.wear({"hat": "3901", "torso": 4, "legs": -3, "face": "../x", "rubbish": "y"})
    assert jeebes.wearing() == {"hat": "3901", "torso": 4}


def test_his_own_builds_are_small_and_need_no_new_files(con, tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "GLB", tmp_path)
    (tmp_path / "3001.lod1.glb").touch()
    con.execute("DELETE FROM kits")
    for title, pieces, parts in (("small", 40, {"3001": 40}), ("big", 200, {"3001": 200}), ("needs moulding", 40, {"3001": 39, "3002": 1})):
        con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print) VALUES (?, 'x', 'x', ?, 'x', ?, ?, ?)", (title, title, title, pieces, json.dumps(parts)))
    assert [t for _, t in jeebes.idea(con)] == ["small"]


@pytest.mark.parametrize("engine, sound", [("fedora-chatterbox-turbo", b"RIFF"), ("kokoro", None)])
def test_only_his_own_voice(engine, sound, monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: httpx.Response(200, content=b"RIFF", headers={"x-tts-backend": engine}, request=httpx.Request("POST", "http://x")))
    assert jeebes.voice("hello") == sound


def test_a_line_is_words_only():
    assert jeebes._tidy('<think>hm</think>"Ope!" *jumps* (waves) Let me   help 🧱') == "Ope! Let me help"


@pytest.mark.parametrize("said, ok", [("233 bricks and counting", True), ("I am 42 percent done", True), ("23 percent done", False), ("Twenty-three percent done", False), ("Nice hair", True)])
def test_he_names_only_numbers_he_was_told(said, ok):
    assert jeebes.true(said, "- 233 of 552 bricks are in, 42 percent") == ok


def test_he_does_not_say_the_name_all_the_time():
    assert [jeebes.nameless(t) for t in ("Hey Builder, look at this.", "I did it, Builder!", "Nice wheels. Builder, watch.", "That is Builder's car.")] == ["Hey, look at this.", "I did it!", "Nice wheels. Watch.", "That is Builder's car."]


def test_his_studio_keeps_everything_he_can_wear():
    look = {"hat": "93563", "chin": "15501", "glasses": "round", "marks": ["scar", "../x", 3], "pierce": ["nose"], "inkRight": "anchor", "worn": "50231c01", "wornColor": 4, "held": "3899", "box": "no"}
    assert jeebes.wear(look) == {"hat": "93563", "chin": "15501", "glasses": "round", "marks": ["scar"], "pierce": ["nose"], "inkRight": "anchor", "worn": "50231c01", "wornColor": 4, "held": "3899"}
    assert jeebes.wearing()["pierce"] == ["nose"]


def test_a_photo_only_gives_things_he_owns(monkeypatch):
    """Whatever numbers the model answers, he ends up in parts from his own wardrobe, and his studio keeps them."""
    asked = []

    def answer(n):
        def post(url, json=None, **_):
            form = json["response_format"]["json_schema"]["schema"]["properties"]
            asked.append(form)
            got = {"person": True, "seen": "somebody"} | {k: ([v["items"]["enum"][n % len(v["items"]["enum"])]] if v["type"] == "array" else v["enum"][n % len(v["enum"])]) for k, v in form.items() if k not in ("person", "seen")}
            return httpx.Response(200, request=httpx.Request("POST", url), json={"choices": [{"message": {"content": dumps(got)}}]})
        return post
    closet = jeebes._closet()
    owned = {n for n, *_ in closet["hair"] + closet["hats"]}
    for n in range(60):
        monkeypatch.setattr(jeebes.httpx, "post", answer(n))
        look = jeebes.like(b"RIFF")
        assert look["hat"] in owned and look["chin"] in {"", *(b for b, *_ in closet["beards"])}
        assert jeebes.wear(look) == look
    assert asked[0]["hair"]["enum"][-1] == str(len(jeebes.CUT))


def test_a_photo_with_nobody_on_it(monkeypatch):
    monkeypatch.setattr(jeebes.httpx, "post", lambda url, **_: httpx.Response(200, request=httpx.Request("POST", url), json={"choices": [{"message": {"content": '{"person": false}'}}]}))
    assert jeebes.like(b"RIFF") is None


def test_every_colour_he_can_choose_exists():
    """A colour that is not in the palette is drawn grey, and nobody has a grey skin."""
    from backend.api import assets
    there = assets.palette()
    assert not {c for shades in (jeebes.SKIN, jeebes.HAIR, jeebes.CLOTH) for c in shades.values()} - set(there)
