/**
 * The keys that lock this app's saved sign-ins (texts.ts): AES-256 keys that
 * lie in the computer's own key store (everyday-apps/key-store.mjs). The app
 * keeps only a note of where they are, so a backup, a copy or a cloud folder
 * gives no sign-in away. It is no wall against a program that runs under the
 * person's own account: that one can ask the key store as the app does.
 *
 * What is locked is a "box": one text that holds the secret once for each key.
 * A data folder used from two computers in turn has a key on each, and each
 * computer keeps the other one's part, which it can't open. A box names where
 * its keys are, so it opens again even when the note is lost.
 *
 * Reading and writing the files is synchronous and the key store isn't, so the
 * keys are fetched before the first read (ready) and again when something is
 * found closed (openAgain).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { forgetSecret, KeyStoreError, type KeyStoreOptions, keepSecret, openSecret, type SecretRef } from "../everyday-apps/key-store.mjs";
import { productAppStatePath } from "../../../../pi-package/product-state-paths.js";

interface Key { ref: SecretRef; bytes: Buffer }
/** The secret as one key locks it. */
interface Part { key: SecretRef; iv: string; tag: string; data: string }

const CIPHER = "aes-256-gcm";
const START = "locked-by-exxperts:";
const KEY_ID = /^sign-ins-[0-9a-f]{16}$/;
const STORE_HERE: Partial<Record<NodeJS.Platform, SecretRef["in"]>> = { darwin: "macos-keychain", linux: "secret-service", win32: "windows-user" };
/** Parts of other computers a box goes on carrying. More than these are keys that no longer exist. */
const MOST_OTHERS = 3;

/** Where the keys are, the newest last; never a key itself. On Windows it holds them, locked by Windows. */
export const keyNoteFile = (): string => productAppStatePath("sign-ins-keys.json");

let testing: KeyStoreOptions = {};
const opened = new Map<string, Buffer>();
/** The key new boxes are made with: the last in the note that opens here. */
let current: Key | null = null;
/** Keys met in a file or the note, by name, whether they opened or not. */
const met = new Map<string, SecretRef>();

/** Keys the key store was asked for and doesn't have. One it was only locked or silent about isn't among them. */
const refused = new Set<string>();

/** Stands in for the key store in tests, and forgets every key as a new start of the app does. */
export function playSignInsKeyStore(options: KeyStoreOptions): void {
	testing = options;
	opened.clear();
	met.clear();
	refused.clear();
	current = null;
}

const platform = (): NodeJS.Platform => (testing.platform as NodeJS.Platform | undefined) ?? process.platform;
const nameOf = (ref: SecretRef): string => ("id" in ref ? `${ref.in} ${ref.id}` : `${ref.in} ${ref.sealed}`);
const isRef = (value: unknown): value is SecretRef => {
	const ref = value as { in?: unknown; id?: unknown; sealed?: unknown } | null;
	return typeof ref === "object" && ref !== null && ((ref.in === "windows-user" && typeof ref.sealed === "string") || ((ref.in === "macos-keychain" || ref.in === "secret-service") && typeof ref.id === "string" && KEY_ID.test(ref.id)));
};

/** The keys the note names; none where there is no note or it is damaged, as each box names its own. */
export function notedKeys(file = keyNoteFile()): SecretRef[] {
	try {
		const { keys } = JSON.parse(fs.readFileSync(file, "utf8"));
		return Array.isArray(keys) ? keys.filter(isRef) : [];
	} catch {
		return [];
	}
}

/** Asks the key store for each key that isn't open yet. `quiet` false: it may open the system's own window. */
async function fetchKeys(refs: Iterable<SecretRef>, quiet: boolean): Promise<void> {
	for (const ref of refs) met.set(nameOf(ref), ref);
	await Promise.all([...met].map(async ([name, ref]) => {
		if (opened.has(name) || ref.in !== STORE_HERE[platform()]) return;
		const text = await openSecret(ref, { quiet, ...testing }).catch((error) => {
			if (error instanceof KeyStoreError && error.canWait) refused.delete(name);
			else refused.add(name);
			return "";
		});
		const bytes = Buffer.from(text, "base64");
		if (bytes.length === 32) opened.set(name, bytes);
	}));
	const ref = notedKeys().filter((one) => opened.has(nameOf(one))).at(-1);
	if (ref) current = { ref, bytes: opened.get(nameOf(ref))! };
}

/** Before the first read of a file: the keys its boxes and the note name. Asks nothing where nothing was ever locked. */
export const openKeys = (inFiles: Iterable<SecretRef>, options: { quiet?: boolean } = {}): Promise<void> => fetchKeys([...notedKeys(), ...inFiles], options.quiet ?? true);

let making: Promise<boolean> | null = null;
/**
 * Makes the key new boxes need, where there is none that opens here. False:
 * the key store doesn't work, or doesn't answer now. Two programs that make
 * one in the same moment can end up with a key each: every box names its own,
 * so both open what the other wrote.
 */
