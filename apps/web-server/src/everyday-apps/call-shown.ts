/**
 * What a changing tool of an everyday app would do, in parts the question's
 * card draws: who a mail goes to, what it says, which mails are moved. The
 * card's own words (labels and notes) and the words of a mail, an event or the
 * model travel apart, so the page can draw the second kind in a place of its
 * own, where it can't pass for the first. Anything in the call that has no
 * words here is added as it is, so nothing that is sent goes unshown.
 * Browser-safe: the page reads the parts back with the same file.
 */
import { type EverydayApp, INVITES_BY_MAIL, isEverydayApp } from "./everyday-tools.js";
import { span, spanWords, when } from "./day-words.js";
import { type EventToAdd, readEventToAdd } from "./event-to-add.js";
import { googleParts } from "./google-parts.js";
import { answerMail, eventBelow } from "./invitation-words.mjs";
import { REPEAT_ARGUMENTS, repeatOf } from "./repeats.mjs";
import { NOT_LOOKED_UP, SAME_TIME } from "./card-words.js";
import { microsoftParts } from "./microsoft-parts.js";
import { linearParts, notionParts, saysUntilNow, type ServiceNames } from "./service-parts.js";

export type ShownPart =
	/** Everyone a mail or an invitation goes to, each on a line. */
	| { kind: "who"; label: string; people: string[] }
	/** One value on one line. */
	| { kind: "line"; label: string; value: string }
	/** The app's own words, never the model's. */
	| { kind: "note"; words: string }
	/** The mails a change is for. */
	| { kind: "mails"; mails: Array<{ subject: string; from: string }> }
	/** The files that go with a mail. */
	| { kind: "files"; label: string; files: Array<Pick<AttachedFile, "name" | "shown" | "place" | "size">> }
	/** A text over several lines: a mail's, or an event's notes. */
	| { kind: "text"; label: string; value: string };

/** A file that goes with a mail, as the app read it for the question (mail-files.ts). `shown`: where it is in the room's folder, or its name in the room's Files. */
export interface AttachedFile {
	name: string;
	shown: string;
	place: "folder" | "files";
	path: string;
	size: number;
	sha256: string;
}

/** What an everyday app's step keeps in its details, for the person only: which tool ran, and for a change its parts as the question showed them. */
export interface EverydayStep {
	app: EverydayApp;
	tool: string;
	parts?: ShownPart[];
	/** The person changed the words on the card before their yes; the parts are what went. */
	changed?: true;
	/** When it ended. */
	at?: number;
	/** An event it filled in, for the person to add themselves. */
	adds?: EventToAdd;
}

/** What our programs answer when they can't know whether it went through, as the connection broke while the server had it; and what the room reads of a call that was cut off. */
export const UNSURE = /may or may not have|It may be done|isn't sure whether this was saved|may have done part of the work/;

type Args = Record<string, unknown>;
const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);

/** What organise_mail can do to the mails it lists, each with a question of its own (room-approval-titles.ts), so the card doesn't say it twice. */
const ORGANISE: readonly string[] = ["archive", "mark_read", "mark_unread", "move_to_trash"];

const listed = (value: unknown): string[] => (value === undefined ? [] : Array.isArray(value) ? value.map((one) => (typeof one === "string" ? one : JSON.stringify(one))) : [typeof value === "string" ? value : JSON.stringify(value)]);

const isFile = (value: unknown): value is AttachedFile => isRecord(value) && typeof value.name === "string" && typeof value.shown === "string" && (value.place === "folder" || value.place === "files") && typeof value.size === "number" && Number.isFinite(value.size);

