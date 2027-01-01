/**
 * What a change at Google would do, in the parts its question draws (call-shown.ts). The calls name mails, events and
 * files by numbers nobody knows; `names` holds what Google said they are right before the question (google-things.mjs).
 * An argument that isn't taken here is shown as it is. Browser-safe: call-shown.ts is.
 */
import type { ShownPart } from "./call-shown.js";
import { span, when } from "./day-words.js";
import { googleOwnName } from "./google-tools.mjs";
import { REPEAT_ARGUMENTS, repeatOf } from "./repeats.mjs";
import type { ServiceNames } from "./service-parts.js";

type Args = Record<string, unknown>;
type Take = (...names: string[]) => void;

const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const only = (value: Args, ...names: string[]): boolean => Object.keys(value).every((name) => names.includes(name));
const line = (label: string, value: unknown): ShownPart => ({ kind: "line", label, value: String(value) });
const text = (label: string, value: unknown): ShownPart => ({ kind: "text", label, value: String(value) });
const note = (words: string): ShownPart => ({ kind: "note", words });

/** What the calls' numbers stand for; the number itself where Google didn't say in time. */
const titleOf = (id: unknown, names: ServiceNames): string => names.get(String(id))?.title ?? String(id);
const nowOf = (id: unknown, names: ServiceNames): Readonly<Record<string, string | number>> => names.get(String(id))?.now ?? {};
const some = (value: string | number | undefined): value is string | number => value !== undefined && value !== "";

function people(args: Args, take: Take, given: ReadonlyArray<readonly [name: string, label: string]>): ShownPart[] {
	return given.flatMap(([name, label]): ShownPart[] => {
		const all = args[name];
		if (!Array.isArray(all) || !all.every(isText)) return [];
		take(name);
		return all.length > 0 ? [{ kind: "who", label, people: all }] : [];
	});
}
const MAIL_PEOPLE = [["to", "To"], ["cc", "Copy to"], ["bcc", "Hidden copy to"]] as const;

function mailParts(tool: string, args: Args, take: Take, names: ServiceNames, from: string | null): ShownPart[] {
	const parts = people(args, take, MAIL_PEOPLE);
	const draft = tool === "update_draft" ? nowOf(args.draftId, names) : null;
	if (tool === "create_draft" && parts.length === 0) parts.push(note("To nobody yet."));
	if (from && !draft) parts.push(line("From", from));
	if (draft) {
		take("draftId");
		parts.push(line("Draft until now", titleOf(args.draftId, names)));
		if (some(draft.to)) parts.push(line("To until now", draft.to));
	}
	if (isText(args.subject)) {
		take("subject");
		parts.push(line("Subject", args.subject));
	} else if (tool === "send_message" || tool === "create_draft") parts.push(line("Subject", "(none)"));
	for (const name of ["replyToMessageId", "replyThreadId"]) {
		if (!isText(args[name])) continue;
		take(name);
		parts.push(line("In reply to", titleOf(args[name], names)));
		if (some(nowOf(args[name], names).from)) parts.push(line("That mail is from", nowOf(args[name], names).from));
	}
	if (tool === "forward") {
		take("messageId");
		parts.push(line("Passes on", titleOf(args.messageId, names)));
		if (some(nowOf(args.messageId, names).from)) parts.push(line("That mail is from", nowOf(args.messageId, names).from));
		parts.push(note("The whole mail goes along, with its files."));
	}
	if (typeof args.includeSignature === "boolean") {
		take("includeSignature");
		if (args.includeSignature) parts.push(note("Your signature from Gmail goes below it."));
	}
	for (const name of ["body", "forwardText"]) {
		if (!isText(args[name])) continue;
		take(name);
		parts.push(text("Message", args[name]));
	}
	if (draft && some(draft.text)) parts.push(text("Message until now", draft.text));
	return parts;
}

/** Google calls these labels; people know what they do. */
const LABEL_NOTES: Readonly<Record<string, readonly [on: string, off: string]>> = {
	INBOX: ["It goes back to the inbox.", "It leaves the inbox and stays under All Mail."],
	UNREAD: ["It counts as not read.", "It counts as read."],
	TRASH: ["It goes to the trash.", "It comes back from the trash."],
	SPAM: ["It goes to spam.", "It comes back from spam."],
};

function labelParts(tool: string, args: Args, take: Take, names: ServiceNames): ShownPart[] {
	take("threadId");
	const parts: ShownPart[] = [{ kind: "mails", mails: [{ subject: titleOf(args.threadId, names), from: String(nowOf(args.threadId, names).from ?? "") }] }];
	if (Array.isArray(args.labelIds) && args.labelIds.every(isText)) {
		take("labelIds");
		const off = tool === "unlabel_thread";
		for (const id of args.labelIds) parts.push(Object.hasOwn(LABEL_NOTES, id) ? note(LABEL_NOTES[id]![off ? 1 : 0]) : line(off ? "Takes off the label" : "Label", titleOf(id, names)));
	}
	return parts;
}

