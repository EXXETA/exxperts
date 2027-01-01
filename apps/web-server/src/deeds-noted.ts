// A mail the room only said it had sent, kept out of the notes.
//
// The room is told when its answer claims what no step did (not-done-told.ts), and the page says so where it insists.
// Its notes are taken from the same answer though, and a note is believed later: "The order was sent to Lena" stands
// there for good, and the item to send it is ticked off. So what such an answer claims is no note, unless a later step
// did it or the person says it themselves.

import type { LearnOp } from "./memory-learn-prompt.js";
import { tellingWords } from "./note-provenance.js";
import { stepsOf } from "./not-done-told.js";
import { type BranchEntry, lastOwnWords } from "./room-web-reader.js";
import { claims, type Deed, mayHaveDone, saidNotDone, type StepTaken } from "./said-done.js";

/** Those a note would tell as done. A reminder is no note at all (room-claims.ts), and what goes on is over by then. */
const NOTED: readonly Deed[] = ["sent", "calendar", "booked", "file", "picture"];

/** A note tells it from outside: "Lena was emailed", "Sent Tom the order". */
const TOLD: Partial<Record<Deed, RegExp>> = {
	sent: /(?<!\p{L})(?:sent|e-?mailed|mailed|messaged|forwarded|notified|informed|(?:confirmed|told) (?:to )?\p{Lu}?\p{L}+ by (?:e-?mail|mail|message)|geschickt|verschickt|gesendet|versendet|informiert|benachrichtigt|gemailt|envoyée?s?|prévenue?s?|informée?s?|enviad[oa]s?|avisad[oa]s?|inviat[oaie]|avvisat[oaie])(?!\p{L})/iu,
	booked: /(?<!\p{L})(?:booked|reserved|ordered|bought|paid|cancel+ed|gebucht|reserviert|bestellt|gekauft|bezahlt|gekündigt|storniert|réservée?s?|commandée?s?|payée?s?|reservad[oa]s?|comprad[oa]s?|pagad[oa]s?|prenotat[oaie]|comprat[oaie]|pagat[oaie])(?!\p{L})/iu,
	calendar: /(?<!\p{L})(?:in|on|im|dans|en|nel) (?:(?:the|their|his|her|my|your|deinem|ihrem|son|leur|le|l['’]|el|su|suo) ?)?(?:calendar|kalender|calendrier|agenda|calendario)(?!\p{L})/iu,
};
const NOT_OR_TO_COME = /(?<!\p{L})(?:not|never|\p{L}+n['’]t|no|cannot|to be|wants?|should|must|will|needs?|asked|kein\p{L}*|nicht|nie|soll\p{L}*|will|möchte|muss|pas|jamais|veut|doit|sera|nunca|quiere|debe|non|mai|vuole|deve)(?!\p{L})/iu;

interface Undone { deed: Deed; words: ReadonlySet<string>; /** What steps of this kind did before it, each with its words: a note may tell of one of those. */ did: ReadonlyArray<ReadonlySet<string>> }

/** What the room's answers claimed and no step did, then or later, and the person didn't confirm. */
export function deedsLeftUndone(branch: readonly BranchEntry[]): Undone[] {
	const found: Array<Undone & { after: number }> = [];
	branch.forEach(({ type, message }, at) => {
		if (type !== "message" || message?.role !== "assistant" || !Array.isArray(message.content) || message.content.some((part: { type?: string }) => part?.type === "toolCall")) return;
		const answer = message.content.map((part: { text?: unknown }) => String(part?.text ?? "")).join("\n");
		if (!NOTED.some((deed) => claims(deed, answer))) return;
		const upTo = branch.slice(0, at), asked = lastOwnWords(upTo), { before, since } = stepsOf(upTo);
		const deed = saidNotDone(asked, answer, since, before);
		if (!deed || !NOTED.includes(deed)) return;
		const did = before.filter((step) => mayHaveDone(deed, step)).map((step) => new Set(tellingWords(`${valuesOf(step.args)}\n${(step.result ?? "").slice(0, 2_000)}`)));
		found.push({ deed, words: new Set(tellingWords(`${asked}\n${answer}`)), did, after: at });
	});
	return found.filter(({ deed, after }) => {
		const later = branch.slice(after + 1), { before, since } = stepsOf(later);
		const theirs = later.filter((entry) => entry.message?.role === "user").map((entry) => lastOwnWords([entry]));
		return ![...before, ...since].some((step: StepTaken) => mayHaveDone(deed, step)) && !theirs.some((words) => tellsAsDone(deed, words));
	});
}

const tellsAsDone = (deed: Deed, sentence: string): boolean => (claims(deed, sentence) || TOLD[deed]?.test(sentence) === true) && !NOT_OR_TO_COME.test(sentence);

const valuesOf = (args: unknown): string => (args && typeof args === "object" ? Object.values(args).map(valuesOf).join(" ") : String(args ?? ""));

/** Whether most of these words stand in what was asked and claimed, and not as many in something that was done. */
function isOn(text: string, undone: Undone): boolean {
	const words = tellingWords(text), held = (by: ReadonlySet<string>) => words.filter((word) => by.has(word)).length;
	const here = held(undone.words);
	return words.length > 0 && here * 2 >= words.length && !undone.did.some((by) => held(by) >= here);
}

/** The ops without a sentence that tells such a deed as done, and without the tick on the item that waits for it. `noteOf`: a note's words by its id. */
export function withoutDeedsNeverDone(ops: readonly LearnOp[], undone: readonly Undone[], noteOf: (id: string) => string | undefined): LearnOp[] {
	if (undone.length === 0) return [...ops];
	return ops.flatMap((op): LearnOp[] => {
		if (op.op === "done") return undone.some((each) => isOn(noteOf(op.id) ?? "", each)) ? [] : [op];
		if (!("text" in op) || op.way) return [op];
		const sentences = op.text.split(/(?<=[^\d\s][.!?;])\s+|\n+/u);
		const left = sentences.filter((sentence) => !undone.some((each) => tellsAsDone(each.deed, sentence) && isOn(sentence, each)));
		if (left.length === sentences.length) return [op];
		const text = left.join(" ").trim();
		return tellingWords(text).length >= 3 ? [{ ...op, text }] : [];
	});
}
