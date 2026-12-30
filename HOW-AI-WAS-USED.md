# How AI was used

**Short version: AI wrote most of the code. I ran the job.** Not gonna hide it, that's the whole point of the project.

## Who did what

| Who | Job |
|---|---|
| **Me** | The ideas, the calls, the hardware, the testing, and a whole lot of "nope, do it again". I don't hand-edit the AI's code. If it's wrong, it goes back through the crew. |
| **Claude Code** | Plans the jobs, writes code, reviews what the others built |
| **Antigravity (Google)** | Builds jobs right on the boxes |
| **Google AI Studio** | Wrote a lot of the early code from job cards |
| **Gemini, free tier** | Second opinions and bulk reading, behind a filter that swaps out private stuff first |
| **Local models (Qwen)** | Jeebes' brain, long grinding jobs, small fixes. They run in my house. |

## How I keep it honest

1. The builder never grades itself. A separate check script does.
2. If the builder touches that script, it's an automatic fail. The runner compares fingerprints before and after.
3. Two failed tries and the job stops and waits for a better plan.
4. No evidence, no green light.

## Does it work the first time?

Mostly. Not always. When I counted on 29 December 2026, 292 jobs had passed. 207 of them have one check on file. **78 needed two or more.** Another 9 sat in the failed pile.

So about one in four came back wrong the first time, and a script caught it. If you let AI build stuff with no check, that one in four is sitting in your code right now, dude.

## What's in this repo

The four tools and BrickForge were written by AI for my own stack, then cleaned up by AI for you: private names out, safer defaults in, tests run again on the clean copy. AI helped me write the pages too. The opinions are mine.
