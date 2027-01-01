import { asItWent, DRAFT_REPLACED, type EverydayStep, readEverydayStep, type ShownPart, UNSURE } from "../../../web-server/src/everyday-apps/call-shown";
import { isServiceApp, serviceDid, serviceMayHave, serviceStepWords } from "../../../web-server/src/everyday-apps/service-words";
import type { ChatItem } from "../types";
import type { RoomDid } from "./api";
import { valueSaid } from "./values-said";
import { listOf, plural, said, small, t } from "../words";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** What the room did in a person's mail or calendar, as they would say it: "Sent a mail to Tom", never the tool's name. A tool of Slack, Google Drive, Notion or Linear that exxperts has no words for keeps the connector's. */
export const everydayStepOf = (item: ToolItem): EverydayStep | null => {
	const step = readEverydayStep(item.details?.everyday);
	return step && item.status === "done" ? asItWent(step, item.result) : step;
};

const quoted = (words: unknown): string => (typeof words === "string" && words.trim() ? `“${words.trim().slice(0, 80)}”` : "");
const line = (parts: readonly ShownPart[], label: string): string => {
	const part = parts.find((one) => one.kind === "line" && one.label === label);
	return part?.kind === "line" ? part.value : "";
};
/** The labels these lines have on the card, by which they are found: said only where the card is drawn. */
const LABELS = { event: "Event", answer: "Your answer", folder: "Move to", label: "Label" }; // not shown
/** Copied-in and hidden recipients count too: "Tom and 2 more". */
function peopleOf(parts: readonly ShownPart[]): string {
	const [first, ...more] = parts.flatMap((part) => (part.kind === "who" ? part.people : []));
	if (!first) return "";
	return more.length > 1 ? plural(more.length, "{first} and {n} more|{first} and {n} more", { first: first.slice(0, 80) }) : listOf([first, ...more].map((name) => name.slice(0, 80)));
}
/** "Tom with offer.pdf", or with how many files. */
function withFiles(to: string, parts: readonly ShownPart[]): string {
	const files = parts.flatMap((part) => (part.kind === "files" ? part.files : []));
	return files.length === 0 ? to : files.length === 1 ? t("{to} with {file}", { to, file: files[0].name.slice(0, 80) }) : plural(files.length, "{to} with {n} file|{to} with {n} files", { to });
}
/** Which file held a mail back: without it the line would leave them to guess what to put right. */
function fileTrouble(item: ToolItem): string {
	if (item.status !== "error" || item.details?.error !== "mail_file_refused" || typeof item.result !== "string") return "";
	const why = item.result.replace(/ Nothing was (?:sent|saved)\.$/, "");
	return `. ${(why === item.result ? said(why) : said(why).replace(/\.$/, "")).slice(0, 300)}`;
}
function mailsOf(parts: readonly ShownPart[]): { name: string; words: string } {
	const mails = parts.flatMap((part) => (part.kind === "mails" ? part.mails : []));
	const words = mails.length === 1 ? t("a mail") : mails.length === 0 ? t("mails") : plural(mails.length, "{n} mail|{n} mails");
	return { name: mails.length === 1 ? quoted(mails[0].subject) || t("a mail") : words, words };
}

/** `verbs`: while it runs, once done, and when it failed. `folded`: its part of the folded line, for this many of its kind. `asked`: what the person was asked to allow. */
interface StepWords {
	verbs: [string, string, string];
	name: string;
	kind: string;
	folded: (count: number) => string;
	asked: string;
}

/** Our calendar program's own words, with a call it refused. */
const NOTHING_DONE = /\b[Nn]othing was (?:done|changed|sent)\b|\bso it did not run\b/;

