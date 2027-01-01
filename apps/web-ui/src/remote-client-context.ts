import { pageKeyProtocols } from "./page-key";
import { useEffect, useState, useSyncExternalStore } from "react";
import { apiFetch } from "./api";
import { type Clock, setComputerClock } from "./clock";
import { forgetKeptState } from "./components/kept-state";
import type { ModelsRunIn } from "./types";
import { said } from "./words";

// Is this page being viewed from a remote device (over the tunnel), and with
// what capability? Used only to HIDE affordances that cannot work remotely
// (native folder picker, save-to-disk): the server refuses them regardless
// of what the client renders, so failing open to "local" here is safe and
// keeps the loopback experience byte-identical when the probe cannot run.
//
// sharedServer: the server is shared by many people, so it is no one's own
// computer. The same controls are hidden as on a phone, and settings only an
// admin may change are read-only. False when the field is missing or the
// probe fails, like the rest of the local default.
//
// person: who is signed in on a shared server; null anywhere else.
// signOut: the server's own link that ends the sign-in there; null when the
// server gave none.
// publicPages: whether a shared server can reach public web pages at all, as
// its network rules decide; null when the server said neither word.
export interface RemoteClientContext {
	remote: boolean;
	capability: "full" | "read-only";
	/** How the computer lists this phone; absent anywhere else. */
	deviceName?: string;
	sharedServer: boolean;
	person: ClientPerson | null;
	signOut: string | null;
	publicPages: "reachable" | "unreachable" | null;
	/** The mark of the data this page shows, which every profile has another of; absent on a shared server and where none could be made. */
	data?: string;
	/** There is no other profile here. */
	onlyData?: true;
	/** The clock this computer's settings show, where the page is open on it. */
	clock?: Clock;
}

export interface ClientPerson {
	id: string;
	/** Empty when the server had no readable name. */
	name: string;
	admin: boolean;
}

const LOCAL_CONTEXT: RemoteClientContext = { remote: false, capability: "full", sharedServer: false, person: null, signOut: null, publicPages: null };

let cached: Promise<RemoteClientContext> | null = null;
// The probe's answer once it has come, so a component mounted later starts
// from it instead of from the local default.
let known: RemoteClientContext | null = null;
// Whether any read has been answered, as opposed to the local default standing in for a failed first one.
let answered = false;
// The read that is out now, and the one that will go next: everyone who asks while one is out shares the next.
let inFlight: Promise<RefreshResult> | null = null;
let queued: Promise<RefreshResult> | null = null;
const listeners = new Set<() => void>();

// The only place the answer's shape is checked; the link must be the gate's own sign-out path.
function readContext(body: unknown): RemoteClientContext {
	const value = (body ?? {}) as Record<string, unknown>;
	const person = (value.person ?? {}) as Record<string, unknown>;
	const signOut = value.signOut;
	return {
		remote: value.remote === true,
		capability: value.capability === "read-only" ? "read-only" : "full",
		...(value.remote === true && typeof value.deviceName === "string" ? { deviceName: value.deviceName } : {}),
		sharedServer: value.sharedServer === true,
		person: typeof person.id === "string" && person.id !== ""
			? { id: person.id, name: typeof person.name === "string" ? person.name : "", admin: person.admin === true }
			: null,
		signOut: typeof signOut === "string" && signOut.startsWith("/oauth2/sign_out?rd=") ? signOut : null,
		publicPages: value.publicPages === "reachable" || value.publicPages === "unreachable" ? value.publicPages : null,
		...(value.clock === "12" || value.clock === "24" ? { clock: value.clock } : {}),
		...(typeof value.data === "string" && /^[0-9a-f]{16}$/.test(value.data) ? { data: value.data, ...(value.onlyData === true ? { onlyData: true as const } : {}) } : {}),
	};
}

// Set once, and for good. "other": a read says another person is signed in than the one this page was
// opened for. "unknown": the page's first read failed, so it never knew who it was opened for, and the
// first identity that arrives cannot be taken for the same person. A refusal: the server refused a request
// and said this page ends, with its own words for the person, or none (apiFetch).
export type PersonChange = "other" | "unknown" | { readonly refusal: string | null };
let personChange: PersonChange | null = null;

