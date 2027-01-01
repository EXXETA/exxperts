/**
 * The chat's way to a scheduled task: its AI fills one in from what the person said, and the person makes it with one press
 * on the card (web-ui task-offer.tsx). The AI schedules nothing itself.
 *
 * One thing needs no press: a plain reminder the person asked for in so many words, for one day and time they wrote
 * themselves. The app then saves what THEY wrote, never the AI's version of it, and the card shows it as set, with Undo.
 * Moving such a reminder, in as plain words, needs none either (reminder-moved.ts).
 */
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { oneOf } from "../tool-choices.js";
import { isoDay } from "../room-browser/when-written.js";
import { readAlsoAllowed } from "../room-box/also-allowed.js";
import { judgeWebAddress, lastOwnWords, ownWordsOf } from "../room-web-reader.js";
import { addressesIn, namedSites } from "../web-names.js";
import { readMailOffer, WHEN_MAIL_COMES } from "../everyday-apps/mail-wait-offer.js";
import { FILE_KIND_NAMES, readFolderOffer, WHEN_FILE_ARRIVES } from "../folder-waits/folder-wait-offer.js";
import { isSharedServer } from "../server-hooks.js";
import { lookForDueTasksNow } from "../schedule-soon.js";
import { addPersistentRoomScheduleJob, type PersistentRoomScheduleJob, readPersistentRoomScheduleStore, removePersistentRoomScheduleJob } from "../../../../pi-package/extensions/schedule-prompt/index.js";
import { asksToRemind, asReminder, filledFrom, momentWritten, movedTo, movesIt, namesOneMoment, otherThanWritten, setAtOnce, withoutMoment, writtenInWords } from "./task-from-words.js";
import { personNames } from "../your-name.js";
import { TASK_CHANGE_TOOL } from "../scheduled-task-change.js";
import { offerCardId } from "../offer-card-id.js";
import { monthDayWords } from "../../../../pi-package/extensions/schedule-prompt/month-day.js";
import { moveNow } from "./reminder-moved.js";
import { reminderSaying, remindsMe, remindsOf } from "./reminder-words.js";
import { clockThere, writtenElsewhere } from "./writers-clock.js";
import { readTaskOffer, type TaskOffer, TASK_OFFER_TOOL, TASK_REPEATS } from "./task-offer.js";

export type Chat = Parameters<typeof judgeWebAddress>[1];