const MOVES: Record<string, { verbs: [string, string, string]; folded: (mails: string) => string; asked: (mails: string) => string }> = {
	archive: { verbs: ["Archiving", "Archived", "Couldn't archive"], folded: (mails) => t("archived {mails}", { mails }), asked: (mails) => t("archiving {mails}", { mails }) },
	mark_read: { verbs: ["Marking as read:", "Marked as read:", "Couldn't mark as read:"], folded: (mails) => `marked ${mails} as read`, asked: (mails) => `marking ${mails} as read` },
	mark_unread: { verbs: ["Marking as not read:", "Marked as not read:", "Couldn't mark as not read:"], folded: (mails) => `marked ${mails} as not read`, asked: (mails) => `marking ${mails} as not read` },
	move_to_trash: { verbs: ["Moving to the trash:", "Moved to the trash:", "Couldn't move to the trash:"], folded: (mails) => `moved ${mails} to the trash`, asked: (mails) => `moving ${mails} to the trash` },
	add_label: { verbs: ["Labelling", "Labelled", "Couldn't label"], folded: (mails) => t("labelled {mails}", { mails }), asked: (mails) => t("labelling {mails}", { mails }) },
	remove_label: { verbs: ["Taking a label off", "Took a label off", "Couldn't take a label off"], folded: (mails) => `took a label off ${mails}`, asked: (mails) => `taking a label off ${mails}` },
	move_to_folder: { verbs: ["Moving", "Moved", "Couldn't move"], folded: (mails) => t("moved {mails}", { mails }), asked: (mails) => t("moving {mails}", { mails }) },
};

const ANSWERS: Record<string, [string, string, string]> = {
	Yes: ["Saying yes to", "Said yes to", "Couldn't say yes to"],
	Maybe: ["Saying maybe to", "Said maybe to", "Couldn't say maybe to"],
	No: ["Declining", "Declined", "Couldn't decline"],
};

/** In the calendar, and by mail. */
const ANSWER_TOOLS: readonly string[] = ["answer_invitation", "answer_invitation_by_mail"];

const LOOKS_AT_MICROSOFT: Record<string, { verbs: [string, string, string]; by?: string[] }> = {
	search_files: { verbs: ["Searching your files for", "Searched your files for", "Couldn't search your files for"], by: ["text"] },
	list_files: { verbs: ["Looking in your files", "Looked in your files", "Couldn't look in your files"] },
	open_file: { verbs: ["Opening a file", "Opened a file", "Couldn't open a file"] },
	list_sites: { verbs: ["Looking for SharePoint sites", "Looked for SharePoint sites", "Couldn't look for SharePoint sites"] },
	list_chats: { verbs: ["Looking through your Teams chats", "Looked through your Teams chats", "Couldn't look through your Teams chats"] },
	read_chat: { verbs: ["Reading a Teams chat", "Read a Teams chat", "Couldn't read a Teams chat"] },
	list_teams: { verbs: ["Listing your teams", "Listed your teams", "Couldn't list your teams"] },
	read_channel: { verbs: ["Reading a Teams channel", "Read a Teams channel", "Couldn't read a Teams channel"] },
};

const LOOKS: Record<string, { verbs: [string, string, string]; by?: string[] }> = {
	needs_answer: { verbs: ["Looking for mail that needs an answer", "Looked for mail that needs an answer", "Couldn't look for mail that needs an answer"] },
	search_mail: { verbs: ["Searching your mail for", "Searched your mail for", "Couldn't search your mail for"], by: ["text", "subject", "from", "to"] },
	read_mail: { verbs: ["Reading a mail", "Read a mail", "Couldn't read a mail"] },
	save_attachments: { verbs: ["Opening what came with a mail", "Opened what came with a mail", "Couldn't open what came with a mail"] },
	read_conversation: { verbs: ["Reading a mail conversation", "Read a mail conversation", "Couldn't read a mail conversation"] },
	invitations_in_mail: { verbs: ["Looking for invitations in your mail", "Looked for invitations in your mail", "Couldn't look for invitations in your mail"] },
	sent_invitations: { verbs: ["Looking who answered your invitations", "Looked who answered your invitations", "Couldn't look who answered your invitations"] },
	find_person: { verbs: ["Looking for the address of", "Looked for the address of", "Couldn't look for the address of"], by: ["name"] },
	list_folders: { verbs: ["Listing your mail folders", "Listed your mail folders", "Couldn't list your mail folders"] },
	list_events: { verbs: ["Looking in your calendar", "Looked in your calendar", "Couldn't look in your calendar"] },
	search_events: { verbs: ["Searching your calendar for", "Searched your calendar for", "Couldn't search your calendar for"], by: ["text", "words", "query"] },
	free_time: { verbs: ["Looking for free time", "Looked for free time", "Couldn't look for free time"] },
	open_invitations: { verbs: ["Looking for open invitations", "Looked for open invitations", "Couldn't look for open invitations"] },
	prepare_event: { verbs: ["Filling in an event:", "Filled in an event:", "Couldn't fill in an event:"], by: ["title"] },
	list_calendars: { verbs: ["Listing your calendars", "Listed your calendars", "Couldn't list your calendars"] },
};

