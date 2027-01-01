/**
 * What a mail or calendar entry in the connector file lets rooms do, and whose
 * account it is. Read by the room's gate, so that a change it can't make says
 * what the person chose, and the question names the sending address. Holds
 * nothing of the password.
 */
import { type EverydayApp, everydayAppOf } from "./everyday-tools.js";
import { GOOGLE_TOOLS } from "./google-tools.mjs";
import { SETTINGS_VARIABLE } from "./key-store.mjs";
import { MICROSOFT_CHANGES } from "./microsoft-tools.mjs";

export { SETTINGS_VARIABLE };

/** An entry's settings as its program reads them, unchecked; null when there are none this version knows. */
export function rawSettingsOf(entry: unknown): Record<string, unknown> | null {
	const value = (entry as { env?: Record<string, unknown> } | null)?.env?.[SETTINGS_VARIABLE];
	if (typeof value !== "string") return null;
	try {
		const settings = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
		return settings && typeof settings === "object" && settings.v === 1 ? settings : null;
	} catch {
		return null;
	}
}

/** The other everyday apps an entry stands for: a Google or Microsoft account may hold mail and a calendar, and Google Drive alone is a part of Google. */
export function alsoCovers(entry: unknown): EverydayApp[] {
	const app = everydayAppOf(entry);
	if (app === "drive") return ["google"];
	const parts = app === "google" || app === "microsoft" ? rawSettingsOf(entry)?.parts : null;
	return Array.isArray(parts) ? [...(parts.includes(app === "google" ? "gmail" : "mail") ? ["mail" as const] : []), ...(parts.includes("calendar") ? ["calendar" as const] : [])] : [];
}

/** Whether a program of ours runs it, which can go through a change before the person is asked. A connector of Google's added by its web address is the service's own. */
export function isOwnProgram(entry: unknown): boolean {
	const app = everydayAppOf(entry);
	return app === "mail" || app === "calendar" || app === "microsoft" || (app === "google" && rawSettingsOf(entry) !== null);
}

const CHANGES = { mail: ["send_mail", "answer_invitation_by_mail", "invite_by_mail", "change_invitation_by_mail", "call_off_by_mail", "save_draft", "organise_mail"], calendar: ["add_event", "change_event", "remove_event", "answer_invitation"], google: GOOGLE_TOOLS.filter((tool) => tool.changes).map((tool) => tool.name), microsoft: MICROSOFT_CHANGES } as const;

/** Why a change a room asked for isn't there: the person chose Only read, or a calendar's private link can only be read. Null for any other tool. `callName`: as the room calls it, with or without the connector's prefix. */
export function onlyReadsWhy(entry: unknown, callName: string | undefined): { why: "only-reads" | "only-reads-link"; app: keyof typeof CHANGES; tool: string } | null {
	const app = everydayAppOf(entry);
	if ((app !== "mail" && app !== "calendar" && app !== "google" && app !== "microsoft") || !callName) return null;
	const called = callName.replace(/-/g, "_");
	const tool = (CHANGES[app] as readonly string[]).find((one) => called === one || called.endsWith(`_${one}`));
	if (!tool) return null;
	const settings = rawSettingsOf(entry);
	if (!settings) return null;
	if (settings.kind === "link") return { why: "only-reads-link", app, tool };
	return settings.may === "write" ? null : { why: "only-reads", app, tool };
}

/** The address a mail goes out from, or the calendar account that invites; null for anything else. */
export function sendsFrom(entry: unknown): string | null {
	const app = everydayAppOf(entry);
	const address = app === "mail" || app === "microsoft" ? rawSettingsOf(entry)?.address : app === "calendar" || app === "google" ? rawSettingsOf(entry)?.user : null;
	return typeof address === "string" && address ? address : null;
}

/** An entry's environment as far as it says which account it is and what it may do. Microsoft's key is renewed by the app every week (everyday-connect.ts), and the account stays the same one. */
export function settledEnv(entry: Record<string, unknown> | undefined): unknown {
	const settings = everydayAppOf(entry) === "microsoft" ? rawSettingsOf(entry) : null;
	if (!settings) return entry?.env ?? null;
	const { secret: _secret, password: _password, keyFrom: _from, ...settled } = settings;
	return { ...(entry!.env as object), [SETTINGS_VARIABLE]: settled };
}
