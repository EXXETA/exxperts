import { MICROSOFT_PARTS, type MicrosoftPart } from "../../../web-server/src/everyday-apps/microsoft-tools.mjs";
import type { May, NotConnected, Reach } from "./api";
import type { EverydayApp } from "./connect-store";
import { said, t } from "../words";

/** Said wherever a person reads that something may run without asking: these never do. */
export const EVERYDAY_ALWAYS_ASKS = "A mail, an event or a message always waits for your yes, also when a scheduled task wants it.";

export const APPS: Readonly<Record<EverydayApp, { name: string; line: string; /** In the Add connector menu, once there is one. */ another: string; first: string; reads: string; /** The same after "reads in". */ what: string; asks: string }>> = {
	mail: {
		name: t("Mail"),
		line: "Gmail, iCloud, GMX and more",
		another: "Another mail account",
		first: "What do I need to answer today?",
		reads: "Your mail",
		what: "your mail",
		asks: "Sending, saving a draft, moving or marking a mail",
	},
	calendar: {
		name: t("Calendar"),
		line: "Google, iCloud and more",
		another: "Another calendar",
		first: "What is on today?",
		reads: "Your events",
		what: "your calendar",
		asks: "Adding, changing or removing an event",
	},
	google: {
		name: "Google",
		line: "Gmail, Calendar, Drive, Docs, Sheets",
		another: "Another Google account",
		first: "What is on today, and which mails need an answer?",
		reads: "Your mails, events and files at Google",
		what: "your Google account",
		asks: "Sending, inviting, sharing, and anything else that changes something at Google",
	},
	microsoft: {
		name: "Microsoft",
		line: "Outlook, OneDrive, SharePoint, Teams",
		another: "Another Microsoft account",
		first: "What is on today, and which mails need an answer?",
		reads: "Your mails, events, files and chats at Microsoft",
		what: "your Microsoft account",
		asks: "Sending, inviting, sharing, and anything else that changes something at Microsoft",
	},
	slack: {
		name: "Slack",
		line: "Channels and messages",
		another: "Another Slack workspace",
		first: "What did I miss in Slack today?",
		reads: "Channels and messages you can see in Slack",
		what: "Slack",
		asks: "Sending a message, and anything else that changes Slack",
	},
	drive: {
		name: "Google Drive",
		line: "Files and documents",
		another: "Another Google Drive",
		first: "Which files changed in my Drive this week?",
		reads: "The files in your Drive",
		what: "your Drive",
		asks: "Making, changing or sharing a file",
	},
	notion: {
		name: "Notion",
		line: "Pages and databases",
		another: "Another Notion workspace",
		first: "Which Notion pages changed this week?",
		reads: "The pages and databases you can see in Notion",
		what: "Notion",
		asks: "Making, changing, moving or removing a page, and anything else that changes Notion",
	},
	linear: {
		name: "Linear",
		line: "Issues and projects",
		another: "Another Linear workspace",
		first: "What is assigned to me in Linear?",
		reads: "The issues and projects you can see in Linear",
		what: "Linear",
		asks: "Making or changing an issue, commenting, and anything else that changes Linear",
	},
};

export const REACHES: ReadonlyArray<readonly [Reach, string]> = [[30, "Last month"], [365, "Last year"], [0, "Everything"]];

export const MAYS: Readonly<Record<May, { label: string; line: Readonly<Record<EverydayApp, string>> }>> = {
	read: {
		label: "Only read",
		line: { mail: "Rooms find and read mail. They can't send or change anything.", calendar: "Rooms see your events. They can't change anything.", google: "Rooms find and read. They can't change anything.", microsoft: "Rooms find and read. They can't change anything.", slack: "", notion: "", linear: "", drive: "Rooms find and read files. They can't change anything." },
	},
	write: {
		label: "Read, and act when I say yes",
		line: { mail: "Rooms also write, send and tidy up. You see each one first, every time, and nothing goes while you're away: it waits for your yes.", calendar: "Rooms also add and change events and invite people. You see each one first, every time, and who hears of it.", google: "Rooms also write mails, change events and make files. You see each one first, every time. For some, Google then asks you once more.", microsoft: "Rooms also write mails and messages, change events and tidy files. You see each one first, every time.", slack: "", notion: "", linear: "", drive: "Rooms also make files. You see each one first, every time." },
	},
};

