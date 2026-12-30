# What blew up

**If somebody shows you a homelab with no failures in it, they're selling something.**

**The AI made up history and stamped it "Verified".** An early research report had a carbon date in it with no source at all. Looked great. Totally invented. Now every claim has to point at a note, and code checks that the source really says it. That still doesn't prove the source is right.

**The main box kept dying.** Five times in one night. First guess was heat. Then it died at 41 C doing nothing. We tried power modes, a speed cap, pulling cables and a dock. We changed more than one thing on the same day, so when it settled down nobody could say which one did it. Dumb. **Change one thing at a time.**

**"Everything's down!" Nope.** All my apps died on the phone, so I rebooted the box. For nothing. The box was fine. The phone's network path was bad. Check the road before you blame the house.

**A wifi extender was stealing addresses.** Boxes fell off the network for hours. Not the AI. Not Linux. A cheap extender telling everybody it was them.

**A nightly trainer that trained nothing.** An old training script never even loaded a model, and a different model was answering its test. So it looked fine. Another one could save a file full of garbage numbers and then keep starting from it.

**Tests wrote into the real data.** Of course they did. Now the test setup blocks it.

**The agents wrecked my folders.** Backups of backups, half-finished experiments everywhere. That's where [clean-guard](../tools/clean-guard) came from.

## If you only take one thing

Every one of these looked fine from the outside. That's why it's proof or nothing around here.
