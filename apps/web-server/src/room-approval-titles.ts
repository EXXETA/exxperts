/**
 * The questions a room asks the person before it acts, read back by the away
 * note and by the card's resolved line. The page reads this file, so it imports
 * only what the page can too.
 */
import { SERVICE_NAMES, SERVICE_QUESTIONS, type ServiceApp, serviceQuestion } from "./everyday-apps/service-words.js";

/** The command approval card's title. */
export const PERSISTENT_ROOM_COMMAND_APPROVAL_TITLE = "Run this command?";

/** A connector tool's approval card title. */
export function connectorApprovalTitle(tool: string, connector: string): string {
	return `Use ${tool} in ${connector}?`;
}

interface EverydayQuestion {
	/** The tool's title. */
	tool: string;
	/** What organise_mail is to do; its question says which. */
	action?: string;
	/** What the answer to an invitation says; its question says which. */
	answer?: string;
	/** Asked in these words when people hear of it, or a draft gives way: any of these in the call. Whatever stands there counts, so nothing odd in it gets the quieter question. */
	tells?: readonly string[];
	question: string;
	/** The yes says what it does: after many of them nobody reads the title any more. */
	yes: string;
	/** What can't be taken back, or how it can. */
	line?: string;
}

const ANSWER_MAIL_LINE = "Once it is sent, it can't be taken back. You can still send another answer later.";
const INVITE_MAIL_LINE = "Once it is sent, it can't be taken back. The event can still be called off by another mail.";
const ANSWER_LINE = "Your calendar service tells them at once. You can still change your answer later.";

/** The everyday apps' own questions, said as what would happen, by the tool's title. Another connector's tool never gets one, whatever it calls itself: its question starts with "Use". */
const EVERYDAY_QUESTIONS: readonly EverydayQuestion[] = [
	{ tool: "Send a mail", question: "Send this mail with", yes: "Send", line: "Once it is sent, it can't be taken back." },
	{ tool: "Save a draft", tells: ["draft"], question: "Change this draft in", yes: "Save draft", line: "Nothing is sent." },
	{ tool: "Save a draft", question: "Save this draft in", yes: "Save draft", line: "Nothing is sent." },
	{ tool: "Organise mail", action: "archive", question: "Archive this in", yes: "Archive" },
	{ tool: "Organise mail", action: "mark_read", question: "Mark this as read in", yes: "Mark as read" },
	{ tool: "Organise mail", action: "mark_unread", question: "Mark this as not read in", yes: "Mark as not read" },
	{ tool: "Organise mail", action: "move_to_trash", question: "Move this to the trash in", yes: "Move to trash", line: "You can get it back until your mail service empties the trash." },
	{ tool: "Organise mail", action: "move_to_folder", question: "Move this to another folder in", yes: "Move" },
	{ tool: "Organise mail", action: "add_label", question: "Put a label on this in", yes: "Add label" },
	{ tool: "Organise mail", action: "remove_label", question: "Take a label off this in", yes: "Take off" },
	{ tool: "Organise mail", question: "Make this change in", yes: "Allow this time" },
	{ tool: "Add an event", tells: ["guests"], question: "Send this invitation with", yes: "Send invitation", line: "Your calendar service mails it to them at once. The event can still be called off, but the mail can't be taken back." },
	{ tool: "Change an event", tells: ["guests_now", "add_guests", "remove_guests"], question: "Tell the guests and change this event in", yes: "Change and tell them", line: "Your calendar service mails them at once, which can't be taken back." },
	{ tool: "Remove an event", tells: ["guests_now"], question: "Tell the guests and call off this event in", yes: "Call it off", line: "Your calendar service mails them at once. This can't be undone." },
	{ tool: "Answer an invitation", answer: "yes", question: "Say yes to this invitation in", yes: "Say yes", line: ANSWER_LINE },
	{ tool: "Answer an invitation", answer: "maybe", question: "Say maybe to this invitation in", yes: "Say maybe", line: ANSWER_LINE },
	{ tool: "Answer an invitation", answer: "no", question: "Decline this invitation in", yes: "Decline", line: ANSWER_LINE },
	{ tool: "Answer an invitation", question: "Answer this invitation in", yes: "Answer", line: ANSWER_LINE },
	{ tool: "Answer an invitation by mail", answer: "yes", question: "Say yes to this invitation by mail with", yes: "Send yes", line: ANSWER_MAIL_LINE },
	{ tool: "Answer an invitation by mail", answer: "maybe", question: "Say maybe to this invitation by mail with", yes: "Send maybe", line: ANSWER_MAIL_LINE },
	{ tool: "Answer an invitation by mail", answer: "no", question: "Decline this invitation by mail with", yes: "Send no", line: ANSWER_MAIL_LINE },
	{ tool: "Answer an invitation by mail", question: "Answer this invitation by mail with", yes: "Send answer", line: ANSWER_MAIL_LINE },
	{ tool: "Invite people by mail", question: "Send this invitation by mail with", yes: "Send invitation", line: INVITE_MAIL_LINE },
	{ tool: "Change an invitation by mail", question: "Tell the guests of this change by mail with", yes: "Tell them", line: "Once it is sent, it can't be taken back." },
	{ tool: "Call off an event by mail", question: "Call off this event by mail with", yes: "Call it off", line: "They are told at once. This can't be undone." },
	{ tool: "Add an event", question: "Add this event in", yes: "Add" },
	{ tool: "Change an event", question: "Change this event in", yes: "Change event" },
	{ tool: "Remove an event", question: "Remove this event in", yes: "Remove", line: "This can't be undone." },
];

