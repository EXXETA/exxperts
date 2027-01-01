// Typing and dictating at the same time (dictated-text.ts), without a field:
// the listener tells all its words again each time, and what the person
// corrected, typed or added meanwhile stays, with the next words where they
// are meant.
//
// Run: npm run smokes -- voice-dictated-text
import { DictatedText } from "../../web-ui/src/voice/dictated-text.js";
import { withWords } from "../../web-ui/src/voice/dictation.js";

let failed = 0;
function check(label: string, got: unknown, want: unknown): void {
	if (JSON.stringify(got) === JSON.stringify(want)) return;
	failed += 1;
	console.error(`FAILED ${label}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
}

/** A text with "|" where the cursor stands, "[" and "]" around what is selected. */
function field(marked: string) {
	const from = marked.search(/[|[]/);
	const clean = marked.replace(/[|[\]]/g, "");
	const to = marked.includes("]") ? marked.indexOf("]") - 1 : from;
	const text = new DictatedText(clean, from, to, withWords);
	let over = false;
	return {
		hears: (...told: string[]) => { for (const words of told) text.hear(words); },
		/** Replaces the first `was` by `put`, the cursor behind it. */
		types: (was: string, put: string) => {
			const at = text.text.indexOf(was);
			over = text.changed(text.text.slice(0, at) + put + text.text.slice(at + was.length), at + put.length) === "over";
		},
		/** Letter by letter at the end, or behind `behind`. */
		adds: (put: string, behind = text.text) => {
			let at = text.text.indexOf(behind) + behind.length;
			for (const letter of put) { text.changed(text.text.slice(0, at) + letter + text.text.slice(at), at + 1); at += 1; }
			return at;
		},
		speaks: (caret: number) => text.speaksAgain(caret),
		get text() { return text.text; },
		get caret() { return text.caret; },
		get over() { return over; },
		back: () => { const { text: left, words } = text.takenBack(); return [left, words]; },
	};
}

{
	const box = field("|");
	box.hears("The", "The report is reddy", "The report is reddy tomorrow");
	box.types("reddy", "ready");
	check("a corrected word stays", box.text, "The report is ready tomorrow");
	box.hears("The report is reddy tomorrow morning", "The report is reddy tomorrow morning.", "The report is reddy tomorrow morning. I call you");
	check("and the words go on behind", box.text, "The report is ready tomorrow morning. I call you");
	check("where the next one goes", box.caret, box.text.length);
	check("taken back with the correction", box.back(), ["", "The report is ready tomorrow morning. I call you"]);
}
{
	const box = field("|");
	box.hears("The report is red");
	box.adds("!");
	box.hears("The report is ready", "The report is ready. See you");
	check("a mark typed at the end ends that sentence", box.text, "The report is red! See you");
}
{
	const box = field("|");
	box.hears("See you to");
	box.types("See", "Meet");
	box.hears("See you today at two", "See you today at 2 p.m.");
	check("a word half heard is still put right behind the correction", box.text, "Meet you today at 2 p.m.");
}
{
	const box = field("|");
	box.hears("It costs twenty");
	box.types("costs", "is");
	box.hears("It costs 25 euros");
	check("a number is written as one after a correction before it", box.text, "It is 25 euros");
}
{
	const box = field("|");
	box.hears("It costs twenty");
	box.types("twenty", "thirty");
	box.hears("It costs 25 euros");
	check("a corrected number stays", box.text, "It costs thirty euros");
}
{
	const box = field("Dear Anna, |Bye");
	box.hears("we meet at noon", "we meet at noon.");
	check("in the middle", box.text, "Dear Anna, we meet at noon. Bye");
	box.types("Dear Anna", "Dear Dr. Anna");
	box.hears("we meet at noon. Bring the plan.");
	check("a change in front moves the place", box.text, "Dear Dr. Anna, we meet at noon. Bring the plan. Bye");
	box.types("Bye", "Best");
	box.hears("we meet at noon. Bring the plan. And");
	check("a change behind stays behind", box.text, "Dear Dr. Anna, we meet at noon. Bring the plan. And Best");
	check("Escape takes the dictated words and leaves what was typed", box.back(), ["Dear Dr. Anna, Best", "we meet at noon. Bring the plan. And"]);
}
{
	const box = field("|");
	box.hears("Buy milk and bread");
	box.types("milk and", "milk, eggs and");
	box.hears("Buy milk and bread. And butter");
	check("words put in between", box.text, "Buy milk, eggs and bread. And butter");
	box.types(" bread. And", " bread and");
	box.hears("Buy milk and bread. And butter for Anna");
	check("two sentences joined", box.text, "Buy milk, eggs and bread and butter for Anna");
	box.types("Buy milk, ", "");
	box.hears("Buy milk and bread. And butter for Anna. Thanks.");
	check("words taken out", box.text, "eggs and bread and butter for Anna. Thanks.");
}
{
	const box = field("First.|\n\nSecond.");
	box.hears("This one", "This one.");
	const at = box.adds(" Regards, Hanna");
	box.speaks(at);
	box.hears("This one. And", "This one. And friends.");
	check("a new line begun elsewhere takes the next words", box.text, "First. This one.\n\nSecond. Regards, Hanna and friends.");
	check("both places are taken back", box.back(), ["First.\n\nSecond. Regards, Hanna", "This one.\nand friends."]);
}
{
	const box = field("First |\n\nSecnd line.");
	box.hears("one");
	box.speaks(box.adds("o", "Sec"));
	box.hears("one two");
	check("a letter put right elsewhere does not", box.text, "First one two\n\nSecond line.");
}
{
	const box = field("The venue is [booked] for Friday");
	box.hears("Confirmed.");
	check("one word in a sentence", box.text, "The venue is confirmed for Friday");
	box.hears("");
	check("nothing after all", box.text, "The venue is booked for Friday");
	box.hears("Confirmed.");
	check("taken back", box.back(), ["The venue is booked for Friday", "confirmed"]);
}
{
	const box = field("|");
	box.hears("All of this");
	box.types("All of this", "");
	check("an emptied field ends it", box.over, true);
}
{
	const box = field("|");
	box.adds("Note: ");
	box.hears("call Kofi", "call Kofi.");
	check("typed before the first word", box.text, "Note: call Kofi.");
	box.types("Kofi", "Kofi Mensah");
	box.hears("call Kofi. Then Ama");
	check("typed behind a word", box.text, "Note: call Kofi Mensah. Then Ama");
	check("only the dictated part goes", box.back()[0], "Note: ");
}

if (failed) process.exitCode = 1;
else console.log("voice-dictated-text-smoke: passed");
