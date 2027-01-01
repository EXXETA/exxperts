import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { forgetSecret, keepSecret, type KeyStoreOptions, openSecret, type SecretRef } from "../everyday-apps/key-store.mjs";
import { isValidPersistentAgentId } from "../persistent-agent-store.js";
import { DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, defaultExxetaStateRoot, persistentAgentRootPath } from "../persistent-room-workspace-policy.js";
import { writeRoomJson } from "../room-box/also-allowed.js";
import { onlyLooking, savedJsonOrThrow } from "../saved-text.js";
import { forgetSignedInSites, roomBrowserFolder } from "./browser-store.js";

/**
 * The website sign-ins a room keeps, in <room>/browser/sign-ins.json, which
 * only this room's browser reads. The file is locked with a key that lies in
 * the computer's own key store (everyday-apps/key-store.mjs), so a copy of it,
 * a backup or a cloud folder gives no sign-in away. It is no wall against a
 * program that runs under the person's own account: that one can ask the key
 * store as the app does.
 *
 * Where no key store works the file is written as it is, readable only by the
 * person's account; so are the files from before the lock, until they are
 * written the next time. Each locked file says itself where its key is, so a
 * new key never closes a file of an older one.
 *
 * What a locked file holds is never lost to a key store that doesn't answer:
 * the room starts signed out, and what it kept is put together with the new
 * sign-ins once the key is back. For a site opened meanwhile only what was done
 * there meanwhile counts, or a sign-out there would be undone by the older
 * sign-in. Which sites those are is noted beside the file until then.
 */

type Cookie = { name?: string; domain?: string; path?: string; expires?: number };
type Origin = { origin?: string; localStorage?: unknown[]; indexedDB?: unknown[] };
export type SignIns = { cookies?: Cookie[]; origins?: Origin[] };
interface Locked { locked: 1; key: SecretRef; iv: string; tag: string; data: string }

const CIPHER = "aes-256-gcm";
/** How long a key store that didn't answer is left alone: it may be locked for long, and the tab asks often. */
const LEFT_ALONE_MS = 60_000;
/** Asked once more before anything new takes the place of what it holds, as somebody waits for that. */
const ONCE_MORE_MS = 5_000;

/** The two halves of a room's browser that never share a sign-in: the web, and the addresses in the person's own network (company-list.ts). */
export type Compartment = "web" | "company";
const COMPARTMENTS: readonly Compartment[] = ["web", "company"];

const fileOf = (roomId: string, of: Compartment): string => path.join(roomBrowserFolder(roomId), of === "web" ? "sign-ins.json" : "company-sign-ins.json");
/** The sites opened while the file was closed, without anything of theirs. */
const openedMeanwhileFile = (roomId: string, of: Compartment): string => path.join(roomBrowserFolder(roomId), of === "web" ? "opened-meanwhile.json" : "company-opened-meanwhile.json");
/** Where the key for the next file is; the key itself is in the key store. */
const keyFile = (): string => path.join(defaultExxetaStateRoot(), "browser-sign-ins-key.json");
/** The key is asked for when a room's browser opens by itself, so never with a window. */
const storeOptions = (): KeyStoreOptions => ({ quiet: true, ...testing });
let testing: KeyStoreOptions = {};
/** Stands in for the key store's tools in tests, and forgets every key as a new start of the app does. */
export function playKeyStore(options: KeyStoreOptions): void {
	testing = options;
	opened.clear();
	silent.clear();
	current = null;
}

// ── The key ──────────────────────────────────────────────────────────────

interface Key { ref: SecretRef; bytes: Buffer }
const opened = new Map<string, Promise<Buffer>>();
const silent = new Map<string, number>();
let current: Promise<Key | null> | null = null;

const nameOf = (ref: SecretRef): string => JSON.stringify(ref);
const isRef = (value: unknown): value is SecretRef => typeof value === "object" && value !== null && typeof (value as SecretRef).in === "string";

