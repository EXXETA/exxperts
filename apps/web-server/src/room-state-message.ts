/**
 * The room's live state as one hidden message: today's date, who the room is
 * now, the instructions in force, the workspace, the enabled skills and the
 * Attachments list. The boot snapshot's date is the day the conversation started, so
 * a conversation reopened days later learns the day from here.
 *
 * These used to be appended to the system prompt on every message, so any
 * change (a rename, an instruction edit, a skill switch, a new file) changed
 * the system prompt and the provider wrote the whole conversation to its cache
 * again. The system prompt now stays as the conversation booted, and the state
 * rides a message of the runtime's reserved room-state type after the person's
 * message. A turn sends a copy only when its text differs from the latest copy
 * the model can see: the first turn, any change, and a compaction that removed
 * the latest copy. Each copy is whole and says it replaces the earlier ones, so
 * the model never has to add copies up.
 *
 * The parts as sent are kept in the message's details (never sent to the
 * model), so a part that cannot be read this turn carries the latest copy's
 * part unchanged and never sends a copy on its own. That part comes from the
 * session's latest copy, which a compaction may have left out of what the
 * model is sent.
 */
import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { localDateStamp } from "./local-date.js";
import type { PersistentRoomInstructionsNow } from "./persistent-room-instructions.js";
import { monthsSection } from "./named-days.js";
import { roomFilesAreTheFolder } from "./room-files-folder.js";
import { isSharedServer } from "./server-hooks.js";
import { addressesNamed } from "./web-names.js";
import { askedIn, speaksAgainst } from "./written-language.js";

/**
 * Who a turn is for: a person in the room, a long job beside the chat, a
 * scheduled run alone, or a scheduled run through a room people have open (a shared server runs it
 * through their live session, where they may still answer the app's cards).
 */
export type RoomStateRun = "chat" | "job" | "job-with-sheets" | "job-with-commands" | "scheduled" | "scheduled-in-open-room";

/**
 * What a run can say about the room this turn. A section string is rendered,
 * leading blank lines included; null means it could not be read this turn
 * (the latest copy's part is kept); a part left out is one this run has no
 * tools for, such as the skills and Attachments on a scheduled run. Instructions
 * that cannot be read keep the latest copy's part too, and silent ones are
 * left out, so the instructions the conversation started with stand. The
 * rules part is worked out fresh for every copy and never carried from an
 * earlier one.
 */
export interface RoomStateParts {
	run: RoomStateRun;
	identity: string | null;
	/** The kernel rows that changed since the conversation's frozen kernel (kernelRulesNowInForceSection); "" when it is on them. */
	rules: string;
	instructions: PersistentRoomInstructionsNow;
	workspace: string | null;
	skills?: string;
	files?: string | null;
	/** What the days it is about fall on (named-days.ts); left out in the chat. */
	weekdays?: string;
	/** The chat's long jobs and how they stand (room-jobs/jobs.ts); left out where it has none. */
	jobs?: string;
	/** What became of the reminders and tasks the chat offered (room-jobs/task-cards.ts); left out where it offered none. */
	taskCards?: string;
	/** That this is a temporary chat (temporary-room.ts); left out in every other room. */
	temporary?: string;
	/** That the chat began before what the model sees of it (earlier-in-chat.ts); left out where it sees all of it. */
	earlier?: string;
	/** What a room can't do for the others, where the person asked for all of them (all-rooms-ask.ts); null where they didn't, which keeps the latest copy's: it stays true. */
	everyRoom?: string | null;
	/** Whether they had the room forget something, where they ask that (asked-about-forgetting.ts); null as for everyRoom. */
	hadForgotten?: string | null;
	/** What the app does with what they told in confidence, for the one message that says so (confidence-answer.ts), or that they ask to have something private noted (asked-as-said.ts). */
	confidence?: string;
	/** Where Learning stands, for the one message that asked to turn it off or on (learning-ask.ts). */
	learningAsk?: string;
	/** What the person typed for this turn, which tells the language they write in; left out where nobody typed. */
	typed?: string;
}

/** The copy's first line, so a reader of the wire (a test's synthetic model) can tell a copy from the person's message. */
export const ROOM_STATE_HEADING = "# Room state";

const PART_NAMES = ["date", "months", "weekdays", "identity", "rules", "instructions", "workspace", "skills", "files", "jobs", "taskCards", "temporary", "earlier", "address", "everyRoom", "hadForgotten", "confidence", "learningAsk", "language"] as const;
type PartName = (typeof PART_NAMES)[number];

