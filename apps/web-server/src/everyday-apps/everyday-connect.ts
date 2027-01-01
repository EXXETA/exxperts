/**
 * Connecting a person's own mail and calendar with the programs that ship with
 * exxperts (mail-program.mjs, calendar-program.mjs, and google-program.mjs and microsoft-program.mjs for one
 * sign-in with either). Each account becomes a connector like any other, in the same file, so rooms, choices and Remove work
 * as for the rest; its entry carries exxpertsApp, by which the gate always asks
 * before a change (everyday-tools.ts).
 *
 * The sign-in is tried before anything is saved. The password, or a calendar's
 * private link, goes into the computer's key store and the entry keeps only
 * where it is; where there is no key store it stays in the entry, in a file
 * only this account can read, as the keys of other connectors do. Nothing here
 * logs or answers with either.
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolveMx, resolveSrv } from "node:dns/promises";
import { fileURLToPath } from "node:url";
import { addConnectorEntry, McpAdminError, ownConnectorEntries, removeMcpServer, replaceConnectorEntry, testMcpServer } from "../mcp-admin.js";
import type { AccountFailure } from "../mcp-status.js";
import { providerOnThisComputer } from "../openai-compatible-gateway-catalog.js";
import { catalogModelNames, createRoomModelCatalog, resolveRoomModel } from "../room-models.js";
import { isSharedServer } from "../server-hooks.js";
import { withinLimit } from "../time-limit.js";
import { rawSettingsOf, SETTINGS_VARIABLE } from "./everyday-rights.js";
import { EVERYDAY_APP_KEY, type EverydayApp, everydayAppOf, SIGN_IN_ONLY_URLS } from "./everyday-tools.js";
import { GOOGLE_PART_NAMES, type GooglePart } from "./google-tools.mjs";
import { forgetSecret, keepSecret, openSecret, type SecretRef } from "./key-store.mjs";
import { askedRights, askForKey } from "./microsoft-calls.mjs";
import { microsoftOffered } from "./microsoft-offered.js";
import { MICROSOFT_PART_NAMES, type MicrosoftKind, type MicrosoftPart, microsoftPlaces } from "./microsoft-tools.mjs";
import { SERVICE_NAMES } from "./service-words.js";
import { mailDomain, type MailProvider, type MailSecurity, type MailServer, type MailServers, providerById, providerOfAddress, providerOfMailServers, serversElsewhere } from "./providers.js";

/** The apps that run in a program of ours. */
export type OwnApp = "mail" | "calendar" | "google" | "microsoft";
const isOwn = (app: EverydayApp | null): app is OwnApp => app === "mail" || app === "calendar" || app === "google" || app === "microsoft";

/** The program's own check ends after 20 s, and opening the key store can take 15 s before it. */
const CHECK_LIMIT_MS = 45_000;
const LOOKUP_LIMIT_MS = 4_000;
const NEW_LIMIT_MS = 90_000;

/** The programs sit beside this file, in the source and in the release's bundle. */
const PROGRAMS: Readonly<Record<OwnApp, string>> = {
	mail: fileURLToPath(new URL("./mail-program.mjs", import.meta.url)),
	calendar: fileURLToPath(new URL("./calendar-program.mjs", import.meta.url)),
	google: fileURLToPath(new URL("./google-program.mjs", import.meta.url)),
	microsoft: fileURLToPath(new URL("./microsoft-program.mjs", import.meta.url)),
};

/** An account's settings as its program reads them; `secret` stands for the password, or a private link's url. */
export interface AccountSettings {
	v: 1;
	may: "read" | "write";
	secret?: SecretRef;
	password?: string;
	user?: string;
	address?: string;
	name?: string;
	imap?: MailServer;
	smtp?: MailServer;
	reachDays?: number;
	kind?: "link" | "caldav";
	url?: string;
	server?: string;
	/** The service it was connected as, for its name and hints on the page. */
	provider?: string;
	/** Google's: the person's own client, what rooms use of the account, and what Google was asked for. `password` is the client's secret and the lasting key, as JSON. */
	clientId?: string;
	parts?: Array<GooglePart | MicrosoftPart>;
	granted?: "read" | "write";
	/** Microsoft's, which has the three above too, and the lasting key as its `password`: whose account it is by the numbers that never change, where it signs in, and since when the key is there. */
	account?: string;
	directory?: string;
	holder?: MicrosoftKind;
	keyFrom?: number;
}

interface AccountEntry {
	command: string;
	args: string[];
	env: Record<string, string>;
	[EVERYDAY_APP_KEY]: EverydayApp;
}

const encoded = (settings: AccountSettings): string => Buffer.from(JSON.stringify(settings), "utf8").toString("base64url");

const settingsOf = (entry: unknown) => rawSettingsOf(entry) as AccountSettings | null;

const entryFor = (app: OwnApp, settings: AccountSettings): AccountEntry => ({
	command: process.execPath,
	args: [PROGRAMS[app]],
	env: { [SETTINGS_VARIABLE]: encoded(settings) },
	[EVERYDAY_APP_KEY]: app,
});