export function fileSize(bytes: number): string {
	if (bytes < 1000) return `${bytes} bytes`;
	return bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const ANSWER_WORDS: Readonly<Record<string, string>> = { yes: "Yes", maybe: "Maybe", no: "No" };
const answerWords = (answer: string): string => (Object.hasOwn(ANSWER_WORDS, answer) ? ANSWER_WORDS[answer]! : answer);

/** Label of the line that says which draft another takes the place of; the step's words go by it too. */
export const DRAFT_REPLACED = "Draft until now";

/** The draft a mail goes on with; null for one said in a way not known here, which is shown as it is. */
function draftOf(value: unknown): { subject: string; files: string[] } | null {
	if (!isRecord(value) || !Object.keys(value).every((name) => ["id", "subject", "files"].includes(name)) || typeof value.subject !== "string") return null;
	if (value.files !== undefined && !(Array.isArray(value.files) && value.files.every((file) => typeof file === "string"))) return null;
	return { subject: value.subject, files: (value.files ?? []) as string[] };
}

/** A file of the draft, opened into the room's Files. There a second one of the same name got a number. */
function sameFile(name: string, inDraft: string): boolean {
	const dot = inDraft.lastIndexOf("."), at = dot > 0 ? dot : inDraft.length;
	const [stem, end] = [inDraft.slice(0, at), inDraft.slice(at)].map((part) => part.normalize("NFC"));
	return name === stem + end || (name.startsWith(`${stem} (`) && /^\d+\)$/.test(name.slice(stem!.length + 2, name.length - end!.length)) && name.endsWith(end!));
}

/** The room's files a call takes along, shown by what the app read of them. Names it never looked at stay in the call as they are. */
function filesOf(args: Args, take: (...names: string[]) => void): { files: AttachedFile[]; parts: ShownPart[] } {
	const files = Array.isArray(args.attached) && args.attached.every(isFile) ? args.attached : [];
	if (files.length > 0 && listed(args.files).length === files.length) take("files", "attached");
	// One of them couldn't be read, so none was, and nothing is asked: the step names them all the same.
	const wanted = files.length === 0 && args.attached === undefined && Array.isArray(args.files) && args.files.every((file) => typeof file === "string") ? args.files as string[] : [];
	if (wanted.length > 0 || (Array.isArray(args.files) && args.files.length === 0)) take("files");
	return { files, parts: files.length > 0 ? [{ kind: "files", label: files.length === 1 ? "File" : `${files.length} files`, files: files.map(({ name, shown, place, size }) => ({ name, shown, place, size })) }] : wanted.map((file) => ({ kind: "line", label: "File asked for", value: file })) };
}

/** Where organise_mail puts mails or which label it changes, by the label its folder has on the card. */
const PLACES: Readonly<Record<string, string>> = { move_to_folder: "Move to", add_label: "Label", remove_label: "Takes off the label" };

/** How a mail goes, whatever stands in it: a question says it at its foot, beside what can't be taken back (ask-panel.tsx). */
const GOES = {
	joins: "It joins the conversation it answers.",
	answer: "Your answer goes along in a form their calendar reads.",
	event: "The event goes along in a form their calendars read.",
	off: "It goes along in a form that takes the event out of their calendars.",
	seen: "Everybody sees who else gets it.",
} as const;
const HOW_IT_GOES: ReadonlySet<string> = new Set(Object.values(GOES));
export const saysHowItGoes = (part: ShownPart): part is Extract<ShownPart, { kind: "note" }> => part.kind === "note" && HOW_IT_GOES.has(part.words);

