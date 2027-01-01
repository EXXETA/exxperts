/**
 * What a change in Google, Microsoft, Slack, Google Drive, Notion or Linear does, in plain words: on its step, in the lists of what rooms
 * did, and in the question before it. The services name their own tools and may add some (docs.slack.dev,
 * developers.google.com/workspace/drive, developers.notion.com/guides/mcp, linear.app/docs/mcp); one that isn't here is
 * told and asked about by its own name. Browser-safe: the connector's page, the finder and the question read it.
 */
import type { EverydayApp } from "./everyday-tools.js";
import { googleOwnName } from "./google-tools.mjs";

export type ServiceApp = Exclude<EverydayApp, "mail" | "calendar">;
export const isServiceApp = (app: EverydayApp | null | undefined): app is ServiceApp => app !== null && app !== undefined && app !== "mail" && app !== "calendar";
export const SERVICE_NAMES: Readonly<Record<ServiceApp, string>> = { google: "Google", microsoft: "Microsoft", slack: "Slack", drive: "Google Drive", notion: "Notion", linear: "Linear" };

/** `doing`, `did` and `to` end before the service's name; Microsoft's say the place in it themselves, OneDrive or Teams. */
interface Change {
	doing: string;
	did: string;
	/** After "Couldn't". */
	to: string;
	/** The argument that says it best, by the label its part has on the card (call-shown.ts). */
	about?: readonly string[];
	/** The question, without the service's name; none where the service's own words for the tool say it better. */
	ask?: { question: string; yes: string; line?: string };
}

const MESSAGE = ["Message", "Text"];
const TITLE = ["Title"];
const GONE = "This can't be undone.";
/** Label of the line that says what is changed; it also tells a changed issue from a new one, as Linear has one tool for both. */
export const CHANGES_LABEL = "Changes";

const SENT = "Once it is sent, it can't be taken back.";
/** Google's own names for its tools, without the service we put before them. The files' are the ones of Google Drive below. */
const GOOGLE: Readonly<Record<string, Change>> = {
	send_message: { doing: "Sending a mail with", did: "Sent a mail with", to: "send a mail with", about: ["Subject"], ask: { question: "Send this mail with", yes: "Send", line: SENT } },
	forward: { doing: "Forwarding a mail with", did: "Forwarded a mail with", to: "forward a mail with", about: ["Passes on"], ask: { question: "Forward this mail with", yes: "Forward", line: SENT } },
	create_draft: { doing: "Saving a draft in", did: "Saved a draft in", to: "save a draft in", about: ["Subject"], ask: { question: "Save this draft in", yes: "Save draft", line: "Nothing is sent." } },
	update_draft: { doing: "Changing a draft in", did: "Changed a draft in", to: "change a draft in", about: ["Subject"], ask: { question: "Change this draft in", yes: "Save draft", line: "Nothing is sent." } },
	label_thread: { doing: "Sorting a mail in", did: "Sorted a mail in", to: "sort a mail in", about: ["Label"], ask: { question: "Put a label on this in", yes: "Add label" } },
	"label_thread:read": { doing: "Sorting a mail in", did: "Sorted a mail in", to: "sort a mail in", ask: { question: "Mark this as not read in", yes: "Mark as not read" } },
	unlabel_thread: { doing: "Sorting a mail in", did: "Sorted a mail in", to: "sort a mail in", about: ["Takes off the label"], ask: { question: "Take a label off this in", yes: "Take off" } },
	"unlabel_thread:archive": { doing: "Archiving a mail in", did: "Archived a mail in", to: "archive a mail in", ask: { question: "Archive this in", yes: "Archive" } },
	"unlabel_thread:read": { doing: "Sorting a mail in", did: "Sorted a mail in", to: "sort a mail in", ask: { question: "Mark this as read in", yes: "Mark as read" } },
	trash_thread: { doing: "Moving a mail to the trash in", did: "Moved a mail to the trash in", to: "move a mail to the trash in", ask: { question: "Move this to the trash in", yes: "Move to trash", line: "You can get it back until your mail service empties the trash." } },
	untrash_thread: { doing: "Bringing back a mail in", did: "Brought back a mail in", to: "bring back a mail in", ask: { question: "Bring this mail back from the trash in", yes: "Bring back" } },
	create_event: { doing: "Adding an event in", did: "Added an event in", to: "add an event in", about: ["Event"], ask: { question: "Add this event in", yes: "Add" } },
	"create_event:tells": { doing: "Inviting people with", did: "Invited people with", to: "invite people with", about: ["Event"], ask: { question: "Send this invitation with", yes: "Send invitation" } },
	update_event: { doing: "Changing an event in", did: "Changed an event in", to: "change an event in", about: ["Event"], ask: { question: "Change this event in", yes: "Change event" } },
	delete_event: { doing: "Removing an event in", did: "Removed an event in", to: "remove an event in", about: ["Event"], ask: { question: "Remove this event in", yes: "Remove" } },
	respond_to_event: { doing: "Answering an invitation in", did: "Answered an invitation in", to: "answer an invitation in", about: ["Your answer"], ask: { question: "Answer this invitation in", yes: "Answer" } },
	update_doc: { doing: "Changing a document in", did: "Changed a document in", to: "change a document in", about: ["Document"], ask: { question: "Change this Google document with", yes: "Change document", line: "You can go back to an older version in Google Docs." } },
	update_values: { doing: "Changing a spreadsheet in", did: "Changed a spreadsheet in", to: "change a spreadsheet in", about: ["Spreadsheet"], ask: { question: "Change these cells in", yes: "Change cells", line: "What stands in them now goes." } },
	update_formulas: { doing: "Changing a spreadsheet in", did: "Changed a spreadsheet in", to: "change a spreadsheet in", about: ["Spreadsheet"], ask: { question: "Put these formulas into cells in", yes: "Put them in", line: "What stands in them now goes." } },
	append_values: { doing: "Adding rows to a spreadsheet in", did: "Added rows to a spreadsheet in", to: "add rows to a spreadsheet in", about: ["Spreadsheet"], ask: { question: "Add these rows in", yes: "Add rows" } },
	batch_clear_values: { doing: "Emptying cells in", did: "Emptied cells in", to: "empty cells in", about: ["Spreadsheet"], ask: { question: "Empty these cells in", yes: "Empty them", line: "You can go back to an older version in Google Sheets." } },
};