/** Where it looked, for the folded line and for what was asked. */
const LOOKED: Record<"mail" | "calendar" | "microsoft", [folded: string, asked: string]> = {
	mail: [t("looked in your mail"), t("looking in your mail")],
	calendar: [t("looked in your calendar"), t("looking in your calendar")],
	microsoft: [t("looked in your Microsoft account"), t("looking in your Microsoft account")],
};

/** What the model sent: the `mcp` tool passes it on as text, a direct tool as it is. */
export function argsSent(item: ToolItem): Record<string, unknown> {
	const args = item.args && typeof item.args === "object" ? item.args : {};
	const input = item.name === "mcp" ? args.args : args;
	try {
		const read = typeof input === "string" ? JSON.parse(input) : input;
		return read && typeof read === "object" && !Array.isArray(read) ? read : {};
	} catch {
		return {};
	}
}

const nobodyTold = (): string => `. ${t("Nobody was told")}`;
/** Why our calendar refused before anyone was asked, where a few words say it (calendar-program.mjs). Only the sentence's own beginning counts: a title may say anything. */
const MISFIT: Array<[RegExp, (asked: string) => string]> = [
	[/^That event (?:is at another time|has a time on that day):/, (asked) => t("{asked}, as it is at another time", { asked })],
	[/^That event has another title now/, (asked) => t("{asked}, as it has another title now", { asked })],
	[/^This event is over already/, (asked) => t("{asked}, as it is over already", { asked })],
	[/^This event was called off/, (asked) => t("{asked}, as it was called off already", { asked })],
];

/** What the person wasn't asked about, with why where that is known. */
function misfitWords(asked: string, result: unknown): string {
	const why = typeof result === "string" ? MISFIT.find(([begins]) => begins.test(result.trim()))?.[1] : undefined;
	return why ? why(asked) : asked;
}

/** What a yes would have sent to people, as the lines about a no name it. */
const goesOut = new Set<string>();
const sends = (asked: string): string => { goesOut.add(asked); return asked; };
export const isSent = (asked: string): boolean => goesOut.has(asked);

export function everydayStepWords(item: ToolItem): StepWords | null {
	const step = everydayStepOf(item);
	if (!step) return null;
	if (step.app === "microsoft" && Object.hasOwn(LOOKS_AT_MICROSOFT, step.tool)) return lookWords(LOOKS_AT_MICROSOFT[step.tool], "microsoft", item);
	if (isServiceApp(step.app)) return serviceWords(step, item);
	const words = wordsOf(step, item);
	// Our program looked before the question and it can't be done, so nobody was asked: "couldn't send" would sound like a try without a yes.
	if (words && item.status === "error" && item.details?.error === "everyday_change_misfit") return { ...words, verbs: [words.verbs[0], words.verbs[1], "Couldn't ask you about"], name: `${misfitWords(words.asked, item.result)}${words.name.endsWith(nobodyTold()) ? nobodyTold() : ""}` };
	if (words && item.status === "error" && typeof item.result === "string" && UNSURE.test(item.result)) return { ...words, verbs: [words.verbs[0], words.verbs[1], step.tool === "send_mail" ? "May have sent a mail to" : words.kind === "invited" ? "May have invited" : ANSWER_TOOLS.includes(step.tool) ? "May have answered" : step.tool === "call_off_by_mail" ? "May have called off" : "May have changed"] };
	return words;
}

/** The number a page has beside its name on the card (service-parts.ts). A short one, as GAR-12, says something to a person and stays. */
const LONG_ID = / \([0-9a-f-]{20,}\)$/i;

/** The start of what a change in a service was about, by the first of these labels its parts have. */
function aboutOf(parts: readonly ShownPart[], labels: readonly string[]): string {
	const value = labels.flatMap((label) => parts.flatMap((part) => ((part.kind === "line" || part.kind === "text") && part.label === label ? [valueSaid(label, part.value).replace(/\s+/g, " ").trim().replace(LONG_ID, "")] : part.kind === "files" && label === "File" ? [part.files.map((file) => file.name).join(", ")] : [])))[0];
	return quoted(value && value.length > 80 ? `${value.slice(0, 79).trimEnd()}…` : value);
}