const DAY = 86_400_000;
/** Google ends a whole day on the day after it. */
function lastDay(ends: unknown): unknown {
	const day = isText(ends) ? /^\d{4}-\d{2}-\d{2}/.exec(ends)?.[0] : undefined;
	return day ? new Date(Date.parse(`${day}T00:00:00Z`) - DAY).toISOString().slice(0, 10) : ends;
}
const dayOnly = (starts: unknown): unknown => (isText(starts) ? starts.slice(0, 10) : starts);

const ANSWERS: Readonly<Record<string, string>> = { accepted: "Yes", tentative: "Maybe", declined: "No" };

function eventParts(tool: string, args: Args, take: Take, names: ServiceNames, from: string | null): ShownPart[] {
	const now = nowOf(args.eventId, names);
	const parts: ShownPart[] = [];
	const told = tool === "respond_to_event" ? now.organizer : tool === "create_event" ? undefined : now.guests;
	if (some(told)) parts.push({ kind: "who", label: "Tells", people: String(told).split(", ") });
	parts.push(...people(args, take, [["attendeeEmails", "Invites"], ["addedAttendeeEmails", "Also invites"], ["removedAttendeeEmails", "No longer invites"]]));
	if (from && parts.length > 0) parts.push(line("From", from));
	if (tool === "respond_to_event") {
		take("responseStatus");
		const answer = String(args.responseStatus);
		parts.push(line("Your answer", Object.hasOwn(ANSWERS, answer) ? ANSWERS[answer] : answer));
	}
	if (args.eventId !== undefined) {
		take("eventId");
		parts.push(line("Event", titleOf(args.eventId, names)));
		if (some(now.starts)) parts.push(line("It is at", when(String(now.starts).replace(/(?:[+-]\d{2}:\d{2}|Z)$/, ""))));
	}
	if (isText(args.summary)) {
		take("summary");
		parts.push(line(tool === "update_event" ? "New title" : "Event", args.summary));
	}
	const [starts, ends] = args.allDay === true ? [dayOnly(args.startTime), lastDay(args.endTime)] : [args.startTime, args.endTime];
	const time = span(starts, ends);
	const fresh = tool === "update_event";
	if (time) {
		take("startTime", "endTime");
		parts.push(line(fresh ? "New time" : "When", time));
	} else {
		for (const [name, value, label] of [["startTime", starts, fresh ? "New start" : "Starts"], ["endTime", ends, fresh ? "New end" : "Ends"]] as const) {
			if (value === undefined) continue;
			take(name);
			parts.push(line(label, when(value)));
		}
	}
	if (typeof args.allDay === "boolean") {
		take("allDay");
		if (args.allDay) parts.push(note("The whole day."));
	}
	const repeat = tool === "create_event" ? repeatOf({ ...args, starts: args.startTime }, isText(args.timeZone) ? args.timeZone : undefined) : null;
	if (repeat && repeat.wrong === undefined) {
		take(...REPEAT_ARGUMENTS);
		parts.push(line("Repeats", repeat.words));
		if (repeat.note) parts.push(note(repeat.note));
	}
	if (now.series) parts.push(note(now.series === "every" ? "Every date of the series, past ones too." : "Only this date of the series."));
	for (const [name, label] of [["timeZone", "Time zone"], ["location", "Place"]] as const) {
		if (!isText(args[name])) continue;
		take(name);
		parts.push(args[name] === "" ? note(`${label} taken out.`) : line(label, args[name]));
	}
	if (isText(args.calendarId)) {
		take("calendarId");
		if (args.calendarId !== "primary") parts.push(line("Calendar", titleOf(args.calendarId, names)));
	}
	if (typeof args.addGoogleMeetUrl === "boolean") {
		take("addGoogleMeetUrl");
		if (args.addGoogleMeetUrl) parts.push(note("It gets a link for a video call on Google Meet."));
	}
	for (const [name, label] of [["description", "Notes"], ["responseComment", "Message"]] as const) {
		if (!isText(args[name])) continue;
		take(name);
		parts.push(args[name] === "" ? note(`${label} taken out.`) : text(label, args[name]));
	}
	return parts;
}

const ROLES: Readonly<Record<string, string>> = { reader: "Read it", commenter: "Read it and comment", writer: "Read and change it", fileOrganizer: "Read, change, move and delete it", organizer: "Everything, and let others in" };