/** Said on the card of a file that takes another's place in OneDrive, and the label of a new name there: a step's words go by them. */
export const ONEDRIVE_REPLACES = "It takes the place of the file of that name.";
export const ONEDRIVE_NEW_NAME = "New name";
const READ_AT_ONCE = "They can read it at once.";
/** Mails and events there are told and asked about as those of the mail and calendar programs are. */
const MICROSOFT: Readonly<Record<string, Change>> = {
	save_to_onedrive: { doing: "Saving files in OneDrive", did: "Saved files in OneDrive", to: "save files in OneDrive", about: ["File", "File asked for"], ask: { question: "Save this in OneDrive at", yes: "Save" } },
	"save_to_onedrive:replace": { doing: "Replacing files in OneDrive", did: "Replaced files in OneDrive", to: "replace files in OneDrive", about: ["File", "File asked for"], ask: { question: "Replace this in OneDrive at", yes: "Replace", line: "OneDrive keeps the older version." } },
	create_onedrive_folder: { doing: "Making a folder in OneDrive", did: "Made a folder in OneDrive", to: "make a folder in OneDrive", about: ["New folder"], ask: { question: "Make this folder in OneDrive at", yes: "Make folder" } },
	move_onedrive_file: { doing: "Moving a file in OneDrive", did: "Moved a file in OneDrive", to: "move a file in OneDrive", about: ["File or folder"], ask: { question: "Move this in OneDrive at", yes: "Move", line: "Who can see it may change with its new place." } },
	"move_onedrive_file:rename": { doing: "Renaming a file in OneDrive", did: "Renamed a file in OneDrive", to: "rename a file in OneDrive", about: ["File or folder"], ask: { question: "Rename this in OneDrive at", yes: "Rename" } },
	delete_onedrive_file: { doing: "Deleting a file in OneDrive", did: "Deleted a file in OneDrive", to: "delete a file in OneDrive", about: ["File", "Folder"], ask: { question: "Delete this in OneDrive at", yes: "Delete", line: "It goes to OneDrive's recycle bin, where you can bring it back for a while." } },
	share_onedrive_file: { doing: "Sharing a file from OneDrive", did: "Shared a file from OneDrive", to: "share a file from OneDrive", about: ["File or folder"], ask: { question: "Share this from OneDrive at", yes: "Share", line: "Microsoft mails them a link, which opens once they sign in." } },
	send_teams_chat: { doing: "Sending a Teams message", did: "Sent a Teams message", to: "send a Teams message", about: ["Message"], ask: { question: "Send this Teams message at", yes: "Send", line: READ_AT_ONCE } },
	send_teams_channel: { doing: "Writing in a Teams channel", did: "Wrote in a Teams channel", to: "write in a Teams channel", about: ["Message"], ask: { question: "Send this to a Teams channel at", yes: "Send", line: "Everybody in that team can read it at once." } },
};

