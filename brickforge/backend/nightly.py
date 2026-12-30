"""What BrickForge does at night (systemd: brickforge-nightly.timer): new pieces for the Creative bucket, and practice for the LEGO adapter.

    python -m backend.nightly [--practice N]
"""
import argparse
import random
import time
from datetime import date

from backend.agents import builder, shaper
from backend.api import app, assets, studio
from backend.ledger import bucket, db

THINGS = ("batmobile", "dragon", "steam train", "pirate ship", "rocket", "race car", "owl", "cat", "dinosaur", "robot", "tractor", "windmill", "treehouse", "penguin", "submarine", "helicopter", "castle gate", "snowman", "turtle",
          "crab", "lion", "horse", "monster truck", "lighthouse", "igloo", "space shuttle", "mushroom house", "bridge", "elephant", "fox", "shark", "giraffe", "pickup truck", "bulldozer", "church", "well", "sailboat", "parrot",
          "bear", "campfire", "police car", "ice cream cone", "guitar", "teapot", "throne", "skull", "pumpkin", "christmas tree", "bus", "frog", "duck", "ufo", "tank", "barn", "bee")
LOOKS = ("small", "tiny", "chunky", "colourful", "cute", "sleek", "sturdy", "cartoon", "realistic", "old")


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--practice", type=int, default=10)
    a = a.parse_args()
    con = db.connect()
    db.init(con)
    got = bucket.fill(con)
    if got:
        print(f"{got['theme']}: {got['kinds']} new kinds, {got['pieces']} pieces: {', '.join(got['names'])}", flush=True)
        bad = {p: why for lod in (0, 1) for p, why in assets.bake(got["ldraw"], lod).items()}
        print(f"  baked {len(got['ldraw']) - len(bad)} of {len(got['ldraw'])} shapes", *(f"\n  {p}: {why}" for p, why in bad.items()), flush=True)
    rnd, fine = random.Random(date.today().isoformat()), 0
    for thing in rnd.sample(THINGS, min(a.practice, len(THINGS))):
        wish, began = f"a {rnd.choice(LOOKS)} {thing}", time.time()
        try:
            shaper.design(wish, con, studio.pool_for(con, None, []), "any", app.six_views, lambda *_: None, source="practice")
            fine += 1
            print(f"  {wish}: built, {time.time() - began:.0f} s", flush=True)
        except builder.NoAnswer as e:
            print(f"  {wish}: {e}", flush=True)
    good = con.execute("SELECT COUNT(*) FROM designs WHERE ok=1").fetchone()[0]
    print(f"Practice: {fine} of {a.practice} built. {good} proven designs saved so far.", flush=True)


if __name__ == "__main__":
    main()
