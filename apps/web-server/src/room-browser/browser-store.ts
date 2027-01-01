import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

import { persistentAgentRootPath } from "../persistent-room-workspace-policy.js";
import type { AskedRun } from "../asked-by-app.js";
import { writeRoomJson } from "../room-box/also-allowed.js";
import { onlyLooking, savedJsonOrThrow, savedTextOrThrow } from "../saved-text.js";
import type { SeriousKind } from "./send-judge.js";
import { NO_DETAILS } from "./send-words.js";

/**
 * What a room keeps of its browser, all of it in <room>/browser beside the
 * sign-ins: the receipts, the how-tos the person showed, the pages it watches,
 * and the person's settings. A file that can't be read reads as empty, which
 * allows nothing.
 */

export const roomBrowserFolder = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "browser");

/** `toChange`: it is saved whole afterwards, so this throws where it can't be read just now, or nothing else would be left in it. */
function readJson<T>(file: string, empty: T, toChange = false): T {
	const read = () => (savedJsonOrThrow(file) ?? empty) as T;
	return toChange ? read() : onlyLooking(read, empty);
}

const fileOf = (roomId: string, name: string): string => path.join(roomBrowserFolder(roomId), name);
const bareHost = (host: string): string => host.toLowerCase().replace(/^www\./, "");

// ── Settings ─────────────────────────────────────────────────────────────

interface BrowserSettings {
	off?: boolean;
	/** Sites that may be sent small things without a question: Allow for this room. */
	sites?: string[];
}
const settings = (roomId: string, toChange = false): BrowserSettings => readJson(fileOf(roomId, "settings.json"), {}, toChange);

/** Off as long as it can't be read, or the file holds no settings: the person may have switched it off. */
export const roomBrowserOn = (roomId: string): boolean => onlyLooking(() => {
	const text = savedTextOrThrow(fileOf(roomId, "settings.json")), kept = text === null ? {} : JSON.parse(text) as BrowserSettings | null;
	return typeof kept === "object" && kept !== null && kept.off !== true;
}, false);
export function setRoomBrowserOn(roomId: string, on: boolean): void {
	writeRoomJson(fileOf(roomId, "settings.json"), { ...settings(roomId, true), off: !on });
}

/** What the browser tool's description says of this room: a session bound with another one binds again. */
export const roomBrowserPrint = (roomId: string): string => JSON.stringify([roomBrowserOn(roomId), readHowTos(roomId).map((howTo) => howTo.name)]);

export function sendingSites(roomId: string, toChange = false): string[] {
	const { sites } = settings(roomId, toChange);
	return Array.isArray(sites) ? sites.filter((site): site is string => typeof site === "string") : [];
}
export const mayAlwaysSend = (roomId: string, host: string): boolean => sendingSites(roomId).includes(bareHost(host));
export function addSendingSite(roomId: string, host: string): void {
	writeRoomJson(fileOf(roomId, "settings.json"), { ...settings(roomId, true), sites: [...new Set([...sendingSites(roomId, true), bareHost(host)])].sort() });
}
export function removeSendingSite(roomId: string, host: string): void {
	writeRoomJson(fileOf(roomId, "settings.json"), { ...settings(roomId, true), sites: sendingSites(roomId, true).filter((site) => site !== bareHost(host)) });
}

// ── Where the person signed in ───────────────────────────────────────────

/**
 * The sites this room's browser holds a sign-in for, as siteOf names them: what their pages say is the person's own in every
 * chat (carried-words.ts). Cookies can't tell, since every site sets some. So it is one where the person typed a password or
 * code, gave the browser back after the room had asked them to, or that offers a way to sign out.
 */
const signedInFile = (roomId: string): string => fileOf(roomId, "signed-in.json");
export function signedInSites(roomId: string, toChange = false): string[] {
	const { sites } = readJson<{ sites?: unknown }>(signedInFile(roomId), {}, toChange);
	return Array.isArray(sites) ? sites.filter((site): site is string => typeof site === "string") : [];
}
export function addSignedInSite(roomId: string, site: string): void {
	const sites = signedInSites(roomId, true);
	// The room may have been deleted while its browser worked: its folder is never made again.
	if (site === "" || sites.includes(site) || !fs.existsSync(persistentAgentRootPath(roomId))) return;
	writeRoomJson(signedInFile(roomId), { sites: [...sites, site].sort() });
}
export const forgetSignedInSites = (roomId: string): void => fs.rmSync(signedInFile(roomId), { force: true });