function mailParts(tool: string, args: Args, take: (...names: string[]) => void, from: string | null): ShownPart[] {
	if (tool === "send_mail" || tool === "save_draft") {
		take("to", "cc", "bcc", "subject", "text", "answers_id");
		const { files, parts: fileLines } = filesOf(args, take);
		const [to, cc, bcc] = [listed(args.to), listed(args.cc), listed(args.bcc)];
		const draft = draftOf(args.draft);
		if (draft) take("draft");
		return [
			to.length > 0 ? { kind: "who", label: "To", people: to } : { kind: "note", words: "To nobody yet." },
			...(cc.length > 0 ? [{ kind: "who", label: "Copy to", people: cc } as const] : []),
			...(bcc.length > 0 ? [{ kind: "who", label: "Hidden copy to", people: bcc } as const] : []),
			...(from ? [{ kind: "line", label: "From", value: from } as const] : []),
			{ kind: "line", label: "Subject", value: String(args.subject ?? "") },
			...(args.answers_id === undefined ? [] : [{ kind: "note", words: GOES.joins } as const]),
			...(draft ? [...(tool === "save_draft" || draft.subject !== args.subject ? [{ kind: "line", label: tool === "save_draft" ? DRAFT_REPLACED : "Your draft", value: draft.subject || "(no subject)" } as const] : []), ...draft.files.filter((file) => tool === "save_draft" || !files.some(({ name }) => sameFile(name, file))).map((file) => ({ kind: "line", label: tool === "save_draft" ? "File in the draft" : "Not sent along", value: file }) as const), { kind: "note", words: tool === "save_draft" ? "The old draft goes to the trash." : "The draft goes to the trash once the mail is out." }] as const : []),
			...fileLines,
			{ kind: "text", label: "Message", value: String(args.text ?? "") },
		];
	}
	if (tool === "answer_invitation_by_mail") {
		take("id", "invited_by", "title", "starts", "answer", "message", "mail_from");
		const answer = String(args.answer), title = String(args.title ?? "");
		// The very words the program sends.
		const mail = answerMail(answer, title, args.message === undefined ? undefined : String(args.message));
		if (args.every_date === true) take("every_date");
		return [
			{ kind: "who", label: "To", people: listed(args.invited_by) },
			...(from ? [{ kind: "line", label: "From", value: from } as const] : []),
			...(args.mail_from === undefined ? [] : [{ kind: "line", label: "The mail came from", value: String(args.mail_from) } as const]),
			{ kind: "line", label: "Your answer", value: answerWords(answer) },
			{ kind: "line", label: "Event", value: title },
			{ kind: "line", label: "Starts", value: when(args.starts) },
			...(args.every_date === true ? [{ kind: "note", words: "Every date of the series." } as const] : []),
			...(mail ? [{ kind: "line", label: "Subject", value: mail.subject }, { kind: "note", words: GOES.answer }, { kind: "text", label: "Message", value: mail.text }] as const : []),
		];
	}
	if (INVITES_BY_MAIL.includes(tool)) {
		take("id", "title", "starts", "ends", "place", "guests", "guests_now", "add_guests", "title_now", "starts_now", "message", "zone");
		const title = String(args.title ?? ""), off = tool === "call_off_by_mail", changes = tool === "change_invitation_by_mail";
		const lists = [["guests", "Invites"], ["guests_now", "Tells"], ["add_guests", "Also invites"]].map(([name, label]) => ({ kind: "who", label: label!, people: listed(args[name!]) }) as const).filter(({ people }) => people.length > 0);
		return [
			...lists,
			...(from ? [{ kind: "line", label: "From", value: from } as const] : []),
			{ kind: "line", label: "Event", value: title },
			...(changes && args.title_now !== title ? [{ kind: "line", label: "Title until now", value: String(args.title_now) } as const] : []),
			...(changes ? [{ kind: "line", label: "It is at", value: when(args.starts_now) } as const] : []),
			{ kind: "line", label: off ? "It is at" : changes ? "New time" : "When", value: off ? when(args.starts) : spanWords(String(args.starts), String(args.ends)) },
			...(args.place ? [{ kind: "line", label: "Place", value: String(args.place) } as const] : args.place === "" ? [{ kind: "note", words: "Place taken out." } as const] : []),
			{ kind: "line", label: "Subject", value: title },
			{ kind: "note", words: off ? GOES.off : GOES.event },
			...(lists.reduce((sum, { people }) => sum + people.length, 0) > 1 ? [{ kind: "note", words: GOES.seen } as const] : []),
			{ kind: "text", label: "Message", value: String(args.message ?? "") },
			// The program puts the very same lines there.
			{ kind: "text", label: "Below the message", value: eventBelow(args) },
		];
	}
	if (tool === "organise_mail" && Array.isArray(args.messages)) {
		take("action", "folder");
		// A field beside these three has no place in the list, so the whole list is shown as it is too.
		if (args.messages.every((message) => isRecord(message) && Object.keys(message).every((name) => name === "id" || name === "from" || name === "subject"))) take("messages");
		const action = String(args.action);
		const mails = args.messages.map((message) => (isRecord(message) ? { subject: String(message.subject ?? ""), from: String(message.from ?? "") } : { subject: String(message), from: "" }));
		const place = Object.hasOwn(PLACES, action) ? PLACES[action]! : null;
		if (place && typeof args.new_folder === "boolean") take("new_folder");
		return [
			...(place ? [{ kind: "line", label: place, value: String(args.folder ?? "") } as const, ...(args.new_folder === true ? [{ kind: "note", words: `This ${action === "move_to_folder" ? "folder" : "label"} is new.` } as const] : [])]
				: ORGANISE.includes(action) ? [] : [{ kind: "line", label: "Change", value: action } as const]),
			...(!place && args.folder !== undefined ? [{ kind: "line", label: "Folder", value: String(args.folder) } as const] : []),
			{ kind: "mails", mails },
		];
	}
	return [];
}

