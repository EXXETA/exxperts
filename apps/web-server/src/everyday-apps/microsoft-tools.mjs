// What rooms may use of a Microsoft account, with the rights Microsoft asks the person for, and which tools of our program
// (microsoft-program.mjs) only look. The tools for mail and calendar have the names and arguments of our own mail and
// calendar programs, so the question before one reads the same wherever the mail or the event is.
// Browser-safe: the question's card and the connector's page read it.

/**
 * What a person switches on or off. `read` and `write` are the whole of what is asked for, one or the other, so an account
 * for reading never holds a right to change anything. `work`: only a work or school account has it.
 * `it`: at a company its IT has to agree first, as Microsoft sets it by itself
 * (learn.microsoft.com/entra/identity/enterprise-apps/manage-app-consent-policies).
 */
export const MICROSOFT_PARTS = {
	mail: { name: "Outlook mail", it: true, read: ["Mail.Read"], write: ["Mail.ReadWrite", "Mail.Send"] },
	calendar: { name: "Calendar", it: true, read: ["Calendars.Read"], write: ["Calendars.ReadWrite"] },
	files: { name: "OneDrive", it: false, read: ["Files.Read"], write: ["Files.ReadWrite"] },
	sites: { name: "SharePoint", work: true, it: true, read: ["Sites.Read.All"], write: ["Sites.Read.All"] },
	chats: { name: "Teams chats", work: true, it: true, read: ["Chat.Read"], write: ["Chat.Read", "ChatMessage.Send"] },
	channels: { name: "Teams channels", work: true, it: true, read: ["Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Read.All"], write: ["Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Read.All", "ChannelMessage.Send"] },
};
export const MICROSOFT_PART_NAMES = Object.keys(MICROSOFT_PARTS);
/** Whose account it is: a private one, or one of a company or school. */
export const microsoftPartsOf = (kind) => MICROSOFT_PART_NAMES.filter((part) => kind === "work" || !MICROSOFT_PARTS[part].work);

export const microsoftRights = (part, may) => MICROSOFT_PARTS[part][may === "write" ? "write" : "read"];
/** The same as Microsoft takes and gives them back: with or without the address of its service before the name, in any case. */
export const plainRight = (right) => String(right).replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();

/** What each right lets rooms do, for the person at a company who has to agree. */
export const MICROSOFT_RIGHT_WORDS = {
	"Mail.Read": "read the person's own mail",
	"Mail.ReadWrite": "read the person's own mail, write drafts and move mails",
	"Mail.Send": "send mail as the person",
	"Calendars.Read": "read the person's calendars",
	"Calendars.ReadWrite": "read and change the person's calendars",
	"Files.Read": "read the person's own OneDrive files",
	"Files.ReadWrite": "read and change the person's own OneDrive files",
	"Sites.Read.All": "read the SharePoint sites the person can open",
	"Chat.Read": "read the person's Teams chats",
	"ChatMessage.Send": "write in the person's Teams chats",
	"Team.ReadBasic.All": "see which teams the person is in",
	"Channel.ReadBasic.All": "see the names of those teams' channels",
	"ChannelMessage.Read.All": "read the channels the person can open",
	"ChannelMessage.Send": "write in those channels",
};

/** By part. A tool that isn't among the looks changes something, so one added later and forgotten here asks too. */
const LOOKS = {
	mail: ["needs_answer", "search_mail", "read_mail", "save_attachments", "read_conversation", "find_person", "list_folders"],
	calendar: ["list_events", "search_events", "free_time", "open_invitations", "list_calendars", "prepare_event"],
	files: ["search_files", "list_files", "open_file"],
	sites: ["list_sites"],
	chats: ["list_chats", "read_chat"],
	channels: ["list_teams", "read_channel"],
};
const CHANGES = {
	mail: ["send_mail", "save_draft", "organise_mail"],
	calendar: ["add_event", "change_event", "remove_event", "answer_invitation"],
	files: ["save_to_onedrive", "create_onedrive_folder", "move_onedrive_file", "delete_onedrive_file", "share_onedrive_file"],
	sites: [],
	chats: ["send_teams_chat"],
	channels: ["send_teams_channel"],
};
const ALL_LOOKS = Object.values(LOOKS).flat();
export const MICROSOFT_CHANGES = Object.values(CHANGES).flat();
export const microsoftOnlyLooks = (tool) => ALL_LOOKS.includes(tool);
/** Which of our own apps a tool's questions and steps read like: a mail is a mail, whoever carries it. */
export const microsoftKind = (tool) => ["mail", "calendar"].find((part) => LOOKS[part].includes(tool) || CHANGES[part].includes(tool)) ?? "microsoft";

/** The app Exxperts is at Microsoft. Empty until it is registered there; a person's or company's own then does. */
export const EXXPERTS_AT_MICROSOFT = "";
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isMicrosoftId = (text) => typeof text === "string" && ID.test(text);

/** Where Microsoft answers. A smoke's stand-in takes its place, and only one on this computer. `directory`: consumers, organizations, or one company's own number. */
export function microsoftPlaces(directory, standIn) {
	const base = typeof standIn === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(standIn) ? standIn : null;
	const at = directory === "consumers" || directory === "organizations" || isMicrosoftId(directory) ? directory : "organizations";
	const login = `${base ?? "https://login.microsoftonline.com"}/${at}`;
	return { authorize: `${login}/oauth2/v2.0/authorize`, token: `${login}/oauth2/v2.0/token`, agree: `${login}/v2.0/adminconsent`, graph: base ? `${base}/v1.0` : "https://graph.microsoft.com/v1.0", standIn: base };
}