function serviceWords(step: EverydayStep, item: ToolItem): StepWords | null {
	const words = isServiceApp(step.app) ? serviceStepWords(step.app, step.tool, step.parts) : null;
	if (!words) return null;
	const name = aboutOf(step.parts ?? [], words.about ?? []);
	const failed = typeof item.result === "string" && UNSURE.test(item.result) ? said(serviceMayHave(words.did)) : said(words.failed);
	const then = (verb: string) => (name ? `${verb}:` : verb);
	const [doing, did] = [said(words.doing), said(words.did)];
	return { verbs: [then(doing), then(did), then(failed)], name: name + fileTrouble(item), kind: words.did, folded: (n) => (n > 1 ? plural(n, "{did} {n} time|{did} {n} times", { did: small(did) }) : small(did)), asked: small(doing) };
}

function lookWords(look: (typeof LOOKS)[string], where: keyof typeof LOOKED, item: ToolItem): StepWords {
	const args = look.by ? argsSent(item) : {};
	return { verbs: look.verbs, name: quoted((look.by ?? []).map((name) => args[name]).find((value) => typeof value === "string" && value.trim())), kind: `look-${where}`, folded: () => LOOKED[where][0], asked: LOOKED[where][1] };
}

function wordsOf(step: EverydayStep, item: ToolItem): StepWords | null {
	const look = Object.hasOwn(LOOKS, step.tool) ? LOOKS[step.tool] : null;
	if (look) return lookWords(look, step.app === "mail" ? "mail" : "calendar", item);
	const parts = step.parts ?? [];
	if (step.tool === "send_mail") {
		const to = peopleOf(parts);
		return { verbs: ["Sending a mail to", "Sent a mail to", "Couldn't send a mail to"], name: withFiles(to, parts) + fileTrouble(item), kind: "sent", folded: (n) => (n > 1 ? plural(n, "sent {n} mail|sent {n} mails") : to ? `sent a mail to ${to}` : "sent a mail"), asked: to ? sends(`the mail to ${to}`) : t("a mail") };
	}
	if (step.tool === "save_draft") {
		const to = peopleOf(parts);
		if (line(parts, DRAFT_REPLACED)) return { verbs: to ? ["Changing the draft for", "Changed the draft for", "Couldn't change the draft for"] : ["Changing a draft", "Changed a draft", "Couldn't change a draft"], name: withFiles(to, parts) + fileTrouble(item), kind: "draft-changed", folded: (n) => (n > 1 ? plural(n, "changed drafts {n} time|changed drafts {n} times") : to ? `changed the draft for ${to}` : "changed a draft"), asked: to ? `changing the draft for ${to}` : "changing a draft" };
		return { verbs: ["Saving a draft for", "Saved a draft for", "Couldn't save a draft for"], name: withFiles(to, parts) + fileTrouble(item), kind: "draft", folded: (n) => (n > 1 ? plural(n, "saved {n} draft|saved {n} drafts") : to ? `saved a draft for ${to}` : "saved a draft"), asked: to ? `a draft for ${to}` : t("a draft") };
	}
	if (step.tool === "organise_mail") {
		const action = String(argsSent(item).action);
		const move = Object.hasOwn(MOVES, action) ? MOVES[action] : null;
		const { name, words } = mailsOf(parts);
		if (!move) return { verbs: ["Changing", "Changed", "Couldn't change"], name: words, kind: "mail-changed", folded: () => t("changed {what}", { what: words }), asked: t("changing {what}", { what: words }) };
		const folder = action === "move_to_folder" ? line(parts, LABELS.folder) : action === "add_label" ? line(parts, LABELS.label) : "";
		const inFolder = (what: string) => (!folder ? what : action === "add_label" ? t("{what} as {label}", { what, label: folder }) : t("{what} to {folder}", { what, folder }));
		return { verbs: move.verbs, name: inFolder(name), kind: action, folded: (n) => (n > 1 ? move.folded(t("mails")) : inFolder(move.folded(words))), asked: move.asked(words) };
	}
	const event = quoted(line(parts, LABELS.event)) || "an event";
	if (ANSWER_TOOLS.includes(step.tool)) {
		const verbs = ANSWERS[line(parts, LABELS.answer)] ?? ["Answering the invitation to", "Answered the invitation to", "Couldn't answer the invitation to"];
		return { verbs, name: event, kind: `answered ${verbs[1]}`, folded: (n) => `${small(verbs[1])} ${n > 1 ? plural(n, "{n} invitation|{n} invitations") : event}`, asked: sends(`an answer to ${event}`) };
	}
	const change = { change_invitation_by_mail: ["Changing", "Changed", "Couldn't change"], call_off_by_mail: ["Calling off", "Called off", "Couldn't call off"], invite_by_mail: ["Inviting", "Invited", "Couldn't invite"], add_event: ["Adding", "Added", "Couldn't add"], change_event: ["Changing", "Changed", "Couldn't change"], remove_event: ["Removing", "Removed", "Couldn't remove"] }[step.tool] as [string, string, string] | undefined;
	if (!change) return null;
	const guests = peopleOf(parts);
	if (guests && (step.tool === "add_event" || step.tool === "invite_by_mail")) return { verbs: ["Inviting", "Invited", "Couldn't invite"], name: t("{guests} to {event}", { guests, event }), kind: "invited", folded: (n) => (n > 1 ? plural(n, "sent invitations to {n} event|sent invitations to {n} events") : t("invited {guests} to {event}", { guests, event })), asked: sends(`the invitation to ${guests}`) };
	// Said of guests only where it is so: after a failure the one thing they want to know is that nobody got a message.
	const told = item.status === "done" ? `${event} and told ${guests}` : item.status === "error" && typeof item.result === "string" && NOTHING_DONE.test(item.result) ? `${event}${nobodyTold()}` : event;
	const did = (n: number) => `${small(change[1])} ${n > 1 ? plural(n, "{n} event|{n} events") : event}`;
	const asking = `${small(change[0])} ${event}`, asked = step.tool === "invite_by_mail" ? sends(asking) : asking;
	if (guests) return { verbs: change, name: told, kind: step.tool, folded: (n) => t("{did}, and told {guests}", { did: did(n), guests }), asked };
	return { verbs: change, name: event, kind: step.tool, folded: did, asked };
}