function fileParts(tool: string, args: Args, take: Take, names: ServiceNames): ShownPart[] {
	const parts: ShownPart[] = [];
	if (tool === "share_file") {
		if (isText(args.emailAddress)) {
			take("emailAddress");
			parts.push({ kind: "who", label: "Shares with", people: [args.emailAddress] });
		}
		if (args.permissionId === "anyoneWithLink") {
			take("permissionId");
			parts.push({ kind: "who", label: "Shares with", people: ["Anyone who has the link"] });
		}
	}
	if (args.fileId !== undefined) {
		take("fileId");
		parts.push(line("File", titleOf(args.fileId, names)));
	}
	if (isText(args.role)) {
		take("role");
		parts.push(line("They can", Object.hasOwn(ROLES, args.role) ? ROLES[args.role] : args.role));
	}
	if (isText(args.expirationTime)) {
		take("expirationTime");
		parts.push(line("Until", when(args.expirationTime)));
	}
	if (isText(args.title)) {
		take("title");
		parts.push(line(tool === "create_file" ? "Title" : "New name", args.title));
	}
	if (isText(args.parentId)) {
		take("parentId");
		parts.push(line(tool === "update_file" ? "Moves it to" : "In the folder", args.parentId === "root" ? "My Drive" : titleOf(args.parentId, names)));
	}
	if (typeof args.starred === "boolean") {
		take("starred");
		parts.push(note(args.starred ? "It gets a star." : "It loses its star."));
	}
	if (isText(args.contentMimeType)) {
		take("contentMimeType");
		parts.push(line("Kind", args.contentMimeType));
	}
	if (isText(args.commentId)) take("commentId");
	for (const [name, label] of [["description", "Description"], ["textContent", "Text"], ["replyContent", "Answer"]] as const) {
		if (!isText(args[name])) continue;
		take(name);
		parts.push(args[name] === "" ? note(`${label} taken out.`) : text(label, args[name]));
	}
	return parts;
}

/** One change to a document. What has no words here is shown as Google takes it, so nothing goes unseen. */
function documentPart(request: unknown): ShownPart[] {
	const [[name, change] = []] = isRecord(request) ? Object.entries(request) : [];
	if (isRecord(request) && Object.keys(request).length === 1 && isRecord(change)) {
		if (name === "insertText" && isText(change.text) && only(change, "text", "location", "endOfSegmentLocation")) return [text(change.endOfSegmentLocation ? "Adds at the end" : "Adds", change.text)];
		const find = change.containsText;
		if (name === "replaceAllText" && isText(change.replaceText) && only(change, "replaceText", "containsText") && isRecord(find) && isText(find.text) && only(find, "text", "matchCase")) return [text("Takes out, wherever it stands", find.text), ...(change.replaceText ? [text("Puts in its place", change.replaceText)] : [])];
	}
	return [text(name === "deleteContentRange" ? "Takes out a piece of the text" : "Also changes", JSON.stringify(request))];
}

const cell = (value: unknown): string => (value === null || value === undefined ? "(stays)" : value === "" ? "(emptied)" : isText(value) ? value : JSON.stringify(value));

function sheetParts(tool: string, args: Args, take: Take, names: ServiceNames): ShownPart[] {
	take("spreadsheetId");
	const parts = [line("Spreadsheet", titleOf(args.spreadsheetId, names))];
	if (isText(args.range)) {
		take("range");
		parts.push(line(tool === "append_values" ? "Below the table in" : "Cells", args.range));
	}
	if (Array.isArray(args.ranges) && args.ranges.every(isText)) {
		take("ranges");
		parts.push(line("Empties", args.ranges.join(", ")));
	}
	for (const [name, label] of [["values", tool === "append_values" ? "Adds" : "Puts in"], ["formulas", "Formulas"]] as const) {
		const rows = args[name];
		if (!Array.isArray(rows) || !rows.every(Array.isArray)) continue;
		take(name);
		parts.push(text(label, rows.map((row: unknown[]) => row.map(cell).join(" | ")).join("\n")));
	}
	return parts;
}

export function googleParts(called: string, args: Args, take: Take, names: ServiceNames, from: string | null): ShownPart[] {
	const tool = googleOwnName(called);
	if (["send_message", "forward", "create_draft", "update_draft"].includes(tool)) return mailParts(tool, args, take, names, from);
	if (["label_thread", "unlabel_thread", "trash_thread", "untrash_thread"].includes(tool)) return labelParts(tool, args, take, names);
	if (["create_event", "update_event", "delete_event", "respond_to_event"].includes(tool)) return eventParts(tool, args, take, names, from);
	if (["create_file", "copy_file", "update_file", "share_file", "trash_file", "add_comment_reply"].includes(tool)) return fileParts(tool, args, take, names);
	if (["update_values", "update_formulas", "append_values", "batch_clear_values"].includes(tool)) return sheetParts(tool, args, take, names);
	if (tool !== "update_doc") return [];
	take("documentId");
	const parts = [line("Document", titleOf(args.documentId, names))];
	if (Array.isArray(args.requests)) {
		take("requests");
		parts.push(...args.requests.flatMap(documentPart));
	}
	return parts;
}