export function makeKey(): Promise<boolean> {
	making ??= (async () => {
		await fetchKeys(notedKeys(), true);
		if (current) return true;
		const bytes = randomBytes(32);
		const ref = await keepSecret(`sign-ins-${randomBytes(8).toString("hex")}`, bytes.toString("base64"), { quiet: true, ...testing });
		if (!ref) return false;
		try {
			fs.mkdirSync(path.dirname(keyNoteFile()), { recursive: true, mode: 0o700 });
			writeFileAtomic(keyNoteFile(), `${JSON.stringify({ keys: [...notedKeys(), ref] }, null, "\t")}\n`);
		} catch {
			await forgetSecret(ref, { quiet: true, ...testing });
			return false;
		}
		met.set(nameOf(ref), ref);
		opened.set(nameOf(ref), bytes);
		current = { ref, bytes };
		return true;
	})().finally(() => { making = null; });
	return making;
}

/** Whether a key is at hand to lock with. */
export const canLock = (): boolean => current !== null;

// ── Boxes ────────────────────────────────────────────────────────────────

export const isBox = (value: unknown): value is string => typeof value === "string" && value.startsWith(START);

function partsOf(box: string): Part[] {
	try {
		const parts = JSON.parse(Buffer.from(box.slice(START.length), "base64url").toString("utf8"));
		return Array.isArray(parts) ? parts.filter((part) => isRef(part?.key) && [part.iv, part.tag, part.data].every((text) => typeof text === "string")) : [];
	} catch {
		return [];
	}
}

export const keysOf = (box: string): SecretRef[] => partsOf(box).map((part) => part.key);

/**
 * An address that holds a key is locked whole, and its box stands in an address
 * of the same site: the site can still be shown and compared, and an older
 * version asks no other.
 */
const IN_ADDRESS = "/?locked-by-exxperts=";
export const addressWithBox = (address: string, box: string): string => new URL(address).origin + IN_ADDRESS + box.slice(START.length);

/** The box a stored text is, or an address holds; null for a text in the open. */
export function boxIn(value: unknown): string | null {
	if (typeof value !== "string") return null;
	if (value.startsWith(START)) return value;
	const at = value.indexOf(IN_ADDRESS);
	return at > 0 ? START + value.slice(at + IN_ADDRESS.length) : null;
}

/** A text to show, such as a connector's address or command, without the boxes in it. */
export const withoutBoxes = (text: string): string => text.replace(/\/\?locked-by-exxperts=[\w-]+/g, "").replace(/locked-by-exxperts:[\w-]+/g, "•••");

/** A box opens only at the place it was made for: one moved to another entry or file stays shut. */
const boundTo = (place: readonly string[]): Buffer => Buffer.from(JSON.stringify(["exxperts saved sign-in 1", ...place]));

function unlock(part: Part, bytes: Buffer, place: readonly string[]): string | null {
	try {
		const decipher = createDecipheriv(CIPHER, bytes, Buffer.from(part.iv, "base64"), { authTagLength: 16 });
		decipher.setAAD(boundTo(place));
		decipher.setAuthTag(Buffer.from(part.tag, "base64"));
		return Buffer.concat([decipher.update(Buffer.from(part.data, "base64")), decipher.final()]).toString("utf8");
	} catch {
		return null;
	}
}

/** What a box holds, or null while no key here opens it. */
export function openBox(box: string, place: readonly string[]): string | null {
	for (const part of partsOf(box)) {
		met.set(nameOf(part.key), part.key);
		const bytes = opened.get(nameOf(part.key));
		const text = bytes ? unlock(part, bytes, place) : null;
		if (text !== null) return text;
	}
	return null;
}

/** The secret as it is stored. `before`: the box it takes the place of, which stays as it is when it holds the same; what it holds for other computers is kept. */
export function makeBox(secret: string, place: readonly string[], before?: unknown): string {
	const key = current;
	if (!key) throw new Error("no key to lock with");
	const parts = isBox(before) ? partsOf(before) : [];
	const mine = parts.find((part) => nameOf(part.key) === nameOf(key.ref));
	if (mine && unlock(mine, key.bytes, place) === secret) return before as string;
	const iv = randomBytes(12);
	const cipher = createCipheriv(CIPHER, key.bytes, iv);
	cipher.setAAD(boundTo(place));
	const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
	const made: Part = { key: key.ref, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
	const others = parts.filter((part) => !opened.has(nameOf(part.key))).slice(0, MOST_OTHERS);
	return START + Buffer.from(JSON.stringify([made, ...others])).toString("base64url");
}

/**
 * Whether a closed box may open later here: the key store wasn't asked for its
 * key yet, was locked or silent, or gives no key at all. Once it gives one and
 * says no to this box's, the box is another computer's, or its key was
 * deleted: here it counts as not there.
 */
export const waitsForKeyStore = (box: string): boolean => keysOf(box).some((ref) => ref.in === STORE_HERE[platform()] && !opened.has(nameOf(ref)) && (current === null || !refused.has(nameOf(ref))));
