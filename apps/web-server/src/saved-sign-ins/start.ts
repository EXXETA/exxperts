/**
 * Locks the app's saved sign-ins (texts.ts) with a key from the computer's key
 * store (keys.ts): set up before anything reads them, and carried out once the
 * app runs. Not on a shared server, which has its own way (stored-values.ts).
 *
 * Nobody is signed out by it. What lies there from before is read as it is and
 * locked later, one whole file at a time, so a stop in the middle leaves some
 * locked and some not, and both read. Where no key store works, all stays as
 * it was. A key store that is locked or silent costs a wait: what it closes is
 * neither lost nor written over, and is asked for again when it is needed.
 *
 * Exxperts as a service of a Linux computer starts before anybody signs in
 * there, when the key store is still locked. So it locks nothing, and puts
 * back in the open what a start by hand locked. EXXPERTS_KEY_STORE=off does
 * the same, which is also the way back to a version that can't open them.
 */
import fs from "node:fs";
import path from "node:path";
import { AuthStorage, getAgentDir, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { CONNECTOR_KEY_GONE, CONNECTOR_KEY_GONE_CODE, SIGN_INS_CLOSED_CODE, signInsClosedSentence } from "./closed-words.js";
import { canLock, makeKey, openKeys, waitsForKeyStore } from "./keys.js";
import { allBoxes, allKeys, authFile, closedProviders, connectorFile, entryIsClosed, folderOf, openAuthText, openConnectorFile, openEntry, openSignIn, sealAuthText, sealConnectorFile, sealSignIn, setLockPolicy, signInFiles, signInIsClosed } from "./texts.js";

/** At the start, and no longer: the app opens without its sign-ins rather than not at all. */
const START_WAITS_MS = 8_000;
/** After a secret was stored in the open. The page has its answer first. */
const LOCKS_AFTER_MS = 1_000;
/** A key store that doesn't work is asked again only now and then. */
const ASKED_AGAIN_MS = 10 * 60_000;
/** The keyring's own window, on Linux, is opened no more often than this. */
const WINDOW_AGAIN_MS = 5 * 60_000;
/** What a killed write left beside a file. Younger, it may still be on its way. */
const LEFT_OVER_MS = 10 * 60_000;

class SignInsClosedError extends Error {
	readonly code = SIGN_INS_CLOSED_CODE;
	constructor() {
		super(signInsClosedSentence(process.platform));
	}
}

class ConnectorKeyGoneError extends Error {
	readonly code = CONNECTOR_KEY_GONE_CODE;
	constructor() {
		super(CONNECTOR_KEY_GONE);
	}
}

const mayLock = (): boolean => process.env.EXXPERTS_SERVICE !== "1" && !/^off$/i.test(process.env.EXXPERTS_KEY_STORE?.trim() ?? "");
const waits = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref(); });
const stillClosed = (): boolean => allBoxes().some(waitsForKeyStore);

// ── Opening ──────────────────────────────────────────────────────────────

/** Whether something was closed when the key store was last asked. */
let closed = false;
let asking: Promise<Error | undefined> | null = null;
/** The start's own question, which may run on after the app has opened. */
let starting = false;
let windowAt = Number.NEGATIVE_INFINITY;
/**
 * Asks the key store once more, for somebody who needs a sign-in now, and says
 * why when it stays closed. Many can wait for one question. On Linux the
 * keyring may open its own window for it, as that is how it is opened there
 * after a start without a password.
 */
function openAgain(): Promise<Error | undefined> {
	asking ??= (async () => {
		await openKeys(allKeys());
		if (stillClosed() && process.platform === "linux" && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && process.env.EXXPERTS_SERVICE !== "1" && Date.now() - windowAt > WINDOW_AGAIN_MS) {
			windowAt = Date.now();
			await openKeys(allKeys(), { quiet: false });
		}
		// A key store that takes a new key works: what is closed then isn't this computer's.
		if (stillClosed()) await makeKey();
		closed = stillClosed();
		return closed ? new SignInsClosedError() : undefined;
	})().finally(() => { asking = null; });
	return asking;
}

/** Before an open room takes a message: sign-ins closed when it opened may open by now, and its connectors are read anew then. Costs nothing once all are open. */
export async function openWhatWasClosed(): Promise<void> {
	if (closed) await openAgain();
}

/** The person's own "Try again" beside an AI: why its saved key or sign-in stays closed, or nothing once every AI's opens. */
export async function openSavedAi(): Promise<Error | undefined> {
	const why = await openAgain();
	return why && fs.existsSync(authFile()) && closedProviders(fs.readFileSync(authFile(), "utf8")).length > 0 ? why : undefined;
}

/** Whether an AI's saved key or sign-in can't be opened now. While the key store hasn't answered yet that is not known, so not said. */
export const aiIsClosed = (storage: AuthStorage, provider: string): boolean => asking === null && !starting && storage.isClosed(provider);

/**
 * Before anything of a connector's entry is sent or started with: the entry
 * with its values open, or why it can't be. Nothing locked is sent as a key.
 */
async function entryReady<T extends object>(name: string, entry: T, isClosed: (entry: object) => boolean): Promise<T> {
	const why = isClosed(openEntry(name, entry)) ? await openAgain() : undefined;
	const ready = openEntry(name, entry) as T;
	if (why && isClosed(ready)) throw why;
	if (entryIsClosed(name, ready)) throw new ConnectorKeyGoneError();
	return ready;
}

