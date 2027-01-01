// The look-up a room answers questions about exxperts from (src/exxperts-guide.ts), on made-up pages and on the ones
// that ship: a part is found by its heading, by the other words people use for it and by what stands in it; "what can't
// you do" and "what is new" are found though every word of them is a small one; what is in no page is said not to be.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { guideAnswer, guideOf, guideParts } from "../src/exxperts-guide.js";
import { GUIDE_QUESTIONS, madeUpWays } from "./prompt-bench/guide-questions.mjs";
import { GUIDE_PLACES } from "../../web-ui/src/guide-places.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const PAGE = `<!-- guide -->
# Notes

What a room writes down.

## Stop a room from taking notes
<!-- ask: turn learning off; keep a chat private -->
<!-- open: room/memory, settings/privacy, no/such/place -->

Press the **Learning** switch at the foot of the [Memory tab](memory.md#tab).

![The switch](images/switch.png)

## Bring a note back

Press **Put back** under Archived notes.

\`\`\`text
## not a heading
\`\`\`

# What exxperts does

## What can exxperts do?
<!-- ask: what can you do -->

It answers and works in rooms.

## What can't exxperts do yet?
<!-- ask: what can you not do -->

It makes no phone calls.

## What is new in this version?
<!-- ask: what's new; what changed -->

Rooms look things up.

## Start a new room

Press New room.
`;
const parts = guideParts("notes.md", PAGE);
assert(parts.map((part) => part.heading).join(" | ") === "Notes | Stop a room from taking notes | Bring a note back | What can exxperts do? | What can't exxperts do yet? | What is new in this version? | Start a new room", `one part for each heading, none inside a code block, got ${parts.map((part) => part.heading).join(" | ")}`);
const stop = parts[1]!;
assert(stop.title === "Notes › Stop a room from taking notes" && stop.open.join() === "room/memory,settings/privacy", `its path, and only places the app has, got ${JSON.stringify(stop)}`);
assert(stop.text === "Press the **Learning** switch at the foot of the Memory tab.", `no picture, no note and no link to a file, got ${JSON.stringify(stop.text)}`);

const guide = guideOf(parts);
for (const [question, heading] of [
	["stop a room from taking notes", "Stop a room from taking notes"],
	["How do I turn off learning?", "Stop a room from taking notes"],
	["archived notes", "Bring a note back"],
	["what can you do", "What can exxperts do?"],
	["What can't you do?", "What can't exxperts do yet?"],
	["what can’t exxperts do", "What can't exxperts do yet?"],
	["what is new", "What is new in this version?"],
	["What's new?", "What is new in this version?"],
] as const) assert(guide.find(question)[0]?.heading === heading, `"${question}" should find "${heading}", got ${JSON.stringify(guide.find(question).map((part) => part.heading))}`);
assert(guide.find("connect my smart fridge").length === 0 && guide.find("").length === 0 && guide.find("how do I").length === 0, "what is in no page finds nothing");

const answer = guideAnswer("stop taking notes", guide);
assert(answer.includes("## Notes › Stop a room from taking notes") && answer.includes(`Opens it: [${GUIDE_PLACES["room/memory"]}](#open/room/memory) [${GUIDE_PLACES["settings/privacy"]}](#open/settings/privacy)`), `an answer names its part and the links that open it, got:\n${answer}`);
assert(guideAnswer("smart fridge", guide).includes("tell the user you don't know of it in exxperts, and name no setting"), "and says plainly that there is nothing");

// The pages that ship: the ones marked as the guide, read as the room reads them.
const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs");
assert(fs.readdirSync(docs).some((name) => name.endsWith(".md")), "the guide ships with the app");
for (const question of ["connect my phone", "speak instead of typing", "set a monthly spending limit", "connect a ChatGPT plan"]) {
	const told = guideAnswer(question);
	assert(told.startsWith("From the guide of exxperts") && told.length < 9_000, `"${question}" finds a part of the shipped guide, of a size a room reads at once, got ${told.length}: ${told.slice(0, 200)}`);
}
// What people ask every day, in their own words: the part that comes back names the place a right answer leads to.
const astray = GUIDE_QUESTIONS.filter(({ say, place }) => { const told = guideAnswer(say); return !place.every((words) => words.test(told)); });
assert(astray.length === 0, `the guide doesn't lead there for: ${astray.map(({ say }) => say).join(" | ")}`);
assert(madeUpWays("Open **Room settings → Smart home**, or Settings > General.").join() === "Room settings → Smart home", "a way to a page that isn't there shows");
console.log("exxperts guide smoke passed");