export type ConnectFailure = "password" | "not-found" | "unreachable" | "offline" | "encryption" | "certificate" | "not-allowed" | "not-a-calendar" | "sending" | "too-slow" | "settings" | "other";
const FAILURES: ReadonlySet<string> = new Set<ConnectFailure>(["password", "not-found", "unreachable", "offline", "encryption", "certificate", "not-allowed", "not-a-calendar", "sending", "too-slow", "settings", "other"]);

/** The server a try stopped at, so the page can name the port that is wrong. */
export interface FailedAt {
	host: string;
	port: number;
	security?: MailSecurity;
	/** Something answered there and hung up. */
	closed?: true;
}
export interface NotConnected {
	ok: false;
	why: ConnectFailure;
	/** With "sending": why the outgoing server didn't work. */
	because?: ConnectFailure;
	at?: FailedAt;
	detail: string;
}

/** Where an inbox's numbering stands: every later mail has a higher number, until the server numbers it anew. */
export interface InboxPlace { validity: string; uid: number }
/** `since`: for one that never looked, as the account was away: what came from then on counts. */
export interface NewMailWait { id: string; from: readonly string[]; subject: string; after: InboxPlace | null; since?: number }
/** `upTo`: the look read a part only, up to this number. `began`: where each wait that never looked starts, beside it. */
export interface NewMail { ok: true; inbox: InboxPlace; upTo?: number; began?: Record<string, number>; found: Record<string, Array<{ id: string; mark: string }>> }

type Checked = { ok: true; summary: Record<string, unknown> } | NotConnected;

const failureOf = (why: unknown): ConnectFailure => (FAILURES.has(why as string) ? (why as ConnectFailure) : "other");

/** The program's own answer, field by field: only what the page has a use for goes on. */
function failedAt(at: { host?: unknown; port?: unknown; security?: unknown; closed?: unknown } | undefined): FailedAt | undefined {
	if (typeof at?.host !== "string" || typeof at.port !== "number") return undefined;
	const { host, port, security } = at;
	return { host, port, ...(security === "tls" || security === "starttls" || security === "none" ? { security } : {}), ...(at.closed === true ? { closed: true as const } : {}) };
}

/** What a program needs to run, never the app's own secrets: the same list a connector program gets. */
const PASSED_ON = ["HOME", "LOGNAME", "PATH", "USER", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "SystemRoot", "TEMP", "TMP", "TMPDIR", "USERNAME", "USERPROFILE", "LANG", "LC_ALL", "TZ", "WINDIR", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"];

const passedOn = () => Object.fromEntries(PASSED_ON.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));

/** Tries the settings once, with nothing saved. */
function check(app: OwnApp, settings: AccountSettings): Promise<Checked> {
	const env = passedOn();
	return new Promise((resolve) => {
		execFile(process.execPath, [PROGRAMS[app], "--check"], { env: { ...env, [SETTINGS_VARIABLE]: encoded(settings) }, timeout: CHECK_LIMIT_MS, windowsHide: true, maxBuffer: 1024 * 1024, encoding: "utf8" }, (error, printed) => {
			try {
				const answer = JSON.parse(printed.trim().split("\n").at(-1) ?? "");
				if (answer.ok === true) return resolve({ ok: true, summary: answer.summary ?? {} });
				const at = failedAt(answer.at);
				return resolve({ ok: false, why: failureOf(answer.why), ...(answer.because === undefined ? {} : { because: failureOf(answer.because) }), ...(at ? { at } : {}), detail: String(answer.detail ?? "").slice(0, 300) });
			} catch {
				resolve(error?.killed ? { ok: false, why: "too-slow", detail: "" } : { ok: false, why: "other", detail: "The program that opens it didn't start." });
			}
		});
	});
}

/** Check connection for one of our accounts: its program starts whether or not the account lets it in, so the account is tried too. Null for any other connector. */
export async function checkEverydayAccount(name: string): Promise<AccountFailure | "fine" | null> {
	const own = isSharedServer() ? null : await ownAccount(name).catch(() => null);
	if (!own) return null;
	const checked = await check(own.app, own.settings);
	return checked.ok ? "fine" : { app: own.app, ...(own.settings.kind === "link" ? { link: true as const } : {}), ...(providerById(own.settings.provider) ? { known: true as const } : {}), why: checked.why, ...(checked.because ? { because: checked.because } : {}), ...(checked.at ? { at: checked.at } : {}) };
}

/** One look at an account's inbox for what rooms wait for (mail-new.mjs); null for a connector that is no mail account of ours, or none any more. */
export async function lookForNewMail(name: string, waits: readonly NewMailWait[]): Promise<NewMail | { ok: false; why: ConnectFailure } | null> {
	const own = await ownAccount(name).catch(() => null);
	return own?.app === "mail" ? answerOf<NewMail>(own, "--new", { waits }) : null;
}