/** For the connector library, before each connection: it needs the saved sign-in too. */
const connectorReady = (name: string, entry: object): Promise<object> => entryReady(name, entry, (one) => entryIsClosed(name, one) || signInIsClosed(name));

/** Before a new sign-in, which takes the place of a saved one, so that one may stay closed. */
export const readyToSignIn = <T extends object>(name: string, entry: T): Promise<T> => entryReady(name, entry, (one) => entryIsClosed(name, one));

// ── Locking ──────────────────────────────────────────────────────────────

let planned = false;
let failedAt = Number.NEGATIVE_INFINITY;
/** A secret was just stored in the open, as there was no key yet: soon it is locked too. */
function lockSoon(): void {
	if (planned || Date.now() - failedAt < ASKED_AGAIN_MS) return;
	planned = true;
	setTimeout(() => {
		planned = false;
		void lockSavedSignIns();
	}, LOCKS_AFTER_MS).unref();
}

/** Writes a file again as it is stored now, unless it lies there like that. Nothing runs between its read and its write. */
function storeAnew(file: string, next: (text: string) => string): void {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const written = next(text);
	if (JSON.stringify(JSON.parse(written)) !== JSON.stringify(JSON.parse(text))) writeFileAtomic(fs.realpathSync(file), written);
}

/** Copies of these files that a killed write left, with sign-ins in them. */
function clearLeftOvers(): void {
	for (const file of [authFile(), connectorFile(), ...signInFiles()]) {
		const folder = path.dirname(file), start = `${path.basename(file)}.`;
		for (const name of fs.readdirSync(folder)) {
			if (!name.startsWith(start) || !/^(?:tmp-\d+-\d+|\d+\.tmp)$/.test(name.slice(start.length))) continue;
			const left = path.join(folder, name);
			if (Date.now() - fs.statSync(left).mtimeMs > LEFT_OVER_MS) fs.rmSync(left, { force: true });
		}
	}
}

/**
 * Locks what lies there in the open; where nothing may be locked, it puts back
 * what is locked. Safe to run at any time and to stop at any point. Says what
 * went wrong, never what is in the files.
 */
export async function lockSavedSignIns(warn: (message: string) => void = console.warn): Promise<void> {
	if (!fs.existsSync(getAgentDir())) return;
	const steps: (() => void)[] = [
		() => { if (fs.existsSync(authFile())) AuthStorage.create().storeAnew(); },
		() => storeAnew(connectorFile(), (text) => `${JSON.stringify(sealConnectorFile(connectorFile(), openConnectorFile(connectorFile(), text)), null, 2)}\n`),
		...signInFiles().map((file) => () => {
			const folder = path.basename(path.dirname(file));
			storeAnew(file, (text) => sealSignIn(folder, openSignIn(folder, text), text));
		}),
		clearLeftOvers,
	];
	if (mayLock() && !canLock()) {
		// Whether there is anything to lock: a first look that stores nothing, so that no key is made for nothing.
		if (!hasOpenSecrets()) return;
		if (!(await makeKey())) {
			failedAt = Date.now();
			return;
		}
	}
	for (const step of steps) {
		try {
			step();
		} catch (error) {
			warn(`saved sign-ins: a file could not be locked (${(error as NodeJS.ErrnoException).code ?? (error as Error).name}); it stays as it is`);
		}
	}
}

function hasOpenSecrets(): boolean {
	let found = false;
	setLockPolicy({ mayLock, storedOpen: () => { found = true; } });
	try {
		for (const look of [
			() => sealAuthText(openAuthText(fs.readFileSync(authFile(), "utf8"))),
			() => sealConnectorFile(connectorFile(), openConnectorFile(connectorFile(), fs.readFileSync(connectorFile(), "utf8"))),
			...signInFiles().map((file) => () => sealSignIn("", openSignIn(path.basename(path.dirname(file)), fs.readFileSync(file, "utf8")))),
		]) {
			try {
				look();
			} catch {
				// Not there, or not readable: nothing to lock in it.
			}
		}
	} finally {
		setLockPolicy({ mayLock, storedOpen: lockSoon });
	}
	return found;
}

// ── The start ────────────────────────────────────────────────────────────

/** Every reader and writer of these files goes through texts.ts from here on. */
function adopt(): void {
	setLockPolicy({ mayLock, storedOpen: lockSoon });
	AuthStorage.setStoredTextCodec({ open: openAuthText, seal: sealAuthText, closed: closedProviders, openAgain });
	Object.assign(globalThis, {
		// scripts/patch-mcp-adapter.mjs, patch 30.
		exxpertsSavedConnectors: {
			openFile: openConnectorFile,
			sealFile: sealConnectorFile,
			openSignIn: (name: string, text: string) => openSignIn(folderOf(name), text),
			sealSignIn: (name: string, entry: unknown, before?: string) => sealSignIn(folderOf(name), entry, before),
			ready: connectorReady,
			readyToSignIn,
		},
	});
}

/** Once, before anything reads a saved sign-in. */
export async function openSavedSignIns(): Promise<void> {
	adopt();
	await fetchAtStart();
}

/** The part of the start that waits for the key store; a test's next start is only this. */
export async function fetchAtStart(): Promise<void> {
	if (allBoxes().length === 0) return;
	const opening = (async () => {
		await openKeys(allKeys());
		if (stillClosed()) await makeKey();
		closed = stillClosed();
	})().finally(() => { starting = false; });
	closed = starting = true;
	await Promise.race([opening, waits(START_WAITS_MS)]);
}
