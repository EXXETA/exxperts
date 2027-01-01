/**
 * What of the app's own files is a saved sign-in, and how it lies there locked
 * (keys.ts): the AI keys and sign-ins of auth.json, the keys of connectors in
 * mcp.json, and the connectors' sign-ins in mcp-oauth/.
 *
 * The files are opened as they are read and locked as they are written, so the
 * rest of the app sees them as it always did. A file from before the lock, or
 * one a person wrote by hand, reads as it is.
 *
 * What an older version of the app makes of a locked file: an AI key that the
 * service refuses, a sign-in that ran out, a connector whose key is refused. It
 * asks for them again, and what it writes then counts here before what is
 * locked beside it.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAgentDir } from "@exxeta/exxperts-runtime";
import { SETTINGS_VARIABLE } from "../everyday-apps/key-store.mjs";
import { addressWithBox, boxIn, canLock, isBox, keysOf, makeBox, openBox, waitsForKeyStore } from "./keys.js";

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether new boxes may be made, and who hears of a secret that was stored without one: start.ts decides both. */
let policy: { mayLock: () => boolean; storedOpen: () => void } = { mayLock: () => false, storedOpen: () => {} };
export const setLockPolicy = (next: typeof policy): void => { policy = next; };

/** One secret as it is stored now. `before`: what it takes the place of. */
function stored(secret: string, place: readonly string[], before?: unknown): string {
	if (!policy.mayLock()) return secret;
	if (canLock()) return makeBox(secret, place, before);
	policy.storedOpen();
	return secret;
}

// ── auth.json ────────────────────────────────────────────────────────────

/** Stands where the key is locked. An older version sends it as the key, and the service refuses it. */
const LOCKED_KEY = "locked-by-a-newer-exxperts";
const authPlace = (provider: string) => ["auth.json", provider];
const holdsSecret = (entry: unknown): entry is Json => isRecord(entry) && (entry.type === "api_key" || entry.type === "oauth");
/** What is left of a locked entry in the open. */
const shellOf = (type: unknown): Json => (type === "oauth" ? { type, access: "", refresh: "", expires: 0 } : { type, key: LOCKED_KEY });

/** The box of an entry that has nothing newer beside it. */
function boxOf(entry: unknown): string | null {
	if (!isRecord(entry) || !isBox(entry.locked)) return null;
	return (entry.type === "oauth" ? entry.access === "" && entry.refresh === "" : entry.key === LOCKED_KEY) ? entry.locked : null;
}

export function openAuthText(text: string): string {
	const root: unknown = JSON.parse(text);
	if (!isRecord(root)) return text;
	const out: Json = {};
	for (const [provider, entry] of Object.entries(root)) {
		const box = boxOf(entry);
		if (box === null) {
			if (!isRecord(entry) || !("locked" in entry)) out[provider] = entry;
			else {
				const { locked: _older, ...newer } = entry;
				out[provider] = newer;
			}
			continue;
		}
		const secret = openBox(box, authPlace(provider));
		if (secret !== null) out[provider] = JSON.parse(secret);
	}
	return JSON.stringify(out, null, 2);
}

export function sealAuthText(text: string, before?: string): string {
	const root = JSON.parse(text) as Json;
	const old = before ? (JSON.parse(before) as Json) : {};
	const out: Json = {};
	// What doesn't open here is kept: it is another computer's, or its key comes back.
	for (const [provider, entry] of Object.entries(old)) {
		const box = boxOf(entry);
		if (box !== null && !(provider in root) && openBox(box, authPlace(provider)) === null) out[provider] = entry;
	}
	for (const [provider, entry] of Object.entries(root)) {
		if (!holdsSecret(entry)) {
			out[provider] = entry;
			continue;
		}
		const older = isRecord(old[provider]) && isBox((old[provider] as Json).locked) ? ((old[provider] as Json).locked as string) : undefined;
		const secret = JSON.stringify(entry);
		const locked = stored(secret, authPlace(provider), older);
		if (locked !== secret) out[provider] = { ...shellOf(entry.type), locked };
		else out[provider] = older && openBox(older, authPlace(provider)) === null ? { ...entry, locked: older } : entry;
	}
	return JSON.stringify(out, null, 2);
}

/** The providers whose credential is locked with a key this computer's key store doesn't give now. */
export function closedProviders(text: string): string[] {
	const root: unknown = JSON.parse(text);
	return isRecord(root) ? Object.entries(root).filter(([provider, entry]) => isClosed(boxOf(entry), authPlace(provider))).map(([provider]) => provider) : [];
}

const isClosed = (box: string | null, place: readonly string[]): boolean => box !== null && openBox(box, place) === null && waitsForKeyStore(box);

// ── mcp.json ─────────────────────────────────────────────────────────────

