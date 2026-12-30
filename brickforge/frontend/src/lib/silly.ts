// What it says while it thinks. A big bag of lines, plus lines clicked together from parts. Nothing comes back before the whole bag has been used.
const LINES = `Dang it, stepped on a LEGO. Hold on...
Hopping on one foot. Same LEGO.
Digging through the bin for that ONE piece
It was right here a second ago
Prying two flat plates apart with my teeth
Lost a fingernail to a 1x2 plate
Found it! Nope. Wrong shade of grey
Asking the brick separator for advice
Checking under the couch
The dog has it. The dog definitely has it
Shaking the box like that ever helped
Sorting by color. Regretting it
Sorting by shape. Regretting that too
Skipped step 14. Going back to step 14
Counting studs on my fingers. Out of fingers
Wait, I built that part backwards
Taking off nine bricks to fix one
Somebody chewed on this one
Reading the instructions upside down
What instructions?
Bag 7 before bag 1. Living dangerously
There is always one piece left over. Always
Blowing dust off a 1987 brick
Vacuum cleaner spotted. Protecting the pile
Hiding the good bricks from the kids
Two pieces stuck together since 1994
Making the click noise with my mouth
Click. Click. Click. Oh yeah
That was not a click. That was a crunch
Trading three slopes for one good hinge
Putting tiny hair on tiny heads
Looking for a left hand. They're all right hands
Someone put the legs on backwards again
Minifig meeting. Everybody is smiling. Suspicious
Holding it up to the light. Yup, that's a brick
Is this black or dark blue? It's never black
Dumping the whole tub on the floor. Sorry
Kneeling on a wheel axle
Barefoot at midnight. Wish me luck
Rubber band's gone. Of course it is
Building a bigger box for the leftover bricks
Straightening one crooked tile for six minutes
Pretending the wobble is a feature
It's not falling. It's leaning
Adding a flag. Everything needs a flag
Adding flames. It's faster now
Giving it headlights just because
Making the spaceship noise. Pshhhhew
Chewing the instructions. Tastes like step 32
Snapping the roof on. Forgot the guy inside
Opening the wheel bag. It smells amazing
Asking a minifig. He just smiled at me
Holding my breath for the last piece
Do not sneeze. Do NOT sneeze
Sneezed. Starting that corner over
One stud to the left. No, MY left
Who puts a 1x1 plate in carpet
Carpet: 1. Me: 0
Unsticking a sticker that went on crooked
Pretending I like putting on stickers
Fishing a cheese slope out of my sock
There's one in my shoe too
Bribing the brick goblin
Untangling the string piece. Send help
Wheels on. Wheels off. Wheels on
Testing if it survives a drop from the table
It did not survive the drop from the table
Everything is a spaceship if you believe
Needs more greebles
Too many greebles. Kidding. More greebles
Borrowing a brick from the back where nobody looks
Nobody will notice the pink one on the inside
Upgrading the castle to a garage castle
Giving the pirate a mortgage
Taking a coffee break. The cup is a 1x1
My hands are clips. This takes a minute
Bending my knees. Oh right
Popping my head off to look around the corner
Swapping hair for a hard hat. Safety first
Rolling the 2x4s downhill for science
Whispering to the bricks. They like that
Knocking on it. Sounds hollow
Fixing it with one more brick. And one more
The baseplate has a coffee ring. Moving on
Arguing with a hinge
The hinge won
Polishing studs one at a time
Looking for the other half of this door
Door opens the wrong way. Calling it modern
Raiding the bucket labeled 2
Bucket 1 was a trap. It's all wheels
Remembering where I hid the transparent ones
Everything is awesome except this one piece
Almost. Almost. Al... dropped it
It rolled under the fridge. Farewell
Holding six pieces in my mouth. Mmf hmmf
Shouting "WHO TOOK THE LONG AXLE"
I was sitting on the long axle
Building faster. Breathing plastic
Squinting at step 41. That's a smudge, not a brick
Giving the windshield to the horse
The horse looks cool, honestly
Bricks don't lie. Bricks do hide
Turning it around. Oh, THAT'S the front
Knee found another one. Thanks, knee
Clocking in. My time card is a 1x2 tile
Two more bricks. I said that an hour ago
Buffing out the tooth marks
Teaching a 2x4 to be a dinosaur
Dinosaur says no. Trying again
Doing the math in studs
Carry the one... stud
Unlocking the emergency stash of 2x2s`.split("\n");
const DID = ["Looking for", "Tripped over", "Negotiating with", "Politely asking", "Chasing", "Borrowing", "Dusting off", "Hiding from", "High-fiving", "Arm wrestling", "Losing an argument with", "Rescuing", "Waking up", "Bribing", "Double-checking", "Whispering to", "Sword fighting", "Apologizing to"];
const WHAT = ["a 2x4 brick", "a cheese slope", "one very smug hinge", "a wheel with no tire", "a tire with no wheel", "the last grey plate", "a headless minifig", "a ponytail with no head", "a tiny croissant", "a 1x1 round tile", "a pirate's wooden leg", "the brick separator", "a windshield", "a rogue stud", "a very tired baseplate", "a plastic parrot", "an axle two studs too long", "a dragon wing", "somebody's tiny coffee mug", "a door with no house"];
const WHERE = ["", " in the carpet", " behind the couch", " at the bottom of the bucket", " inside bag 4", " under my foot", " in the wrong color", " for the third time", " with no hands", " before step 12", " while the vacuum is running", " in the dark"];
const KEY = "brickforge-silly";
let bag: number[] = [], mixed = new Set<string>();
const shuffle = (a: number[]) => { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; } return a; };
try { bag = (JSON.parse(localStorage.getItem(KEY) ?? "[]") as number[]).filter((k) => k < LINES.length); } catch { /* a fresh bag */ }
const one = (a: string[]) => a[Math.floor(Math.random() * a.length)];
export function silly(): string {
  if (Math.random() < 0.35) for (let k = 0; k < 20; k++) { const s = `${one(DID)} ${one(WHAT)}${one(WHERE)}`; if (!mixed.has(s)) { mixed.add(s); return s; } }
  if (!bag.length) bag = shuffle(LINES.map((_, k) => k));
  const s = LINES[bag.pop()!];
  try { localStorage.setItem(KEY, JSON.stringify(bag)); } catch { /* it may repeat after a reload */ }
  return s;
}
