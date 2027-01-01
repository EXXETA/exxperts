// Which AI takes a room's notes. Learning reads and writes little that needs a large model, and a small one costs a
// fraction. Claude's was measured beside the larger ones on made-up chats and on ten weeks of chat, and kept as much,
// so it takes the notes of Claude rooms until the person says otherwise. No other
// was measured: everywhere else the chat's own model takes them until the person picks one.
//
// The person picks from the models they have connected, for all rooms by the AI those chat with ("rooms on Claude") and for
// one room. A pick for the rooms on one AI never reaches the rooms on another, so a chat held on a local AI goes to no
// other by a choice made elsewhere; and a room's own pick holds only while its chat runs on the AI it was picked beside.
// Where the picked model can't run (signed out, no longer offered, refused to this account) a room does as all rooms do, and
// where that one can't either the chat's own model learns.
//
// Files: <room>/runtime/learn-model.json = { "schemaVersion": 2, "by": "chat" | { provider, model }, "beside": <the chat's
// provider> }, or as versions before wrote it { "schemaVersion": 1, "small": boolean }; no file: as in all rooms.
// ~/.exxperts/app/notes-by.json = { "schemaVersion": 1, "beside": { <provider>: "chat" | { provider, model } } }.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { persistentAgentModelLocksEqual, type PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { contentRoomOf, refuseContentWriteOf } from "./room-content-source.js";
import type { RoomModelCatalog } from "./room-models.js";
import { isSharedServer } from "./server-hooks.js";

/** Each provider's small model that is current and good enough to be offered for notes. */
const SMALL_MODELS: Readonly<Record<string, readonly string[]>> = {
	anthropic: ["claude-haiku-5-5"],
	"anthropic-api-key": ["claude-haiku-5-5"],
	openai: ["gpt-6-luna"],
	"openai-codex": ["gpt-6-luna"],
	"github-copilot": ["claude-haiku-5.5", "gpt-6-luna"],
};
/** The providers whose small model was measured, and takes the notes unless the person says otherwise. */
const BY_DEFAULT: ReadonlySet<string> = new Set(["anthropic", "anthropic-api-key"]);
/** Notes a small model is shown, in estimated tokens: at its price it sees nearly every room's notes whole, so no old value stays out of sight. */
export const SMALL_MODEL_NOTES_TOKENS = 20_000;

/** "chat": the chat's own model. */
export type NotesPick = "chat" | PersistentAgentModelLock;
type RoomPick = { by: NotesPick | "small"; beside?: string };

function readPick(raw: unknown): NotesPick | null {
	if (raw === "chat") return "chat";
	const { provider, model } = (raw ?? {}) as { provider?: unknown; model?: unknown };
	return typeof provider === "string" && provider && typeof model === "string" && model ? { provider, model } : null;
}

function choiceFile(agentId: string): string {
	return path.join(createPersistentAgentInstance(contentRoomOf(String(agentId ?? "").trim())).runtimeDir(), "learn-model.json");
}

/** No lock. The room's own pick, null where it made none. One that can't be read may have been a no, so it is one. */
function roomPick(agentId: string): RoomPick | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(choiceFile(agentId), "utf-8"));
		if (parsed?.schemaVersion === 1) return { by: parsed.small === true ? "small" : "chat" };
		return { by: readPick(parsed?.schemaVersion === 2 ? parsed.by : null) ?? "chat", ...(typeof parsed?.beside === "string" ? { beside: parsed.beside } : {}) };
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : { by: "chat" };
	}
}

const ALL_ROOMS_FILE = "notes-by.json";
/** No lock. What was picked for all rooms on this provider; null where nothing was. A file that can't be read may have held a no. */
export function pickForAllRooms(provider: string): NotesPick | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(productAppStatePath(ALL_ROOMS_FILE), "utf-8"));
		const held = parsed?.schemaVersion === 1 && parsed.beside && typeof parsed.beside === "object" ? parsed.beside : null;
		if (!held) return "chat";
		return Object.hasOwn(held, provider) ? readPick(held[provider]) ?? "chat" : null;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "chat";
	}
}