const CHANGES: Readonly<Record<ServiceApp, Readonly<Record<string, Change>>>> = {
	slack: {
		slack_send_message: { doing: "Sending a message in", did: "Sent a message in", to: "send a message in", about: MESSAGE, ask: { question: "Send this message in", yes: "Send", line: "Whoever is in that channel or chat can read it at once." } },
		slack_schedule_message: { doing: "Scheduling a message in", did: "Scheduled a message in", to: "schedule a message in", about: MESSAGE, ask: { question: "Schedule this message in", yes: "Schedule", line: "Slack sends it at that time by itself." } },
		slack_send_message_draft: { doing: "Drafting a message in", did: "Drafted a message in", to: "draft a message in", about: MESSAGE, ask: { question: "Keep this message as a draft in", yes: "Save draft", line: "Nothing is sent." } },
		slack_create_canvas: { doing: "Creating a canvas in", did: "Created a canvas in", to: "create a canvas in", about: TITLE, ask: { question: "Create this canvas in", yes: "Create" } },
		slack_update_canvas: { doing: "Changing a canvas in", did: "Changed a canvas in", to: "change a canvas in", about: TITLE, ask: { question: "Change this canvas in", yes: "Change canvas" } },
		slack_get_file_upload_url: { doing: "Preparing a file for", did: "Prepared a file for", to: "prepare a file for", about: ["Filename", "Title"] },
		slack_complete_file_upload: { doing: "Putting a file into", did: "Put a file into", to: "put a file into", about: TITLE },
	},
	google: GOOGLE,
	microsoft: MICROSOFT,
	drive: {
		create_file: { doing: "Creating a file in", did: "Created a file in", to: "create a file in", about: TITLE, ask: { question: "Create this file in", yes: "Create" } },
		copy_file: { doing: "Copying a file in", did: "Copied a file in", to: "copy a file in", about: TITLE, ask: { question: "Copy this file in", yes: "Copy" } },
		update_file: { doing: "Changing a file in", did: "Changed a file in", to: "change a file in", about: TITLE, ask: { question: "Change this file in", yes: "Change file" } },
		upload_file_revision: { doing: "Putting a new version into", did: "Put a new version into", to: "put a new version into", about: TITLE, ask: { question: "Put this new version into", yes: "Put it in" } },
		share_file: { doing: "Sharing a file in", did: "Shared a file in", to: "share a file in", ask: { question: "Share this file in", yes: "Share", line: "Whoever you share it with can open it at once." } },
		trash_file: { doing: "Moving a file to the trash in", did: "Moved a file to the trash in", to: "move a file to the trash in", ask: { question: "Move this file to the trash in", yes: "Move to trash", line: "You can bring it back from Drive's trash for 30 days." } },
		request_access: { doing: "Asking for access to a file in", did: "Asked for access to a file in", to: "ask for access to a file in", ask: { question: "Ask for access to this file in", yes: "Ask", line: "Its owner is told that you asked." } },
		add_comment_reply: { doing: "Answering a comment in", did: "Answered a comment in", to: "answer a comment in", ask: { question: "Answer this comment in", yes: "Answer" } },
		resolve_comment_thread: { doing: "Closing a comment in", did: "Closed a comment in", to: "close a comment in", ask: { question: "Close this comment in", yes: "Close" } },
	},
	notion: {
		"notion-create-pages": { doing: "Creating a page in", did: "Created a page in", to: "create a page in", about: TITLE, ask: { question: "Create this page in", yes: "Create" } },
		"notion-create-pages:several": { doing: "Creating pages in", did: "Created pages in", to: "create pages in", ask: { question: "Create these pages in", yes: "Create" } },
		"notion-update-page": { doing: "Changing a page in", did: "Changed a page in", to: "change a page in", about: [CHANGES_LABEL], ask: { question: "Change this page in", yes: "Change page" } },
		"notion-update-page:replace": { doing: "Replacing a page's text in", did: "Replaced a page's text in", to: "replace a page's text in", about: [CHANGES_LABEL], ask: { question: "Replace all the text of this page in", yes: "Replace", line: "What stands on the page now goes." } },
		"notion-duplicate-page": { doing: "Copying a page in", did: "Copied a page in", to: "copy a page in", about: ["Page"], ask: { question: "Copy this page in", yes: "Copy" } },
		"notion-move-pages": { doing: "Moving a page in", did: "Moved a page in", to: "move a page in", about: ["Page"], ask: { question: "Move this in", yes: "Move", line: "Who can see it may change with its new place." } },
		"notion-delete-pages": { doing: "Moving a page to the trash in", did: "Moved a page to the trash in", to: "move a page to the trash in", about: ["Page"], ask: { question: "Move this to the trash in", yes: "Move to trash", line: "You can bring it back from Notion's trash." } },
		"notion-delete-databases": { doing: "Moving a database to the trash in", did: "Moved a database to the trash in", to: "move a database to the trash in", ask: { question: "Move this database to the trash in", yes: "Move to trash", line: "You can bring it back from Notion's trash." } },
		"notion-restore-pages": { doing: "Bringing back a page in", did: "Brought back a page in", to: "bring back a page in", about: ["Page"], ask: { question: "Bring this back from the trash in", yes: "Bring back" } },
		"notion-create-database": { doing: "Creating a database in", did: "Created a database in", to: "create a database in", about: TITLE, ask: { question: "Create this database in", yes: "Create" } },
		"notion-update-data-source": { doing: "Changing a database in", did: "Changed a database in", to: "change a database in", ask: { question: "Change this database in", yes: "Change database" } },
		"notion-create-view": { doing: "Creating a view in", did: "Created a view in", to: "create a view in", ask: { question: "Create this view in", yes: "Create" } },
		"notion-update-view": { doing: "Changing a view in", did: "Changed a view in", to: "change a view in", ask: { question: "Change this view in", yes: "Change view" } },
		"notion-create-comment": { doing: "Adding a comment in", did: "Added a comment in", to: "add a comment in", about: ["Comment"], ask: { question: "Add this comment in", yes: "Add", line: "Whoever can see the page can read it at once." } },
		"notion-update-comment": { doing: "Changing a comment in", did: "Changed a comment in", to: "change a comment in", about: ["Comment"], ask: { question: "Change this comment in", yes: "Change comment" } },
		"notion-delete-comment": { doing: "Deleting a comment in", did: "Deleted a comment in", to: "delete a comment in", ask: { question: "Delete this comment in", yes: "Delete", line: GONE } },
	},
	linear: {
		save_issue: { doing: "Creating an issue in", did: "Created an issue in", to: "create an issue in", about: TITLE, ask: { question: "Create this issue in", yes: "Create", line: "Your team can see it at once." } },
		"save_issue:change": { doing: "Changing an issue in", did: "Changed an issue in", to: "change an issue in", about: [CHANGES_LABEL], ask: { question: "Change this issue in", yes: "Change issue" } },
		save_comment: { doing: "Adding a comment in", did: "Added a comment in", to: "add a comment in", about: ["Comment"], ask: { question: "Add this comment in", yes: "Add", line: "Whoever follows the issue may be told at once." } },
		"save_comment:change": { doing: "Changing a comment in", did: "Changed a comment in", to: "change a comment in", about: ["Comment"], ask: { question: "Change this comment in", yes: "Change comment" } },
		delete_comment: { doing: "Deleting a comment in", did: "Deleted a comment in", to: "delete a comment in", ask: { question: "Delete this comment in", yes: "Delete", line: GONE } },
		save_project: { doing: "Creating a project in", did: "Created a project in", to: "create a project in", about: ["Name"], ask: { question: "Create this project in", yes: "Create" } },
		"save_project:change": { doing: "Changing a project in", did: "Changed a project in", to: "change a project in", about: [CHANGES_LABEL], ask: { question: "Change this project in", yes: "Change project" } },
		save_milestone: { doing: "Creating a milestone in", did: "Created a milestone in", to: "create a milestone in", about: ["Name"], ask: { question: "Create this milestone in", yes: "Create" } },
		"save_milestone:change": { doing: "Changing a milestone in", did: "Changed a milestone in", to: "change a milestone in", about: [CHANGES_LABEL], ask: { question: "Change this milestone in", yes: "Change milestone" } },
		create_document: { doing: "Creating a document in", did: "Created a document in", to: "create a document in", about: TITLE, ask: { question: "Create this document in", yes: "Create" } },
		update_document: { doing: "Changing a document in", did: "Changed a document in", to: "change a document in", about: [CHANGES_LABEL], ask: { question: "Change this document in", yes: "Change document" } },
		create_issue_label: { doing: "Creating a label in", did: "Created a label in", to: "create a label in", about: ["Name"], ask: { question: "Create this label in", yes: "Create" } },
		create_attachment: { doing: "Attaching a file in", did: "Attached a file in", to: "attach a file in", about: TITLE, ask: { question: "Attach this in", yes: "Attach" } },
		delete_attachment: { doing: "Deleting an attachment in", did: "Deleted an attachment in", to: "delete an attachment in", ask: { question: "Delete this attachment in", yes: "Delete", line: GONE } },
	},
};

