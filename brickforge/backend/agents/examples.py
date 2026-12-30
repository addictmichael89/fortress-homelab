"""Good designs to learn from. The designer sees the two that are closest to the wish; tests/test_shaper.py builds every one of them."""
import re

EXAMPLES = [
    ("a batmobile", "car vehicle racer truck batmobile jeep van bus taxi tank tractor train digger drive wheels police fire engine pickup hot rod buggy", """A long low black car with a bright cockpit, stepped bat fins and a jet at the back.
```python
box(0, 0, 0, 6, 1, 18, 0)              # floor pan, long and low
box(1, 1, 1, 4, 1, 7, 0)               # bonnet
box(0, 1, 9, 6, 1, 9, 0)               # wide tail
box(1, 1, 7, 4, 2, 6, 0)               # cabin
box(1, 2, 7, 4, 1, 3, 1)               # blue windscreen and side windows
box(2, 3, 9, 2, 1, 3, 0)               # roof
box(0, 2, 13, 1, 1, 5, 0); box(0, 3, 15, 1, 1, 3, 0); box(0, 4, 17, 1, 1, 1, 0)   # left fin climbs to the back
mirror(6)
box(2, 1, 17, 2, 1, 1, 25)             # jet flame
put(0, 0, 0, 14); put(5, 0, 0, 14); box(2, 1, 1, 2, 1, 1, 14)   # headlights and badge
smooth(0, 1)
wheels(3, 14)
```"""),
    ("a red dragon", "dragon dinosaur monster wings bird bat griffin phoenix eagle parrot owl pterodactyl butterfly bee insect fly", """A red dragon on four legs with a long neck, horns, wings that climb out sideways and a tail that thins out.
```python
box(1, 0, 6, 2, 2, 2, 4); box(1, 0, 12, 2, 2, 2, 4)     # left legs
box(1, 2, 5, 6, 3, 10, 4)              # body
box(2, 2, 5, 4, 3, 1, 14)              # yellow chest
box(3, 5, 4, 2, 3, 3, 4)               # neck stands on the body
box(2, 8, 2, 4, 3, 5, 4)               # head stands on the neck
box(2, 8, 0, 4, 2, 2, 4)               # snout
put(2, 10, 2, 14); put(2, 9, 0, 0)     # eye, nostril
box(2, 11, 5, 1, 2, 1, 15)             # horn
box(-1, 5, 8, 3, 1, 5, 25); box(-4, 6, 8, 4, 1, 4, 25); box(-7, 7, 8, 4, 1, 3, 25)   # left wing: each step lies half on the one before
box(3, 2, 15, 2, 2, 3, 4); box(3, 2, 18, 2, 1, 3, 4); box(3, 3, 20, 2, 1, 1, 25)     # tail
mirror(8)
box(3, 5, 8, 2, 1, 1, 14); box(3, 5, 10, 2, 1, 1, 14); box(3, 5, 12, 2, 1, 1, 14)    # spikes
smooth(4)
```"""),
    ("a puppy", "dog puppy cat animal pet fox bear lion tiger horse cow pig sheep elephant mouse rabbit wolf giraffe hippo zebra teddy monkey panda deer unicorn cute", """A tan puppy with a big head, floppy brown ears, a white snout, a red collar and a tail in the air.
```python
box(1, 0, 2, 2, 2, 2, 19); box(1, 0, 8, 2, 2, 2, 19)    # left legs, with a gap between them
box(1, 2, 2, 4, 3, 8, 19)              # body
box(1, 4, 2, 4, 1, 2, 4)               # collar
box(0, 5, -1, 6, 4, 5, 19)             # big head, on the front of the body
box(1, 5, -2, 4, 2, 2, 15)             # snout reaches into the head
put(2, 6, -2, 0); put(1, 7, -1, 0)     # nose, eye
box(-1, 9, 0, 3, 1, 2, 70); box(-1, 7, 0, 1, 2, 2, 70)   # ear: a flap on the head that hangs down beside it
mirror(6)
box(2, 5, 8, 2, 1, 2, 19); box(2, 6, 9, 2, 2, 1, 19)     # tail
smooth(19)
```"""),
    ("a little house", "house home cottage barn hut shop church school garage building cabin farm station windmill", """A white house with a stepped red roof, a wooden door, blue windows and a chimney.
```python
box(0, 0, 0, 8, 4, 7, 15); box(1, 0, 1, 6, 4, 5, None)  # walls, hollow
box(3, 0, 0, 2, 3, 1, 70)              # door
box(1, 1, 0, 1, 2, 1, 1); box(6, 1, 0, 1, 2, 1, 1)      # front windows
box(0, 1, 3, 1, 2, 2, 1); box(7, 1, 3, 1, 2, 2, 1)      # side windows
box(-1, 4, -1, 10, 1, 9, 4)            # roof: every layer one step in at the front and the back
box(-1, 5, 0, 10, 1, 7, 4); box(-1, 6, 1, 10, 1, 5, 4); box(-1, 7, 2, 10, 1, 3, 4)
box(6, 6, 4, 2, 4, 2, 72)              # chimney grows out of the roof
smooth(4)
```"""),
    ("an apple tree", "tree plant flower bush mushroom palm pine garden forest island cactus nature", """An apple tree with a round crown on a brown trunk, standing on a patch of grass.
```python
box(1, 0, 1, 6, 1, 6, 10); box(2, 1, 2, 4, 1, 4, 10)    # grass, with a mound on top that ties it together
box(3, 2, 3, 2, 3, 2, 70)              # trunk
ball(3.5, 7, 3.5, 3.6, 2.7, 3.6, 2)    # crown
put(1, 6, 1, 4); put(6, 7, 1, 4); put(3, 8, 0, 4); put(0, 7, 5, 4); put(7, 7, 4, 4)     # apples in the leaves
put(1, 1, 2, 14); put(6, 1, 5, 4)      # flowers
smooth(2)
```"""),
    ("a friendly robot", "robot man person figure knight astronaut soldier alien mech hero wizard snowman santa ninja pirate statue", """A grey robot with blue eyes, a control panel on its chest, arms that hang from the shoulders and an antenna.
```python
box(1, 0, 0, 3, 1, 5, 72)              # left foot
box(1, 1, 1, 2, 3, 3, 71)              # left leg
box(1, 4, 0, 8, 5, 5, 71)              # body
box(-1, 9, 1, 12, 1, 3, 72)            # shoulders lie across the body
box(-1, 5, 1, 2, 4, 3, 71); box(-1, 4, 1, 2, 1, 3, 4)   # arm hangs from the shoulder, red hand
mirror(10)
box(3, 6, 0, 4, 2, 1, 0); put(3, 7, 0, 4); put(4, 7, 0, 14); put(6, 6, 0, 10)           # control panel
box(2, 10, 0, 6, 4, 5, 71)             # head
put(3, 12, 0, 1); put(6, 12, 0, 1); box(4, 10, 0, 2, 1, 1, 0)                           # eyes, mouth
box(4, 14, 1, 2, 1, 2, 72); put(4, 15, 1, 4)                                            # antenna
```"""),
    ("a blue airplane", "plane airplane jet aircraft rocket spaceship shuttle helicopter ufo ship boat submarine sailboat space glider", """A blue airplane with wide white wings, a yellow nose, dark windows and a red tail fin.
```python
box(0, 1, 0, 4, 2, 15, 1)              # fuselage
box(0, 1, 0, 4, 2, 1, 14)              # nose
box(-6, 0, 4, 16, 1, 5, 15)            # wings run under the fuselage in one piece, and it stands on them
box(-4, 1, 5, 4, 1, 3, 15); box(4, 1, 5, 4, 1, 3, 15)   # thicker near the body: a second layer ties the wing together
box(1, 3, 3, 2, 1, 4, 0)               # cockpit window
put(0, 2, 8, 15); put(0, 2, 10, 15); put(3, 2, 8, 15); put(3, 2, 10, 15)                # cabin windows
box(-2, 3, 13, 8, 1, 2, 15)            # tail wings
box(1, 4, 12, 2, 1, 3, 4); box(1, 5, 13, 2, 2, 2, 4)    # fin
box(1, 0, 13, 2, 1, 1, 0)              # tail skid
smooth(1, 0, 4)
```"""),
    ("a castle", "castle tower fort fortress palace gate wall bridge lighthouse temple pyramid skyscraper stadium", """A grey castle with four towers under red caps, notched walls, a wooden gate and a flag.
```python
box(0, 0, 0, 13, 4, 10, 71); box(1, 0, 1, 11, 4, 8, None)          # walls, hollow
for x in range(3, 10, 2):
    put(x, 4, 0, 71); put(x, 4, 9, 71)                              # notches
for x in (0, 10):
    for z in (0, 7):
        box(x, 0, z, 3, 6, 3, 71)                                   # corner tower
        put(x + 1, 4, 0 if z == 0 else 9, 0)                        # slit window
        box(x, 6, z, 3, 1, 3, 4); put(x + 1, 7, z + 1, 4)           # red cap
box(5, 0, 0, 3, 3, 1, 70)                                           # gate
box(1, 8, 1, 1, 2, 1, 72); box(1, 9, 1, 3, 1, 1, 14)                # flag
smooth(4)
```"""),
]


def closest(wish: str, n=2) -> list[tuple[str, str]]:
    """The examples that share most words with a wish; a walking animal and a car when none do."""
    words = {w.rstrip("s") for w in re.findall(r"[a-z]+", wish.lower())}
    near = sorted(EXAMPLES, key=lambda e: -sum(any(w == t or len(w) > 4 and (w in t or len(t) > 3 and t in w) for t in e[1].split()) for w in words) + (0 if e[0] in ("a puppy", "a batmobile") else 0.5))
    return [(e[0], e[2]) for e in near[:n]]
