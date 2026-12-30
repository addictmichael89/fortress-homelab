# One model, one front door

**Everything in my house asks one address for a brain. It doesn't know or care which box answers.**

## Why just one big model

I used to run a bunch. One for code, one for pictures, one for talking. They kept shoving each other out of memory, and every swap meant waiting.

So now one mid-size model (a 35B mixture-of-experts Qwen that only uses a small slice of itself per word) does code, chat and pictures. On my little 12-task coding check it got 12 of 12, about 31 tokens a second. That's a small test, not a trophy.

## The front door

1. A program asks for a job type: `fast`, `brain`, `coder`. Not a model name.
2. The router looks at who's alive and who has a free seat.
3. Box is dead, sends an error, or hands back an empty answer? It asks the next one.
4. Everybody's busy? You wait in line. People go first, background jobs last.
5. Somebody's gaming on that box? It gets left alone.

You can have it: [tools/model-router](../tools/model-router).

It gets used, too. In the hour we checked, the free cloud tier turned down 256 requests and every one got handed to a local model instead. Which is great, and also a warning: failover hides problems. **Look at the log.**

## Things that made it feel fast

- Feed long prompts in small bites, so one giant job can't freeze everybody else.
- Keep the assistant's long instructions cached. The start of a call went from 7.6 seconds to 0.4.
- Limit how many seats background jobs can hog.