const wordsFor = (app: ServiceApp, called: string, kind: string): Change | null => {
	const tool = app === "google" ? googleOwnName(called) : called;
	for (const mine of app === "google" ? [CHANGES.google, CHANGES.drive] : [CHANGES[app]]) for (const key of [`${tool}:${kind}`, tool]) if (Object.hasOwn(mine, key)) return mine[key]!;
	return null;
};

/** Whose tool it is, for a kept step that says its tool alone. */
export const serviceOfTool = (tool: string): ServiceApp | null => googleOwnName(tool) !== tool ? "google" : (Object.keys(CHANGES) as ServiceApp[]).find((app) => Object.hasOwn(CHANGES[app], tool)) ?? null;

/** What of a call makes it another change than its tool's name says. */
function kindOf(args: Record<string, unknown>): string {
	if (Array.isArray(args.attendeeEmails) && args.attendeeEmails.length > 0) return "tells";
	if (Array.isArray(args.labelIds) && args.labelIds.length === 1) return args.labelIds[0] === "INBOX" ? "archive" : args.labelIds[0] === "UNREAD" ? "read" : "";
	if (args.command === "replace_content" || args.replace === true) return "replace";
	if (args.new_name !== undefined && args.to_folder === undefined && args.to_start !== true) return "rename";
	if (Array.isArray(args.pages) && args.pages.length !== 1) return "several";
	return args.id === undefined ? "" : "change";
}

