/**
 * Which tools of a person's everyday apps change something (how the question
 * before each one reads is call-shown.ts). The room's gate asks before these
 * every time, in every room: no Always allow, no old yes, and no room that
 * asks nothing lets one through. Browser-safe: the connector's page reads it.
 */

import { googleOwnName } from "./google-tools.mjs";
import { microsoftKind, microsoftOnlyLooks } from "./microsoft-tools.mjs";

/** Mail, calendar, Google and Microsoft run in programs of ours; the others in the service's own connector. `drive` is Google Drive alone, from before one sign-in held all of Google. */
export type EverydayApp = "mail" | "calendar" | "google" | "microsoft" | "slack" | "drive" | "notion" | "linear";

/** The mark an entry of ours carries in the connector file. */
export const EVERYDAY_APP_KEY = "exxpertsApp";

const APPS: readonly unknown[] = ["mail", "calendar", "google", "microsoft", "slack", "drive", "notion", "linear"] satisfies EverydayApp[];
export const isEverydayApp = (value: unknown): value is EverydayApp => APPS.includes(value);

/** Notion and Linear let exxperts in by a sign-in alone. */
export const SIGN_IN_ONLY_URLS = { notion: "https://mcp.notion.com/mcp", linear: "https://mcp.linear.app/mcp" } as const;

/** What a tool's question and step read like: a mail through a Microsoft account is a mail. */
export const kindOfTool = (app: EverydayApp | null, tool: string): EverydayApp | null => (app === "microsoft" ? microsoftKind(tool) : app);

/** Where each service runs its connector. Mail, calendar and Microsoft are programs of ours, known by their mark alone. */
const SERVICE_HOSTS: Readonly<Record<string, EverydayApp>> = { "mcp.slack.com": "slack", "drivemcp.googleapis.com": "drive", ...Object.fromEntries(["gmail", "calendar", "docs", "sheets"].map((one) => [`${one}mcp.googleapis.com`, "google" as const])), "mcp.notion.com": "notion", "mcp.linear.app": "linear" };

function serviceAt(address: unknown): EverydayApp | null {
	if (typeof address !== "string" || !URL.canParse(address)) return null;
	const host = new URL(address).hostname.replace(/\.$/, "");
	return Object.hasOwn(SERVICE_HOSTS, host) ? SERVICE_HOSTS[host] : null;
}

/**
 * Which everyday app an entry is: by our mark, or by the address it reaches.
 * One typed in by its web address, written into the file or brought in from
 * another app has no mark, and changes the same pages and issues. The address
 * may also stand among the words of a program that passes the calls on.
 */
export function everydayAppOf(entry: unknown): EverydayApp | null {
	if (!entry || typeof entry !== "object") return null;
	const { [EVERYDAY_APP_KEY]: app, url, args } = entry as Record<string, unknown>;
	if (isEverydayApp(app)) return app;
	for (const address of [url, ...(Array.isArray(args) ? args : [])]) {
		const service = serviceAt(address);
		if (service) return service;
	}
	return null;
}

/** How our mail and calendar programs begin when the account itself doesn't answer or let them in (mail-settings.mjs, calendar-program.mjs), and not when it is only this change that can't be made. */
const AWAY = /^(?:Nothing was sent\. )?(?:The (?:[a-z]+ )?mail server(?: (?:couldn't be reached|took too long|didn't accept the user name|doesn't let apps in|couldn't prove who it is)|'s address couldn't be found)|The calendar(?: server)? (?:doesn't accept the saved|can't be (?:trusted|found|reached)|took too long))/;
/** The same of the Google program (google-calls.mjs). */
const GOOGLE_AWAY = /^Google (?:doesn't (?:accept the saved sign-in|know this client ID)|can't be reached|took too long)/;
/** And of the Microsoft program (microsoft-calls.mjs). */
const MICROSOFT_AWAY = /^(?:Nothing was sent\. )?Microsoft (?:doesn't (?:accept the saved sign-in|know this app)|can't be reached|took too long)/;
export const accountAway = (app: EverydayApp | null | undefined, words: string): boolean => ((app === "mail" || app === "calendar") && AWAY.test(words)) || (app === "google" && GOOGLE_AWAY.test(words)) || (app === "microsoft" && MICROSOFT_AWAY.test(words));

/** Mails to an event's guests, which say when it is in the zone the app adds (mail-inviting.mjs). */
export const INVITES_BY_MAIL: readonly string[] = ["invite_by_mail", "change_invitation_by_mail", "call_off_by_mail"];

/** The tools that only look, or only fill in what the person then does themselves (event-to-add.ts). Anything else of ours asks, so a tool added later and forgotten here asks too. */
const ONLY_LOOKS: Readonly<Record<"mail" | "calendar", readonly string[]>> = {
	mail: ["needs_answer", "search_mail", "read_mail", "save_attachments", "read_conversation", "invitations_in_mail", "sent_invitations", "find_person", "list_folders"],
	calendar: ["list_events", "search_events", "free_time", "open_invitations", "list_calendars", "prepare_event"],
};

/** The service names its own tools and may add some: only one that the service marks read-only, and whose name starts with a word for looking, goes without the question. Neither alone is enough: get_or_create_channel starts like a look, and a mark can be wrong. */
const LOOKS_BY_NAME = /^(?:(?:slack_)?(?:search|read|get|list|download|find)_|notion-(?:calendar-|ai-|connector-)?(?:search|fetch|get|list|query)(?:-|$))/;
/** Starts like a look, but hands out an address to upload to. */
const NOT_A_LOOK = /upload/;

/** `readOnly`: the service marks the tool so, on the live connection. The tools of our own mail, calendar and Microsoft programs go by their names alone. */
export function everydayToolAlwaysAsks(app: EverydayApp | null, tool: string, readOnly: boolean): boolean {
	if (app === null) return false;
	if (app === "mail" || app === "calendar") return !ONLY_LOOKS[app].includes(tool);
	if (app === "microsoft") return !microsoftOnlyLooks(tool);
	if (app === "google" && readOnly && googleOwnName(tool) === "suggest_time") return false;
	return !readOnly || !LOOKS_BY_NAME.test(app === "google" ? googleOwnName(tool) : tool) || NOT_A_LOOK.test(tool);
}