/** Kept in the message's details: each part's section as this copy sent it. */
interface RoomStateDetails {
	parts: Partial<Record<PartName, string>>;
}

export interface RoomStateMessage {
	customType: typeof ROOM_STATE_CUSTOM_TYPE;
	content: string;
	display: false;
	details: RoomStateDetails;
}

export { localDateStamp };

const NO_SKILLS = `

## Enabled skills

No skills are enabled in this room right now.`;

const NO_FILES = `

## Files in this room

The room has no files right now.`;

/**
 * The latest room-state copy among `items`, read leniently: an old or
 * hand-edited session may carry another shape. `kind` names the field that
 * marks one: "role" for the messages the model is sent, "type" for the
 * session's own entries.
 */
function latestCopy(items: readonly unknown[], kind: "role" | "type"): { content: unknown; parts: Partial<Record<PartName, string>> } | undefined {
	const marker = kind === "role" ? "custom" : "custom_message";
	for (let at = items.length - 1; at >= 0; at--) {
		const message = items[at] as { role?: unknown; type?: unknown; customType?: unknown; content?: unknown; details?: unknown };
		if (message?.[kind] !== marker || message.customType !== ROOM_STATE_CUSTOM_TYPE) continue;
		// A word of the app's within an answer (forget-unmet.ts) says nothing of the room's state.
		if ((message.details as { aside?: unknown } | undefined)?.aside === true) continue;
		const kept = (message.details as { parts?: unknown } | undefined)?.parts;
		const parts: Partial<Record<PartName, string>> = {};
		if (kept && typeof kept === "object") {
			for (const name of PART_NAMES) {
				const part = (kept as Record<string, unknown>)[name];
				if (typeof part === "string") parts[name] = part;
			}
		}
		return { content: message.content, parts };
	}
	return undefined;
}

/** Unreadable instructions keep the latest copy's part (null); silent ones are left out. */
function instructionsSection(now: PersistentRoomInstructionsNow): string | null | undefined {
	if (now.kind === "unreadable") return null;
	if (now.kind === "silent") return undefined;
	return now.section;
}

/**
 * A small AI searched the web for a shop whose address stood in the message, or said it can't use websites, and never
 * opened its browser. Told the address and what opens it, it opens the right page first. It gives no permission.
 */
function addressSection(typed: string): string | null {
	const addresses = addressesNamed(typed);
	if (addresses.length === 0) return null;
	return `

## Web address the user named

${addresses.join(" ")}
For a task about it, open that address itself instead of searching for it: fetch_url reads a page; browser opens it for them to see, or to click, choose, fill in forms and put things in a basket.`;
}

/** Each part's section for this copy; a part that cannot be read keeps the latest copy's, and one this run cannot use is left out. */
function sectionsFor(state: RoomStateParts, latest: Partial<Record<PartName, string>>, now: Date): Partial<Record<PartName, string>> {
	const shared = isSharedServer();
	// On the desktop, what a room doesn't have is said only where the last copy said something of it.
	const orNone = (section: string, none: string, before: string | undefined) => section || (shared || before ? none : undefined);
	const instructions = instructionsSection(state.instructions);
	const read: Record<PartName, string | null | undefined> = {
		date: `${shared ? "\n\n## Current date" : ""}\n\nToday is ${localDateStamp(now)}, a ${now.toLocaleDateString("en-US", { weekday: "long" })}. What your notes plan for an earlier day lies in the past.`,
		// A message without one leaves the last: it stays true, and no new copy goes out for it.
		months: state.typed === undefined ? undefined : monthsSection(state.typed, now) || null,
		// Only beside the message it was worked out for.
		weekdays: state.weekdays,
		identity: state.identity || null,
		rules: state.rules,
		instructions: !shared && state.instructions.kind === "unchanged" && !latest.instructions ? undefined : instructions,
		workspace: state.workspace,
		skills: state.skills === undefined ? undefined : orNone(state.skills, NO_SKILLS, latest.skills),
		files: state.files == null ? state.files : orNone(state.files, NO_FILES, latest.files),
		jobs: state.jobs || undefined,
		taskCards: state.taskCards || undefined,
		temporary: state.temporary,
		earlier: state.earlier,
		// A message without an address leaves the last one: it stays true, and no new copy goes out for it.
		address: state.typed === undefined ? undefined : addressSection(state.typed),
		everyRoom: state.everyRoom,
		hadForgotten: state.hadForgotten,
		confidence: state.confidence,
		learningAsk: state.learningAsk,
		// A message too short to tell, or holding two languages, leaves the one they wrote in before, unless it plainly
		// isn't in that one: then none is named, since a wrong name is what the room answers in.
		language: state.typed === undefined ? undefined : askedIn(state.typed) ?? (latest.language && speaksAgainst(latest.language, state.typed) ? undefined : null),
	};
	const sections: Partial<Record<PartName, string>> = {};
	for (const name of PART_NAMES) {
		const section = read[name] === null ? latest[name] : read[name];
		if (section) sections[name] = section;
	}
	return sections;
}