const CALENDAR_LABELS: ReadonlyArray<readonly [name: string, label: string]> = [
	["title", "Event"],
	["starts_now", "It is at"],
	["new_title", "New title"],
	["starts", "Starts"],
	["ends", "Ends"],
	["place", "Place"],
	["calendar", "Calendar"],
	["notes", "Notes"],
];

/** You didn't say how long it is, so the room did. */
export const END_GUESSED = "You didn't say when it ends. That is the room's guess.";

/** Who gets a message from the calendar service about the event: each list with its own words, above everything else. */
const GUEST_LABELS: ReadonlyArray<readonly [name: string, label: string]> = [["invited_by", "Tells"], ["guests", "Invites"], ["guests_now", "Tells"], ["add_guests", "Also invites"], ["remove_guests", "No longer invites"]];

function calendarParts(tool: string, args: Args, take: (...names: string[]) => void, from: string | null): ShownPart[] {
	if (!["add_event", "change_event", "remove_event", "answer_invitation"].includes(tool)) return [];
	const parts: ShownPart[] = [];
	for (const [name, label] of GUEST_LABELS) {
		const people = listed(args[name]);
		take(name);
		if (people.length > 0) parts.push({ kind: "who", label, people });
	}
	const tells = parts.length > 0;
	if (tool === "answer_invitation") {
		take("answer");
		parts.push({ kind: "line", label: "Your answer", value: answerWords(String(args.answer)) });
	}
	const time = tool === "remove_event" ? null : span(args.starts, args.ends);
	for (const [name, words] of CALENDAR_LABELS) {
		if (args[name] === undefined || (time && name === "ends")) continue;
		if (time && name === "starts") {
			take("starts", "ends");
			parts.push({ kind: "line", label: tool === "change_event" ? "New time" : "When", value: time });
			continue;
		}
		const label = tool === "change_event" && (name === "starts" || name === "ends") ? `New ${name === "starts" ? "start" : "end"}` : words;
		take(name);
		if (args[name] === "" && tool === "change_event") parts.push({ kind: "note", words: `${label} taken out.` });
		else if (name === "notes") parts.push({ kind: "text", label, value: String(args[name]) });
		else parts.push({ kind: "line", label, value: name.startsWith("starts") || name === "ends" ? when(args[name]) : String(args[name]) });
	}
	// The very rule that is saved is made from the same arguments. Those that make none stay in the call as they are, and the program refuses them.
	const repeat = tool === "add_event" ? repeatOf(args) : null;
	if (repeat && repeat.wrong === undefined) {
		take(...REPEAT_ARGUMENTS);
		const at = parts.findIndex((part) => part.kind === "line" && part.label === "When");
		parts.splice(at < 0 ? parts.length : at + 1, 0, { kind: "line", label: "Repeats", value: repeat.words });
		if (repeat.note) parts.push({ kind: "note", words: repeat.note });
	}
	take("id");
	if (tells && from) parts.push({ kind: "line", label: "From", value: from });
	if (typeof args.all_day === "boolean") {
		take("all_day");
		if (args.all_day) parts.push({ kind: "note", words: "The whole day." });
	}
	if (args.end_guessed === true && tool === "add_event") {
		take("end_guessed");
		parts.push({ kind: "note", words: END_GUESSED });
	}
	if (args.teams_meeting === true && tool === "add_event") {
		take("teams_meeting");
		parts.push({ kind: "note", words: "It gets a link for a Teams meeting." });
	}
	if (typeof args.only_this_one === "boolean") {
		take("only_this_one");
		parts.push({ kind: "note", words: args.only_this_one ? "Only this date of the series." : "Every date of the series, past ones too." });
	}
	return parts;
}

