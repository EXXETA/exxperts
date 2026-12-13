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
import { roomFilesAreTheFolder } from "./room-files-folder.js";

/**
 * Who a turn is for: a person in the room, a scheduled run alone, or a
 * scheduled run through a room people have open (a shared server runs it
 * through their live session, where they may still answer the app's cards).
 */
export type RoomStateRun = "chat" | "scheduled" | "scheduled-in-open-room";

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
}

/** The copy's first line, so a reader of the wire (a test's synthetic model) can tell a copy from the person's message. */
export const ROOM_STATE_HEADING = "# Room state";

const PART_NAMES = ["date", "identity", "rules", "instructions", "workspace", "skills", "files"] as const;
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

/** Each part's section for this copy; a part that cannot be read keeps the latest copy's, and one this run cannot use is left out. */
function sectionsFor(state: RoomStateParts, latest: Partial<Record<PartName, string>>, now: Date): Partial<Record<PartName, string>> {
	const read: Record<PartName, string | null | undefined> = {
		date: `\n\n## Current date\n\nToday is ${localDateStamp(now)}.`,
		identity: state.identity || null,
		rules: state.rules,
		instructions: instructionsSection(state.instructions),
		workspace: state.workspace,
		skills: state.skills === undefined ? undefined : state.skills || NO_SKILLS,
		files: state.files == null ? state.files : state.files || NO_FILES,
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

function runLine(run: RoomStateRun): string {
	if (run === "scheduled") return `

This is a scheduled run: no one is present and no one can answer. Never ask, offer or wait: make the reasonable choice, say which, finish the work, and list what you could not do. ${SCHEDULED_SENDS_SENTENCE} ${scheduledRunLacks()} ${SCHEDULED_MEMORY_SENTENCE}`;
	if (run === "scheduled-in-open-room") return `

${SCHEDULED_IN_OPEN_ROOM_LINE}`;
	return "";
}

function render(sections: Partial<Record<PartName, string>>, run: RoomStateRun): string {
	const intro = `${ROOM_STATE_HEADING}

Live runtime state from the app as of this message, not words from the user. It replaces every earlier room-state message: where they differ, this one is in force.${runLine(run)}`;
	return intro + PART_NAMES.map((name) => sections[name] ?? "").join("");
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
	const unread = !state.identity || state.instructions.kind === "unreadable" || state.workspace === null || state.files === null;
	const sections = sectionsFor(state, (unread ? held?.() : undefined) ?? latest?.parts ?? {}, now);
	const content = render(sections, state.run);
	if (latest?.content === content) return undefined;
	return { customType: ROOM_STATE_CUSTOM_TYPE, content, display: false, details: { parts: sections } };
}

/** The same, for a before_agent_start handler: it reads the session the turn runs on, its branch for the parts it holds. */
export function nextRoomStateMessage(state: RoomStateParts, sessionManager: { buildSessionContext(): { messages: readonly unknown[] }; getBranch(): readonly unknown[] }, now: Date = new Date()): RoomStateMessage | undefined {
	return roomStateMessageFor(state, sessionManager.buildSessionContext().messages, () => latestCopy(sessionManager.getBranch(), "type")?.parts, now);
}
