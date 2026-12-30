# BrickForge

**I wanted to know what I could build with the bricks I already own. Then it got out of hand, man.**

A brick-building studio in your browser, on your own machine. No account, no cloud.

![A castle on a base drawn from one sentence](../pictures/brickforge-castle.jpg)

## Get it going

You need Linux, git, curl, unzip, Python 3.14, Node 22 or newer, [Blender](https://www.blender.org/) and about 3 GB of room. Then:

```bash
./setup.sh     # downloads the parts and lists, builds the page
./start.sh     # then open http://localhost:9390
```

Setup takes a few minutes, it's a lot of bricks. You can run it again any time, it keeps what it has.

## First five minutes

1. **Add a set** you own (the number on the box). Now it knows your bricks.
2. **Kits > Open file** takes LDraw (`.ldr`, `.mpd`), Studio (`.io`) and LEGO Digital Designer (`.lxf`) files.
3. **Assemble**: a little brick guy named Jeebes puts it together in front of you. **Build it**: you do.
4. The orange feet, bottom right: now you ARE Jeebes. Walk, fly, go fetch the pieces.

## The part I like

Nothing gets to just say "yep, that holds". A plain old program checks every build for overlaps, loose joints and gravity. Bricks don't care how confident you are.

## Want it to build from words?

That part needs a language model on your side, anything that speaks the OpenAI chat format:

```bash
BRICKFORGE_LLM=http://127.0.0.1:8000/v1/chat/completions ./start.sh
```

I run Qwen at home. Without a model everything else still works, Jeebes just has less to say.

## What's not in the box

- **No kits.** Plenty of model files out there don't say if I can pass them on. Bring your own.
- **No phone app** yet. That one's wired into my house.
- **No password.** Keep it on your home network, never on the open internet.
- Building straight from a printed instruction book isn't there yet. And it's good at shapes, bad at building tricks.

`.venv/bin/python -m pytest -q` runs the tests. Some get skipped, they need kits I can't ship.

## Thanks to

[LDraw.org Parts Library](https://library.ldraw.org/) (part shapes, CC BY 4.0), [Rebrickable](https://rebrickable.com/downloads/) (sets and colours), [Skridtvis](https://github.com/Skridtvis/skridtvis) (the physics base, Apache 2.0), [Poly Haven](https://polyhaven.com/) and [ambientCG](https://ambientcg.com/) (light and surfaces, CC0). Setup downloads all of it from them, none of it sits in here.

LEGO® is a trademark of the LEGO Group of companies which does not sponsor, authorize or endorse this project.