/** A name that reads as a label. */
const ARGUMENT_NAME = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const ONE_LINE_AT_MOST = 80;

/** Another service's tool: each argument by the service's name for it. A name the service doesn't have is the model's own words, and stays in the call as it is. */
function plainParts(args: Args, take: (...names: string[]) => void, known: ReadonlySet<string>): ShownPart[] {
	return Object.entries(args).flatMap(([name, value]): ShownPart[] => {
		const list = Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === "string");
		if ((typeof value === "object" && value !== null && !list) || !known.has(name) || !ARGUMENT_NAME.test(name)) return [];
		take(name);
		// dueDate and due_date are both "Due date".
		const label = name.replace(/([a-z])([A-Z])/g, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`).replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());
		const text = list ? (value as string[]).join(", ") : String(value);
		return [text.length > ONE_LINE_AT_MOST || /[\r\n]/.test(text) ? { kind: "text", label, value: text } : { kind: "line", label, value: text }];
	});
}

/** The argument names a tool lists, as the live connection gives it; none for one it doesn't describe. */
function namesOf(inputSchema: unknown): ReadonlySet<string> {
	const properties = isRecord(inputSchema) ? inputSchema.properties : undefined;
	return new Set(isRecord(properties) ? Object.keys(properties) : []);
}

/** The parts of a call, the long texts last. `clean` writes out hidden characters; it gets one line at a time. `inputSchema`: the tool's own, from the live connection. `from`: the address a mail goes out from, or the account an invitation does. `names`: what the service calls the things a change is for. */
export function everydayCallParts(app: EverydayApp, tool: string, rawArgs: unknown, clean: (line: string) => string, inputSchema?: unknown, from: string | null = null, names: ServiceNames = new Map()): ShownPart[] {
	const args = isRecord(rawArgs) ? rawArgs : {};
	const shown = new Set<string>();
	const take = (...names: string[]) => names.forEach((name) => shown.add(name));
	const parts = app === "mail" ? mailParts(tool, args, take, from) : app === "calendar" ? calendarParts(tool, args, take, from) : app === "notion" ? notionParts(tool, args, take, names) : app === "linear" ? linearParts(tool, args, take, names) : app === "google" ? googleParts(tool, args, take, names, from) : app === "microsoft" ? microsoftParts(tool, args, take, names, tool === "save_to_onedrive" ? filesOf(args, take).parts : []) : [];
	if (app !== "mail" && app !== "calendar") parts.push(...plainParts(Object.fromEntries(Object.entries(args).filter(([name]) => !shown.has(name))), take, namesOf(inputSchema)));
	const rest = Object.fromEntries(Object.entries(args).filter(([name]) => !shown.has(name)));
	if (Object.keys(rest).length > 0 || parts.length === 0) parts.push({ kind: "line", label: "Also in the call", value: JSON.stringify(rest) });
	const cleaned = parts.map((part): ShownPart => {
		if (part.kind === "who") return { ...part, people: part.people.map(clean) };
		if (part.kind === "line") return { ...part, value: clean(part.value) };
		if (part.kind === "mails") return { ...part, mails: part.mails.map(({ subject, from }) => ({ subject: clean(subject), from: clean(from) })) };
		if (part.kind === "files") return { ...part, files: part.files.map((file) => ({ ...file, name: clean(file.name), shown: clean(file.shown) })) };
		if (part.kind === "text") return { ...part, value: part.value.replace(/\r\n?/g, "\n").split("\n").map(clean).join("\n") };
		return part;
	});
	return [...cleaned.filter((part) => part.kind !== "text"), ...cleaned.filter((part) => part.kind === "text")];
}

/** What our own program read right before the question and the call doesn't say (before-asking.ts), by the card's label for it. `text`: over several lines. */
const BESIDE = {
	/** What else is in the person's calendar then. */
	sameTime: { label: SAME_TIME },
	/** The mail this one answers. */
	answers: { label: "In reply to" },
	/** Who wrote it, where the answer goes to somebody else. */
	otherOne: { label: "Not to the one who wrote" },
	/** What the person wrote to the same address before, by its name there. */
	before: { label: "You wrote before" },
	/** Who got that mail too and won't get the answer. */
	leftOut: { label: "Not to, but got that mail" },
	wrote: { label: "They wrote", text: true },
	/** The words of the draft that gives way. */
	draftWas: { label: "The draft until now", text: true },
} as const;
/** The one line that says something may be wrong with the call. */
export const OTHER_ONE: string = BESIDE.otherOne.label;
type BesideName = keyof typeof BESIDE;
export type Beside = Partial<Record<BesideName, string>>;
export const BESIDE_NAMES = Object.keys(BESIDE) as BesideName[];
/** Labels of what other people or an older draft said: no words of what was done. */
export const BESIDE_LABELS: readonly string[] = BESIDE_NAMES.map((name) => BESIDE[name].label);

/** A line stands above the long texts, where it can't be missed; a text below what the call itself says. The line that names the mail it answers says that it joins it. */
export function withBeside(parts: readonly ShownPart[], beside: Beside | undefined): ShownPart[] {
	const lines: ShownPart[] = [], texts: ShownPart[] = [];
	for (const name of BESIDE_NAMES) {
		const value = beside?.[name];
		if (value) ("text" in BESIDE[name] ? texts : lines).push({ kind: "text" in BESIDE[name] ? "text" : "line", label: BESIDE[name].label, value });
	}
	return [...parts.filter((part) => part.kind !== "text" && !(beside?.answers && part.kind === "note" && part.words === GOES.joins)), ...lines, ...parts.filter((part) => part.kind === "text"), ...texts];
}

/** What a card already says of it, for the same card with other words. */
export const besideOf = (parts: readonly ShownPart[] | undefined): Beside => Object.fromEntries(BESIDE_NAMES.flatMap((name) => (parts ?? []).flatMap((part) => ((part.kind === "line" || part.kind === "text") && part.label === BESIDE[name].label ? [[name, part.value]] : []))));

/** With hidden characters written out, as everything on the card is. */
export const cleanBeside = (beside: Beside, clean: (line: string) => string): Beside => Object.fromEntries(Object.entries(beside).map(([name, value]) => [name, value.replace(/\r\n?/g, "\n").split("\n").map(clean).join("\n")]));

/** Moved to another time on the card, what is on then isn't known. */
export const besideFor = (beside: Beside | undefined, asked: Record<string, unknown>, now: Record<string, unknown>): Beside | undefined => (asked.starts === now.starts && asked.ends === now.ends ? beside : { ...beside, sameTime: NOT_LOOKED_UP });

/** Only what would go: what others wrote, and what stands there until then, is for the person to judge by and never told to a model as part of the call. */
export const partsThatGo = (parts: readonly ShownPart[]): ShownPart[] => parts.filter((part) => (part.kind !== "line" && part.kind !== "text") || (!BESIDE_LABELS.includes(part.label) && !saysUntilNow(part.label)));

/** The same as plain text, for a page that doesn't know the parts: a long text's further lines are set in, so none can pass for a line of its own. */
export function everydayCallText(parts: readonly ShownPart[]): string {
	return parts.map((part) => {
		if (part.kind === "who") return `${part.label}: ${part.people.join(", ")}`;
		if (part.kind === "note") return part.words;
		if (part.kind === "mails") return part.mails.map(({ subject, from }) => `- ${subject}${from ? ` (from ${from})` : ""}`).join("\n");
		if (part.kind === "files") return `${part.label}: ${part.files.map(({ shown, size }) => `${shown} (${fileSize(size)})`).join(", ")}`;
		return `${part.label}: ${part.value.replace(/\n/g, "\n  ")}`;
	}).join("\n");
}

const isText = (value: unknown): value is string => typeof value === "string";

/** The parts of a question's frame; null when any isn't one the page can draw, so the plain text is shown instead of leaving something out. */
export function readShownParts(value: unknown): ShownPart[] | null {
	if (!Array.isArray(value) || value.length === 0) return null;
	const whole = value.every((part) => {
		if (!isRecord(part)) return false;
		if (part.kind === "note") return isText(part.words);
		if (part.kind === "mails") return Array.isArray(part.mails) && part.mails.every((mail) => isRecord(mail) && isText(mail.subject) && isText(mail.from));
		if (!isText(part.label)) return false;
		if (part.kind === "files") return Array.isArray(part.files) && part.files.every(isFile);
		return part.kind === "who" ? Array.isArray(part.people) && part.people.every(isText) : (part.kind === "line" || part.kind === "text") && isText(part.value);
	});
	return whole ? (value as ShownPart[]) : null;
}

/** A saved step's everyday details, read whole or not at all. */
export function readEverydayStep(value: unknown): EverydayStep | null {
	if (!isRecord(value) || !isEverydayApp(value.app) || !isText(value.tool)) return null;
	const parts = value.parts === undefined ? undefined : readShownParts(value.parts);
	if (parts === null) return null;
	const adds = readEventToAdd(value.adds);
	return { app: value.app, tool: value.tool, ...(adds ? { adds } : {}), ...(parts ? { parts } : {}), ...(value.changed === true ? { changed: true as const } : {}), ...(typeof value.at === "number" ? { at: value.at } : {}) };
}

const addressIn = (person: string): string => (/<([^<>]+)>\s*$/.exec(person)?.[1] ?? person).trim().toLowerCase();

/**
 * The step as it ended: whoever the mail server turned away, while the others got the mail (mail-changes.mjs), stands apart
 * from those it went to. `result`: what our mail program answered.
 */
export function asItWent(step: EverydayStep, result: unknown): EverydayStep {
	if (step.app !== "mail" || !step.parts || typeof result !== "string") return step;
	const said = [...result.matchAll(/The mail server refused ((?:(?!The mail server refused ).)+?), so it did NOT go there\./g)].at(-1);
	if (!said) return step;
	// The same words can stand in a subject. Whom it went to is named as well, and nobody can be both.
	const reached = new Set((result.slice(0, said.index) + result.slice(said.index + said[0].length)).toLowerCase().split(/[\s,"<>]+/).map((word) => word.replace(/\.$/, "")));
	const refused = said[1]!.toLowerCase().split(", ").filter((address) => !reached.has(address));
	const left = step.parts.flatMap((part): ShownPart[] => {
		if (part.kind !== "who") return [part];
		const people = part.people.filter((person) => !refused.includes(addressIn(person)));
		return people.length > 0 ? [{ ...part, people }] : [];
	});
	const away = step.parts.flatMap((part) => (part.kind === "who" ? part.people.filter((person) => refused.includes(addressIn(person))) : []));
	if (away.length === 0) return step;
	return { ...step, parts: [...left.filter((part) => part.kind === "who"), { kind: "line", label: "Refused by the mail server", value: away.join(", ") }, ...left.filter((part) => part.kind !== "who")] };
}