// ── What the person refused ──────────────────────────────────────────────

/** By site and by the call's print: what was asked for, in the name of the control the room pressed. */
export type Refused = Map<string, Map<string, { kind: SeriousKind; name: string; at: number }>>;
/** An app that couldn't send something keeps it for its next visit; after this long none does. */
const REFUSED_KEPT_MS = 90 * 24 * 60 * 60_000;
const REFUSED_KEPT = 200;

export function readRefused(roomId: string): Refused {
	const kept = readJson<unknown>(fileOf(roomId, "refused.json"), []);
	const all: Refused = new Map();
	for (const each of Array.isArray(kept) ? kept : []) {
		if (typeof each?.site !== "string" || typeof each.print !== "string" || !(Date.now() - each.at < REFUSED_KEPT_MS)) continue;
		all.set(each.site, (all.get(each.site) ?? new Map()).set(each.print, { kind: each.kind, name: String(each.name ?? ""), at: each.at }));
	}
	return all;
}
export function keepRefused(roomId: string, refused: Refused): void {
	// The room may have been deleted while its browser worked: its folder is never made again.
	if (!fs.existsSync(persistentAgentRootPath(roomId))) return;
	const all = [...refused].flatMap(([site, calls]) => [...calls].map(([print, no]) => ({ site, print, ...no })));
	writeRoomJson(fileOf(roomId, "refused.json"), all.sort((a, b) => b.at - a.at).slice(0, REFUSED_KEPT));
}

// ── Receipts ─────────────────────────────────────────────────────────────

/** Why something went out, or didn't: the person's answer, a standing yes, the room on Auto, or nobody there. */
export type SendDecision = "allowed" | "allowed-for-answer" | "allowed-for-room" | "auto" | "declined" | "nobody" | "yours";

export interface BrowserReceipt {
	id: string;
	at: number;
	conversationId: string;
	/** What the room did, in words: `Press “Save”`. */
	did: string;
	url: string;
	title: string;
	/** What the page sent, or would have: one entry for each question or standing yes in this step. */
	sent?: Array<{ to: string; lines: string; decision: SendDecision; kind: SeriousKind | null }>;
	/** What was allowed before a press that then sent nothing, as where the page found something missing in its form. */
	allowed?: BrowserReceipt["sent"];
	failed?: string;
	picture?: boolean;
}

const RECEIPTS_KEPT = 400;
const RECEIPT_ID = /^[0-9a-f-]{36}$/;
const receiptsFolder = (roomId: string): string => fileOf(roomId, "receipts");
const receiptsFile = (roomId: string): string => path.join(receiptsFolder(roomId), "receipts.jsonl");
const pictureFile = (roomId: string, id: string): string => path.join(receiptsFolder(roomId), `${id}.jpg`);

export function readReceipts(roomId: string): BrowserReceipt[] {
	let text = "";
	try {
		text = fs.readFileSync(receiptsFile(roomId), "utf8");
	} catch {
		return [];
	}
	return text.split("\n").flatMap((line) => {
		try {
			const receipt = JSON.parse(line) as BrowserReceipt;
			return typeof receipt?.id === "string" && RECEIPT_ID.test(receipt.id) ? [receipt] : [];
		} catch {
			return [];
		}
	});
}

/** The pictures go before the list that names them. One that can't be deleted now stays named, so the next time finds it: given back is why. */
function rewriteReceipts(roomId: string, all: readonly BrowserReceipt[], kept: readonly BrowserReceipt[]): unknown {
	const stay = new Map(kept.map((receipt) => [receipt.id, receipt])), left: BrowserReceipt[] = [];
	let why: unknown;
	for (const receipt of all) {
		const its = stay.get(receipt.id);
		if (its) left.push(its);
		else try {
			fs.rmSync(pictureFile(roomId, receipt.id), { force: true });
		} catch (error) {
			left.push(receipt);
			why ??= error;
		}
	}
	const temporary = `${receiptsFile(roomId)}.tmp`;
	fs.writeFileSync(temporary, left.map((receipt) => `${JSON.stringify(receipt)}\n`).join(""), { mode: 0o600 });
	fs.renameSync(temporary, receiptsFile(roomId));
	return why;
}