// What the cover says for each ending; a refusal says the server's own words.
const PAGE_ENDED_LINES = {
	other: "You can't use this page any more: a different account is now signed in to exxperts in this browser.",
	unknown: "This page could not tell who is signed in. Reload to carry on.",
	refusedWithoutWords: "You can't use this page any more. Reload to see what you can do next.",
} as const;

/** The cover's line for an ended page. */
export function pageEndedLine(change: PersonChange): string {
	if (typeof change === "string") return PAGE_ENDED_LINES[change];
	return (change.refusal && said(change.refusal)) ?? PAGE_ENDED_LINES.refusedWithoutWords;
}

// For as long as the page is open: after a switch of the profile it still shows, and holds, the words of the one before.
let data: string | null = null;
/** The mark of the data this page shows, for what the browser keeps of it; null before it is known, and on a shared server. */
export const pageData = (): string | null => data;

function setKnown(next: RemoteClientContext): void {
	known = next;
	data ??= next.data ?? null;
	setComputerClock(next.clock);
	// Whoever awaits the answer later gets the newest one, not the first.
	cached = Promise.resolve(next);
	for (const listener of listeners) listener();
}

// How long a read may take before it counts as unanswered: a stalled one must not hold every later retry behind it.
const READ_DEADLINE_MS = 10_000;

// null when no usable answer came; a 401 has already sent the page to sign-in, and a refusal that ends the page has
// already ended it (apiFetch).
async function readAnswer(): Promise<RemoteClientContext | null> {
	try {
		const res = await apiFetch("/api/remote/client-context", { signal: AbortSignal.timeout(READ_DEADLINE_MS) });
		return res.ok ? readContext(await res.json()) : null;
	} catch {
		return null;
	}
}

/** Whether this page has ended: it can no longer be taken for the person it was opened for, or the server ended it. */
export function personHasChanged(): boolean {
	return personChange !== null;
}