// A plain mail address, standing alone among a sentence's words. Anything odder keeps its @.
const MAIL_ADDRESS = /(?<=^|[\s(<["',;:])[\w.+%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+(?=$|[\s,;:!?)\]>"']|\.(?:\s|$))/gim;
const AT_SIGNS = /[@\uFF20\uFE6B]/g;
const withoutMail = (text: string): string => text.replace(MAIL_ADDRESS, " ");

/**
 * The chat with the plain mail addresses out of what the person wrote. A message with an @ in it names no site (web-names.ts),
 * so a site they wrote beside a colleague's address would count as never written. With any other @ it still names none.
 */
const withoutTheirMail = (chat: Chat): Chat => chat.map((entry) => {
	const content = entry.type === "message" && entry.message?.role === "user" ? entry.message.content : undefined;
	if (content === undefined) return entry;
	const said = typeof content === "string" ? withoutMail(content) : Array.isArray(content) ? content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: withoutMail(part.text) } : part)) : content;
	return { ...entry, message: { ...entry.message, content: said } };
});

/**
 * What the instructions name on the web that the person didn't. A task opens the addresses and sites in its instructions
 * without asking, each time it runs, as it does the words the person writes themselves. So an AI that a page misled must
 * not put one there: a card is read quickly, and a site's name in a long text is easy to miss.
 */
export function notGiven(instructions: string, chat: Chat, sites: ReturnType<typeof readAlsoAllowed>["sites"]): string[] {
	const named = withoutTheirMail(chat);
	const judged = (address: string, words = chat) => {
		try {
			return judgeWebAddress(address, words, sites, { after: null });
		} catch {
			return { kind: "refused" as const };
		}
	};
	const addresses = addressesIn(instructions).filter((written) => ![written, written.replace(/[.,;:!?)\]}*_'"]+$/, "")].some((address) => judged(address).kind === "free"));
	// A name frees the whole site, so an address of it found by a search is not enough: nobody gave this page of it.
	// An @ keeps a text from freeing a site. Here it would keep one from being refused, so none is left in.
	const names = namedSites(withoutMail(instructions).replace(AT_SIGNS, " ")).filter(({ host }) => { const verdict = judged(`https://${host}/exxperts/any-page-of-this-site`, named); return !(verdict.kind === "free" && "by" in verdict && verdict.by === "site"); }).map(({ host }) => host);
	return [...new Set([...addresses, ...names])];
}

/** One message makes one reminder, however often the AI calls for it: the message's own id, as the store takes one. */
const idAsked = (chat: Chat): string | null => {
	const id = (chat.filter((entry) => entry.type === "message" && entry.message?.role === "user").at(-1) as { id?: unknown } | undefined)?.id;
	return typeof id === "string" && /^[A-Za-z0-9_-]{1,50}$/.test(id) ? id : null;
};

/** Another reminder asked for before their last message, with no answer and no card since, as when the second is sent while the first is being answered: a call may be about either, so neither one's words are held against it. */
const anotherOpen = (chat: Chat): boolean => {
	const before = chat.slice(0, Math.max(0, chat.map(({ message }) => message?.role === "user").lastIndexOf(true)));
	const answers = (content: unknown): boolean => Array.isArray(content) && content.some((part) => part?.type === "text" && part.text?.trim()) && !content.some((part) => part?.type === "toolCall");
	const dealtWith = before.map(({ message }) => (message?.role === "assistant" ? answers(message.content) : message?.role === "toolResult" && (message as { isError?: boolean }).isError !== true && [TASK_OFFER_TOOL, TASK_CHANGE_TOOL].includes(String((message as { toolName?: unknown }).toolName)))).lastIndexOf(true);
	return ownWordsOf(before.slice(dealtWith + 1)).some(asksToRemind);
};

/** Whether a call was sent back with this reason since the person wrote. */
export const toldAlready = (chat: Chat, reason: string): boolean => chat.slice(chat.map(({ message }) => message?.role === "user").lastIndexOf(true) + 1).some(({ message }) => message?.role === "toolResult" && JSON.stringify(message.content).includes(reason));

/** What the AI is told, once, where it made a moment from now into a task that repeats. Whether they want it again and again is the AI's to understand: the second time it is taken at its word. */
const FROM_NOW_ONCE = "This would come again and again, and the person named a moment from now without “every”.";

/** When the person sent their last message: "in 2 minutes" is counted from there, not from when the AI had thought about it. */
const askedAt = (chat: Chat): Date => {
	const { timestamp } = (chat.filter((entry) => entry.type === "message" && entry.message?.role === "user").at(-1)?.message ?? {}) as { timestamp?: unknown }, now = Date.now();
	return new Date(typeof timestamp === "number" && timestamp <= now && now - timestamp < 10 * 60_000 ? timestamp : now);
};

/**
 * An edited message, and the reminder it had set as it stood before: "at 9" may not come beside "at 10". It goes once the
 * new answer has set another, or has ended without one. An answer that was stopped or failed leaves it, for the next try.
 * `message`: the edited one, once its answer ended so; null where it went back to the box.
 */
const editedAway = new Map<string, { was: string; message?: string | null }>();
export function reminderEditedAway(roomId: string, messageId: string): void {
	const left = editedAway.get(roomId);
	editedAway.set(roomId, { was: left?.message === messageId ? left.was : messageId });
}
export function editedAnswerEnded(roomId: string, chat: Chat, end: "whole" | "cut" | "handed-back"): void {
	const left = editedAway.get(roomId), message = end === "handed-back" ? null : idAsked(chat);
	if (!left || (left.message !== undefined && left.message !== message)) return;
	// A card of the new answer that changes the old one, "Change it" to 19:00, needs it there.
	const job = readPersistentRoomScheduleStore(roomId).jobs.find(setBy(left.was)), since = chat.slice(chat.map((entry) => entry.message?.role === "user").lastIndexOf(true) + 1) as Array<{ message?: { details?: { taskId?: string; change?: { taskId?: string } } } }>;
	const pointed = since.some(({ message: step }) => job && [step?.details?.taskId, step?.details?.change?.taskId].includes(job.id));
	if (end === "whole" && !pointed) takeBack(roomId, left.was);
	else editedAway.set(roomId, { ...left, message });
}
const setBy = (messageId: string) => ({ requestId }: PersistentRoomScheduleJob): boolean => requestId === `said-${messageId}`;
/** The reminder a message set. One that came already, or that the person changed since, is no longer as its Create wrote it. */
const untouched = (roomId: string, messageId: string): PersistentRoomScheduleJob | undefined => {
	const { jobs, creates = [] } = readPersistentRoomScheduleStore(roomId), job = jobs.find(setBy(messageId));
	return job?.enabled && creates.some(({ jobId, at }) => jobId === job.id && at === job.updatedAt) ? job : undefined;
};
function takeBack(roomId: string, messageId: string): void {
	editedAway.delete(roomId);
	const job = untouched(roomId, messageId);
	if (job) removePersistentRoomScheduleJob(roomId, { jobId: job.id }, { unchangedSince: job.updatedAt });
}

/**
 * The reminder set now from the person's last message, or null where it takes their press: it asks for more, leaves the day
 * or time open, or the AI understood another moment than they wrote. On a shared server the clock is the server's and not
 * theirs, so there it always takes the press, as "tomorrow at 9" does where they wrote it on a phone in another time zone: their
 * page makes the task by its own clock. Read back from the store, so "set" is never said of one that isn't kept.
 */
function setNow(roomId: string, chat: Chat, offer: TaskOffer, now: Date): PersistentRoomScheduleJob | null {
	if (isSharedServer() || anotherOpen(chat)) return null;
	const reminder = setAtOnce(lastOwnWords(chat), now), asked = idAsked(chat);
	// Counted from now, "in ten minutes", the moment is the app's to work out: many an AI doesn't know the time.
	const elsewhere = writtenElsewhere(roomId), soon = momentWritten(lastOwnWords(chat), askedAt(chat)).counted;
	const counted = soon && soon.getTime() <= Date.now() ? momentWritten(lastOwnWords(chat), new Date()).counted : soon;
	if (elsewhere && !counted) return null;
	if (!reminder || !asked || offer.when.repeat !== "once" || (!counted && (offer.when.date !== reminder.date || offer.when.time !== reminder.time))) return null;
	const schedule = (counted ?? new Date(`${reminder.date}T${reminder.time}`)).toISOString();
	try {
		const { jobs } = readPersistentRoomScheduleStore(roomId);
		// One the person changed since is theirs: said again in the same words, it is the one that stands.
		if (!untouched(roomId, editedAway.get(roomId)?.was ?? "")) editedAway.delete(roomId);
		const left = editedAway.get(roomId);
		const edited = left && (left.message === undefined || left.message === asked || jobs.find(setBy(left.was))?.prompt === reminder.instructions) ? left.was : null;
		// Asked for twice, as after a message was sent again: the first one stands.
		const same = jobs.find((job) => !(edited && setBy(edited)(job)) && job.enabled && job.type === "once" && job.schedule === schedule && job.prompt === reminder.instructions);
		const job = same ?? addPersistentRoomScheduleJob(roomId, { name: reminder.name, type: "once", schedule, prompt: reminder.instructions, enabled: true, refuseUnrunnable: true, requestId: `said-${asked}`, sender: "local" });
		if (edited) takeBack(roomId, edited);
		// "In 1 minute", set after half a minute of thinking, can be due before the scheduler's next look.
		if (counted) lookForDueTasksNow();
		return readPersistentRoomScheduleStore(roomId).jobs.find(({ id, enabled }) => id === job.id && enabled) ?? null;
	} catch {
		// Not saved, or undone since: the card with Create stands in its place.
		return null;
	}
}

/** The day and time a one-time reminder is set for, which may be another than the call named. */
export const momentOf = ({ schedule }: PersistentRoomScheduleJob, roomId = ""): { date: string; time: string } => { const at = clockThere(roomId, new Date(schedule)); return { date: isoDay(at), time: at.toTimeString().slice(0, 5) }; };
/** The same in a person's words: a small AI passes on what it is given, "2026-12-27" too. */
export const momentSaid = (job: PersistentRoomScheduleJob, now: Date, roomId = ""): string => {
	const { date, time } = momentOf(job, roomId), day = new Date(`${date}T12:00`), tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	return `${date === isoDay(now) ? "today" : date === isoDay(tomorrow) ? "tomorrow" : day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })} at ${time}`;
};

type Moved = { /** What the new card holds instead. */ card: object; /** That card whole, */ offer: object; /** and the call whose card it takes the place of. */ replaces: string } | { /** The task there is, and what of it changes. */ change: { taskId: string; name: string; updatedAt: string; args: object; /** It is moved already, from here. */ was?: object } };
const plain = (text: unknown): string => String(text ?? "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

/** Told where several of one name are there and it isn't sure which is meant: thrown, so nothing changes and no card comes. */
export function whichOne(named: readonly PersistentRoomScheduleJob[], now: Date, roomId: string): Error {
	const each = named.map((job) => `the one ${job.type === "once" ? momentSaid(job, now, roomId) : `that comes again and again (cron ${job.schedule})`} is task "${job.id}"`).join(", ");
	return new Error(`${WHICH_TASK} ${named.length} here are called “${named[0]!.name}”: ${each}. If their words say which, call ${TASK_CHANGE_TOOL} with that as task. If not, change nothing and ask them in one short sentence with when each comes, such as “The one at 14:00 or the one at 18:00?”. Speak of no ids and no trouble.`);
}

/** Whether the answer before their last message asked which one: "Cancel" then takes back the wish as likely as a reminder, so nothing goes at once. */
export function askedWhich(chat: Chat): boolean {
	const theirs = chat.flatMap(({ message }, at) => (message?.role === "user" ? [at] : []));
	return chat.slice((theirs.at(-2) ?? -1) + 1, theirs.at(-1)).some(({ message }) => message?.role === "toolResult" && (message as { isError?: boolean }).isError === true && ownTextOf(message.content).startsWith(WHICH_TASK));
}
const WHICH_TASK = "Which task?";
const ownTextOf = (content: unknown): string => (Array.isArray(content) ? content.map((part) => String(part?.text ?? "")).join("") : String(content ?? ""));

/** The calls of this chat that offered a task or changed one, what each came to, what its card holds, and those that have a card with Create. */
function offersIn(chat: Chat, id: string) {
	const calls = chat.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content.filter((part: any) => part?.type === "toolCall" && (part.name === TASK_OFFER_TOOL || part.name === TASK_CHANGE_TOOL) && part.id !== id) : [])) as Array<{ id: string; name: string; arguments?: any }>;
	const results = new Map(chat.flatMap(({ message }) => { const { role, toolCallId, isError, details } = (message ?? {}) as { role?: string; toolCallId?: string; isError?: boolean; details?: any }; return role === "toolResult" && toolCallId && isError !== true ? [[toolCallId, details ?? {}] as const] : []; }));
	const heldBy = (call: { id: string; arguments?: any }) => { const about = results.get(call.id); return about.set ?? about.offer ?? { ...call.arguments, ...about.filled, ...about.change?.args }; };
	return { calls, results, heldBy, cards: calls.filter((call) => results.has(call.id) && (call.name === TASK_OFFER_TOOL || results.get(call.id).offer)) };
}

/** The cards nobody has pressed Create on, the newest last. `last`: the chat offered, changed or ran nothing since. */
export function cardsThatWait(roomId: string, chat: Chat, id: string): Array<{ id: string; name: string; last: boolean }> {
	const { calls, results, heldBy, cards } = offersIn(chat, id), { jobs, creates = [] } = readPersistentRoomScheduleStore(roomId);
	const over = new Set([...results.values()].map(({ replaces }) => replaces)), made = new Set([...jobs, ...creates].map(({ requestId }) => requestId));
	const waiting = cards.filter((call) => { const { set, change } = results.get(call.id); return !set && !change && !over.has(call.id) && !made.has(offerCardId(call.id)) && ![WHEN_MAIL_COMES, WHEN_FILE_ARRIVES].includes(heldBy(call).repeat); });
	const newest = calls.filter((call) => results.has(call.id)).at(-1);
	const ranSince = (step: string): boolean => {
		const since = chat.slice(chat.findIndex(({ message }) => (message as { toolCallId?: string } | undefined)?.toolCallId === step) + 1).filter(({ message }) => message?.role === "user").map(({ message }) => JSON.stringify(message!.content));
		return jobs.some(({ prompt }) => since.some((said) => said.includes(JSON.stringify(prompt).slice(1, -1))));
	};
	return waiting.map((call) => ({ id: call.id, name: String(heldBy(call).name ?? ""), last: call === newest && !ranSince(call.id) }));
}

/**
 * "Better on Thursday" after a card for every Wednesday. The call came as once and with no date, then with the old day, and
 * the old task stood there again as if it were the new one. So the day comes from the person's words, and a task that is
 * there already is changed instead of made a second time. Either way it takes their press.
 */
export function movedBy(roomId: string, given: any, chat: Chat, id: string, now: Date): Moved | null {
	const words = lastOwnWords(chat), { results, heldBy, cards } = offersIn(chat, id);
	// The card of that name where several wait, else the newest.
	const last = cards.filter((call) => plain(heldBy(call).name) === plain(given?.name)).at(-1) ?? cards.at(-1);
	if (!last || !words) return null;
	const about = results.get(last.id), held = heldBy(last), was = readTaskOffer(held);
	if ("problem" in was || !movesIt(words, plain(given?.name) === plain(was.name) || plain(given?.instructions) === plain(was.instructions) || plain(given?.instructions) === plain(last.arguments?.instructions))) return null;
	const { days, ...when } = { ...was.when, ...about.wrote };
	const offered = offerCardId(last.id);
	const job = readPersistentRoomScheduleStore(roomId).jobs.find((one) => one.enabled && (one.id === (about.change?.taskId ?? about.set?.id) || one.requestId === offered));
	// Moved, taken back or changed on Scheduled since, it stands elsewhere than its last card says.
	const move = movedTo({ ...when, ...(days ? { days } : {}), ...(job?.type === "once" && when.repeat === "once" ? momentOf(job, roomId) : {}) }, given ?? {}, words, now);
	if (!move) return null;
	if (job) return { change: { taskId: job.id, name: job.name, updatedAt: job.updatedAt, args: move } };
	const card = { repeat: when.repeat, ...(days ? { days: days.map((day: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]) } : {}), ...(when.on ? { on: monthDayWords(when.on) } : {}), time: when.time, ...(when.date ? { date: when.date } : {}), ...move };
	const kept = stillReminds(momentWritten(String(given?.instructions ?? ""), now).rest, was.instructions);
	return { card: { ...card, ...(kept ? { instructions: kept } : {}) }, offer: { ...held, ...card }, replaces: last.id };
}

/**
 * A reminder that is only moved stays one: "Better on Thursday" doesn't say "remind me" again, and an AI then filled in
 * "Water the tomatoes", which on Thursday would have set the AI to work on it. Null where nothing needs to change.
 */
function stillReminds(now: string, before: string): string | null {
	const work = remindsOf(before);
	if (work === null || !now.trim() || remindsOf(now) !== null) return null;
	return plain(work) === plain(now) || plain(before).endsWith(` ${plain(now)}`) ? before : reminderSaying(now);
}

/** Whether a call before this one, in the same answer, set, moved or took away something, or still may: the message had its one change, and the next waits for a press. */
export function didBefore(chat: Chat, id: string): boolean {
	const since = chat.slice(chat.map(({ message }) => message?.role === "user").lastIndexOf(true) + 1);
	const calls = since.flatMap(({ message }) => (message?.role === "assistant" && Array.isArray(message.content) ? message.content.filter((part: any) => part?.type === "toolCall" && (part.name === TASK_OFFER_TOOL || part.name === TASK_CHANGE_TOOL)) : [])) as Array<{ id: string }>;
	const at = calls.findIndex((call) => call.id === id);
	return calls.slice(0, at < 0 ? undefined : at).some((call) => {
		const came = since.find(({ message }) => message?.role === "toolResult" && (message as { toolCallId?: string }).toolCallId === call.id)?.message as { isError?: boolean; details?: any } | undefined;
		return came === undefined || (came.isError !== true && Boolean(came.details?.set || came.details?.change?.was || came.details?.away !== undefined));
	});
}

/** The reminder this very message has moved already: called once more, it stands as it is. Thrown, so the chat draws no second card. */
export function refuseMovedAlready(roomId: string, chat: Chat): void {
	const since = chat.slice(chat.map((entry) => entry.message?.role === "user").lastIndexOf(true) + 1) as Array<{ message?: { details?: { change?: { was?: unknown; taskId?: string } } } }>;
	const id = since.map((entry) => entry.message?.details?.change).find((change) => change?.was)?.taskId, job = id && readPersistentRoomScheduleStore(roomId).jobs.find((one) => one.id === id && one.enabled);
	if (job) throw new Error(`Done already: “${job.name}” is moved and comes on ${momentOf(job).date} at ${momentOf(job).time}. Say so in one short sentence.`);
}

/** The calls since this reminder was set or moved, where that was done in the answer the person's last message follows; else null. */
function saidJustBefore(chat: Chat, taskId: string): string[] | null {
	const theirs = chat.flatMap(({ message }, at) => (message?.role === "user" ? [at] : []));
	const steps = chat.slice((theirs.at(-2) ?? -1) + 1, theirs.at(-1)).map(({ message }) => message as { role?: string; toolCallId?: string; details?: any } | undefined).filter((message) => message?.role === "toolResult");
	const at = steps.map((step) => step!.details?.set?.id === taskId || (step!.details?.change?.taskId === taskId && step!.details.change.was !== undefined)).lastIndexOf(true);
	return at === -1 ? null : steps.slice(at + 1).map((step) => step!.toolCallId ?? "");
}

/** What the call that moves a task ends with: the reminder moved at once where the person's words are plain, else the card that waits. */
export function changeAsked(roomId: string, change: { taskId: string; name: string; updatedAt: string; args: object }, chat: Chat, id: string, now: Date, mayAtOnce = true) {
	const told = (job: PersistentRoomScheduleJob, details: object) => ({ content: [{ type: "text" as const, text: `The reminder “${job.name}” is moved: it comes ${momentSaid(job, now)} now, and the person sees it. Say so in one short sentence in the language of the message you answer, with that day and time and no date in figures.` }], details });
	// While a card waits, "make it 10:00" may be said of that one, unless a word of theirs names this one and no card, or the
	// answer right before was about this one and the card is older.
	const words = lastOwnWords(chat), since = saidJustBefore(chat, change.taskId), said = plain(words).split(" ");
	const last = chat.map(({ message }) => (message as { details?: any } | undefined)?.details).map((done) => done?.set?.id ?? (done?.change?.was ? done.change.taskId : undefined)).filter(Boolean).at(-1);
	const waiting = cardsThatWait(roomId, chat, "").filter((card) => !since || since.includes(card.id)).map((card) => plain(card.name));
	const named = plain(change.name).split(" ").some((word) => word.length > 3 && said.includes(word) && !waiting.some((name) => name.split(" ").includes(word)));
	const moved = !mayAtOnce || askedWhich(chat) || (waiting.length > 0 && !named) || didBefore(chat, id) ? null : moveNow(roomId, change.taskId, change.args, words, now, last === undefined || last === change.taskId);
	if (moved) return told(moved.job, { change: { ...change, updatedAt: moved.job.updatedAt, args: { repeat: "once", date: moved.date, time: moved.time }, was: moved.was } });
	return { content: [{ type: "text" as const, text: `Nothing has changed yet: “${change.name}” is there already, and the person sees a card with Change it, which moves it to the time they asked for. Say in one short sentence that the change is ready and that Change it makes it. Never say that it is changed, and don't tell them to press Create.` }], details: { change } };
}

/** The call with a reminder said to the person, where the AI wrote their name. On a shared server the name is one of several. */
function toThem(roomId: string, asked: unknown): unknown {
	const { instructions } = (asked ?? {}) as { instructions?: unknown }, names = isSharedServer() || typeof instructions !== "string" ? null : personNames(roomId);
	const said = names ? remindsMe(instructions as string, [names.name, names.calledBy, names.name.split(/\s+/)[0]!]) : instructions;
	return said === instructions ? asked : { ...(asked as object), instructions: said };
}

export function createTaskOfferTool(input: { roomId: string }): ToolDefinition<any, any> {
	return {
		name: TASK_OFFER_TOOL,
		label: "suggest a scheduled task",
		description: "Fill in a scheduled task when the person wants something done later, at a set time, again and again, or whenever a certain mail comes (“tell me when the school writes”) or a file lands in a folder of theirs (“when an invoice is in Downloads”). They see it as a card. A plain reminder they asked for is set at once, anything else waits for their press on Create: the result says which. Ask first only if the time or the work is unclear. A bare hour is clear: “at 9” is 09:00, “at 3” 15:00, so never ask which half of the day.",
		promptSnippet: "Fill in a scheduled task for the person to create",
		parameters: Type.Object({
			name: Type.String({ description: "Two to five words" }),
			instructions: Type.String({ description: "What to do at each run, whole, in the person's language: a run doesn't see this chat. Without the time. A reminder says “Remind me to …”, never their name" }),
			repeat: oneOf([...TASK_REPEATS, WHEN_MAIL_COMES, WHEN_FILE_ARRIVES], { description: "mail: each time a mail they wait for comes; file: each time a new file arrives. Neither at a time" }),
			time: Type.Optional(Type.String({ description: "HH:MM; not for hour or custom. Left out, as the date is, for “in ten minutes”: the app counts from now, so never look up the time" })),
			days: Type.Optional(Type.Array(Type.String(), { description: "For week: Mon, Thu" })),
			on: Type.Optional(Type.String({ description: "For month: 15, last day, first Sunday, last Friday" })),
			date: Type.Optional(Type.String({ description: "For once: YYYY-MM-DD" })),
			every: Type.Optional(Type.String({ description: "For custom: 30 minutes, 2 hours, 3 days" })),
			mail_from: Type.Optional(Type.Array(Type.String(), { description: "For mail: who writes, any of them. Best the address, looked up in their mail; else @school.org or a name" })),
			mail_subject: Type.Optional(Type.String({ description: "For mail: words its subject has, only if they matter" })),
			file_kind: Type.Optional(oneOf(FILE_KIND_NAMES, { description: "For file: which count. The folder they choose on the card" })),
			file_words: Type.Optional(Type.Array(Type.String(), { description: "For file: words of which one stands in the name, only if they matter" })),
			only_new: Type.Optional(Type.Boolean({ description: "They want to hear only of something new" })),
		}),
		execute: async (id: string, asked: unknown, _signal: unknown, _onUpdate: unknown, ctx: { sessionManager?: { getBranch?(): Chat } } | undefined) => {
			const given = toThem(input.roomId, asked);
			const chat = ctx?.sessionManager?.getBranch?.() ?? [], now = clockThere(input.roomId, new Date()), words = anotherOpen(chat) ? "" : lastOwnWords(chat);
			refuseMovedAlready(input.roomId, chat);
			const byThem = [WHEN_MAIL_COMES, WHEN_FILE_ARRIVES].includes(String((given as { repeat?: unknown } | null)?.repeat)) ? null : movedBy(input.roomId, given, chat, id, now);
			if (byThem && "change" in byThem) {
				const { name } = byThem.change, named = readPersistentRoomScheduleStore(input.roomId).jobs.filter((job) => job.enabled && plain(job.name) === plain(name));
				const done = changeAsked(input.roomId, byThem.change, chat, id, now);
				// Beside another of its name, a card could move the wrong one.
				if (named.length > 1 && !(done.details as { change: { was?: unknown } }).change.was) throw whichOne(named, now, input.roomId);
				return done;
			}
			const moved = byThem?.card ?? {}, params = { ...(given as object), ...moved };
			const byFile = readFolderOffer(params), byMail = readMailOffer(params) ?? byFile;
			if (byMail && isSharedServer()) throw new Error(byFile ? "Rooms can't wait for files here." : "Rooms can't wait for mail here.");
			const repeats = !byMail && !byThem && !["once", undefined].includes((given as { repeat?: string } | null)?.repeat);
			if (repeats && namesOneMoment(words) && !toldAlready(chat, FROM_NOW_ONCE)) throw new Error(`${FROM_NOW_ONCE} If they want it one time, call ${TASK_OFFER_TOOL} again with repeat once, and leave time and date out where the app can count them, as for “in an hour”. It is ${now.toTimeString().slice(0, 5)} now, on ${isoDay(now)}. If they want it again and again, call it as before.`);
			const filled = byMail ? {} : { ...(given === asked ? {} : { instructions: (given as { instructions: string }).instructions }), ...moved, ...filledFrom(params, words, now) };
			const told = (call: unknown) => String((call as { instructions?: unknown } | null)?.instructions ?? "");
			const work = byMail ? null : withoutMoment(told(given), now);
			if (work) Object.assign(filled, { instructions: work }, moved);
			// Judged by the call as it came: with the person's name in it, their own words say more.
			const plainly = byMail || byThem ? null : asReminder(given === asked ? work ?? told(given) : told(asked), words, now, work ?? told(given));
			if (plainly) Object.assign(filled, { instructions: plainly });
			const offer = byMail ?? readTaskOffer({ ...(params as object), ...filled });
			// Thrown, so the chat draws no card for it. A small AI doesn't know the day, and calls the same again without it.
			// Nor the hour: "in an hour or so" is not counted here, and an AI asked to run a command only to add the minutes.
			const clock = now.toTimeString().slice(0, 5);
			if ("problem" in offer) throw new Error((given as { repeat?: unknown } | null)?.repeat === "once" && /^time /.test(offer.problem) ? `The time is missing. It is ${clock} now, on ${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${isoDay(now)}. Work the time out yourself, never with a command, and call ${TASK_OFFER_TOOL} again with time as HH:MM and date as YYYY-MM-DD. If the person named no time, ask them.` : /^date /.test(offer.problem) ? `The date is missing or not a day. Today is ${now.toLocaleDateString("en-GB", { weekday: "long" })}, ${isoDay(now)}. Call ${TASK_OFFER_TOOL} again with date as YYYY-MM-DD, such as "${isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))}" for tomorrow. If the user named no day, ask them.` : offer.problem);
			const strange = notGiven(offer.instructions, chat, readAlsoAllowed(input.roomId).sites);
			if (strange.length > 0) throw new Error(`The person never wrote ${strange.join(", ")}, and a task opens what its instructions name without asking. Leave it out, or ask them to write it.`);
			const set = byMail ? null : setNow(input.roomId, chat, offer as TaskOffer, now);
			if (set) return { content: [{ type: "text" as const, text: `The reminder is set for ${momentSaid(set, now, input.roomId)}, and the person sees it. Say so in one short sentence in the language of the message you answer, with that day and time and no date in figures. The app took the time from the person's words, so it is right: name no other time, and don't ask them to check it.` }], details: { set: { id: set.id, name: set.name, instructions: set.prompt, repeat: "once", ...momentOf(set, input.roomId) } } };
			if (byFile) return { content: [{ type: "text" as const, text: `Nothing is set yet: the person sees a card on which they choose the folder, which only they can, and then create it. Say in one short sentence that it is ready once they choose the folder. Never say that you set it, and don't repeat what the card says.` }], details: {} };
			const wrote = byMail ? null : otherThanWritten((offer as TaskOffer).when, words, now);
			return { content: [{ type: "text" as const, text: `${wrote ? `The person wrote ${writtenInWords(wrote)}, so the card holds that and not what you filled in; they can still take yours there. If you meant another moment, tell them why. ` : ""}Nothing is set yet: the person sees a card with Create, and it exists once they press it. Say in one short sentence that it is ready and that Create sets it, such as "The reminder is ready, press Create to set it." Never say that you set it or set it up, and don't repeat what the card says.${byThem ? " The card before is gone from the chat: say nothing of it." : ""}` }], details: { ...(Object.keys(filled).length > 0 ? { filled } : {}), ...(wrote ? { wrote } : {}), ...(byThem && "card" in byThem ? { replaces: byThem.replaces } : {}) } };
		},
	};
}
