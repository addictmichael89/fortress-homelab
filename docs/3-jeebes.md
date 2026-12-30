# Jeebes

**He's the guy who lives in my stack. I call him, he answers, he does the thing.**

## What he does

- Real voice calls from an app on my phone. You can cut in and he stops talking.
- He can look through the phone camera and tell you what he sees.
- He looks things up, checks on my servers, starts jobs, takes notes.
- He's supposed to take orders from my voice only. That one's new and still being tested on real calls.

## How it works, basically

1. Phone sends sound to the big box.
2. One small model turns it into text. Another piece decides when you're done talking.
3. The main model thinks, and calls tools if it needs to.
4. The laptop turns the answer into speech, one line at a time, so he starts talking before the whole answer is done.

## What I learned the hard way

- **Recorded filler is creepy.** We had canned "hmm" and "on it" clips. Random weird stuff that made no sense. Gone. Now he says something only when something is really happening.
- **He'd do the thing and never say so.** A timer was cancelling the very request it was holding. It looked like a dumb model. It was a dumb timer.
- **He claimed work he never started.** So now code starts the job, not the model. If code didn't start it, he can't say it's running.

Still not finished. A line of speech took about 3 seconds last time I measured, and it used to be under one. The code stays home for now, because it's tangled up with my family's voices and faces.
