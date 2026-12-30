# The boxes

**You don't need a data center. You need one good box and a bunch of stuff people throw out.**

| Box | Its job |
|---|---|
| Mini PC, Ryzen AI Max+ 395, 128 GB shared memory | The brain. Runs the main model and most of the services |
| Gaming laptop, RTX 3060 | Jeebes' voice, and the pretty pictures for BrickForge |
| Old Mac Pro tower | Research library and small helper models |
| Retired office PCs and mini PCs | Math jobs, judging, spare hands |
| Two Proxmox servers | Sandbox and house services. **Both are off right now**, and the big box covers for one |

## What I'd tell you before you spend a dime

- **Memory beats speed.** A slower box that fits the whole model beats a fast card that doesn't.
- **One job per small box.** The laptop card ran out of memory when it had to do two.
- **Heat is real.** My laptop card hits 87 C about 20 seconds into rendering, so films take breaks: stop at 84, go again at 78.
- **Plan for a box to vanish.** They do. That's why the [router](../tools/model-router) exists.
