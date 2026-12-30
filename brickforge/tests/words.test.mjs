// Run: node --test tests/words.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { asked } from "../frontend/src/lib/words.ts";

const FORD = ["2022 Ford GT"], LUIGI = ["Mario Kart – Luigi & Mach 8"];
const say = (want, names, ...lines) => { for (const l of lines) assert.equal(asked(l, names), want, l); };
test("the build that stands there", () => {
  say("build", FORD, "build it", "Hey Jeebes, build this!", "can you build the Ford GT?", "build the car", "assemble the kit", "assemble", "put it together", "put the ford back together", "rebuild it", "build my lego set", "build it again from scratch", "take it apart and build it again", "build the ford gt step by step", "build this kit piece by piece", "can you build this ford again, brick by brick?");
  say("build", LUIGI, "build Luigi", "jeebes build me the luigi kart", "put luigi and the mach 8 together");
});
test("something new stays something new", () => {
  say(null, FORD, "build me a duck", "build a castle", "build the castle", "build a car", "make me a sandwich", "build something", "put a hat on", "assemble a duck", "build yourself a house", "don't build it", "make it red", "build it bigger", "build this in red", "build that duck", "build it a garage", "how do you build a wall?");
});
test("only apart, and going on", () => {
  say("apart", FORD, "take it apart", "take the ford apart", "disassemble it", "lay out the pieces", "break it to pieces");
  say("on", FORD, "go on", "keep building", "finish it", "continue");
});