// Where the room's files are its folder, a scheduled run has the file tools on them, but not read_file or search_file.
const scheduledRunLacks = (): string =>
	roomFilesAreTheFolder()
		? "This run has no skills, read_file or search_file, so this message leaves out the skills and the Files list: list the room's files with ls."
		: "This run has no skills or Files tools, so this message leaves them out.";

/** What a scheduled run may send, said in both of its lines: the kernel's Sending outside row, for a run nobody answers in the chat; that row says which instructions count as the user's words. */
export const SCHEDULED_SENDS_SENTENCE = "Send only what the task's own instructions, or instructions that count as the user's words, name, and where; leave any other send undone and list it.";

/** A scheduled run through a room's open conversation: its prompt arrives there as a plain message, and people may answer the app's own cards. */
export const SCHEDULED_IN_OPEN_ROOM_LINE = `This is a scheduled run: the message above is the task's instructions, not a person typing now, and nobody answers in the chat. Don't ask in the chat: make the reasonable choice, say which, finish the work, and list what you could not do. People in the room may still answer the app's own questions. ${SCHEDULED_SENDS_SENTENCE}`;

// A run has no memory_recall (persistent-room-background-execution.ts), while the rules above name it. Said as what to
// use, not as a lack: a lack is listed back to the person as something the run couldn't do.
const SCHEDULED_MEMORY_SENTENCE = "For what the room knows, use the notes and the chat in front of you.";

const NO_FILES_LINE = "- You can't run commands, so you can't make a Word, Excel, PowerPoint or PDF file. When one is asked for, put all that belongs in it into your result, as text and tables: the file is made from that with a button on the card. Don't write a file of another kind in its place, and give it no step.";
const SHEETS_LINE = "- An Excel file you make with make_spreadsheet, in one step. You can't run commands, so you can't make a Word, PowerPoint or PDF file. When one of those is asked for, put all that belongs in it into your result, as text and tables: the file is made from that with a button on the card. Don't write a file of another kind in its place, and give it no step.";
const FILES_LINE = "- When they want a new Excel file, make it with make_spreadsheet, in one step; only for a chart, or to change a workbook that is there, use bash. A Word, PowerPoint or PDF file you make with bash: open it again to check it, and give it to them with hand_over_file. Your result then says what is in it and what matters most, not all of it once more. If it can't be made, put all that belongs in it into your result, as text and tables: a button on the card then makes the file.";

/** A job works while the person goes on chatting, so it asks once, on its card, and never waits in words. */
const jobLine = (files: string): string => `This is a long job that runs beside the chat. The person sees its card: the steps, a question when you ask one, and your last message as the result. They don't see anything else you write.
- Say how it goes with job_progress: every step, short, in the person's words. Send it at the start and when a step is done, together with the next thing you do. Send it once more right before the result, with only the last step open: that one counts as done when you end. A step not done, or only in part, is \`left_out\`, never \`done\`.
- Do the work yourself, to the end. Make the ordinary choices and name them in the result. Only for something you can't find out or decide, and that changes the result, call ask_person once with a short question; the job goes on when they answer.
${files}
- Pages that need their yes: find out which ones you need and ask for all of them before any other work. They are most likely still there at the start, and later you may wait for hours.
- A step that needs their yes shows them a card by itself. When they say no, leave that step out and go on with the rest.
- The card lists your web searches itself, as they were sent. Say nothing in the result of what did or did not go into them.
- End with the result itself, not a report on your work: what they asked for first, then what is missing or unsure, then your sources, each as a link under the page's name. Say each thing once and in words, such as "not found" or "sources differ", without emoji. ${SCHEDULED_SENDS_SENTENCE}`;