/** A temporary file renamed over the old one. Null takes the pick back. */
export function setPickForAllRooms(provider: string, pick: NotesPick | null): void {
	const file = productAppStatePath(ALL_ROOMS_FILE);
	let beside: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
		if (parsed?.schemaVersion === 1 && parsed.beside && typeof parsed.beside === "object") beside = { ...parsed.beside };
	} catch {}
	delete beside[provider];
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, beside: { ...beside, ...(pick === null ? {} : { [provider]: pick }) } }, null, 2)}\n`);
}

/** The person removed this AI from the app: what was picked for all rooms on it, or to go to it, doesn't wait for another of the same name. */
export function forgetNotesByOf(provider: string): void {
	const file = productAppStatePath(ALL_ROOMS_FILE);
	let beside: Record<string, unknown>;
	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
		if (parsed?.schemaVersion !== 1 || !parsed.beside || typeof parsed.beside !== "object") return;
		beside = parsed.beside;
	} catch {
		return;
	}
	const kept = Object.entries(beside).filter(([chats, raw]) => chats !== provider && (readPick(raw) as Partial<PersistentAgentModelLock> | null)?.provider !== provider);
	if (kept.length < Object.keys(beside).length) writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, beside: Object.fromEntries(kept) }, null, 2)}\n`);
}

/** Whether this provider's small model was measured on the notes; never on a shared server, whose rooms learn another way. */
export const measuredForNotes = (provider: string): boolean => !isSharedServer() && BY_DEFAULT.has(provider);