/** One answer of an account's program, started for it alone. `asked` goes to it on standard input, never on the command line, which other programs can read. */
function answerOf<T extends { ok: true }>({ app, settings }: { app: OwnApp; settings: AccountSettings }, mode: "--new", asked: object): Promise<T | { ok: false; why: ConnectFailure }> {
	return new Promise((resolve) => {
		const program = execFile(process.execPath, [PROGRAMS[app], mode], { env: { ...passedOn(), [SETTINGS_VARIABLE]: encoded(settings) }, timeout: NEW_LIMIT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (error, printed) => {
			try {
				const answer = JSON.parse(printed.trim().split("\n").at(-1) ?? "");
				resolve(answer.ok === true ? answer as T : { ok: false, why: failureOf(answer.why) });
			} catch {
				resolve({ ok: false, why: error?.killed ? "too-slow" : "other" });
			}
		});
		// It may have ended before it read: its answer, or that there is none, says so.
		program.stdin?.on("error", () => {});
		program.stdin?.end(JSON.stringify(asked));
	});
}

function onlyHere(): void {
	if (isSharedServer()) throw new McpAdminError("Not found.", 404);
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

// ── Finding a mail service from an address ─────────────────────────────────

export interface FoundMail {
	provider: string | null;
	name: string;
	servers: MailServers | null;
	/** Nothing was found, or not what the person knows: they type the servers, starting from these guesses. */
	guess?: MailServers;
}

/** Why the domain is asked: a person's own domain says who runs its mail, so they needn't know its servers. Only the domain is looked up, never the address. */
export async function findMail(address: unknown): Promise<FoundMail> {
	onlyHere();
	const domain = mailDomain(text(address));
	if (!domain) throw new McpAdminError("That isn't a mail address yet.");
	const known = providerOfAddress(text(address));
	const found = (provider: MailProvider): FoundMail => ({ provider: provider.id, name: provider.name, servers: provider.servers ?? null });
	if (known) return found(known);
	const ask = <T>(question: Promise<T[]>): Promise<T[]> => withinLimit(question, LOOKUP_LIMIT_MS, () => []).catch(() => []);
	const [mx, imaps, submissions, submission] = await Promise.all([ask(resolveMx(domain)), ask(resolveSrv(`_imaps._tcp.${domain}`)), ask(resolveSrv(`_submissions._tcp.${domain}`)), ask(resolveSrv(`_submission._tcp.${domain}`))]);
	const runs = providerOfMailServers(mx.map((one) => one.exchange));
	if (runs) return found(runs);
	const best = <T extends { name: string; port: number; priority: number }>(records: T[]) => records.filter((one) => /^[a-z\d_-]+(\.[a-z\d_-]+)*$/i.test(one.name)).sort((a, b) => a.priority - b.priority)[0];
	const [imap, smtp, smtpStart] = [best(imaps), best(submissions), best(submission)];
	const guess: MailServers = { imap: { host: `imap.${domain}`, port: 993, security: "tls" }, smtp: { host: `smtp.${domain}`, port: 465, security: "tls" } };
	if (imap && (smtp || smtpStart)) {
		return { provider: null, guess, name: "Mail", servers: { imap: { host: imap.name, port: imap.port, security: "tls" }, smtp: smtp ? { host: smtp.name, port: smtp.port, security: "tls" } : { host: smtpStart!.name, port: smtpStart!.port, security: "starttls" } } };
	}
	return { provider: null, name: "Mail", servers: null, guess };
}

// ── Connecting ─────────────────────────────────────────────────────────────

export interface ConnectedApp {
	ok: true;
	/** The connector's fixed name, by which rooms switch it on. */
	name: string;
	shownName: string;
	app: EverydayApp;
	summary: Record<string, unknown>;
	keptIn: "key-store" | "file";
}
export type ConnectAnswer = ConnectedApp | NotConnected;

const REACHES = new Set([30, 365, 0]);
const chosenIn = (input: Record<string, unknown>): Chosen => ({
	...(input.may === undefined ? {} : { may: mayOf(input.may) }),
	...(REACHES.has(Number(input.reachDays ?? Number.NaN)) ? { reachDays: Number(input.reachDays) } : {}),
});
const mayOf = (value: unknown): "read" | "write" => (value === "write" ? "write" : "read");

function serverOf(raw: unknown, what: string): MailServer {
	const server = (raw ?? {}) as Record<string, unknown>;
	const host = text(server.host);
	const port = Number(server.port);
	if (!host || /[\s/@]/.test(host)) throw new McpAdminError(`Check the ${what} server's name.`);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new McpAdminError(`Check the ${what} server's port.`);
	const security = server.security === "starttls" || server.security === "none" ? server.security : "tls";
	return { host, port, security };
}

/** A program's settings with its secret moved to the key store, tried once more from there; as they were where that doesn't work. */
async function kept(app: OwnApp, settings: AccountSettings): Promise<AccountSettings> {
	const field = settings.kind === "link" ? "url" : "password";
	const secret = settings[field];
	if (!secret) return settings;
	const ref = await keepSecret(`${app}-${randomBytes(8).toString("hex")}`, secret);
	if (!ref) return settings;
	const { [field]: _moved, ...rest } = settings;
	const sealed: AccountSettings = { ...rest, secret: ref };
	// Read back as the program will read it: a key store that opens for the app but not for its program would leave the account broken.
	if ((await check(app, sealed)).ok) return sealed;
	await forgetSecret(ref);
	return settings;
}

/** The first of the wanted names nobody uses yet. */
async function connectUnderFreeName(names: string[], entry: object): Promise<{ name: string; shownName: string }> {
	for (const [at, shownName] of names.entries()) {
		try {
			const { name } = await addConnectorEntry(shownName, entry);
			return { name, shownName };
		} catch (error) {
			if (!(error instanceof McpAdminError && error.statusCode === 409) || at === names.length - 1) throw error;
		}
	}
	throw new McpAdminError("Failed to add the connector.", 500);
}

/** Whose account it is and where; null for a private link, which may be all there is to tell two calendars apart. */
const whose = (settings: AccountSettings): string | null => (settings.kind === "link" ? null : settings.account ? settings.account : [settings.address, settings.user, settings.imap?.host, settings.server?.replace(/\/+$/, "")].join("\n").toLowerCase());

/** The same account connected before: a new password goes to it, so its rooms and its name stay and no second one appears. */
async function connectedBefore(app: OwnApp, settings: AccountSettings): Promise<{ name: string; entry: { displayName?: unknown }; settings: AccountSettings } | null> {
	const account = whose(settings);
	if (account === null) return null;
	for (const [name, entry] of Object.entries(await ownConnectorEntries())) {
		const other = everydayAppOf(entry) === app ? settingsOf(entry) : null;
		if (other && whose(other) === account) return { name, entry: entry as { displayName?: unknown }, settings: other };
	}
	return null;
}

/** What the person chose for rooms in the window; what is left out stays as the account has it, so connecting again never widens it by itself. */
interface Chosen { may?: "read" | "write"; reachDays?: number }

async function connect(app: OwnApp, given: Omit<AccountSettings, "may">, chosen: Chosen, names: string[]): Promise<ConnectAnswer> {
	const had = (await connectedBefore(app, { ...given, may: "read" }))?.settings;
	const settings: AccountSettings = { ...given, may: chosen.may ?? had?.may ?? "read", ...(app === "mail" ? { reachDays: chosen.reachDays ?? had?.reachDays ?? 365 } : {}) };
	const checked = await check(app, settings);
	if (!checked.ok) return checked;
	// What this account doesn't have, or its company keeps shut, isn't offered to rooms.
	const { shut } = checked.summary;
	if (settings.parts && Array.isArray(shut)) settings.parts = settings.parts.filter((part) => !shut.includes(part));
	const saved = await kept(app, settings);
	let added: { name: string; shownName: string };
	try {
		const before = await connectedBefore(app, settings);
		if (before) {
			await replaceConnectorEntry(before.name, { ...before.entry, ...entryFor(app, saved) });
			await forgetEverydaySecret(before.entry);
			added = { name: before.name, shownName: typeof before.entry.displayName === "string" ? before.entry.displayName : before.name };
		} else added = await connectUnderFreeName(names, entryFor(app, saved));
	} catch (error) {
		if (saved.secret) await forgetSecret(saved.secret);
		throw error;
	}
	// Lists its tools for the connector's page; the sign-in is known to work already.
	await testMcpServer(added.name).catch(() => undefined);
	return { ok: true, ...added, app, summary: checked.summary, keptIn: saved.secret ? "key-store" : "file" };
}

/** A name for a second account of the same service: the service and the address, within a connector name's length. */
const namesFor = (name: string, account: string): string[] => [name, `${name} ${account}`.slice(0, 60), ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${name} ${n}`)];

export async function connectMail(input: Record<string, unknown>): Promise<ConnectAnswer> {
	onlyHere();
	const address = text(input.address);
	if (!mailDomain(address)) throw new McpAdminError("Type your whole mail address.");
	const provider = providerById(input.provider);
	if (provider?.cannot) throw new McpAdminError(provider.instead && microsoftOffered() ? provider.instead.line : provider.cannot);
	const typed = typeof input.password === "string" ? input.password : "";
	const password = provider?.passwordHasNoSpaces ? typed.replace(/\s+/g, "") : typed.replace(/^\s+|\s+$/g, "");
	if (!password) throw new McpAdminError(`Paste the ${provider?.passwordName ?? "password"}.`);
	const servers = provider?.servers ?? { imap: serverOf((input.servers as MailServers | undefined)?.imap, "incoming"), smtp: serverOf((input.servers as MailServers | undefined)?.smtp, "outgoing") };
	// Which names the person saw comes with the password, so a name nobody was shown never gets it.
	const agreed = new Set(Array.isArray(input.agreed) ? input.agreed.map((host) => text(host).toLowerCase()) : []);
	const unseen = provider ? [] : serversElsewhere(address, servers).filter((host) => !agreed.has(host));
	if (unseen.length > 0) throw new McpAdminError(`Your password would go to ${unseen.join(" and ")}. Check that this is your mail service first.`, 409);
	const settings: Omit<AccountSettings, "may"> = {
		v: 1,
		address,
		...(text(input.fromName) ? { name: text(input.fromName) } : {}),
		user: text(input.user) || address,
		password,
		imap: servers.imap,
		smtp: servers.smtp,
		...(provider ? { provider: provider.id } : {}),
	};
	return connect("mail", settings, chosenIn(input), namesFor(provider?.name ?? "Mail", address));
}

function linkOf(typed: unknown): string {
	const url = text(typed);
	if (!/^(https?|webcals?):\/\//i.test(url)) throw new McpAdminError("Paste the whole link, starting with https:// or webcal://.");
	return url;
}

export async function connectCalendar(input: Record<string, unknown>): Promise<ConnectAnswer> {
	onlyHere();
	if (text(input.link)) {
		const url = linkOf(input.link);
		return connect("calendar", { v: 1, kind: "link", url }, { may: "read" }, namesFor(/^\w+:\/\/calendar\.google\.com\//i.test(url) ? "Google Calendar" : "Calendar", "2"));
	}
	const provider = providerById(input.provider);
	const server = text(input.server) || provider?.caldav || "";
	const user = text(input.user);
	const password = typeof input.password === "string" ? input.password.replace(/^\s+|\s+$/g, "") : "";
	if (!server) throw new McpAdminError("Type the calendar server's address.");
	if (!user) throw new McpAdminError("Type the user name for the calendar.");
	if (!password) throw new McpAdminError("Type the password for the calendar.");
	const name = provider?.id === "icloud-mail" ? "iCloud Calendar" : provider ? `${provider.name} Calendar` : "Calendar";
	return connect("calendar", { v: 1, kind: "caldav", server: /^https?:\/\//i.test(server) ? server : `https://${server}`, user, password, ...(provider ? { provider: provider.id } : {}) }, chosenIn(input), namesFor(name, user));
}

// ── Google ──────────────────────────────────────────────────────────────────

/** What a finished sign-in brought (google-sign-in.ts). */
export interface GoogleSignedIn { email: string; clientId: string; clientSecret: string; refreshToken: string; parts: GooglePart[]; may: "read" | "write"; standIn?: string }

/** The same account signed in again takes its place, so its rooms and its name stay. */
export function connectGoogle({ email, clientId, clientSecret, refreshToken, parts, may, standIn }: GoogleSignedIn): Promise<ConnectAnswer> {
	return connect("google", { v: 1, user: email, clientId, parts: GOOGLE_PART_NAMES.filter((part) => parts.includes(part)), granted: may, password: JSON.stringify({ clientSecret, refreshToken }), ...(standIn ? { server: standIn } : {}) }, { may }, namesFor("Google", email));
}

/** A connected account's own client, for signing in again without fetching it from Google once more. */
export async function googleClientOf(name: string): Promise<{ email: string; clientId: string; clientSecret: string }> {
	const { app, settings } = await ownAccount(name);
	if (app !== "google" || !settings.clientId || !settings.user) throw new McpAdminError("This connector no longer exists.", 404);
	const keys = settings.secret ? await openSecret(settings.secret).catch((error: Error) => { throw new McpAdminError(error.message, 409); }) : settings.password;
	return { email: settings.user, clientId: settings.clientId, clientSecret: String(JSON.parse(keys ?? "{}").clientSecret ?? "") };
}

// ── Microsoft ───────────────────────────────────────────────────────────────

/** What a finished sign-in brought (microsoft-sign-in.ts). */
export interface MicrosoftSignedIn { account: string; address: string; user: string; clientId: string; directory: string; holder: MicrosoftKind; refreshToken: string; parts: MicrosoftPart[]; may: "read" | "write"; standIn?: string }

/** The same account signed in again takes its place, so its rooms and its name stay. */
export function connectMicrosoft({ account, address, user, clientId, directory, holder, refreshToken, parts, may, standIn }: MicrosoftSignedIn): Promise<ConnectAnswer> {
	return connect("microsoft", { v: 1, account, address, user, clientId, directory, holder, parts: MICROSOFT_PART_NAMES.filter((part) => parts.includes(part)), granted: may, keyFrom: Date.now(), password: refreshToken, ...(standIn ? { server: standIn } : {}) }, { may }, namesFor("Microsoft", address));
}

/** Whose connection it is and how it signs in, for signing in again. */
export async function microsoftAccountOf(name: string): Promise<Pick<MicrosoftSignedIn, "account" | "address" | "user" | "clientId" | "directory" | "holder">> {
	const { app, settings: { account, address, user, clientId, directory, holder } } = await ownAccount(name);
	if (app !== "microsoft" || !account || !address || !clientId || !directory) throw new McpAdminError("This connector no longer exists.", 404);
	return { account, address, user: user ?? address, clientId, directory, holder: holder === "work" ? "work" : "private" };
}

const DAY_MS = 86_400_000;
/** Microsoft's lasting key ends 90 days after it was made, however often it is used, and each use brings a new one. */
const KEY_RENEWED_AFTER_MS = 7 * DAY_MS;
/** From here on, an open window of the key store is better than an account that ends. */
const KEY_GETS_OLD_MS = 45 * DAY_MS;

/**
 * Puts a new lasting key in the place of one that is a week old. Only the app does it, never the accounts' programs, of
 * which several run at once. The old one stays good at Microsoft, so a program that still has it goes on. Whatever goes
 * wrong leaves the saved one where it is: the next day tries again.
 */
export async function renewMicrosoftKeys(at = Date.now()): Promise<void> {
	for (const [name, entry] of Object.entries(await ownConnectorEntries())) {
		const settings = everydayAppOf(entry) === "microsoft" ? settingsOf(entry) : null;
		const age = at - (settings?.keyFrom ?? 0);
		if (!settings || !settings.clientId || age < KEY_RENEWED_AFTER_MS) continue;
		try {
			const quiet = age < KEY_GETS_OLD_MS;
			const had = settings.secret ? await openSecret(settings.secret, { quiet }) : settings.password;
			const { refresh_token: key } = await askForKey(microsoftPlaces(settings.directory, settings.server), { grant_type: "refresh_token", client_id: settings.clientId, refresh_token: had ?? "", scope: askedRights((settings.parts ?? []) as MicrosoftPart[], settings.granted === "write" ? "write" : "read").join(" ") });
			if (!key || key === had) continue;
			const secret = settings.secret ? await keepSecret(`microsoft-${randomBytes(8).toString("hex")}`, key, { quiet }) : null;
			// One that was in the key store never moves into a file.
			if (settings.secret && !secret) continue;
			// Read again: the person may have signed in anew or changed what rooms may do meanwhile.
			const now = await ownAccount(name).catch(() => null);
			if (!now || JSON.stringify([now.settings.secret, now.settings.password]) !== JSON.stringify([settings.secret, settings.password])) {
				if (secret) await forgetSecret(secret);
				continue;
			}
			const { secret: _secret, password: _password, ...rest } = now.settings;
			await replaceConnectorEntry(name, { ...now.entry, ...entryFor("microsoft", { ...rest, keyFrom: at, ...(secret ? { secret } : { password: key }) }) }, { quietly: true });
			if (settings.secret) await forgetSecret(settings.secret, { quiet });
		} catch (error) {
			console.warn(`[everyday apps] a sign-in with Microsoft wasn't renewed: ${(error as Error | null)?.name ?? "Error"}`);
		}
	}
}

/** Looks now and once a day. */
export function keepMicrosoftKeysFresh(): void {
	const look = () => void renewMicrosoftKeys().catch(() => undefined);
	look();
	setInterval(look, DAY_MS).unref();
}

// ── Slack, Notion and Linear ────────────────────────────────────────────────
// Each service runs a connector of its own. Slack's is open only to an app the
// person registered with it, so there is a key to bring instead of a password.
// Notion and Linear let exxperts in by a sign-in alone. exxpertsApp
// makes all of them ask as mail and calendar do.

const SLACK_URL = "https://mcp.slack.com/mcp";

/** A smoke's stand-in takes the service's place. Only one on this computer: a key never goes to another address because a variable says so. */
const serviceUrl = (variable: string, url: string): string => {
	const standIn = process.env[variable];
	return standIn && /^http:\/\/127\.0\.0\.1:\d+\//.test(standIn) ? standIn : url;
};

export async function connectSlack(input: Record<string, unknown>): Promise<ConnectAnswer> {
	onlyHere();
	const token = text(input.token);
	if (/^xoxb-/.test(token)) throw new McpAdminError("That is the bot's token. Copy the User OAuth Token, which starts with xoxp-.");
	if (!/^xox[pe][-.]\S{10,}$/.test(token)) throw new McpAdminError("Paste the User OAuth Token. It starts with xoxp-.");
	const added = await connectUnderFreeName(namesFor("Slack", "2"), { url: serviceUrl("EXXPERTS_SLACK_STAND_IN", SLACK_URL), auth: "bearer", bearerToken: token, [EVERYDAY_APP_KEY]: "slack" });
	const tested = await testMcpServer(added.name).catch(() => null);
	if (tested?.ok) return { ok: true, ...added, app: "slack", summary: { tools: tested.toolCount ?? 0 }, keptIn: "file" };
	// Nothing half connected stays behind: the person tries again from the same window.
	await removeMcpServer(added.name).catch(() => undefined);
	return { ok: false, why: tested?.needsAuth || tested?.httpStatus === 401 || tested?.httpStatus === 403 ? "password" : tested?.reach ? "unreachable" : "other", detail: "" };
}

/** Adds Notion or Linear; the sign-in in the browser follows, where the person chooses the workspace. */
export async function connectBySignIn(app: keyof typeof SIGN_IN_ONLY_URLS): Promise<ConnectAnswer> {
	onlyHere();
	const added = await connectUnderFreeName(namesFor(SERVICE_NAMES[app], "2"), { url: serviceUrl(app === "notion" ? "EXXPERTS_NOTION_STAND_IN" : "EXXPERTS_LINEAR_STAND_IN", SIGN_IN_ONLY_URLS[app]), [EVERYDAY_APP_KEY]: app });
	return { ok: true, ...added, app, summary: { signIn: true }, keptIn: "file" };
}

// ── The accounts there are ─────────────────────────────────────────────────

export interface EverydayAccount {
	name: string;
	app: OwnApp;
	/** The address, or the user name; a private link shows only its site. */
	account: string;
	provider: string | null;
	may: "read" | "write";
	/** A calendar link can only be read, whatever is chosen. */
	readsOnly?: true;
	reachDays?: number;
	/** The servers of an account whose service exxperts doesn't know: only those can be changed. */
	servers?: MailServers;
	/** The calendar's address, for the same. */
	server?: string;
	/** The user name, where it isn't the address. */
	user?: string;
	/** What rooms use of a Google or Microsoft account. */
	parts?: Array<GooglePart | MicrosoftPart>;
	/** The service was asked for reading only: changes need its sign-in once more. */
	mayOnlyRead?: true;
	/** A Microsoft account of a company or school, or a private one. */
	holder?: MicrosoftKind;
	keptIn: "key-store" | "file";
}

function accountOf(name: string, app: OwnApp, settings: AccountSettings): EverydayAccount {
	return {
		name,
		app,
		account: settings.address ?? settings.user ?? "A private link",
		provider: settings.provider ?? null,
		may: settings.may,
		...(settings.kind === "link" ? { readsOnly: true as const } : {}),
		...(app === "mail" ? { reachDays: settings.reachDays ?? 0 } : {}),
		...(!settings.provider && settings.imap && settings.smtp ? { servers: { imap: settings.imap, smtp: settings.smtp } } : {}),
		...(app === "calendar" && !settings.provider && settings.server ? { server: settings.server } : {}),
		...(settings.address && settings.user !== settings.address ? { user: settings.user } : {}),
		...(app === "microsoft" ? { holder: settings.holder === "work" ? "work" as const : "private" as const } : {}),
		...(app === "google" || app === "microsoft" ? { parts: settings.parts ?? [], ...(settings.granted === "write" ? {} : { mayOnlyRead: true as const }) } : {}),
		keptIn: settings.secret ? "key-store" : "file",
	};
}

export async function listEverydayAccounts(): Promise<{ accounts: EverydayAccount[] }> {
	if (isSharedServer()) return { accounts: [] };
	const accounts = Object.entries(await ownConnectorEntries()).flatMap(([name, entry]) => {
		const app = everydayAppOf(entry);
		const settings = isOwn(app) ? settingsOf(entry) : null;
		return isOwn(app) && settings ? [accountOf(name, app, settings)] : [];
	});
	return { accounts };
}

/** Changes what rooms may do with an account, or how far back they may read. A wider change is tried first: sending may be refused where reading works. */
export async function changeEverydayAccount(name: string, input: Record<string, unknown>): Promise<EverydayAccount | NotConnected> {
	onlyHere();
	const { app, settings } = await ownAccount(name);
	const next: AccountSettings = { ...settings };
	if (input.may !== undefined) next.may = settings.kind === "link" ? "read" : mayOf(input.may);
	if (input.reachDays !== undefined && app === "mail" && REACHES.has(Number(input.reachDays))) next.reachDays = Number(input.reachDays);
	if (next.may === "write" && (app === "google" || app === "microsoft") && settings.granted !== "write") throw new McpAdminError("You let rooms only read when you signed in. Press Sign in again to allow changes too.");
	if (next.may === "write" && settings.may !== "write") {
		const checked = await check(app, next);
		if (!checked.ok) return checked;
	}
	// Read again: a new password may have been saved while this was tried.
	const now = await ownAccount(name);
	const saved: AccountSettings = { ...now.settings, may: next.may, ...(next.reachDays === undefined ? {} : { reachDays: next.reachDays }) };
	await replaceConnectorEntry(name, { ...now.entry, ...entryFor(app, saved) });
	await testMcpServer(name).catch(() => undefined);
	return accountOf(name, app, saved);
}

/** Which everyday app a connector is, Slack and Google Drive included; null for any other, or none. */
export async function everydayAppNamed(name: string): Promise<EverydayApp | null> {
	const entries = await ownConnectorEntries();
	return Object.hasOwn(entries, name) ? everydayAppOf(entries[name]) : null;
}

/** One account of ours by its connector's name, as it is saved now. */
async function ownAccount(name: string): Promise<{ app: OwnApp; entry: object; settings: AccountSettings }> {
	const entries = await ownConnectorEntries();
	const entry = Object.hasOwn(entries, name) ? entries[name] : undefined;
	const app = everydayAppOf(entry);
	const settings = isOwn(app) ? settingsOf(entry) : null;
	if (!isOwn(app) || !settings) throw new McpAdminError("This connector no longer exists.", 404);
	return { app, entry: entry as object, settings };
}

const sameHost = (one: string | undefined, other: string | undefined): boolean => one !== undefined && one.trim().toLowerCase().replace(/\.$/, "") === other?.trim().toLowerCase().replace(/\.$/, "");
const siteOf = (address: string | undefined): string | undefined => {
	try {
		return new URL(address ?? "").hostname;
	} catch {
		return undefined;
	}
};

/**
 * A new password for an account, or new servers where it has its own; for a
 * calendar's private link, the link that takes its place. What rooms may do,
 * how far back they read and where it is on all stay. The saved
 * password goes on only to the servers it was typed for: with another one it
 * has to be typed again, so nobody can have it sent somewhere by changing a name.
 */
export async function renewEverydayAccount(name: string, input: Record<string, unknown>): Promise<ConnectAnswer> {
	onlyHere();
	const { app, settings } = await ownAccount(name);
	if (app === "google" || app === "microsoft") throw new McpAdminError("Press Sign in again to renew this one.");
	if (settings.kind === "link") return renewed(name, app, settings, {}, { url: linkOf(input.link) });
	const provider = providerById(settings.provider);
	const typed = typeof input.password === "string" ? input.password : "";
	const password = provider?.passwordHasNoSpaces ? typed.replace(/\s+/g, "") : typed.replace(/^\s+|\s+$/g, "");
	const servers: Pick<AccountSettings, "imap" | "smtp" | "server"> = {};
	let elsewhere = false;
	if (!settings.provider && app === "mail" && input.servers) {
		const given = input.servers as Partial<MailServers>;
		servers.imap = serverOf(given.imap, "incoming");
		servers.smtp = serverOf(given.smtp, "outgoing");
		elsewhere = !sameHost(servers.imap.host, settings.imap?.host) || !sameHost(servers.smtp.host, settings.smtp?.host);
	}
	if (!settings.provider && app === "calendar" && text(input.server)) {
		const server = text(input.server);
		servers.server = /^https?:\/\//i.test(server) ? server : `https://${server}`;
		elsewhere = !sameHost(siteOf(servers.server), siteOf(settings.server));
	}
	if (!password && elsewhere) throw new McpAdminError("Type the password again: this server doesn't have it yet.");
	if (!password && Object.keys(servers).length === 0) throw new McpAdminError(`Paste the ${provider?.passwordName ?? "password"}.`);
	return renewed(name, app, settings, servers, password ? { password } : null);
}

/** Tries the account with what is new in it, then saves that and nothing else. `typed`: the new password or link; without one the saved one stays. */
async function renewed(name: string, app: OwnApp, settings: AccountSettings, servers: Pick<AccountSettings, "imap" | "smtp" | "server">, typed: Pick<AccountSettings, "password" | "url"> | null): Promise<ConnectAnswer> {
	const without = ({ secret: _secret, password: _password, url: _url, ...rest }: AccountSettings): AccountSettings => rest;
	const next: AccountSettings = typed ? { ...without(settings), ...servers, ...typed } : { ...settings, ...servers };
	const checked = await check(app, next);
	if (!checked.ok) return checked;
	const sealed = typed ? await kept(app, next) : next;
	let shownName: string;
	try {
		// Read again: rights or reach may have been changed while this was tried, and what was chosen last counts.
		const now = await ownAccount(name);
		const saved: AccountSettings = typed ? { ...without(now.settings), ...servers, ...(sealed.secret ? { secret: sealed.secret } : typed) } : { ...now.settings, ...servers };
		await replaceConnectorEntry(name, { ...now.entry, ...entryFor(app, saved) });
		if (typed) await forgetEverydaySecret(now.entry);
		const { displayName } = now.entry as { displayName?: unknown };
		shownName = typeof displayName === "string" ? displayName : name;
	} catch (error) {
		if (typed && sealed.secret) await forgetSecret(sealed.secret);
		throw error;
	}
	await testMcpServer(name).catch(() => undefined);
	return { ok: true, name, shownName, app, summary: checked.summary, keptIn: sealed.secret ? "key-store" : "file" };
}

// ── Who reads what a room reads ────────────────────────────────────────────

/** The companies behind the sign-ins and keys exxperts knows by name. A gateway goes by the name the person gave it. */
const COMPANIES: Readonly<Record<string, string>> = { anthropic: "Anthropic", "anthropic-api-key": "Anthropic", openai: "OpenAI", "openai-codex": "OpenAI", "github-copilot": "GitHub", google: "Google", openrouter: "OpenRouter" };

export interface RoomReader {
	/** Who gets what the room reads; null when the room has no AI yet. */
	name: string | null;
	/** Whether `name` is a company, or only what the person calls the service. */
	company: boolean;
	/** The AI's address is on this computer. */
	here: boolean;
}

/** Who a room's AI belongs to, said before an account is connected or switched on there. */
export function roomReader(roomId: string): RoomReader {
	onlyHere();
	const catalog = createRoomModelCatalog();
	const { chosen, effective } = resolveRoomModel(roomId, "conversation", catalog);
	const provider = (effective ?? chosen)?.provider;
	if (!provider) return { name: null, company: false, here: false };
	const company = Object.hasOwn(COMPANIES, provider) ? COMPANIES[provider] : null;
	return { name: company ?? catalogModelNames(catalog).provider(provider), company: company !== null, here: providerOnThisComputer(provider) };
}

/** The key store's part of a connector that was removed. Gives the entry's name in the key store where it may still be there. */
export async function forgetEverydaySecret(entry: unknown): Promise<string | undefined> {
	const secret = everydaySecretOf(entry);
	return secret && !(await forgetSecret(secret)) && "id" in secret ? secret.id : undefined;
}

/** Where the computer's key store holds this entry's password or link; undefined for one that has none there. */
export const everydaySecretOf = (entry: unknown): SecretRef | undefined => (isOwn(everydayAppOf(entry)) ? settingsOf(entry)?.secret : undefined);

/**
 * The programs move with the app: an update or another install puts them, and
 * the Node.js that runs them, somewhere else. Each start writes where they are
 * now into our entries, and leaves the file alone when nothing moved.
 */
export async function pointAccountsAtThisInstall(): Promise<void> {
	for (const [name, entry] of Object.entries(await ownConnectorEntries())) {
		const app = everydayAppOf(entry);
		// One added by its web address has no program of ours.
		if (!isOwn(app) || !settingsOf(entry)) continue;
		const { command, args } = entry as AccountEntry;
		if (command === process.execPath && args?.[0] === PROGRAMS[app]) continue;
		await replaceConnectorEntry(name, { ...(entry as AccountEntry), command: process.execPath, args: [PROGRAMS[app]] }, { quietly: true });
	}
}