/** The key this note points to, asked of the key store once. Throws where it doesn't give it. `onceMore`: also where it was silent a moment ago. */
function keyAt(ref: SecretRef, onceMore = false): Promise<Buffer> {
	const name = nameOf(ref);
	const known = opened.get(name);
	if (known) return known;
	if (!onceMore && Date.now() - (silent.get(name) ?? Number.NEGATIVE_INFINITY) < LEFT_ALONE_MS) return Promise.reject(new Error("the key store didn't give the key a moment ago"));
	const asked = openSecret(ref, { ...storeOptions(), ...(onceMore ? { timeoutMs: ONCE_MORE_MS } : {}) }).then((text) => {
		const bytes = Buffer.from(text, "base64");
		if (bytes.length !== 32) throw new Error("the key store gave something else");
		return bytes;
	});
	opened.set(name, asked);
	asked.catch(() => {
		opened.delete(name);
		silent.set(name, Date.now());
	});
	return asked;
}

function readKeyRef(): SecretRef | null {
	try {
		const { key } = JSON.parse(fs.readFileSync(keyFile(), "utf8"));
		return isRef(key) ? key : null;
	} catch {
		return null;
	}
}

/** The key for the next file: the one from before, or a new one where the key store works but no longer has it. null: no key store works here now. */
function currentKey(): Promise<Key | null> {
	current ??= (async (): Promise<Key | null> => {
		const ref = readKeyRef();
		const bytes = ref && await keyAt(ref).catch(() => keyAt(ref, true)).catch(() => null);
		if (ref && bytes) return { ref, bytes };
		const made = randomBytes(32);
		const kept = await keepSecret(`browser-${randomBytes(8).toString("hex")}`, made.toString("base64"), storeOptions());
		if (!kept) return null;
		try {
			writeRoomJson(keyFile(), { key: kept });
		} catch (error) {
			await forgetSecret(kept, storeOptions());
			throw error;
		}
		opened.set(nameOf(kept), Promise.resolve(made));
		return { ref: kept, bytes: made };
	})().catch(() => null).then((key) => {
		// Tried again at the next need, but not at every one.
		if (!key) setTimeout(() => { current = null; }, LEFT_ALONE_MS).unref();
		return key;
	});
	return current;
}

// ── The file ─────────────────────────────────────────────────────────────

/** A file moved to another room, or to the room's other half, doesn't open there. */
const boundTo = (roomId: string, of: Compartment): Buffer => Buffer.from(`exxperts website sign-ins 1\n${roomId}${of === "web" ? "" : `\n${of}`}`);