export const connectorFile = (): string => path.join(getAgentDir(), "mcp.json");
const isOwn = (file: string): boolean => path.resolve(file) === path.resolve(connectorFile());
const SECTIONS = ["mcpServers", "mcp-servers"] as const;

/** Only names a variable of the computer, so there is nothing in it to lock. */
const NAMES_A_VARIABLE = /^(?:\$\{\w+\}|\$env:\w+|Bearer \$\{\w+\})$/;
const SECRET_NAME = /(?:key|token|secret|password|passwd|pwd|auth|bearer|credential)/i;
/** A long run of letters and digits mixed, as a key is and a word isn't. */
const looksLikeKey = (text: string): boolean => (text.match(/[A-Za-z0-9_-]{20,}/g) ?? []).some((run) => /\d/.test(run) && /[A-Za-z]/.test(run));

/** An address that can hold a key: some services put one into it. */
function addressHoldsSecret(address: string): boolean {
	try {
		const url = new URL(address);
		return url.username !== "" || url.password !== "" || url.search !== "" || looksLikeKey(url.pathname);
	} catch {
		return false;
	}
}

/** An argument that is a key, or follows an option that takes one. */
const argumentHoldsSecret = (args: readonly unknown[], index: number): boolean => {
	const text = String(args[index]);
	if (text.startsWith("-") && !text.includes("=")) return false;
	const option = index > 0 ? String(args[index - 1]) : "";
	return looksLikeKey(text) || (SECRET_NAME.test(text) && /[=:]/.test(text) && !/^https?:/.test(text)) || (option.startsWith("-") && !option.includes("=") && SECRET_NAME.test(option)) || (/^https?:/.test(text) && addressHoldsSecret(text));
};

/** Mail's and calendar's settings only point to their password where the key store holds it, and are read from outside to clean up after a profile. */
function settingsHoldSecret(value: string): boolean {
	try {
		return (JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { secret?: unknown }).secret == null;
	} catch {
		return true;
	}
}

type Each = (value: string, place: readonly string[], holdsSecret: boolean, before: unknown) => string;

/** One connector's entry with every text that can be a secret passed through each. */
function mapEntry(name: string, entry: Json, each: Each, before: Json = {}): Json {
	const out: Json = { ...entry };
	const one = (value: unknown, place: string[], holds: boolean, old: unknown): unknown => (typeof value === "string" && value !== "" ? each(value, ["mcp.json", name, ...place], holds, old) : value);
	const all = (field: "headers" | "env", holds: (key: string, value: string) => boolean) => {
		const values = entry[field];
		if (!isRecord(values)) return;
		const old = isRecord(before[field]) ? (before[field] as Json) : {};
		out[field] = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, one(value, [field, key], holds(key, String(value)), old[key])]));
	};
	if (typeof entry.url === "string") {
		const box = boxIn(entry.url), text = one(box ?? entry.url, ["url"], addressHoldsSecret(entry.url), boxIn(before.url));
		out.url = isBox(text) ? (text === box ? entry.url : addressWithBox(entry.url, text)) : text;
	}
	if ("bearerToken" in entry) out.bearerToken = one(entry.bearerToken, ["bearerToken"], true, before.bearerToken);
	all("headers", () => true);
	all("env", (key, value) => key !== SETTINGS_VARIABLE || settingsHoldSecret(value));
	if (isRecord(entry.oauth) && "clientSecret" in entry.oauth) out.oauth = { ...entry.oauth, clientSecret: one(entry.oauth.clientSecret, ["oauth", "clientSecret"], true, isRecord(before.oauth) ? before.oauth.clientSecret : undefined) };
	if (Array.isArray(entry.args)) {
		const args = entry.args, old = Array.isArray(before.args) ? before.args : [];
		// Their order can change by hand, so the place is all of them, and the box one had is found by what it holds.
		out.args = args.map((arg, index) => one(arg, ["args"], argumentHoldsSecret(args, index), old.find((box) => isBox(box) && openBox(box, ["mcp.json", name, "args"]) === arg)));
	}
	return out;
}

function mapConnectors(root: unknown, each: Each, before?: unknown): unknown {
	if (!isRecord(root)) return root;
	const out: Json = { ...root };
	for (const section of SECTIONS) {
		const entries = root[section];
		if (!isRecord(entries)) continue;
		const old = isRecord(before) ? SECTIONS.map((one) => before[one]).find(isRecord) ?? {} : {};
		out[section] = Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, isRecord(entry) ? mapEntry(name, entry, each, isRecord(old[name]) ? (old[name] as Json) : undefined) : entry]));
	}
	return out;
}

const openValue: Each = (value, place) => (isBox(value) ? openBox(value, place) ?? value : value);
const sealValue: Each = (value, place, holds, before) => (holds && !isBox(value) && !NAMES_A_VARIABLE.test(value) ? stored(value, place, before) : value);