/** What is known besides the reason: what the service's refusal usually means, and whether exxperts itself chose the servers. */
export interface FailureWords {
	hint?: string;
	/** A service whose servers exxperts knows: a name or port of it is never the person's spelling. */
	known?: boolean;
	/** A calendar's private link: it has no password, and a refusal means that nobody made it, or that it was taken back. */
	link?: boolean;
}

const ENCRYPTIONS = { tls: "TLS", starttls: "STARTTLS", none: "None" } as const;

/** What went wrong at one server, and what to look at. Without the first capital, so it can follow other words. */
function atServer({ why, at }: Pick<NotConnected, "why" | "at">, service: string, known: boolean): string | null {
	if (known || !at) return null;
	const where = t("{host}, port {port}", { host: at.host, port: String(at.port) });
	if (why === "unreachable") return at.closed ? `${where} hung up. Check the port and the encryption.` : `nothing answers at ${where}. Check the port.`;
	if (why === "too-slow") return `${where} took too long to answer. Check the port, then try again.`;
	if (why === "encryption") {
		if (at.security) {
			const here = /^(localhost|127\.0\.0\.1|::1)$/i.test(at.host), other = at.security === "tls" ? "STARTTLS" : "TLS", how = at.security === "none" ? "no encryption" : ENCRYPTIONS[at.security];
			return here ? `${where} doesn't answer with ${how}. Try another encryption.` : `${where} doesn't answer with ${how}. Try ${other}.`;
		}
		return `${where} doesn't answer with an encrypted connection. Check the address.`;
	}
	if (why === "not-found") return `there is no server called ${at.host}. Check the spelling.`;
	if (why === "certificate") return `${at.host} couldn't prove who it is, so exxperts stopped there.`;
	return why === "password" ? `${service} refused this password.` : null;
}

const OFFLINE = "This computer doesn't seem to be online. Check the internet connection, then try again.";

/** Why an account couldn't be connected, in a sentence that names what to change. Never anything that was typed as a secret. */
export function failureLine(failure: Pick<NotConnected, "why" | "at" | "because">, service: string, { hint, known = false, link = false }: FailureWords = {}): string {
	const { why } = failure;
	// The name of a service exxperts knows is right: when it can't be looked up, nothing can.
	if (why === "offline" || (known && why === "not-found")) return OFFLINE;
	if (link && ["password", "not-allowed", "not-a-calendar"].includes(why)) return "This link doesn't open a calendar. Copy the whole link again, as it is on the calendar's page now. For an account's server address, go back and choose Another calendar account.";
	if (why === "sending") {
		const reason = failure.because === "offline" ? null : atServer({ why: failure.because ?? "other", at: failure.at }, "the outgoing server", known);
		return reason ? `Your mail opens, but sending doesn't work: ${reason}` : "Your mail opens, but the server refused to send.";
	}
	const there = atServer(failure, service, known);
	// A server's name keeps its small letters.
	if (there && why !== "password") return failure.at && there.startsWith(failure.at.host) ? there : `${there[0].toUpperCase()}${there.slice(1)}`;
	switch (why) {
		case "password": return `${service} refused this password.${hint ? ` ${hint}` : ""}`;
		case "not-found": return "There is no server by this name. Check the spelling.";
		case "unreachable":
		case "encryption": return `${service} didn't answer. Check the internet connection, then try again.`;
		case "certificate": return "The server couldn't prove who it is, so exxperts stopped there.";
		case "not-allowed": return `${service} keeps other programs out of this account. Allow them in its settings, then try again.`;
		case "not-a-calendar": return "There is no calendar at this address. Copy the whole link again.";
		case "too-slow": return `${service} took too long to answer. Try again.`;
		case "settings": return "Something in these details can't be right. Check them and try again.";
		case "other": return `${service} didn't let exxperts in.`;
	}
}

/** The same for a Google account, which has a sign-in in place of a password. */
export function googleFailureLine(failure: Pick<NotConnected, "why">): string {
	if (failure.why === "password") return "Google signed you out. Press Sign in again.";
	if (failure.why === "settings") return "Google doesn't know the client ID and secret any more. Remove this connector and connect Google again.";
	if (failure.why === "not-allowed") return "Google doesn't let other programs into this account. With a work or school account, its admin decides that.";
	return failureLine(failure, "Google", { known: true });
}