export function addReceipt(roomId: string, receipt: Omit<BrowserReceipt, "id" | "at" | "picture">): string {
	const id = randomUUID();
	// The room may have been deleted while its browser worked: its folder is never made again.
	if (!fs.existsSync(persistentAgentRootPath(roomId))) return id;
	fs.mkdirSync(receiptsFolder(roomId), { recursive: true, mode: 0o700 });
	fs.appendFileSync(receiptsFile(roomId), `${JSON.stringify({ ...receipt, id, at: Date.now() })}\n`, { mode: 0o600 });
	const all = readReceipts(roomId);
	// Trimmed a stretch at a time, so a long task doesn't rewrite the file at each step.
	if (all.length > RECEIPTS_KEPT + 50) rewriteReceipts(roomId, all, all.slice(-RECEIPTS_KEPT));
	return id;
}

const SAME_AGAIN_MS = 24 * 60 * 60_000;
/**
 * When the person last allowed a payment or booking by this very press, as a moment the page words on its own clock: a room may
 * have taken a question for an order and be doing it again. `same`: every word it sent was the same too. Two things bought in
 * one shop on one day end in the same "Pay now", and are not once more. Null where they allowed none within a day.
 */
export function allowedAlready(receipts: readonly BrowserReceipt[], now: { host: string; did: string; kind: SeriousKind | null; lines: string }, at: number): { when: string; same: boolean } | null {
	if (now.kind !== "money") return null;
	const allowed = [...receipts].reverse().flatMap((receipt) => (at - receipt.at < SAME_AGAIN_MS ? [...(receipt.did === now.did ? receipt.sent ?? [] : []), ...(receipt.allowed ?? []).filter(({ lines }) => lines === now.lines)].filter((each) => each.to === now.host && each.kind === "money" && each.decision === "allowed").map(({ lines }) => ({ at: receipt.at, lines })) : []));
	const same = now.lines.trim() === "" || now.lines === NO_DETAILS ? undefined : allowed.find(({ lines }) => lines === now.lines), one = same ?? allowed[0];
	return one ? { when: new Date(one.at).toISOString(), same: same !== undefined } : null;
}

/** What a page sent after its step had ended, or the answer that came then, goes into the same receipt. */
export function amendReceipt(roomId: string, id: string, { sent, allowed }: Pick<BrowserReceipt, "sent" | "allowed">): void {
	const all = readReceipts(roomId);
	if (all.some((receipt) => receipt.id === id)) rewriteReceipts(roomId, all, all.map((receipt) => (receipt.id === id ? { ...receipt, sent: sent?.length ? sent : undefined, allowed: allowed?.length ? allowed : undefined } : receipt)));
}

/** The step's picture, which is ready a moment after its receipt. One deleted meanwhile gets none. */
export function addReceiptPicture(roomId: string, id: string, picture: Buffer): void {
	const all = readReceipts(roomId);
	if (!all.some((receipt) => receipt.id === id)) return;
	fs.writeFileSync(pictureFile(roomId, id), picture, { mode: 0o600 });
	rewriteReceipts(roomId, all, all.map((receipt) => (receipt.id === id ? { ...receipt, picture: true } : receipt)));
}

export function receiptPicture(roomId: string, id: string): Buffer | null {
	if (!RECEIPT_ID.test(id)) return null;
	try {
		return fs.readFileSync(pictureFile(roomId, id));
	} catch {
		return null;
	}
}

/** A deleted conversation takes its receipts with it; with no conversation named, all of them go. Throws when a picture is still there. */
export function forgetReceipts(roomId: string, conversationId?: string): void {
	const all = readReceipts(roomId);
	if (all.length === 0) return;
	const why = rewriteReceipts(roomId, all, conversationId === undefined ? [] : all.filter((receipt) => receipt.conversationId !== conversationId));
	if (why) throw why;
}

// ── How-tos ──────────────────────────────────────────────────────────────

/** A task the person showed the room once, as steps in words. Only the person makes or changes one, never the model. */
export interface HowTo {
	id: string;
	name: string;
	steps: string[];
	at: number;
}
const NAME_CHARS = 80;
export const STEPS_KEPT = 80;
const STEP_CHARS = 400;

