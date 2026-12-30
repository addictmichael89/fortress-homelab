# The crew and the proof rule

**Agents are like new guys on a job site. Good hands. Will absolutely tell you it's done when it isn't.**

## How a job runs

1. The planner writes a brief and a check script.
2. A builder agent does the work.
3. A runner fingerprints the check script before and after. Changed? Fail, no discussion.
4. The runner runs the check. Not the builder.
5. Pass: the goal gets the log as evidence and turns green.
6. Fail: the builder gets the output and one more try. Then it stops and waits for a better plan.

## The lights

| Light | Means |
|---|---|
| Green | Done, and the evidence is really there |
| Amber | Being worked on, or somebody says done and can't prove it |
| Red | Stuck, or it was done and the live check fails now |

On 29 December 2026 the board had 463 goals. 374 were marked done. **355 had their proof in place.** The other 19 stay amber, and some of those are mine.

## Three rules that did the most

- **Work on a copy first.** Live only after the check passes, and with a rollback script sitting next to it.
- **A test doesn't make it true.** We've seen "fixes" pass a test and still be wrong. Somebody has to look at the thing.
- **No looping.** Same fix failed twice? Stop. Write down what you tried.

Take it home: [goal-lights](../tools/goal-lights), [agent-board](../tools/agent-board), [clean-guard](../tools/clean-guard).