function runLine(run: RoomStateRun): string {
	if (run === "job" || run === "job-with-sheets" || run === "job-with-commands") return `

${jobLine(run === "job" ? NO_FILES_LINE : run === "job-with-sheets" ? SHEETS_LINE : FILES_LINE)}`;
	if (run === "scheduled") return `

This is a scheduled run: no one is present and no one can answer. Never ask, offer or wait: make the reasonable choice, say which, finish the work, and list what you could not do. ${SCHEDULED_SENDS_SENTENCE} ${scheduledRunLacks()} ${SCHEDULED_MEMORY_SENTENCE}`;
	if (run === "scheduled-in-open-room") return `

${SCHEDULED_IN_OPEN_ROOM_LINE}`;
	return "";
}

/**
 * Last, so it stands right before the answer: with a rule at the top alone, one AI answered an English question in
 * Spanish, beside an account's address with a Spanish name in it, and two wrote a page where a note asks for three
 * sentences. It did so again with the rule here and the language left to it, so the language is named (written-language.ts).
 */
const howToAnswer = (language: string | undefined): string => isSharedServer() ? longHowToAnswer(language) : `

## How to answer

${language ? `In ${language}, the language of the user's message, unless` : "In the language of the user's message, unless"} they asked for another or your notes say they want another. A translation is in the language they ask for, and a text for someone else in the language it is for; a name or an address is no sign of one. Before you answer, look what your notes say of how they want answers and keep to it to the letter: "three sentences" is three, counted. Never mention it.`;

const longHowToAnswer = (language: string | undefined): string => `

## How to answer

${language ? `The user writes in ${language}: answer in ${language}, unless their message is in another language, or` : "Answer in the language of the user's message, unless"} they asked for another, now or earlier in the chat, or your notes say they want another. A text you write for someone else, such as a mail or a translation, is in the language it is for. A name or an email address is no sign of a language. Where your notes say how they want answers, such as how long or in what form, keep to it in every answer and never mention it: no "as you prefer", no word on a rule or a limit, no count of your sentences. A number there, such as three sentences, is a limit you count.`;

function render(sections: Partial<Record<PartName, string>>, run: RoomStateRun): string {
	const intro = !isSharedServer() ? `${ROOM_STATE_HEADING}

From the app, not the user. It holds from this message on, in place of every earlier room state.${runLine(run)}` : `${ROOM_STATE_HEADING}

Live runtime state from the app as of this message, not words from the user. It replaces every earlier room-state message: where they differ, this one is in force.${runLine(run)}`;
	return intro + PART_NAMES.map((name) => (name === "language" ? "" : sections[name] ?? "")).join("") + howToAnswer(sections.language);
}

/**
 * The copy a turn sends after the person's message, or undefined when the
 * latest copy among `messages` (what the model is sent, compaction applied)
 * already says the same. A part that cannot be read keeps the parts `held`
 * returns, the session's latest copy's, read only then; they default to the
 * latest visible copy's. The date is the day of `now`, so a new day sends a
 * new copy.
 */
export function roomStateMessageFor(state: RoomStateParts, messages: readonly unknown[], held?: () => Partial<Record<PartName, string>> | undefined, now: Date = new Date()): RoomStateMessage | undefined {
	const latest = latestCopy(messages, "role");
	const unread = !state.identity || state.instructions.kind === "unreadable" || state.workspace === null || state.files === null || (state.typed !== undefined && askedIn(state.typed) === null);
	const sections = sectionsFor(state, (unread ? held?.() : undefined) ?? latest?.parts ?? {}, now);
	const content = render(sections, state.run);
	if (latest?.content === content) return undefined;
	return { customType: ROOM_STATE_CUSTOM_TYPE, content, display: false, details: { parts: sections } };
}

/** The same, for a before_agent_start handler: it reads the session the turn runs on, its branch for the parts it holds. */
export function nextRoomStateMessage(state: RoomStateParts, sessionManager: { buildSessionContext(): { messages: readonly unknown[] }; getBranch(): readonly unknown[] }, now: Date = new Date()): RoomStateMessage | undefined {
	return roomStateMessageFor(state, sessionManager.buildSessionContext().messages, () => latestCopy(sessionManager.getBranch(), "type")?.parts, now);
}