export function readHowTos(roomId: string, toChange = false): HowTo[] {
	const stored = readJson<HowTo[]>(fileOf(roomId, "how-tos.json"), [], toChange);
	return Array.isArray(stored) ? stored.filter((each) => typeof each?.id === "string" && typeof each.name === "string" && Array.isArray(each.steps)) : [];
}
/** What is wrong with it, in words for the person, where it can't be kept as it is: never fewer steps than they saw. */
export function saveHowTo(roomId: string, given: { id?: string; name: string; steps: readonly string[] }): HowTo | string {
	const name = given.name.replace(/\s+/g, " ").trim().slice(0, NAME_CHARS);
	const steps = given.steps.map((step) => step.replace(/\s+/g, " ").trim().slice(0, STEP_CHARS)).filter(Boolean);
	if (!name || steps.length === 0) return "Give it a name and at least one step.";
	if (steps.length > STEPS_KEPT) return `A task can hold ${STEPS_KEPT} steps. Take some out, or teach the rest as a second task.`;
	const all = readHowTos(roomId, true);
	const howTo: HowTo = { id: all.find((each) => each.id === given.id)?.id ?? randomUUID(), name, steps, at: Date.now() };
	writeRoomJson(fileOf(roomId, "how-tos.json"), [...all.filter((each) => each.id !== howTo.id), howTo]);
	return howTo;
}
export function removeHowTo(roomId: string, id: string): void {
	writeRoomJson(fileOf(roomId, "how-tos.json"), readHowTos(roomId, true).filter((each) => each.id !== id));
}

// ── Watches ──────────────────────────────────────────────────────────────

/** A page looked at again and again with no model, until what it says changes. */
export interface PageWatch {
	id: string;
	url: string;
	/** What the room does about a change, in the person's or the room's words. */
	task: string;
	/** Only lines with these words count, and what stands around them; empty: the whole page. */
	near: string;
	everyMinutes: number;
	conversationId: string;
	madeAt: number;
	/** What the page said at the last look; null before the first. */
	seen: string | null;
	/** What it said before the last change. */
	before?: string;
	/** What it said when the room last heard of it, where that isn't `seen`. A change is always told against this. */
	heard?: string;
	/** The task a change was given to, until its report landed. `said`: the page then; `read`: the page as the room read it. */
	asked?: AskedRun & { said: string; read?: string };
	/** The page is longer than what is compared at each look. */
	long?: true;
	/** The words it looks for weren't there at the last look, which one look alone doesn't take for a change. */
	gone?: true;
	checkedAt: number | null;
	changedAt: number | null;
	/** Why the last look failed, and how many failed in a row. */
	failed?: string;
	failures?: number;
	/** The times the room was told, so a page that changes at each look can't keep it busy all day. */
	told: number[];
	paused?: boolean;
}
export const WATCHES_PER_ROOM = 20;
export const WATCH_MIN_MINUTES = 5;
export const WATCH_MAX_MINUTES = 7 * 24 * 60;

export function readWatches(roomId: string, toChange = false): PageWatch[] {
	const stored = readJson<PageWatch[]>(fileOf(roomId, "watches.json"), [], toChange);
	return Array.isArray(stored) ? stored.filter((each) => typeof each?.id === "string" && typeof each.url === "string") : [];
}
export function addWatch(roomId: string, given: Pick<PageWatch, "url" | "task" | "near" | "everyMinutes" | "conversationId">): PageWatch | null {
	const all = readWatches(roomId, true);
	if (all.length >= WATCHES_PER_ROOM) return null;
	const watch: PageWatch = {
		...given, everyMinutes: Math.min(WATCH_MAX_MINUTES, Math.max(WATCH_MIN_MINUTES, Math.round(given.everyMinutes) || 60)),
		id: randomUUID(), madeAt: Date.now(), seen: null, checkedAt: null, changedAt: null, told: [],
	};
	writeRoomJson(fileOf(roomId, "watches.json"), [...all, watch]);
	return watch;
}
/** Reads the list again before it writes, so a look that took a minute never brings back a watch removed meanwhile. */
export function changeWatch(roomId: string, id: string, change: Partial<PageWatch>): PageWatch | null {
	const all = readWatches(roomId, true);
	const watch = all.find((each) => each.id === id);
	if (!watch) return null;
	const changed = { ...watch, ...change };
	writeRoomJson(fileOf(roomId, "watches.json"), all.map((each) => (each.id === id ? changed : each)));
	return changed;
}
export function removeWatch(roomId: string, id: string): void {
	const all = readWatches(roomId, true);
	if (all.some((each) => each.id === id)) writeRoomJson(fileOf(roomId, "watches.json"), all.filter((each) => each.id !== id));
}
