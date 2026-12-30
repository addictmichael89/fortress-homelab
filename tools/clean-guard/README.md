# clean-guard

**Sweeps up after AI agents. Moves files, never deletes them, and writes the undo.** Linux, one Python file, no packages.

```bash
./clean-guard            # first run remembers what belongs in your home folder, then only shows what it would move
./clean-guard --apply    # moves it to ~/.agent-scratch/unsorted/<date>/
bash ~/.agent-scratch/unsorted/<date>/undo.sh    # oops, put it back
```

It goes after `*.bak*`, `*.orig`, `*.old`, `*~`, `*.before-*`, and new loose files at the top of your home folder.

It leaves alone: anything touched in the last 2 hours, files a program has open, links, hidden folders, and paths named in systemd or cron.

**Read the list before you use `--apply`.** If you keep `.bak` files on purpose, this thing doesn't know that.

Want it every hour? Once you trust the list, put it in cron: `0 * * * * /path/to/clean-guard --apply`

Test (in a pretend home folder): `python3 -m unittest`