/** A connector that only has the app's own name isn't named again: "Send this mail?". One the person or its service named is, as there may be two. */
const PLAIN_NAME = { mail: "Mail", calendar: "Calendar" } as const;
const MAIL_TOOLS: ReadonlySet<string> = new Set(["Send a mail", "Answer an invitation by mail", "Invite people by mail", "Change an invitation by mail", "Call off an event by mail", "Save a draft", "Organise mail"]);
const plainNameOf = (tool: string): string => PLAIN_NAME[MAIL_TOOLS.has(tool) ? "mail" : "calendar"];
/** The question without the word that leads to the name. */
const shortened = (question: string): string => question.replace(/ (?:in|with|at)$/, "");

/** The question before one of exxperts' own mail and calendar tools; the usual one for any other of theirs. */
export function everydayApprovalTitle(tool: string, connector: string, args?: unknown): string {
	const given = (args ?? {}) as Record<string, unknown>;
	const tells = (names: readonly string[]) => names.some((name) => given[name] !== undefined && !(Array.isArray(given[name]) && given[name].length === 0));
	const question = EVERYDAY_QUESTIONS.find((one) => one.tool === tool && (one.action === undefined || one.action === given.action) && (one.answer === undefined || one.answer === given.answer) && (one.tells === undefined || tells(one.tells)))?.question;
	if (!question) return connectorApprovalTitle(tool, connector);
	return connector === plainNameOf(tool) ? `${shortened(question)}?` : `${question} ${connector}?`;
}

/** The question before a change in Google, Slack, Notion, Linear, OneDrive or Teams; the usual one for a tool it has no words for. */
export function serviceApprovalTitle(app: ServiceApp, toolName: string, tool: string, connector: string, args?: unknown): string {
	const question = serviceQuestion(app, toolName, args);
	if (!question) return connectorApprovalTitle(tool, connector);
	return app === "microsoft" && connector === SERVICE_NAMES.microsoft ? `${shortened(question)}?` : `${question} ${connector}?`;
}

/** An everyday question's yes, and its line about taking it back; null for another question, and for a change it has no words for, which keeps the connector's own warning. */
export function everydayAnswer(title: string): { yes: string; line?: string } | null {
	const asked = everydayAsked(title);
	return asked === null || asked.question === "Make this change in" ? null : { yes: asked.yes, line: asked.line };
}