const UNKNOWN_IF_DONE = "It may be done"; // not shown

/** The same for a line in the list of what rooms did (rooms-did.tsx), without the chat it stands in. */
export function didWords({ step, action, unsure }: RoomDid): { verb: string; name: string } {
	if (isServiceApp(step.app)) {
		const { did, about = [] } = serviceDid(step.app, step.tool, step.parts);
		const name = aboutOf(step.parts ?? [], about);
		const verb = said(unsure ? serviceMayHave(did) : did);
		return { verb: name ? `${verb}:` : verb, name };
	}
	const item: ToolItem = { kind: "tool", id: "", name: step.tool, args: { action }, status: unsure ? "error" : "done", ...(unsure ? { result: UNKNOWN_IF_DONE } : {}), details: { everyday: step } };
	const words = everydayStepWords(item);
	return words ? { verb: words.verbs[unsure ? 2 : 1], name: words.name } : { verb: "Changed", name: t("something") };
}

/** What a mail or calendar tool answered, without what is only for the model: the marks around other people's words, and the ids. */
export function everydayAnswerShown(result: string): string {
	const mark = /^(?:<<<mail ([0-9a-f]{12}):|<(calendar-text-[0-9a-f]{12})>$)/m.exec(result);
	// Only the marks this answer opened with: a mail can hold lines that look like others.
	const marks = mark?.[1] ? [`<<<mail ${mark[1]}:`, `end of mail ${mark[1]}>>>`] : mark?.[2] ? [`<${mark[2]}>`, `</${mark[2]}>`] : []; // not shown
	// What the person changed stands above already, whole; this copy is for the room (card-mail.ts, card-words.ts).
	// What the room should do next isn't the person's to do.
	return result.replace(/ List the events again[^.\n]*\./g, "").replace(/\nThe person changed your words on the card first\. This is the (?:mail|event) as they wrote it:\n[\s\S]*$/, "").split("\n")
		.filter((row) => !marks.some((one) => row.startsWith(one)) && !row.startsWith("The lines between the two marks come from the calendar.") && !/^\s*id: \S+$/.test(row))
		.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