/** A connector file, parsed, with what is locked in it opened; what stays closed is still its box. Another app's file reads as it is. */
export function openConnectorFile(file: string, text: string): unknown {
	const root: unknown = JSON.parse(text);
	return isOwn(file) ? mapConnectors(root, openValue) : root;
}

/** The connectors as they are written to `file`: the app's own locked, another app's as they are. */
export function sealConnectorFile(file: string, root: unknown): unknown {
	if (!isOwn(file)) return root;
	let before: unknown;
	try {
		before = JSON.parse(fs.readFileSync(file, "utf8"));
	} catch {
		// None yet, or one that can't be read: nothing of it to keep.
	}
	return mapConnectors(root, sealValue, before);
}

/** An entry read while the key store was silent, with what opens by now opened. */
export const openEntry = (name: string, entry: object): object => mapEntry(name, entry as Json, openValue);

/** Where in an entry something is still closed: ["bearerToken"], ["headers", <name>], ["url"] and so on. */
export function closedPlaces(name: string, entry: unknown): string[][] {
	const closed: string[][] = [];
	if (isRecord(entry)) mapEntry(name, entry, (value, place) => {
		if (isBox(value)) closed.push(place.slice(2));
		return value;
	});
	return closed;
}

/** Whether an entry still holds something closed, so that it can't connect. */
export const entryIsClosed = (name: string, entry: unknown): boolean => closedPlaces(name, entry).length > 0;

// ── mcp-oauth/ ───────────────────────────────────────────────────────────

/** The folder the connector library keeps a connector's sign-in in. */
export const folderOf = (name: string): string => `sha256-${createHash("sha256").update(name, "utf8").digest("hex")}`;
const signInPlace = (folder: string) => ["mcp-oauth", folder];

/** A connector's stored sign-in, parsed. `folder`: the one it lies in, which stands for the connector's name. What is locked counts until something newer lies beside it, as an older version leaves it. */
export function openSignIn(folder: string, text: string): unknown {
	const entry: unknown = JSON.parse(text);
	if (!isRecord(entry) || !isBox(entry.locked)) return entry;
	const { locked, ...newer } = entry;
	if (newer.tokens || newer.clientInfo) return newer;
	const secret = openBox(locked as string, signInPlace(folder));
	return secret === null ? newer : { ...JSON.parse(secret), ...newer };
}

export function sealSignIn(folder: string, entry: unknown, before?: string): string {
	const secret = JSON.stringify(entry);
	let older: unknown;
	try {
		older = before ? (JSON.parse(before) as Json).locked : undefined;
	} catch {
		// A damaged file holds nothing to keep.
	}
	const empty = !isRecord(entry) || Object.keys(entry).length === 0;
	const locked = empty ? secret : stored(secret, signInPlace(folder), older);
	if (locked !== secret) return JSON.stringify({ locked }, null, 2);
	// The library empties an entry it can't read to start over; what is only closed stays. Signing out deletes the file itself.
	return JSON.stringify(isRecord(entry) && isBox(older) && openBox(older, signInPlace(folder)) === null ? { ...entry, locked: older } : entry, null, 2);
}

/** Whether a connector has a sign-in that can't be opened now. */
export function signInIsClosed(name: string): boolean {
	const folder = folderOf(name);
	try {
		const entry: unknown = JSON.parse(fs.readFileSync(path.join(signInsFolder(), folder, "tokens.json"), "utf8"));
		return isRecord(entry) && isBox(entry.locked) && !entry.tokens && !entry.clientInfo && isClosed(entry.locked, signInPlace(folder));
	} catch {
		return false;
	}
}

// ── All of them ──────────────────────────────────────────────────────────

export const authFile = (): string => path.join(getAgentDir(), "auth.json");
/** As the connector library places them. */
const signInsFolder = (): string => process.env.MCP_OAUTH_DIR?.trim() || path.join(getAgentDir(), "mcp-oauth");

/** The files of the connectors' sign-ins. */
export function signInFiles(): string[] {
	try {
		return fs.readdirSync(signInsFolder()).filter((name) => name.startsWith("sha256-")).map((name) => path.join(signInsFolder(), name, "tokens.json")).filter((file) => fs.existsSync(file));
	} catch {
		return [];
	}
}

/** Every box in the app's files, to know which keys they need. */
export function allBoxes(): string[] {
	const boxes: string[] = [];
	const look = (value: unknown): void => {
		const box = boxIn(value);
		if (box) boxes.push(box);
		else if (typeof value === "object" && value !== null) Object.values(value).forEach(look);
	};
	for (const file of [authFile(), connectorFile(), ...signInFiles()]) {
		try {
			look(JSON.parse(fs.readFileSync(file, "utf8")));
		} catch {
			// Not there, or not readable: whoever needs it says so.
		}
	}
	return boxes;
}
export const allKeys = () => allBoxes().flatMap(keysOf);