/** No lock; a temporary file renamed over the old one. `beside`: the provider the room's chat runs on. Null: as in all rooms. */
export function setPickForRoom(agentId: string, pick: NotesPick | null, beside: string): void {
	refuseContentWriteOf(String(agentId ?? "").trim());
	const file = choiceFile(agentId);
	if (pick === null) return fs.rmSync(file, { force: true });
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 2, by: pick, beside }, null, 2)}\n`);
}

/** No lock. The pick that holds for this room beside its chat's model; null where it follows all rooms. */
export function pickOfRoom(agentId: string, chat: PersistentAgentModelLock, catalog: Offered): NotesPick | null {
	const own = roomPick(agentId);
	if (!own || (own.beside !== undefined && own.beside !== chat.provider)) return null;
	return own.by === "small" ? smallModelBeside(chat, catalog) ?? "chat" : own.by;
}

/** Models that refused this account a call, and until when they aren't asked again: they stand in the list all the same. */
const refusedUntil = new Map<string, number>();
const ASK_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000;
const keyOf = (lock: PersistentAgentModelLock) => `${lock.provider}/${lock.model}`;
/** On another account than the chat's, whose money may be used up or whose key may be gone while the chat goes on. */
const OTHER_ACCOUNT_AGAIN_AFTER_MS = 60 * 60 * 1000;
/** Picked by the person: it is asked again right away, whatever it refused before. */
export function askNotesModelAgain(lock: PersistentAgentModelLock): void {
	refusedUntil.delete(keyOf(lock));
}
export function notesModelRefused(lock: PersistentAgentModelLock, beside: string, now = Date.now()): void {
	refusedUntil.set(keyOf(lock), now + (lock.provider === beside ? ASK_AGAIN_AFTER_MS : OTHER_ACCOUNT_AGAIN_AFTER_MS));
}

/** A window smaller than this, in the model's own tokens, can't hold a learn's instructions, the closest notes and an answer. */
export const LEARN_MIN_WINDOW = 16_000;
type Offered = Pick<RoomModelCatalog, "availability" | "registry">;
export const windowOf = (lock: PersistentAgentModelLock, catalog: Offered): number => Number((catalog.registry.find(lock.provider, lock.model) as { contextWindow?: unknown } | undefined)?.contextWindow);
const canRun = (lock: PersistentAgentModelLock, catalog: Offered): boolean => (refusedUntil.get(keyOf(lock)) ?? 0) <= Date.now() && catalog.availability(lock, "conversation").ok && windowOf(lock, catalog) >= LEARN_MIN_WINDOW;

/** The smaller AI of the chat's own provider that could take its notes now; null where there is none, or the chat runs on it already. */
export function smallModelBeside(chat: PersistentAgentModelLock, catalog: Offered): PersistentAgentModelLock | null {
	for (const model of SMALL_MODELS[chat.provider] ?? []) {
		const lock = { provider: chat.provider, model };
		if (persistentAgentModelLocksEqual(lock, chat)) return null;
		if (canRun(lock, catalog)) return lock;
	}
	return null;
}

export interface NotesBy {
	/** The model beside the chat's own that takes the notes; null where the chat's own does. */
	lock: PersistentAgentModelLock | null;
	/** Whose pick it is; "app" where nobody picked. */
	from: "room" | "all-rooms" | "app";
	/** Picked, and it can't run now: the chat's own model takes the notes meanwhile, for one room the one that all rooms have. */
	gone?: PersistentAgentModelLock;
}

/** No lock. Who takes the notes of a chat on this model, by what holds for all rooms. */
export function notesByForAllRooms(chat: PersistentAgentModelLock, catalog: Offered): NotesBy {
	const pick = isSharedServer() ? "chat" : pickForAllRooms(chat.provider);
	if (pick === null) return { lock: measuredForNotes(chat.provider) ? smallModelBeside(chat, catalog) : null, from: "app" };
	return { ...picked(pick, chat, catalog), from: "all-rooms" };
}

/** No lock. Who takes this room's notes: its own pick, else what holds for all rooms. */
export function notesByOf(agentId: string, chat: PersistentAgentModelLock, catalog: Offered): NotesBy {
	const own = isSharedServer() ? null : pickOfRoom(agentId, chat, catalog);
	if (own === null) return notesByForAllRooms(chat, catalog);
	const here = picked(own, chat, catalog);
	// A room brought from another computer may name an AI that isn't connected on this one.
	return here.gone ? { ...notesByForAllRooms(chat, catalog), gone: here.gone } : { ...here, from: "room" };
}

function picked(pick: NotesPick, chat: PersistentAgentModelLock, catalog: Offered): Pick<NotesBy, "lock" | "gone"> {
	if (pick === "chat" || persistentAgentModelLocksEqual(pick, chat)) return { lock: null };
	return canRun(pick, catalog) ? { lock: pick } : { lock: null, gone: pick };
}

/** A model's own name, whatever a gateway puts around it: "eu.anthropic/claude-haiku-5.5-v1" holds "claude-haiku-5-5". */
const plainName = (model: string) => model.toLowerCase().replace(/[._ ]/g, "-");
const KNOWN_SMALL = [...new Set(Object.values(SMALL_MODELS).flat().map(plainName))].map((name) => new RegExp(`(?:^|[/:-])${name}(?:$|[/:@]|-(?:v?\\d|latest|fast|batch))`));
/** One of the small models above, also behind a gateway: it is shown more of the notes and never waits to save a call. */
export const isSmallModel = (lock: PersistentAgentModelLock): boolean => KNOWN_SMALL.some((name) => name.test(plainName(lock.model)));

/** The models that took notes in our own tests and kept 99 in 100 or more, also behind a gateway. */
export const testedForNotes = (lock: PersistentAgentModelLock): boolean => /(?:^|[/:-])claude-(?:haiku|sonnet|opus)-5-5(?:$|[/:@]|-(?:v?\d|latest))/.test(plainName(lock.model));

/**
 * An AI whose name gives its size as four billion or less, such as "ministral-3b" or "llama3.2:3b". One of three billion
 * that took the notes in our tests wrote down things nobody said, among them an order as sent that the person had refused.
 */
export const tooWeakForNotes = (lock: PersistentAgentModelLock): boolean => /(?:^|[/:_-])e?[0-4](?:\.\d+)?b(?![a-z\d])/i.test(lock.model);

/** What makers call their small models, the best known first; behind the name at most a version or a date, so no batch, free, faster or pro one. */
const VERSION = "(?:-(?:latest|v?\\d\\w*))*(?::\\d+)?$";
const SMALL_NAMES: readonly RegExp[] = ["claude-haiku-(?:[5-9]|\\d\\d)(?!\\d)", "gpt-\\d+(?:-\\d+)*-luna", "gpt-\\d+(?:-\\d+)*-mini", "gemini-(?:\\d+-)*flash", "mistral-small", "(?:claude-)?(?:\\d+-)*haiku", "[a-z][\\w-]*-(?:flash|mini|small)"].map((name) => new RegExp(`(?:^|[/:-])${name}${VERSION}`));
const NO_CHAT = /embed|image|audio|voxtral|tts|speech|whisper|transcri|realtime|live|rerank|moderation|guard|vision|ocr|code|devstral|search/;

/**
 * The small model to suggest beside this chat, among those the provider offers: its known one, else one whose name says so.
 * Only ever a suggestion: a name tells neither how well a model takes notes nor what a gateway charges for it.
 */
export function smallModelSuggested(provider: string, offered: readonly PersistentAgentModelLock[], catalog: Offered): PersistentAgentModelLock | null {
	const known = (SMALL_MODELS[provider] ?? []).map((model) => ({ provider, model })).find((lock) => canRun(lock, catalog));
	if (known || SMALL_MODELS[provider]) return known ?? null;
	const names = offered.filter((lock) => !NO_CHAT.test(plainName(lock.model)) && !tooWeakForNotes(lock));
	for (const form of SMALL_NAMES) {
		// The highest number is the newest.
		const found = names.filter((lock) => form.test(plainName(lock.model)) && canRun(lock, catalog)).sort((a, b) => b.model.localeCompare(a.model, "en", { numeric: true }))[0];
		if (found) return found;
	}
	return null;
}