/** One of the everyday questions, back as its tool and connector. Older ones name it always. */
function everydayAsked(title: string): (EverydayQuestion & { connector: string }) | null {
	for (const one of EVERYDAY_QUESTIONS) {
		if (title === `${shortened(one.question)}?`) return { ...one, connector: plainNameOf(one.tool) };
		if (title.startsWith(`${one.question} `) && title.endsWith("?")) return { ...one, connector: title.slice(one.question.length + 1, -1) };
	}
	// These name their connector always, so "Create this page?" is nobody's question. Only "Save this in OneDrive?" says enough by itself.
	for (const one of SERVICE_QUESTIONS) {
		if (one.plain && title === `${shortened(one.question)}?`) return { ...one, connector: one.plain };
		if (title.startsWith(`${one.question} `) && title.endsWith("?")) return { ...one, connector: title.slice(one.question.length + 1, -1) };
	}
	return null;
}

/** What a connector tool's card asked to use ("Delete project in Asana"); null for any other question. */
export function connectorApprovalSubject(title: string): string | null {
	const everyday = everydayAsked(title);
	if (everyday) return `${everyday.tool} in ${everyday.connector}`;
	return /^Use (.+ in .+)\?$/.exec(title)?.[1] ?? null;
}

/** The connector question's first line, for a tool the connector marks neither read-only nor as not destructive. */
export function connectorRiskLine(connector: string): string {
	return `This may change or delete something in ${connector}.`;
}

/** The softer first line, for a tool the connector marks as not destructive and not read-only. */
export function connectorChangeLine(connector: string): string {
	return `This may change something in ${connector}.`;
}

/** For a call that may have been done already: the try before broke off, or its connector didn't say. */
export function connectorAgainLine(connector: string): string {
	return `This may be done already. The last try ended without a clear answer from ${connector}, so look there first.`;
}

/** Over what the room would send, which the room wrote itself. */
export const CONNECTOR_SENT_LABEL = "What the room would send. It wrote this itself, and the app hasn't checked it.";

/** The tool a connector question asks to use, by its title and the connector's name as the card shows them; null when the title isn't that question's. */
export function connectorApprovalTool(title: string, connector: string): string | null {
	const everyday = everydayAsked(title);
	if (everyday) return everyday.connector === connector ? everyday.tool : null;
	const end = ` in ${connector}?`;
	return title.startsWith("Use ") && title.endsWith(end) && title.length > 4 + end.length ? title.slice(4, -end.length) : null;
}

/** What a connector's tool may do, as the person sets it on the connector's page: the same in every room where the connector is on. */
export const CONNECTOR_TOOL_CHOICES = ["allow", "ask", "blocked"] as const;
export type ConnectorToolChoice = (typeof CONNECTOR_TOOL_CHOICES)[number];

/** Each choice's words, on the connector's page and, for "allow", as the question's lasting answer. */
export const CONNECTOR_CHOICE_WORDS: Readonly<Record<ConnectorToolChoice, string>> = { allow: "Always allow", ask: "Ask first", blocked: "Blocked" };

/** Under the question where Always allow is offered: how far that answer reaches. */
export function connectorAlwaysAllowLine(tool: string, connector: string): string {
	return `${CONNECTOR_CHOICE_WORDS.allow} lets ${tool} run without asking in every room where ${connector} is on, also when you're away.`;
}

/** A blocked tool's stopped step, by what it asked to use ("Delete project in Asana"). */
export function connectorBlockedLine(use: string): string {
	return `Didn't run: ${use} is blocked. You can change this in Settings, Connectors.`;
}

/** What an old hand-off question asked a specialist to create ("an SVG chart"); null for any other question. */
export function handOffApprovalSubject(title: string): string | null {
	return /^Have a specialist create (.+)\?$/.exec(title)?.[1] ?? null;
}

/** Specialists are switched off: what an old hand-off card says now. */
export const SPECIALISTS_OFF_SENTENCE = "Specialists are switched off, so nothing was started.";
