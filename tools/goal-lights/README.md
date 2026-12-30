# goal-lights

**A to-do list that doesn't believe you.** One Python file, no packages.

```bash
export GOALS_FILE=~/GOALS.json
./goal add net "house" "Fix the wifi" "no drops for a week"
./goal net in_progress "swapping the extender"
./goal net done "7 days clean" --evidence ~/logs/wifi.log
./goal list
```

- `DONE` only shows when the evidence file exists right now, or it's a link. Delete the log and the light goes back to `NOT PROVEN`.
- It checks that the proof is **there**. Not that it's **good**. You still gotta look, bub.
- `./goal flag net test "try it on your phone"` marks what's waiting on a human. `./goal flags` lists it.
- `./goal validate` exits 1 when something is done without proof, so you can put it in a script.

Tell your agents: "never mark a goal done without `--evidence`". Then watch how fast the bragging stops.

One writer at a time. There's no lock on the file.

Test: `python3 -m unittest`