/** And for a Microsoft account. */
export function microsoftFailureLine(failure: Pick<NotConnected, "why">): string {
	if (failure.why === "password") return "Microsoft signed you out. Press Sign in again.";
	if (failure.why === "settings") return "Microsoft doesn't know the app any more that this was connected with. Remove this connector and connect Microsoft again.";
	if (failure.why === "not-allowed") return "Microsoft doesn't let rooms into this account. With a work or school account, its IT decides that.";
	return failureLine(failure, "Microsoft", { known: true });
}

/** What our own mail, calendar and Microsoft tools do, for the person who sets what rooms may do. What the tools say of themselves is written for the AI. */
const TOOL_LINES: Readonly<Record<string, string>> = {
	needs_answer: "Lists the mails that wait for your answer.",
	search_mail: "Finds mails by words, people, subject or date.",
	read_mail: "Reads one mail. It stays unread for you.",
	read_conversation: "Reads a whole conversation, with your answers.",
	save_attachments: "Puts what came with a mail into the room's Files.",
	find_person: "Finds somebody's address in your address book and your mails.",
	list_folders: "Lists your mail folders.",
	send_mail: "Sends a mail from your address, after your yes.",
	invitations_in_mail: "Lists the invitations that came by mail and wait for your answer.",
	answer_invitation_by_mail: "Answers an invitation by mail, after your yes.",
	sent_invitations: "Shows whom you invited by mail, and what they answered.",
	invite_by_mail: "Invites people to an event by mail, after your yes.",
	change_invitation_by_mail: "Tells the guests of a change by mail, after your yes.",
	call_off_by_mail: "Calls off an event by mail, after your yes.",
	save_draft: "Puts a mail into your Drafts, after your yes. It sends nothing.",
	organise_mail: "Archives, marks, labels or moves mails, after your yes. Nothing is deleted for good.",
	list_events: "Shows what is in your calendar on the days asked for.",
	search_events: "Finds events by words.",
	free_time: "Looks when you are free.",
	open_invitations: "Lists the invitations you haven't answered.",
	list_calendars: "Lists your calendars.",
	prepare_event: "Fills in a new event, for you to add with one press.",
	answer_invitation: "Answers an invitation, after your yes. Whoever invited you is told.",
	add_event: "Adds an event, after your yes. Guests get an invitation.",
	change_event: "Changes an event, after your yes. Its guests are told.",
	search_files: "Finds files in your OneDrive, and in SharePoint where that is on.",
	list_files: "Shows what is in a folder.",
	open_file: "Puts a copy of a file into the room's Files.",
	list_sites: "Finds SharePoint sites you can open.",
	save_to_onedrive: "Puts files of the room into your OneDrive, after your yes.",
	create_onedrive_folder: "Makes a folder in your OneDrive, after your yes.",
	move_onedrive_file: "Moves or renames a file, after your yes.",
	delete_onedrive_file: "Moves a file to OneDrive's recycle bin, after your yes.",
	share_onedrive_file: "Lets people you name open a file, after your yes. Microsoft mails them.",
	list_chats: "Lists your chats in Teams.",
	read_chat: "Reads the newest messages of a chat.",
	list_teams: "Lists your teams and their channels.",
	read_channel: "Reads the newest conversations of a channel.",
	send_teams_chat: "Writes in one of your chats, after your yes.",
	send_teams_channel: "Writes in a channel, after your yes. The whole team can read it.",
	remove_event: "Takes out an event, after your yes. Its guests are told.",
};

export const toolLine = (app: EverydayApp | undefined, tool: { name: string; description: string | null }): string | null => ((app === "mail" || app === "calendar" || app === "microsoft") && Object.hasOwn(TOOL_LINES, tool.name) ? TOOL_LINES[tool.name] : tool.description);

/** What rooms can read, with an account's own parts where it has a choice of them. */
export const readsLine = (app: EverydayApp, parts: readonly string[] = []): string =>
	app === "microsoft" && parts.length > 0 ? parts.map((part) => said(MICROSOFT_PARTS[part as MicrosoftPart]?.name ?? part)).join(", ") : APPS[app].reads;