/** For the app's root: re-renders when the page can no longer be taken for its person's, and says which case. */
export function usePersonChanged(): PersonChange | null {
	return useSyncExternalStore(
		(listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
		() => personChange,
	);
}

/** For apiFetch: the server refused a request and said this page ends, with these words for the person, or none. */
export function endPageRefused(refusal: string | null): void {
	// Requests already in flight may all come back refused: the page ends once, with the first refusal's words.
	if (!personChange) endPage({ refusal });
}

function endPage(kind: PersonChange): "person changed" {
	personChange = kind;
	forgetKeptState();
	for (const listener of listeners) listener();
	reloadForNewPerson();
	return "person changed"; // not shown
}

/** The page's way out of a changed person; the root offers it if a prompt on unsaved work held the first try. */
export function reloadForNewPerson(): void {
	location.reload();
}

export type RefreshResult = "answered" | "no answer" | "person changed";

export function fetchRemoteClientContext(): Promise<RemoteClientContext> {
	if (!cached) {
		cached = readAnswer().then((context) => {
			answered = context !== null;
			setKnown(context ?? LOCAL_CONTEXT);
			return known as RemoteClientContext;
		});
	}
	return cached;
}

/**
 * Reads the answer again, for a page that stays open: on a shared server the
 * person can change under it (another sign-in in the same browser, a session
 * restored from the back-forward cache). A different person ends this page:
 * every request after it is refused (apiFetch), the root blanks the screen
 * and closes the sockets, and the page reloads; a prompt on unsaved work that
 * holds the reload leaves a blank page with a Reload button, never the old
 * person's data. A failed read changes nothing, so a page that saw a shared
 * server never falls back to the desktop view. A paired phone reads it again
 * too: what it may do is changed at the computer while its page stays open.
 * On this computer, once answered, it is a no-op.
 */
export function refreshRemoteClientContext(): Promise<RefreshResult> {
	if (personChange) return Promise.resolve("person changed"); // not shown
	if (answered && known && !known.sharedServer && !known.remote) return Promise.resolve("answered");
	if (!inFlight) {
		const read = readOnce().finally(() => { if (inFlight === read) inFlight = null; });
		inFlight = read;
		// Someone who asked while this read was out is owed one sent after they asked, and so is whoever started this
		// one: its answer, if another read is waiting behind it, is that read's.
		return read.then((result) => queued ?? result);
	}
	// A read already out may have been sent before this event, with the old person's cookie: wait for it, then ask again.
	queued ??= inFlight.then(() => {
		queued = null;
		return refreshRemoteClientContext();
	});
	return queued;
}

async function readOnce(): Promise<RefreshResult> {
	// The first read is this one's answer.
	if (!cached) { await fetchRemoteClientContext(); return answered ? "answered" : "no answer"; } // not shown
	await cached;
	const next = await readAnswer();
	// The page may have ended while this answer's body was still arriving: it is not taken, and the ending stays.
	if (personChange) return "person changed"; // not shown
	if (!next) return "no answer"; // not shown
	answered = true;
	const first = known?.person ?? null;
	if (first && next.person && first.id !== next.person.id) return endPage("other");
	// The page never learned who it was opened for (the first read failed): the first identity to arrive is not adopted.
	if (!first && next.sharedServer && next.person) return endPage("unknown");
	setKnown(next);
	return "answered";
}

if (typeof window !== "undefined") {
	window.addEventListener("focus", () => void refreshRemoteClientContext());
	// A phone that comes back to the page gives it no focus event.
	document.addEventListener("visibilitychange", () => { if (!document.hidden && known?.remote) void refreshRemoteClientContext(); });
	// A page restored from the back-forward cache keeps its old answer, and its person may have signed out since.
	window.addEventListener("pageshow", (event) => { if (event.persisted) void refreshRemoteClientContext(); });
}

/** The person this page was opened for, which it names on every request and its socket; null when it knows none. */
export function pagePersonId(): string | null {
	return known?.person?.id ?? null;
}

/** The socket's protocol list: the edge reads the page's person from it, this computer's server the page's key, and the server answers the first entry. */
export function pagePersonProtocols(): string[] | undefined {
	const person = pagePersonId();
	const key = pageKeyProtocols();
	return person === null ? key : [...(key ?? ["exxperts"]), `exxperts-person.${person}`];
}

/**
 * Whether this page may be on a shared server: it knows it is, or its first read never answered, so it took itself
 * for this computer without knowing. Before that first read ends, no. A page that may be asks client-context before
 * it rebuilds a dropped connection, so a refused person ends the page instead of retrying for good.
 */
export function mayBeOnSharedServer(): boolean {
	return known !== null && (known.sharedServer || !answered);
}

/** Whether the page knows it is on this computer: the server answered, and it is not a shared server. */
export function knownOnThisComputer(): boolean {
	return known !== null && !mayBeOnSharedServer();
}

/** The probe's answer once it has come; null before, for code outside a component. */
export function knownRemoteClientContext(): RemoteClientContext | null {
	return known;
}

/** Whether this is a phone that may only look, which the server gives no files: their names stand in the chat, nothing opens them. */
export function onlyLooksHere(context: RemoteClientContext | null = known): boolean {
	return context !== null && context.remote && context.capability !== "full";
}

/**
 * Whether a control that only works on this computer is shown: not on a
 * remote device, and not on a shared server. Every such control asks here,
 * so the two cases always read the same way.
 */
export function showsComputerOnlyControls(context: RemoteClientContext): boolean {
	return !context.remote && !context.sharedServer;
}

/** Asked before a paired phone is removed: it keeps its access until Remove is pressed, and what it already holds after it. */
export const REMOVE_PHONE_LINE = "It loses its access at once. Drafts, downloads and notifications already on it stay there, and work it began may still finish. To use it again, scan a new code.";

/** The one line a read-only setting shows on a shared server. */
export const SHARED_SERVER_ADMIN_LINE = "On a shared server, your admin sets this up.";

/**
 * A shared server's one confirmation before a key, a provider or a gateway is
 * removed: the same words whether or not any room uses it, so it tells nobody
 * about anyone's rooms.
 */
export function sharedServerRemoveLine(name: string): string {
	return `Remove ${name}? Its models leave everyone's list, and a room using one stops answering until someone there picks another model. Conversations are kept.`;
}

/** The same for a key with no approved models, which no room can use. */
export function sharedServerRemoveKeyOnlyLine(name: string): string {
	return `Remove ${name}? No models from this key are approved, so no room is affected.`;
}

/** A shared server's standing line in both gateway forms: one gateway serves everyone's rooms. */
export const SHARED_SERVER_GATEWAY_LINE = "Changes here reach every room that uses this gateway, from its next answer.";

/** Asked once before an existing gateway's new address is saved on a shared server. */
export const SHARED_SERVER_NEW_ADDRESS_LINE = "Use the new address? Every room on this gateway sends its next answer there.";

/** Said at a gateway's key field, in both editions, when another save changed its address after the form opened: the typed key is not kept. */
export function gatewayAddressChangedLine(address: string): string {
	return `This gateway's address is now ${address}. Check it, then enter the key again.`;
}

/** The admin's choice, in a gateway's form and a key's Choose models, of where its models run. */
export const MODELS_RUN_IN_FIELD = {
	heading: "Where its models run",
	help: "Shown to everyone beside these models, as your statement.",
	setByInstall: "Your organisation's install sets this.",
	choices: [["eu", "In the EU"], ["outside-eu", "Outside the EU"], ["unknown", "Unknown"]] as const satisfies readonly (readonly [ModelsRunIn, string])[],
} as const;

/** Everyone's label beside each model: short on the screen, the sentence for its tooltip and a screen reader. */
export const MODELS_RUN_IN_LABEL: Record<ModelsRunIn, { short: string; line: string }> = {
	eu: { short: "EU", line: "Your admin says this model runs in the EU." },
	"outside-eu": { short: "Outside EU", line: "Your admin says this model runs outside the EU." },
	unknown: { short: "Location unknown", line: "Your admin hasn't said where this model runs." },
};

/** Above a member's model list with those labels, for the eye too: whose statement they are. */
export const MODELS_RUN_IN_LIST_LINE = "Your admin states where each model runs.";

/** AI setup on a shared server with no provider yet, by who reads it. */
export const SHARED_SERVER_NO_PROVIDERS = {
	admin: "No models yet. Add an API key or a gateway with Connect AI.",
	member: "No models yet. Ask your admin to add one.",
} as const;

/** Beside that line for a person who is not an admin yet: roles come with the sign-in. */
export const NEW_ADMIN_HINT = "Just made an admin? Sign out and in again to get the admin's controls.";

/** On a shared server, someone who is not its admin: the settings only an admin may change are read-only for them. */
export function sharedServerNonAdmin(context: RemoteClientContext): boolean {
	return context.sharedServer && context.person?.admin !== true;
}

/**
 * Who reads the words about the AI setup on a shared server: a member, who
 * cannot change it, or the admin, who can; null anywhere else, remote access
 * included, where the words stay this computer's.
 */
export function sharedServerRole(context: RemoteClientContext | null): "member" | "admin" | null {
	return !context?.sharedServer ? null : sharedServerNonAdmin(context) ? "member" : "admin";
}

/**
 * Whether the AI setup (keys, gateways, custom profiles) is read-only: on a
 * remote device always, on a shared server unless the person is its admin.
 */
export function aiSetupLocked(context: RemoteClientContext): boolean {
	return context.remote || sharedServerNonAdmin(context);
}

export function useRemoteClientContext(): RemoteClientContext {
	const [context, setContext] = useState<RemoteClientContext>(() => known ?? LOCAL_CONTEXT);
	useEffect(() => {
		let alive = true;
		void fetchRemoteClientContext().then((resolved) => {
			if (alive) setContext(resolved);
		});
		const onChange = () => { if (alive && known) setContext(known); };
		listeners.add(onChange);
		return () => {
			alive = false;
			listeners.delete(onChange);
		};
	}, []);
	return context;
}