function lock(roomId: string, of: Compartment, signIns: SignIns, key: Key): Locked {
	const iv = randomBytes(12);
	const cipher = createCipheriv(CIPHER, key.bytes, iv);
	cipher.setAAD(boundTo(roomId, of));
	const data = Buffer.concat([cipher.update(JSON.stringify(signIns), "utf8"), cipher.final()]);
	return { locked: 1, key: key.ref, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

function unlock(roomId: string, of: Compartment, file: Locked, bytes: Buffer): SignIns {
	const decipher = createDecipheriv(CIPHER, bytes, Buffer.from(file.iv, "base64"), { authTagLength: 16 });
	decipher.setAAD(boundTo(roomId, of));
	decipher.setAuthTag(Buffer.from(file.tag, "base64"));
	return JSON.parse(Buffer.concat([decipher.update(Buffer.from(file.data, "base64")), decipher.final()]).toString("utf8"));
}

/**
 * The file as it lies there: nothing, one from before the lock, or a locked one. A damaged one counts as nothing. Throws
 * where it can't be read just now: taken for nothing, the next sign-in would be written over all the others.
 */
function lying(roomId: string, of: Compartment): SignIns | Locked | null {
	const stored = savedJsonOrThrow(fileOf(roomId, of));
	return typeof stored === "object" && stored !== null ? stored : null;
}

/** Second-level names that belong to a country's registry and not to one site: shop.co.uk is one, co.uk is none. */
const REGISTRY = /^(?:co|com|org|net|ac|gov|gob|edu|or|ne|go)$/;
/** The site a host belongs to, so that www. and accounts. are one. Rather two sites in one than one in two: that costs a sign-in, the other could undo a sign-out. */
export function siteOf(host: string): string {
	const bare = host.toLowerCase().replace(/^\./, "");
	if (/^[\d.]+$/.test(bare) || bare.includes(":")) return bare;
	const labels = bare.split(".");
	return labels.slice(REGISTRY.test(labels.at(-2) ?? "") && labels.at(-1)!.length === 2 ? -3 : -2).join(".");
}
const originSite = (origin = ""): string => {
	try {
		return siteOf(new URL(origin).hostname);
	} catch {
		return "";
	}
};

function openedMeanwhile(roomId: string, of: Compartment): string[] {
	const stored = savedJsonOrThrow(openedMeanwhileFile(roomId, of)) as { sites?: unknown } | null;
	return Array.isArray(stored?.sites) ? stored.sites.filter((site): site is string => typeof site === "string") : [];
}

const without = (signIns: SignIns, sites: ReadonlySet<string>): SignIns => sites.size === 0 ? signIns : {
	cookies: signIns.cookies?.filter((cookie) => !sites.has(siteOf(cookie.domain ?? ""))),
	origins: signIns.origins?.filter((one) => !sites.has(originSite(one.origin))),
};

const isLocked = (stored: SignIns | Locked | null): stored is Locked => stored !== null && "locked" in stored;

/** The files the key store keeps closed for now, so the tab can say so. */
const closed = new Set<string>();
export const signInsClosed = (roomId: string): boolean => COMPARTMENTS.some((of) => closed.has(fileOf(roomId, of)));

/** What the room kept. "closed": there is something, but the key store doesn't give the key now, or the disk the file. */
export async function readSignIns(roomId: string, of: Compartment = "web"): Promise<SignIns | "closed" | undefined> {
	try {
		return await keptSignIns(roomId, of);
	} catch {
		closed.add(fileOf(roomId, of));
		return "closed";
	}
}

/** Throws where a file can't be read just now. */
async function keptSignIns(roomId: string, of: Compartment, onceMore = false): Promise<SignIns | "closed" | undefined> {
	const newer = unwritten.get(fileOf(roomId, of));
	if (newer && !newer.meanwhile) return newer.signIns;
	const stored = lying(roomId, of);
	if (!isLocked(stored)) {
		closed.delete(fileOf(roomId, of));
		return stored ?? undefined;
	}
	const bytes = isRef(stored.key) ? await keyAt(stored.key, onceMore).catch(() => null) : null;
	if (!bytes) {
		closed.add(fileOf(roomId, of));
		return "closed";
	}
	const meanwhile = new Set(openedMeanwhile(roomId, of));
	closed.delete(fileOf(roomId, of));
	try {
		return without(unlock(roomId, of, stored, bytes), meanwhile);
	} catch {
		// Changed or damaged: it opens at no time, and costs a new sign-in.
		console.warn(`[room browser] ${roomId}: the kept sign-ins are damaged`);
		return undefined;
	}
}

/** What sites keep in databases of their own, by origin: some keep their sign-in there. */
export type Databases = ReadonlyMap<string, unknown[]>;
export const databasesIn = (signIns: SignIns | undefined): Databases => new Map((signIns?.origins ?? []).flatMap(({ origin, indexedDB }) => (origin && indexedDB?.length ? [[origin, indexedDB] as const] : [])));
/** What was read without the databases, with them as they were read last. */
export function withDatabases(signIns: SignIns, databases: Databases): SignIns {
	const origins = new Map((signIns.origins ?? []).map((one) => [one.origin, one]));
	for (const [origin, indexedDB] of databases) origins.set(origin, { localStorage: [], ...origins.get(origin), origin, indexedDB });
	return { ...signIns, origins: [...origins.values()] };
}

/** Both together, the newer one's where both have the same. */
function together(older: SignIns, newer: SignIns): SignIns {
	const cookieName = ({ name, domain, path: at }: Cookie) => JSON.stringify([name, domain, at]);
	const cookies = new Map([...(older.cookies ?? []), ...(newer.cookies ?? [])].map((cookie) => [cookieName(cookie), cookie]));
	const origins = new Map([...(older.origins ?? []), ...(newer.origins ?? [])].map((one) => [one.origin, one]));
	return { cookies: [...cookies.values()], origins: [...origins.values()] };
}

/** What couldn't be written, as on a full disk, by its file: a browser opened meanwhile has it, and it is tried again for as long as exxperts runs. */
const unwritten = new Map<string, { roomId: string; of: Compartment; signIns: SignIns; meanwhile?: ReadonlySet<string> }>();
export const signInsUnwritten = (roomId: string): boolean => COMPARTMENTS.some((of) => unwritten.has(fileOf(roomId, of)));
const WRITTEN_AGAIN_MS = 60_000;
let againLater: ReturnType<typeof setTimeout> | undefined;

/** Tries once more to write what couldn't be written. */
export async function writeUnwritten(): Promise<void> {
	for (const [file, each] of [...unwritten]) {
		// Written, or forgotten, by somebody else meanwhile.
		const stands = () => unwritten.get(file) === each;
		await writeSignIns(each.roomId, each.signIns, each.meanwhile, each.of, stands).then(() => { if (stands()) unwritten.delete(file); }, () => undefined);
	}
	tryLater();
}
function tryLater(): void {
	clearTimeout(againLater);
	if (unwritten.size > 0) (againLater = setTimeout(() => void writeUnwritten(), WRITTEN_AGAIN_MS)).unref();
}

/** Keeps the room's sign-ins, and throws where they can't be written down now (`signInsUnwritten`). `meanwhile`: as `writeSignIns` has it. */
export async function keepSignIns(roomId: string, signIns: SignIns, meanwhile?: ReadonlySet<string>, of: Compartment = "web"): Promise<void> {
	const file = fileOf(roomId, of);
	try {
		await writeSignIns(roomId, signIns, meanwhile, of);
		unwritten.delete(file);
	} catch (error) {
		if (fs.existsSync(persistentAgentRootPath(roomId))) unwritten.set(file, { roomId, of, signIns, meanwhile });
		tryLater();
		throw error;
	}
}

/** `meanwhile`: the kept ones were closed when its browser opened, so what lies there may be more than the browser knows, but for these sites, which it opened itself. `stands`: whether this is still the newest. */
async function writeSignIns(roomId: string, signIns: SignIns, meanwhile: ReadonlySet<string> | undefined, of: Compartment, stands = () => true): Promise<void> {
	const before = meanwhile ? await keptSignIns(roomId, of, true) : undefined;
	const key = await currentKey();
	// The room may have been deleted meanwhile: its folder is never made again.
	if (!fs.existsSync(persistentAgentRootPath(roomId)) || !stands()) return;
	const all = before && before !== "closed" ? together(without(before, meanwhile!), signIns) : signIns;
	if (key) {
		writeRoomJson(fileOf(roomId, of), lock(roomId, of, all, key));
	} else if (isLocked(lying(roomId, of)) || readKeyRef()) {
		// It was locked before and stays so: neither written over nor written open.
		if (meanwhile?.size) writeRoomJson(openedMeanwhileFile(roomId, of), { sites: [...new Set([...openedMeanwhile(roomId, of), ...meanwhile])] });
		closed.add(fileOf(roomId, of));
		return;
	} else {
		writeRoomJson(fileOf(roomId, of), all);
	}
	fs.rmSync(openedMeanwhileFile(roomId, of), { force: true });
	closed.delete(fileOf(roomId, of));
}

export function forgetCompartment(roomId: string, of: Compartment): void {
	for (const file of [fileOf(roomId, of), openedMeanwhileFile(roomId, of)]) fs.rmSync(file, { force: true });
	closed.delete(fileOf(roomId, of));
	unwritten.delete(fileOf(roomId, of));
}

export function forgetSignIns(roomId: string): void {
	for (const of of COMPARTMENTS) forgetCompartment(roomId, of);
	forgetSignedInSites(roomId);
}

/** Makes the key before it is needed, and locks what every room kept from before the lock. `busy` rooms write theirs themselves. Answers whether there was a key. */
export async function lockOlderSignIns(busy: (roomId: string) => boolean): Promise<boolean> {
	const key = await currentKey();
	if (!key) return false;
	for (const roomId of fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT)) {
		if (!isValidPersistentAgentId(roomId) || busy(roomId)) continue;
		for (const of of COMPARTMENTS) {
			const stored = onlyLooking(() => lying(roomId, of), null);
			if (stored && !isLocked(stored)) writeRoomJson(fileOf(roomId, of), lock(roomId, of, stored, key));
		}
	}
	return true;
}
