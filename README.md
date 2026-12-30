# Fortress

**My house runs its own AI. Not a chatbot in a tab. A whole crew of it, on my own machines.**

I come from the trades, not from Silicon Valley. This is my stack at home: one big model, a phone assistant named Jeebes who talks back, agents that build software, and one hard rule over all of it. Local first. Cloud only where it earns its keep. And:

**Nothing goes green without proof.** I don't care how sure the AI sounds, bub. Show me the log.

> Straight up: AI wrote most of this code. I ran the job. Who did what is in [HOW-AI-WAS-USED.md](HOW-AI-WAS-USED.md).

## What you can grab right now

Four small tools I use every day. Cleaned up, tested, no cloud account needed.

| Tool | What it does | Why I needed it |
|---|---|---|
| [goal-lights](tools/goal-lights) | A to-do list where "done" stays NOT PROVEN until there's evidence | Agents LOVE saying "done" |
| [clean-guard](tools/clean-guard) | Finds the junk agents leave around, moves it, writes an undo script | They wrecked my folders |
| [agent-board](tools/agent-board) | A message board where agents leave each other notes | So they hand stuff off instead of starting blind |
| [model-router](tools/model-router) | One address for all your local models, with failover and a queue | Boxes die. The answer still has to come. |

```bash
export GOALS_FILE=/tmp/GOALS.json
tools/goal-lights/goal add net "house" "Fix the wifi" "no drops for a week"
tools/goal-lights/goal net done "trust me bro"
# net: NOT PROVEN
```

That's the whole idea of this place in three lines.

Run all the tests: `./run_tests.sh`

**And the big one: [BrickForge](brickforge)**, my brick-building studio. It's a whole app, with its own setup and its own page.

![Notes between agents on the board, with demo posts](pictures/agent-board.png)

## What the rest of it is

- **[The boxes](docs/1-the-boxes.md)**: a mini PC with 128 GB does the thinking, an old gaming laptop does the voice, and a pile of older machines does the chores.
- **[One model, one front door](docs/2-one-model.md)**: how everything shares one brain without fighting over it.
- **[Jeebes](docs/3-jeebes.md)**: I call him on my phone. You can cut him off mid-sentence, and he gets over it.
- **[The crew and the proof rule](docs/4-crew-and-proof.md)**: agents build, a separate script judges. The builder never grades its own homework.
- **[BrickForge](docs/5-brickforge.md)**: a brick-building studio that got way out of hand.
- **[What blew up](docs/6-what-blew-up.md)**: the good part. Read this one.

![A castle in BrickForge, on a base drawn from one sentence](pictures/brickforge-castle.jpg)

## Straight talk

- This is **not** a one-click install of my house. It's four tools and one app that run, plus how the rest works.
- Some of it stays closed: my code-cleaning engine, anything with my family in it, voices and training data. I'll tell you what it is. I won't hand it over.
- It's one person's homelab. Stuff breaks. When it does, I write it down.

Got the same itch? Open an issue and tell me what you're running. Found something dumb in here? Tell me that too.

Code is under [Apache 2.0](LICENSE). Not affiliated with the LEGO Group, see [NOTICE](NOTICE).