export interface ServiceStepWords { doing: string; did: string; failed: string; about?: readonly string[] }

/** A step's words, from the parts it kept of its call; `parts` as call-shown.ts makes them. */
export function serviceStepWords(app: ServiceApp, tool: string, parts: readonly { kind: string; label?: string; value?: string }[] = []): ServiceStepWords | null {
	const line = (label: string) => parts.some((part) => part.kind === "line" && part.label === label);
	const several = parts.filter((part) => part.kind === "line" && /^Page \d+$/.test(part.label ?? "")).length > 1;
	const words = wordsFor(app, tool, parts.some((part) => part.kind === "note" && [REPLACES, ONEDRIVE_REPLACES].includes((part as { words?: string }).words ?? "")) ? "replace" : several ? "several" : parts.some((part) => part.kind === "who" && part.label === "Invites") ? "tells" : line(CHANGES_LABEL) ? "change" : app === "microsoft" && line(ONEDRIVE_NEW_NAME) && !line("Moves it to") ? "rename" : "");
	const name = app === "microsoft" ? "" : ` ${SERVICE_NAMES[app]}`;
	return words && { doing: `${words.doing}${name}`, did: `${words.did}${name}`, failed: `Couldn't ${words.to}${name}`, about: words.about };
}

/** Said on the card of a page whose whole text goes. */
export const REPLACES = "The whole text of the page is replaced by this.";

export function serviceDid(app: ServiceApp, tool: string, parts?: Parameters<typeof serviceStepWords>[2]): { did: string; about?: readonly string[] } {
	const words = serviceStepWords(app, tool, parts);
	if (words) return { did: words.did, about: words.about };
	return { did: `Used ${tool.replace(/^(?:slack_|notion-)/, "").replace(/[_-]/g, " ").trim() || "a tool"}` };
}

/** The same where the service didn't say whether it went through. */
export const serviceMayHave = (did: string): string => `May have ${did.charAt(0).toLowerCase()}${did.slice(1)}`;

/** The question before a change, without the connector's name after it; null for a tool with no words here. */
export function serviceQuestion(app: ServiceApp, tool: string, args: unknown): string | null {
	return wordsFor(app, tool, kindOf((args ?? {}) as Record<string, unknown>))?.ask?.question ?? null;
}

/** Every question with the words of its yes, for the page that reads one back; the tool said as "Create a page". `plain`: the connector's name that is left out, as the question says the place itself. */
export const SERVICE_QUESTIONS: ReadonlyArray<{ tool: string; question: string; yes: string; line?: string; plain?: string }> = Object.entries(CHANGES).flatMap(([app, tools]) =>
	Object.values(tools).flatMap(({ to, ask }) => (ask ? [{ tool: `${to.charAt(0).toUpperCase()}${to.slice(1)}`.replace(/ in(?:to)?$/, ""), ...ask, ...(app === "microsoft" ? { plain: SERVICE_NAMES.microsoft } : {}) }] : [])));
