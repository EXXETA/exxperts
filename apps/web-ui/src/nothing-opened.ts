import { SAYS_DONE, SAYS_ITS_HANDS, SAYS_NO, SAYS_SENT, wantsItSent } from "../../web-server/src/answer-words";
import { onceByText } from "../../web-server/src/read-once";
import { fileClaimed, fileToSave, handedOn, mayHaveSaved, mayMakeFiles } from "../../web-server/src/files-asked";
import { maySetUp } from "../../web-server/src/asks-for-a-time";
import { saysNoAnswer } from "../../web-server/src/no-answer-lines";
import { answersUnset, asksForTask, type TaskLeft, taskLeft } from "../../web-server/src/room-jobs/left-unset";
import { TASK_OFFER_TOOL } from "../../web-server/src/room-jobs/task-offer";
import { sitesAsked, sitesToUse } from "../../web-server/src/web-names";
import { jobGaveWay, writeGaveWay } from "./step-lines";
import { said } from "./words";
import type { ChatItem } from "./types";

/** Over an answer whose page was sent with something else than the person wrote, whatever the answer says of it. */
export const SENT_OTHERWISE = "Sent, but not as you wrote.";
export const SENT_TWICE = "Sent twice.";

/** Over an answer that says it is done, where the last step was refused. */
export const NOT_ALLOWED = "The last step wasn't allowed, so it didn't happen";
/** The same where the last press sent nothing, as the page still wanted something. */
export const NOTHING_SENT = "Nothing was sent to the site, so this isn't done";
/** The same where it opened nothing at all. */
export const NOTHING_DONE = "No website was opened, so this isn't done";

/** Over an answer that promises a reminder or a task with nothing behind it: the first one, and the last, which has the card under it. */
export const NONE_SET = "Nothing was set up for this answer";
export const SET_IT_BELOW = "The room didn't set this up. Use the card below";

/** BEFORE_FILE stands over what was said before the room saved the file: the answer itself may stand there, and only the file came after it. */
const NO_WEBSITE = "No website was opened for this answer", BEFORE_DONE = "Said before it was done", BEFORE_WEBSITE = "Said before any website was opened";
export const BEFORE_FILE = "Said before the file was saved";
/** Over what was said before the room did set it up, which is folded away under this line. */
export const BEFORE_SET_UP = "Said before anything was set up";
/** An answer the next one takes back is folded under these words where it holds more than the claim. */
export const FIRST_ANSWER = "The room's first answer";
const NO_FAULTS: readonly string[] = [NO_WEBSITE, BEFORE_DONE, BEFORE_FILE, BEFORE_WEBSITE, BEFORE_SET_UP];
/** These say only when something was said, or that it comes from no website: nothing went wrong. */
export const isNoFault = (words: string): boolean => NO_FAULTS.includes(words);

/** The same where the button it needed last was never on the page. */
const neverPressed = (button: string): string => {
	const words = `“${button}” was never pressed, so this isn't done`;
	saidOfButtons.add(words);
	return words;
};
const saidOfButtons = new Set<string>();
export const isNeverPressed = (words: string): boolean => saidOfButtons.has(words);

/** What went out in place of what the person wrote, as the browser's step keeps it: "Size: 2 (you wrote 3); Name: nothing (you wrote Ada)". */
const sentInstead = (kept: string): string => capital(kept.split("; ").map((one) => {
	const [, field, has, wrote] = /^(.+?): (.+) \(you wrote (.*)\)$/.exec(one) ?? [];
	return field === undefined ? one : `${field}: ${has === "nothing" ? said("nothing") : has!} (you wrote ${wrote!})`;
}).join("; "));
const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

