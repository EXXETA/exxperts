// What the page says over and under the answers of a chat is asked anew at each drawing, many times a second while an
// answer comes in. The texts that stand there already are read once: later drawings read what is new, and no more in a
// long chat than in a short one. Counted in the letters given to patterns, so a slow computer changes nothing.
//
//   npx tsx apps/web-server/scripts/chat-lines-read-once-smoke.ts   (from the repository root)
import assert from "node:assert/strict";
import { filesUnderAnswers } from "../../web-ui/src/components/made-files.js";
import { answersWithNothingOpened, filesNeverMade, saidAgain, saidBeforeOpening, tasksLeft } from "../../web-ui/src/nothing-opened.js";
import { notSoLines } from "../../web-ui/src/said-without-doing.js";

type Items = Parameters<typeof notSoLines>[0];
const ASKED = ["What does the contract say about delivery?", "Write a short text about the bridge.", "Send Ann the plan.", "Save the sums as totals.csv", "Remind me tomorrow at 9 to call Tom.", "Order a pizza on https://shop.example.org for seven"];
const ANSWERED = `The delivery stands in part four. ${"It names the day, the place and who pays for the way there. ".repeat(12)}`;

/** A chat of `turns` questions and answers, and one more answer that has only begun. */
function chatOf(turns: number): Items {
	const items: object[] = [];
	for (let at = 0; at < turns; at += 1) items.push({ kind: "user", id: `u${at}`, text: ASKED[at % ASKED.length], ts: 1 + at }, { kind: "tool", id: `t${at}`, name: "read_file", args: { path: "contract.txt" }, result: "Part four", status: "done" }, { kind: "assistant", id: `a${at}`, text: `${at}. ${ANSWERED}`, ts: 2 + at });
	return [...items, { kind: "user", id: "last", text: "And who pays?", ts: 9_999 }, { kind: "assistant", id: "now", text: "The", streaming: true }] as unknown as Items;
}

/** The letters given to patterns during `run`. */
function lettersRead(run: () => void): number {
	const { exec } = RegExp.prototype;
	let letters = 0;
	// test() asks this one as well.
	RegExp.prototype.exec = function (text) { letters += String(text).length; return exec.call(this, text); };
	try {
		run();
	} finally {
		RegExp.prototype.exec = exec;
	}
	return letters;
}

function draw(items: Items): void {
	const finished = new Map(items.filter((item) => item.kind === "assistant" && !item.streaming).map((item) => [item.id, true]));
	answersWithNothingOpened(items, finished);
	notSoLines(items, finished);
	filesNeverMade(items, finished);
	filesUnderAnswers(items, finished);
	tasksLeft(items, finished);
	saidAgain(items);
	saidBeforeOpening(items);
}

/** The first drawing, and one more after the answer that comes in has grown by a word. */
function twoDrawings(turns: number): { first: number; next: number } {
	const items = chatOf(turns), first = lettersRead(() => draw(items)), now = items.at(-1)!;
	const grown = [...items.slice(0, -1), { ...now, text: "The buyer" }] as Items;
	return { first, next: lettersRead(() => draw(grown)) };
}

twoDrawings(6);
const short = twoDrawings(20), long = twoDrawings(400);
console.log(`letters read: 20 turns ${short.first}, then ${short.next}; 400 turns ${long.first}, then ${long.next}`);
assert(long.first > 100_000, "the first drawing reads nothing, so this check tests nothing");
assert(long.next < long.first / 100, `a drawing after a word came in read ${long.next} letters again, of ${long.first} at first`);
console.log("chat lines read once smoke passed");
