// What rooms get of Google's own connectors (developers.google.com/workspace/guides/configure-mcp-servers): which tools,
// and which of their arguments. Google describes them itself, on the live connection; one that isn't here isn't offered.
// Left out on purpose: a filter, which could pass on every later mail unseen; a draft sent by its number, HTML and
// attached bytes, which the question before a mail couldn't show; whatever changes a file's rights for good.
// Browser-safe: the question's card and the connector's page read it.

/** What a person switches on or off, with the rights Google asks them for. `write` comes on top of `read`. */
export const GOOGLE_PARTS = {
	gmail: { name: "Gmail", read: ["gmail.readonly"], write: ["gmail.compose", "gmail.modify"] },
	calendar: { name: "Calendar", read: ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events.readonly"], write: ["calendar.events"] },
	files: { name: "Drive, Docs and Sheets", read: ["drive.readonly"], write: ["drive.file", "documents", "spreadsheets"] },
};
export const GOOGLE_PART_NAMES = Object.keys(GOOGLE_PARTS);
const RIGHT = "https://www.googleapis.com/auth/";

export const googleRights = (part, may) => [...GOOGLE_PARTS[part].read, ...(may === "write" ? GOOGLE_PARTS[part].write : [])].map((right) => `${RIGHT}${right}`);

const MAIL = ["to", "cc", "bcc", "subject", "body"];
const EVENT = ["calendarId", "summary", "startTime", "endTime", "allDay", "timeZone", "location", "description", "addGoogleMeetUrl"];
const tool = (part, service, name, args, more = {}) => ({ name: `${service}_${name}`, part, service, tool: name, args, ...more });
const CHANGES = { changes: true };

export const GOOGLE_TOOLS = [
	tool("gmail", "gmail", "search_threads", ["query", "pageSize", "pageToken", "includeTrash"]),
	tool("gmail", "gmail", "get_thread", ["threadId"]),
	tool("gmail", "gmail", "get_message", ["messageId"]),
	tool("gmail", "gmail", "list_drafts", ["query", "pageSize", "pageToken"]),
	tool("gmail", "gmail", "get_draft", ["draftId"]),
	tool("gmail", "gmail", "list_labels", []),
	tool("gmail", "gmail", "send_message", [...MAIL, "replyToMessageId", "replyThreadId", "includeSignature"], { ...CHANGES, needs: ["to", "body"] }),
	tool("gmail", "gmail", "forward", ["messageId", "to", "cc", "bcc", "forwardText"], { ...CHANGES, needs: ["to"] }),
	tool("gmail", "gmail", "create_draft", [...MAIL, "replyToMessageId"], CHANGES),
	tool("gmail", "gmail", "update_draft", ["draftId", ...MAIL], CHANGES),
	tool("gmail", "gmail", "label_thread", ["threadId", "labelIds"], CHANGES),
	tool("gmail", "gmail", "unlabel_thread", ["threadId", "labelIds"], CHANGES),
	tool("gmail", "gmail", "trash_thread", ["threadId"], CHANGES),
	tool("gmail", "gmail", "untrash_thread", ["threadId"], CHANGES),
	tool("calendar", "calendar", "list_events", ["calendarId", "startTime", "endTime", "timeZone", "fullText", "orderBy", "pageSize", "pageToken"]),
	tool("calendar", "calendar", "search_events", ["query", "pageSize", "pageToken"]),
	tool("calendar", "calendar", "get_event", ["calendarId", "eventId"]),
	tool("calendar", "calendar", "list_calendars", ["pageSize", "pageToken"]),
	tool("calendar", "calendar", "suggest_time", ["attendeeEmails", "durationMinutes", "startTime", "endTime", "timeZone"]),
	tool("calendar", "calendar", "create_event", [...EVENT, "attendeeEmails"], { ...CHANGES, repeats: true }),
	tool("calendar", "calendar", "update_event", ["eventId", ...EVENT, "addedAttendeeEmails", "removedAttendeeEmails"], CHANGES),
	tool("calendar", "calendar", "delete_event", ["calendarId", "eventId"], CHANGES),
	tool("calendar", "calendar", "respond_to_event", ["calendarId", "eventId", "responseStatus", "responseComment"], CHANGES),
	tool("files", "drive", "search_files", ["query", "orderBy", "pageSize", "pageToken"]),
	tool("files", "drive", "list_recent_files", ["orderBy", "pageSize", "pageToken"]),
	tool("files", "drive", "get_file_metadata", ["fileId"]),
	tool("files", "drive", "get_file_permissions", ["fileId"]),
	tool("files", "drive", "read_file_content", ["fileId", "includeComments"]),
	tool("files", "drive", "create_file", ["title", "textContent", "contentMimeType", "parentId"], CHANGES),
	tool("files", "drive", "copy_file", ["fileId", "title", "parentId"], CHANGES),
	tool("files", "drive", "update_file", ["fileId", "title", "description", "parentId", "starred"], CHANGES),
	tool("files", "drive", "share_file", ["fileId", "emailAddress", "permissionId", "role", "expirationTime"], CHANGES),
	tool("files", "drive", "trash_file", ["fileId"], CHANGES),
	tool("files", "drive", "add_comment_reply", ["fileId", "commentId", "replyContent"], CHANGES),
	tool("files", "docs", "read_doc", ["documentId", "commentsIncluded"]),
	tool("files", "docs", "update_doc", ["documentId", "requests"], CHANGES),
	tool("files", "sheets", "get_spreadsheet", ["spreadsheetId"]),
	tool("files", "sheets", "get_values", ["spreadsheetId", "range"]),
	tool("files", "sheets", "update_values", ["spreadsheetId", "range", "values"], CHANGES),
	tool("files", "sheets", "update_formulas", ["spreadsheetId", "range", "formulas"], CHANGES),
	tool("files", "sheets", "append_values", ["spreadsheetId", "range", "values"], CHANGES),
	tool("files", "sheets", "batch_clear_values", ["spreadsheetId", "ranges"], CHANGES),
];

/** The name Google gives a tool, without the service we put before it. */
export const googleOwnName = (name) => name.replace(/^(?:gmail|calendar|drive|docs|sheets)_/, "");

/** Where the services answer. A smoke's stand-in takes their place, and only one on this computer. */
export const GOOGLE_SIGN_IN = { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token" };
export function googlePlaces(standIn) {
	const base = typeof standIn === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(standIn) ? standIn : null;
	return base
		? { authorize: `${base}/authorize`, token: `${base}/token`, server: (service) => `${base}/${service}/mcp/v1` }
		: { ...GOOGLE_SIGN_IN, server: (service) => `https://${service}mcp.googleapis.com/mcp/v1` };
}