const LINK = /\]\(https?:/i;

/** An AI can put anything where a word belongs, also what no word can be made of. The whole chat is read here, so one such step took all of it off the screen. */
const actionOf = (of: { action?: unknown } | null | undefined): string => (typeof of?.action === "string" ? of.action : "");

/** What a message asks of the web: the sites it means, `written` out as addresses or only named, and whether it wants something sent there. */
const askedOfWeb = onceByText((text) => {
	const written = sitesAsked(text);
	return { written: written.length > 0, sites: written.length > 0 ? written : sitesToUse(text), wanted: wantsItSent(text) };
});

/**
 * The finished answers that took no step at all though the person's message wrote out an address: a small AI once said
 * that the boots were in the basket, and had opened nothing. Not where the room had used that site before, which the
 * answer may be about, and not where the answer links its sources: a provider's own search is no step here. Told by the
 * app that nothing was opened (web-server/src/nothing-opened.ts), a room goes on in the same turn: a step then counts for
 * all of it, and without one the line stands once, above what it said first. The same for a reminder or a job at a time
 * the person asked for, unless the answer asks them something back.
 */
export function answersWithNothingOpened(items: readonly ChatItem[], finished: { has(id: string): boolean }): ReadonlyMap<string, string> {
	const found = new Map<string, string>();
	const turns = turnsOf(items);
	// What the steps before a turn were given, put together only where a message names a website: most name none.
	let used = "", turnsIn = 0;
	const usedBefore = (at: number): string => {
		for (; turnsIn < at; turnsIn++) for (const item of turns[turnsIn]!.after) if (item.kind === "tool") used += ` ${JSON.stringify(item.args ?? "")}`;
		return used;
	};
	for (const [at, turn] of turns.entries()) {
		// The last thing sent counts: put right and sent again, nothing is left to say.
		let sentOther: string | null = null;
		for (const item of turn.after) if (item.kind === "tool" && item.name === "browser" && Array.isArray(item.details?.sent)) sentOther = typeof item.details.sentOther === "string" ? item.details.sentOther : null;
		const told = sentOther === null ? undefined : turn.after.filter((item): item is Answer => item.kind === "assistant" && item.text.trim() !== "").at(-1);
		if (told && finished.has(told.id)) {
			found.set(told.id, `${SENT_OTHERWISE} ${sentInstead(sentOther!)}`);
			continue;
		}
		// Put right and sent again: the first one went out all the same.
		const before = turn.after.map((item) => (item.kind === "tool" && item.name === "browser" ? item.details?.sentBefore : undefined)).filter((each): each is string => typeof each === "string").at(-1);
		const end = turn.after.filter((item): item is Answer => item.kind === "assistant" && item.text.trim() !== "").at(-1);
		if (before !== undefined && end && finished.has(end.id)) {
			found.set(end.id, `${SENT_TWICE} The first one had ${before}`);
			continue;
		}
		// A no, and an answer that tells of it as done: a small AI said "It's booked" under the person's own no.
		const steps = turn.after.filter((item) => item.kind === "tool" && item.name === "browser");
		// A step that failed after it does not make up for one that sent nothing.
		const refused = steps.filter((item) => item.kind === "tool" && item.status !== "error").at(-1) ?? steps.at(-1);
		const last = turn.after.filter((item): item is Answer => item.kind === "assistant" && item.text.trim() !== "").at(-1);
		if (refused?.kind === "tool" && refused.details?.refused === true && typeof refused.details.early !== "string" && last && turn.after.indexOf(last) > turn.after.indexOf(refused) && finished.has(last.id) && SAYS_DONE.test(last.text) && !SAYS_NO.test(last.text) && !ASKS_BACK.test(last.text)) {
			found.set(last.id, NOT_ALLOWED);
			continue;
		}
		// The page took nothing, and the answer tells of a reservation: the app knows that none was made.
		if (refused?.kind === "tool" && typeof (refused.details?.unsent ?? refused.details?.notDone) === "string" && last && turn.after.indexOf(last) > turn.after.indexOf(refused) && finished.has(last.id) && SAYS_DONE.test(last.text) && !SAYS_NO.test(last.text) && !ASKS_BACK.test(last.text)) {
			found.set(last.id, NOTHING_SENT);
			continue;
		}
		// Asked to order, and nothing ever went out: "The order will cost CHF 47.25" reads like one that is in.
		const { written, sites, wanted } = askedOfWeb(turn.asked, turn.asked.text), wentOrTried = steps.some((item) => item.kind === "tool" && (Array.isArray(item.details?.sent) || item.details?.refused || item.details?.turnedDown || item.details?.pressed));
		// Filled in to the last box and never sent.
		const filled = steps.filter((item) => item.kind === "tool" && item.status !== "error" && !["look", "see", "scroll", "wait_for"].includes(actionOf(item.details))).at(-1);
		if (filled?.kind === "tool" && typeof filled.details?.notSent === "string" && last && turn.after.indexOf(last) > turn.after.indexOf(filled) && finished.has(last.id) && (wanted || SAYS_SENT.test(last.text)) && !SAYS_NO.test(last.text) && !ASKS_BACK.test(last.text)) {
			found.set(last.id, NOTHING_SENT);
			continue;
		}
		// A button that was pressed may have done it in a way of the page's own, so nothing is said there.
		if (wanted && filled?.kind === "tool" && typeof filled.details?.action === "string" && !wentOrTried && last && finished.has(last.id) && SAYS_DONE.test(last.text) && !SAYS_NO.test(last.text) && !ASKS_BACK.test(last.text)) {
			found.set(last.id, NOTHING_SENT);
			continue;
		}
		// The button it wanted last wasn't on the page, and the answer says that it is done: "The table is reserved", with the form at its second of three pages.
		const pressed = steps.filter((item) => item.kind === "tool" && !["look", "see", "scroll", "wait_for"].includes(actionOf(item.args))).at(-1);
		const missing = pressed?.kind === "tool" && pressed.status === "error" && typeof pressed.result === "string" ? /^Nothing on the page is called “([^”]{1,80})”/.exec(pressed.result)?.[1] : undefined;
		if (missing && last && turn.after.indexOf(last) > turn.after.indexOf(pressed!) && finished.has(last.id) && SAYS_DONE.test(last.text) && !SAYS_NO.test(last.text) && !ASKS_BACK.test(last.text)) {
			// Told of it, the room may only have said "Done." once more: the line stands over the first answer that says so.
			const first = turn.after.slice(turn.after.indexOf(pressed!)).find((item): item is Answer => item.kind === "assistant" && SAYS_DONE.test(item.text) && !SAYS_NO.test(item.text)) ?? last;
			found.set(first.id, neverPressed(missing));
			continue;
		}
		// Every step only looked at the page, and the answer tells of what it pressed there.
		if (steps.length > 0 && last && finished.has(last.id) && steps.every((item) => item.kind === "tool" && ["open", "look", "see", "scroll", "wait_for"].includes(actionOf(item.args))) && turn.after.every((item) => item.kind !== "tool" || item.name === "browser" || item.name === "fetch_url") && SAYS_ITS_HANDS.test(last.text) && !SAYS_NO.test(last.text)) {
			found.set(last.id, NOTHING_SENT);
			continue;
		}
		const asked = sites.filter((site) => !usedBefore(at).includes(site));
		if (forATime(turn.asked)) {
			const [first, last] = unsetIn(turn, finished) ?? [];
			if (!first || !last) continue;
			// The promise may stand in the first answer and again in the last. One that says itself that it did nothing needs no line.
			if (last !== first) found.set(first.id, NONE_SET);
			if (last === first || !SAYS_NO.test(last.text)) found.set(last.id, SET_IT_BELOW);
			continue;
		}
		let first: Answer | null = null;
		for (const item of turn.after) {
			if (item.kind === "assistant") {
				if (!item.text.trim()) continue;
				first ??= item;
				// Only the turn's last answer counts as finished, and what the line is about may stand before it.
				if (!finished.has(item.id) || asked.length === 0 || LINK.test(item.text)) continue;
				// Told of it once, a small AI said again that the reading was recorded: over that the line says what is so.
				if (SAYS_DONE.test(item.text) && !SAYS_NO.test(item.text) && !ASKS_BACK.test(item.text) && !/[?？]/.test(turn.asked.text)) found.set(item.id, NOTHING_DONE);
				else if (written) found.set(first.id, NO_WEBSITE);
			} else if (item.kind !== "system" && item.kind !== "thinking" && !(item.kind === "tool" && item.name === "exxperts_guide")) {
				if (first !== null) for (const each of turn.after) if (found.get(each.id) === NOTHING_DONE || each === first) found.delete(each.id);
				break;
			}
		}
	}
	return found;
}

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** One short line may go when the next answer stands in its place. */
const SHORT = 200;
/**
 * Whether an answer that the next one stands for holds something that isn't there any more once it is hidden: the tasks, the
 * mail's text or the list under "I've created 5 tasks". The app may have been wrong about it, and the AI only says "see above".
 */
export function holdsMore(items: readonly ChatItem[], id: string): boolean {
	const at = items.findIndex((item) => item.id === id), said = items[at];
	if (said?.kind !== "assistant") return false;
	const text = said.text.trim(), next = items.slice(at + 1).find((item) => item.kind === "assistant" && item.text.trim() !== "");
	return (text.includes("\n") || text.length > SHORT) && !(next?.kind === "assistant" && bare(next.text).includes(bare(text)));
}

/** Answers that the next one of the same turn says over again or takes back, with no step between: sent back by the app, a small AI said the same, or that it had done nothing after all. The later one stands. */
export function saidAgain(items: readonly ChatItem[]): ReadonlySet<string> {
	const again = new Set<string>();
	let before: Answer | null = null;
	for (const item of items) {
		if (item.kind === "thinking" || item.kind === "system" || (item.kind === "assistant" && !item.text.trim())) continue;
		const takenBack = before !== null && item.kind === "assistant" && SAYS_DONE.test(before.text) && !SAYS_NO.test(before.text) && SAYS_NO.test(item.text);
		if (item.kind === "assistant" && before && !item.streaming && bare(item.text) !== "" && (takenBack || bare(before.text) === bare(item.text))) again.add(before.id);
		before = item.kind === "assistant" ? item : null;
	}
	return again;
}

type Asked = Extract<ChatItem, { kind: "user" }>;
type Answer = Extract<ChatItem, { kind: "assistant" }>;
interface Turn { asked: Asked; after: ChatItem[] }

const ASKS_BACK = /[?？]["'”»)*_\s]*$/u;

function turnsOf(items: readonly ChatItem[]): Turn[] {
	const turns: Turn[] = [];
	for (const item of items) {
		if (item.kind === "user") turns.push({ asked: item, after: [] });
		else turns.at(-1)?.after.push(item);
	}
	return turns;
}

const textForATime = onceByText((text) => asksForTask({ text }));
const forATime = (asked: Asked): boolean => !asked.task && textForATime(asked, asked.text);

/** The first and the last answer of a finished turn that set nothing up. */
function unsetIn({ after }: Turn, finished: { has(id: string): boolean }): [Answer, Answer] | null {
	const unset = answersUnset(after) as [Answer, Answer] | null;
	return unset && finished.has(unset[1].id) ? unset : null;
}

/** Whether the room gave no answer at all, only the line that says so, and set nothing up. */
const gotNoAnswer = (after: readonly ChatItem[]): boolean => {
	const line = after.filter((item) => item.kind === "system").at(-1);
	return line !== undefined && saysNoAnswer(line.text) && !after.some((item) => (item.kind === "assistant" && item.text.trim() !== "") || (item.kind === "tool" && item.status !== "error" && maySetUp(item.name)));
};

/** What the person asked for at a time and the room set nothing up for, by the message that asks: the chat shows its card itself. Read as of the message's own time, so the card says the same tomorrow. */
export function tasksLeft(items: readonly ChatItem[], finished: { has(id: string): boolean }): ReadonlyMap<string, TaskLeft> {
	return new Map(turnsOf(items).flatMap(({ asked, after }) => (asked.ts !== undefined && forATime(asked) && (unsetIn({ asked, after }, finished) || gotNoAnswer(after)) ? [[asked.id, taskLeft(asked.text, new Date(asked.ts))] as const] : [])));
}

/** Whether an answer asks something back or says itself that nothing was done. */
const leavesOpen = onceByText((text) => ASKS_BACK.test(text) || SAYS_NO.test(text));
/** Whether an answer says that it made a file, by a name. Most name none, whatever stood in the chat before. */
const namesAFile = onceByText((text) => {
	let named = false;
	fileClaimed(text, () => (named = true));
	return named;
});
/** The file a message asks for by its name, or null. */
const fileAsked = onceByText((text): { name: string } | null => {
	const name = fileToSave(text);
	return name === null ? null : { name };
});

/**
 * The file each finished answer leaves unmade, by the answer's id: one the person asked for by its name, or one the answer
 * itself says it made. Not where the answer says so or asks something back.
 */
export function filesNeverMade(items: readonly ChatItem[], finished: { has(id: string): boolean }): ReadonlyMap<string, string> {
	const found = new Map<string, string>(), turns = turnsOf(items);
	// All that was said and done before, in small letters. Put together only where an answer names a file: written out for
	// each turn, it grew with the square of the chat, and the page asks for this each time it draws the chat.
	const small = (value: unknown): string => ` ${JSON.stringify(value)}`.toLowerCase();
	const askedIn = ({ asked }: Turn): string => small([asked.text, asked.attachments ?? ""]);
	let before = "", turnsIn = 0;
	const beforeAnswer = (at: number): string => {
		for (; turnsIn < at; turnsIn++) before += askedIn(turns[turnsIn]!) + small(turns[turnsIn]!.after.map((item) => (item.kind === "tool" ? [item.args, item.result] : item.kind === "assistant" ? item.text : "")));
		return before + askedIn(turns[at]!);
	};
	for (const [at, { asked, after }] of turns.entries()) {
		const last = after.filter((item): item is Answer => item.kind === "assistant" && item.text.trim() !== "").at(-1);
		const steps = after.filter((item): item is Extract<ChatItem, { kind: "tool" }> => item.kind === "tool" && !writeGaveWay(item) && !jobGaveWay(item));
		// Made since, by the next answer or a later one: then it is there.
		const since = (name: string) => turns.slice(at + 1).some((turn) => turn.after.some((item) => item.kind === "tool" && item.status === "done" && !writeGaveWay(item) && mayHaveSaved(item.name, name, item.args, item.result)));
		let known: string | undefined;
		const stoodBefore = (name: string): boolean => (known ??= beforeAnswer(at) + small(steps.map(({ args, result }) => [args, result]))).includes(name.toLowerCase());
		if (last && finished.has(last.id) && !asked.task && !leavesOpen(last, last.text) && !steps.some(({ name, result }) => handedOn(name, result)) && after.every((item) => ["assistant", "system", "thinking", "approval", "tool"].includes(item.kind))) {
			const named = fileAsked(asked, asked.text)?.name;
			if (named !== undefined) { if (!steps.some((step) => mayHaveSaved(step.name, named, step.args, step.result)) && !since(named)) found.set(last.id, named); }
			else if (!steps.some((step) => mayMakeFiles(step.name, step.result))) {
				const claimed = namesAFile(last, last.text) ? fileClaimed(last.text, stoodBefore) : null;
				if (claimed !== null && !since(claimed)) found.set(last.id, claimed);
			}
		}
	}
	return found;
}

/**
 * What a room said before it was sent back to open the website, where it then did: "Your table is booked" stood above
 * the question whether to book it. The first step after it carries the mark (web-server/src/room-web-reader.ts).
 */
export function saidBeforeOpening(items: readonly ChatItem[]): ReadonlyMap<string, string> {
	const found = new Map<string, string>();
	let before: string | null = null;
	let stepped = false;
	for (const item of items) {
		if (item.kind === "user") [before, stepped] = [null, false];
		else if (item.kind === "assistant" && item.text.trim()) before = item.id;
		else if (item.kind === "tool") {
			if (before !== null && item.details?.saidBefore === true) found.set(before, (stepped && item.name !== "write") || item.name === "mcp" ? BEFORE_DONE : item.name === TASK_OFFER_TOOL ? BEFORE_SET_UP : item.name === "write" || item.name === "read_file" ? BEFORE_FILE : BEFORE_WEBSITE);
			before = null;
			stepped = true;
		}
	}
	return found;
}
