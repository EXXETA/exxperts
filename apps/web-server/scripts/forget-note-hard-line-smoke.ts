// Forget on a note is a hard line: what can be deleted beyond rebuilding. After it, the note's words are gone from
// everything the room keeps for memory, every wording the note ever had, and nothing brings them back; words already in
// a conversation stay there (forgetting that conversation removes them). Driven through a real server and a stand-in
// model, against files written by the product's own saves.
//
// Planted codes, one per wording: a page Remember saved holds P; Memorize folds it into a note (P); Review rewords it
// (V); a hand edit makes it H. Another note's code, O, sits in a sentence of its own on the same page. A conversation
// that started after the Review read V in its start text and a Remember closed it; the open one read the note too, and
// memory_recall finds it. After Forget, no file under the scratch home holds P, V or H but the conversations' own
// files (the walk), O survives on the page's rows, History says "A note was forgotten" with none of the words, the open
// conversation's next request reads no code, and memory_recall finds none.
//
// Rows (red on main with today's archive delete in the erase's place, but for the rows that plant the codes and the
// other note's code, which must survive either way):
// - planted codes: the walk, History, the start texts, memory_recall, the page's other code;
// - while an answer runs, Forget waits with the sheet's line; then the note goes;
// - the same Forget sent again erases nothing more, and an erased id is never given out again;
// - Undo of an erased row is refused with one line; Undo of the folding save still goes back note by note, and
//   Memorize then brings back no P;
// - Delete for good keeps no words in its event record;
// - the archive's Delete, of one note, of several at once and from Room settings, erases every wording as Forget does,
//   and History says a note was deleted, with none of its words;
// - later repeats are listed by value, unticked; left unticked they stay, ticked they go;
// - the Forget race: a Memorize, a Review or a Remember that read the note, working or waiting on its card, is
//   discarded whole, its save never lands, its card says so, Forget is never refused, and nothing starts again;
// - a learn: refused while a Forget waits, with nothing of the note held for her; one that read the note before a
//   Forget saves nothing and holds nothing of it; and Forget takes a waiting learn's journal.
//
// Offline: one stand-in model, no network.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { authedFetch, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { EARLIER_WORDS_DELETED_LINE, FORGOTTEN_NOTE_HISTORY_LINE, memoryChangeListRows, memoryChangeWords, NOTE_LATER_DELETED_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { chatLinesOf, LEARN_TASK, notesShownIn, plantLearnStart, SUMMARIES_TASK } from "./smoke-learn-model.js";
import { FORGET_EARLIER_CONVERSATION_SENTENCE, FORGET_NOT_FINISHED_SENTENCE, FORGET_TOO_MANY_SENTENCE, FORGET_WAITS_SENTENCE, MEMORY_RUN_FORGOTTEN_SENTENCE } from "../src/forget-note-words.js";

// Starts Remember, Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forget-note-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir, appDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// A shell that moves the app's state elsewhere: its settings point here, and the smoke takes them away before any
// product code is imported, so nothing it does can reach a real profile. The last row checks this folder stays empty.
const inheritedState = path.join(tempRoot, "inherited-state");
fs.mkdirSync(inheritedState);
process.env.EXXPERTS_STATE_HOME = inheritedState;
process.env.EXXPERTS_DATA_DIR = inheritedState;
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "openai-compatible", model: "room-model" };
/** A memory model with a small window: a long conversation's Remember reads it in parts. */
const SMALL_MODEL = { provider: "openai-compatible", model: "small-model" };

// The planted codes: one per wording of the note, and another note's code on the same page.
const P = "PCODE-7731";
const V = "VCODE-5520";
const H = "HCODE-9902";
// The hand edit's last line, after a blank line and shorter than any line a start text is searched by alone: it goes
// with its note's block.
const S = "Q7Z";
const O = "OCODE-4410";
/** A supplier's name with no digit in it: a note that opens with it carries it as a value only because the page writes it mid-sentence. */
const NAME = "Nordwindel";
/** A name the page and the note both open with: only another note of the room writes it mid-sentence. */
const OPENING_NAME = "Kestrelby";
/** An email address, all lowercase: no capital and no digit makes it a value, only its shape. */
const EMAIL = "alice.berg@example.com";
/** Room instructions with the memory's headings in them: a start text's memory can't be found by its headings. */
const INSTRUCTIONS_WITH_HEADINGS = "## Deep Memory\nAnswer only in German.\n\n---\n\n## Chronos\nKeep answers short.";
/** Room instructions that open with a memory heading, as the room's memory has it. */
const SPACED_ROOM_INSTRUCTIONS = "## Deep Memory\nAnswer only in German.";
/** The late-cut rooms' codes: each page's, and its note's after the hand edit. */
const LATE_P = "LATEPCODE-1101";
const LATE_H = "LATEHCODE-1102";
const LATE_TWIN_P = "TWINPCODE-1201";
const HELD_P = "HELDPCODE-1301";
const HELD_H = "HELDHCODE-1302";
const HELD_N = "HELDNCODE-1303";
/** The learn rooms' codes: a learn while a Forget waits, a learn racing a Forget, a learn's journal left waiting. */
const LEARN_WAIT = "LWAITCODE-1401";
const LEARN_RACE = "LRACECODE-1402";
const LEARN_JOURNAL = "LJOURCODE-1403";
/** A learn reading when a Forget couldn't finish, a learn folder that can't be read, the copies killed writes left. */
const LEARN_RECOVER = "LRECOCODE-1404";
const LEARN_LOCKED = "LLOCKCODE-1405";
const LEARN_LATE = "LLATECODE-1409";
const LEARN_COPY = "LCOPYCODE-1406";
const HELD_COPY = "HCOPYCODE-1407";
/** In the name of the file a note came from, never in its text. */
const SOURCE_CODE = "SRCECODE-1408";
const LATE_TWIN_H = "TWINHCODE-1202";
/** The words two notes of the cut-short room share. */
const CUT_TWIN = "- The tide table hangs by the door.";
/** The never-migrated memory's notes, side by side as its file has them; the first is forgotten. */
const RAW_NOTES = ["- Ferry K7Q leaves at six.", "- Ferry R2D docks at nine.", "- Ferry M5T is the spare."];
const CODE = /\b[A-Z]+CODE-\d{4}\b/g;
/** The race rooms' codes that a Review rewords; every other code but P is left as it is. */
const REVIEWED = /^KREVIEWCODE-/;
/** Marks the stand-in model's own output in a run, so a discarded run's leftovers can be looked for. */
const FOLD_MARK = "foldmarkword";
const TIDY_MARK = "tidymarkword";

// --- The stand-in model ------------------------------------------------------------

type Kind = "remember" | "remember-part" | "assess" | "review-read" | "fold" | "tidy" | "learn" | "summaries" | "chat";
/** One request the stand-in model got: its kind, all its words, its start text, and this turn's part: the person's words and the tool's answer. */
interface Seen { kind: Kind; text: string; system: string; turnUser: string; tool: string; ended?: true }
const seen: Seen[] = [];
/** A kind held here answers only once released: a run or an answer that is reading, on purpose. */
const holding = new Set<Kind>();
const held = new Map<Kind, () => void>();

function hold(kind: Kind): void {
	holding.add(kind);
}
async function heldNow(kind: Kind): Promise<void> {
	const deadline = Date.now() + 30_000;
	while (!held.has(kind)) {
		assert(Date.now() < deadline, `no ${kind} call reached the model`);
		await sleep(10);
	}
}
function release(kind: Kind): void {
	const go = held.get(kind);
	held.delete(kind);
	go?.();
}

const textOf = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(textOf).join("\n") : value && typeof value === "object" ? textOf((value as { text?: unknown; content?: unknown }).text ?? (value as { content?: unknown }).content) : "";
const codesIn = (text: string) => [...new Set(text.match(CODE) ?? [])];

function kindOf(prompt: string): Kind {
	if (prompt.includes("# exxperts Remember: reading one part of a long conversation")) return "remember-part";
	if (prompt.includes("Checkpoint Compression Constitution")) return "remember";
	if (prompt.includes("## Task: Compact Initial Assessment")) return "assess";
	if (prompt.includes("## Task: First read of these notes")) return "review-read";
	if (prompt.includes("## Task: Fold This Session Into Memory")) return "fold";
	if (prompt.includes("## Task: Tidy These Notes")) return "tidy";
	// A summaries call is a learn's call over the summaries: its own line tells it apart.
	if (prompt.includes(SUMMARIES_TASK)) return "summaries";
	if (prompt.includes(LEARN_TASK)) return "learn";
	return "chat";
}

/** One material section of a maintenance prompt, by its heading: the prompt's sections are joined by a rule. */
function material(prompt: string, heading: string): string {
	return prompt.split(/\n\n---\n\n/).find((part) => part.trimStart().startsWith(`## Material: ${heading}`)) ?? "";
}

/** The codes the next Remember page keeps; null keeps every code its prompt holds. */
let rememberCodes: string[] | null = null;

function rememberReply(prompt: string): string {
	const body = (rememberCodes ?? codesIn(prompt)).map((code) => `- The code ${code} came up.`).join("\n") || "- Nothing to keep.";
	return `TITLE:\nThe codes\n\nSESSION_ARC:\nWe went over the codes.\n\nBODY:\n${body}\n\nPARKED:\nNone\n`;
}

const FIRST_READ = "## Absorb assessment\n\nI found the waiting conversations. Here is the proposed direction.\n\n### What to remember\n\n- The codes.\n\n### What to forget\n\n- Nothing.\n\n### What changes in stable memory\n\n- Deep Memory: the codes.\n\n### Needs your judgment\n\n- None\n";

/** The notes on one part of a long conversation: every code the part holds, as a fact. */
function rememberPartReply(prompt: string): string {
	const facts = codesIn(prompt.slice(prompt.indexOf("## Material: Part "))).map((code) => `- The code ${code} came up.`).join("\n") || "None";
	return `MUST-KEEP:\nNone\nFACTS:\n${facts}\nDECISIONS AND CORRECTIONS:\nNone\nPRODUCED:\nNone\nOPEN THREADS:\nNone\nARC:\nThe codes.\nThe codes again.\nOPEN AT THE END OF THIS PART:\nNone\n`;
}

/** Review's first read, under the headings its prompt asks for: it names the codes the notes hold, and the topic. */
function reviewReadReply(prompt: string): string {
	const headings = prompt.slice(prompt.indexOf("## Task: First read of these notes")).split(/\r?\n/).filter((line) => line.startsWith("### "));
	const codes = codesIn(material(prompt, "The Notes To Review") || prompt).join(", ");
	return `## First read\n\n${headings.map((heading, at) => `${heading}\n- ${at === headings.length - 1 ? "Codes" : at === 0 ? `Codes: ${codes} said at length.` : "None"}`).join("\n\n")}\n`;
}

/** One note per sentence of the page that holds a code: what the page says, and nothing it no longer says. */
function foldReply(prompt: string): string {
	const page = material(prompt, "The Session To Fold");
	const named = (line: string) => [NAME, OPENING_NAME].find((name) => line.includes(name));
	const lines = page.split(/\r?\n/).filter((line) => /^\s*[-*]\s/.test(line) && (codesIn(line).length > 0 || named(line)));
	// A name's sentence is folded in other words, opening with the name, as a model may write it.
	const ops = lines.map((line) => ({ op: "add", topic: "Codes", kind: "fact", text: named(line) && codesIn(line).length === 0 ? `- ${named(line)} supplies packaging.` : `- ${line.replace(/^\s*[-*]\s+/, "").trim()} (${FOLD_MARK})` }));
	return `The codes.\n\n\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\`\n`;
}

/** Rewords the note holding P to V, and each race room's note to words that carry the run's mark. */
function tidyReply(prompt: string): string {
	const notes = material(prompt, "The Notes To Tidy").split(/\r?\n/);
	const ops: Array<{ op: string; id: string; text: string }> = [];
	for (const line of notes) {
		const id = /^(?:\s*[-*]\s+)?\[([^\]\s·]+)\]/.exec(line.trim())?.[1];
		const code = codesIn(line).find((found) => found === P || REVIEWED.test(found));
		if (!id || !code) continue;
		ops.push({ op: "update", id, text: code === P ? `- The vendor code is ${V}.` : `- ${code} reworded (${TIDY_MARK}).` });
	}
	return `Shorter.\n\n\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\`\n`;
}

/**
 * The waiting summary's turn into notes (memory-summaries-to-notes.ts): its first call the provider refuses, which costs
 * no try and leaves the summary waiting; at the next answer no reply is readable, so code files the summary, a save of
 * its own.
 */
const SUMMARIES_REPLY = "```json\n{\"ops\": []}\n```";
let summariesRefused = false;

/** A learn changes each note it is shown that holds a code, keeping the code: what a learn that read the note would save. */
function learnReply(prompt: string): string {
	const source = chatLinesOf(prompt)[0]?.ref;
	const ops = notesShownIn(prompt).filter((note) => codesIn(note.text).length > 0).map((note) => ({ op: "change", id: note.id, text: `${note.text.replace(/^\s*[-*]\s+/, "")} Confirmed again.`, sources: source ? [source] : [] }));
	return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
}

function sseChunk(payload: unknown): string {
	return `data: ${JSON.stringify(payload)}\n\n`;
}

const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}");
		const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
		const system = messages.filter((message) => message?.role === "system" || message?.role === "developer").map((message) => textOf(message.content)).join("\n");
		const prompt = messages.map((message) => textOf(message.content)).join("\n");
		const kind = kindOf(prompt);
		// This turn's part of the request: what came after the model last spoke.
		const lastSpoke = messages.map((message) => message?.role).lastIndexOf("assistant");
		const turnPart = messages.slice(lastSpoke + 1);
		const turnUser = turnPart.filter((message) => message?.role === "user").map((message) => textOf(message.content)).join("\n");
		const toolAnswer = turnPart.filter((message) => message?.role === "tool").map((message) => textOf(message.content)).join("\n");
		const call: Seen = { kind, text: prompt, system, turnUser, tool: toolAnswer };
		seen.push(call);
		// Sent whole, or cut by the server: a stopped run lets its call go.
		res.on("close", () => { call.ended = true; });
		if (holding.has(kind)) {
			holding.delete(kind);
			await new Promise<void>((resolve) => held.set(kind, resolve));
		}
		if (kind === "summaries" && !summariesRefused) {
			summariesRefused = true;
			res.writeHead(429, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Insufficient credit on this account.", type: "insufficient_quota" } }));
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: `cmpl_${seen.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(body.model ?? "room-model") };
		const recall = /RECALL (\S+)/.exec(turnUser)?.[1];
		if (kind === "chat" && recall && !toolAnswer) {
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_recall", type: "function", function: { name: "memory_recall", arguments: "" } }] }, finish_reason: null }] }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify({ query: recall }) } }] }, finish_reason: null }] }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		} else {
			const text = kind === "remember" ? rememberReply(prompt) : kind === "remember-part" ? rememberPartReply(prompt) : kind === "assess" ? FIRST_READ : kind === "review-read" ? reviewReadReply(prompt) : kind === "fold" ? foldReply(prompt) : kind === "tidy" ? tidyReply(prompt) : kind === "learn" ? learnReply(prompt) : kind === "summaries" ? SUMMARIES_REPLY : toolAnswer ? "Recalled." : "Noted.";
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		}
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

// --- The disk -------------------------------------------------------------------------

/** A conversation's own files: its session and its record. Chat words stay there until a Forget of a message reaches them. */
const isConversationFile = (file: string) => /[\\/]runtime[\\/]pi-sessions[\\/][^\\/]+\.jsonl$/.test(file) || /[\\/]runtime[\\/]threads[\\/][^\\/]+\.json$/.test(file);

/** Every file under the scratch home holding one of the words, the conversations' own files left out. */
function filesHolding(words: readonly string[], root = tempHome): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (entry.isFile() && !isConversationFile(file)) {
				// A temporary file the server renames away between the listing and the read holds nothing any more.
				let text: string;
				try {
					text = fs.readFileSync(file, "utf-8");
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
					throw error;
				}
				if (words.some((word) => text.includes(word))) found.push(path.relative(tempHome, file).split(path.sep).join("/"));
			}
		}
	};
	walk(root);
	return found;
}

/** The same, the conversations' own files only: the words they keep. */
function conversationFilesHolding(word: string, room: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		if (!fs.existsSync(dir)) return;
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (isConversationFile(file) && fs.readFileSync(file, "utf-8").includes(word)) found.push(file);
		}
	};
	walk(path.join(agentsRoot, room));
	return found;
}

// --- Requests ---------------------------------------------------------------------------

async function api(pathname: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	const text = await response.text();
	let parsed: any = null;
	try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
	return { status: response.status, body: parsed };
}
const room = (id: string) => `/api/persistent-agents/${encodeURIComponent(id)}`;

async function pollUntil<T>(read: () => Promise<T>, done: (value: T) => boolean, label: string): Promise<T> {
	const deadline = Date.now() + 60_000;
	for (;;) {
		const value = await read();
		if (done(value)) return value;
		assert(Date.now() < deadline, `${label}: still ${JSON.stringify(value).slice(0, 300)}`);
		await sleep(25);
	}
}

/** The note in the room's notes whose words hold the code. */
async function noteHolding(roomId: string, code: string): Promise<{ id: string; text: string }> {
	const notes = await api(`${room(roomId)}/memory/entries`);
	const found = (notes.body?.topics ?? []).flatMap((topic: any) => topic.entries).find((entry: any) => String(entry.text).includes(code));
	assert(found, `a note holds ${code}, got ${JSON.stringify(notes.body).slice(0, 300)}`);
	return found;
}

/** A conversation's record and the start text it names. */
function startTextOf(roomId: string, conversationId: string): { record: any; file: string; text: string } {
	const record = JSON.parse(fs.readFileSync(path.join(agentsRoot, roomId, "runtime", "threads", `${conversationId}.json`), "utf-8"));
	const file = path.join(agentsRoot, roomId, record.runtime.bootPromptSnapshotRelPath);
	return { record, file, text: fs.readFileSync(file, "utf-8") };
}

/** Forget on a note as the sheet does: the listing, then the Forget with the ticked repeats. */
async function forget(roomId: string, noteId: string, options: { tickAll?: boolean; requestId?: string } = {}): Promise<{ status: number; body: any; listing: any }> {
	const listing = await api(`${room(roomId)}/memory/entries/${noteId}/forget`);
	assert(listing.status === 200, `the sheet's listing answers, got ${listing.status} ${JSON.stringify(listing.body).slice(0, 200)}`);
	const alsoIds = options.tickAll ? (listing.body.groups ?? []).flatMap((group: any) => [...group.notes, ...group.archived, ...group.pages].map((hit: any) => hit.id)) : [];
	const answer = await api(`${room(roomId)}/memory/entries/${noteId}/forget`, "POST", { alsoIds, requestId: options.requestId ?? `forget-${Date.now().toString(36)}` });
	return { ...answer, listing: listing.body };
}

// --- The live connection ------------------------------------------------------------------

const WebSocketImpl: any = (await import("ws")).default;
type Frame = Record<string, any>;

class Live {
	readonly frames: Frame[] = [];
	private constructor(private readonly socket: any, private readonly roomId: string) {}
	static async open(roomId: string, conversationId: string): Promise<Live> {
		const socket = new WebSocketImpl(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${encodeURIComponent(roomId)}&conversationId=${encodeURIComponent(conversationId)}&modelProvider=openai-compatible&model=room-model&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const live = new Live(socket, roomId);
		socket.on("message", (data: unknown) => { try { live.frames.push(JSON.parse(String(data))); } catch {} });
		await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
		await live.waitFor((frame) => frame.type === "ready", "the room's ready frame");
		return live;
	}
	send(text: string): void {
		this.socket.send(JSON.stringify({ type: "prompt", text }));
	}
	ended(): number {
		return this.frames.filter((frame) => frame.type === "event" && frame.event?.type === "agent_end").length;
	}
	async waitFor(test: (frame: Frame) => boolean, label: string): Promise<void> {
		const deadline = Date.now() + 30_000;
		while (!this.frames.some(test)) {
			assert(Date.now() < deadline, `timed out waiting for ${label}; saw ${this.frames.map((frame) => frame.type).slice(-12).join(", ")}; errors: ${this.frames.filter((frame) => String(frame.type).includes("error")).map((frame) => frame.message ?? frame.error).join(" | ")}`);
			await sleep(20);
		}
	}
	async turn(text: string): Promise<void> {
		const before = this.ended();
		this.send(text);
		await this.waitFor(() => this.ended() > before, `the answer to "${text}"`);
		const failed = this.frames.filter((frame) => String(frame.type).includes("error"));
		assert(failed.length === 0, `the answer to "${text}" failed: ${failed.map((frame) => frame.message ?? frame.error).join(" | ")}`);
		await this.idle();
	}
	/** The room has no answer in flight: what a save after the answer waits for. */
	async idle(): Promise<void> {
		await pollUntil(() => api(`${room(this.roomId)}/status`).then((answer) => answer.body?.activeThread?.inFlight), (inFlight) => inFlight === false, "the room after the answer");
	}
	close(): void {
		try { this.socket.close(); } catch {}
	}
}

// --- The results table --------------------------------------------------------------------

const rows: Array<{ name: string; ok: boolean; detail: string }> = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		try {
			await body();
		} finally {
			// A row that failed while it held the model lets it go, so the next row starts clean.
			holding.clear();
			for (const kind of [...held.keys()]) release(kind);
		}
		rows.push({ name, ok: true, detail: "" });
		console.log(`  ok  ${name}`);
	} catch (error) {
		rows.push({ name, ok: false, detail: (error as Error).message.slice(0, 600) });
		console.log(`  FAIL ${name}: ${(error as Error).message.slice(0, 600)}`);
	}
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let live: Live | null = null;

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Stand-in", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }, { id: "small-model", name: "Small Model", contextWindow: 32000, maxTokens: 16000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-forget-note-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Stand-in", roomModels: [{ modelId: "room-model", label: "Room Model" }, { modelId: "small-model", label: "Small Model" }], maintenanceModel: "room-model" }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	// --- The rooms, built through the product's own saves before the server -------------------

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const absorb = await import("../src/absorb-run.js");
	const review = await import("../src/review-run.js");
	const store = await import("../src/memory-entries-store.js");
	const entries = await import("../src/memory-entries.js");
	const { commitIntentPath } = await import("../src/memory-commit.js");
	const { ARCHIVE_DELETE_KEEP_CHARS } = await import("../src/memory-changes.js");
	absorb.setAbsorbFoldRetryPauseForTests(0);
	(await import("../src/persistent-agent-ai-profile-state.js")).writePersistentAgentAiProfileState("openai-compatible");

	const generate = async (prompt: string) => {
		const kind = kindOf(prompt);
		return { text: kind === "fold" ? foldReply(prompt) : kind === "tidy" ? tidyReply(prompt) : FIRST_READ, usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } };
	};

	function createRoom(name: string): string {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: MODEL, memory: MODEL });
		return agentId;
	}

	/** A conversation with these words in it, as a session file and its record. */
	function converse(agentId: string, conversationId: string, words: string): void {
		const written = agents.writePersistentAgentThread(agentId, conversationId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: words }, { kind: "assistant", id: "a1", text: "Noted." }] }, {
			createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: conversationId, model, cwd: repoRoot }),
		});
		const session = agents.openPersistentAgentPiSessionManager(agentId, written.thread.runtime as any, repoRoot);
		session.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
		session.appendMessage({ role: "assistant", content: [{ type: "text", text: "Noted." }], api: "openai-completions", provider: MODEL.provider, model: MODEL.model, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() } as any);
	}

	/** Remember saves this page for the conversation; the conversation closes and a fresh one opens. Returns the fresh one's id. */
	function remember(agentId: string, conversationId: string, title: string, body: string[]): string {
		const l1b = fs.readFileSync(path.join(agentsRoot, agentId, "L1b", "current.md"), "utf-8");
		const source = agents.buildPersistentAgentCheckpointTranscriptSource({ agentId, conversationId, l1b, runtimeCwd: repoRoot }).source;
		const parsed = agents.parseCheckpointApprovalRequest({
			conversationId,
			model: MODEL,
			density: "compact",
			proposal: { agentId, conversationId, sessionId: null, writesMemory: false, source },
			approvedRecentContext: [`### RC-DRAFT | CLOSED | 2026-11-20 | ${title}`, "", `**Session arc:** ${title}.`, "", "**Body:**", ...body, "", "**Parked:**", "None", ""].join("\n"),
		}, agentId);
		const written = agents.writeApprovedCheckpoint(parsed.request, parsed.warnings, new Date(), { runtimeCwd: repoRoot });
		return written.postCheckpoint.activeThreadId;
	}

	async function memorizeInProcess(agentId: string): Promise<string> {
		const run = absorb.startAbsorbRun({ agentId, assessmentMarkdown: FIRST_READ, model: MODEL, generate: (prompt: string) => generate(prompt) } as any);
		let settled = absorb.getAbsorbRun(agentId, run.runId);
		const deadline = Date.now() + 30_000;
		while (settled.state === "prepass" || settled.state === "folding" || settled.state === "budget") {
			assert(Date.now() < deadline, `the fold settles, still ${settled.state}`);
			await sleep(5);
			settled = absorb.getAbsorbRun(agentId, run.runId);
		}
		assert(settled.state === "ready", `the Memorize is ready, got ${settled.state} ${settled.error ?? ""}`);
		const saved = absorb.approveAbsorbRun(agentId, run.runId) as any;
		return String(saved.saveId ?? saved.absorbId);
	}

	async function reviewInProcess(agentId: string, topics: string[]): Promise<void> {
		const run = review.startReviewRun(agentId, { depth: "tidy", topics, model: MODEL, generate: (prompt: string) => generate(prompt) } as any);
		let settled = review.getReviewRun(agentId, run.runId);
		const deadline = Date.now() + 30_000;
		while (!["ready", "failed", "cancelled"].includes(settled.state)) {
			assert(Date.now() < deadline, `the tidy settles, still ${settled.state}`);
			await sleep(5);
			settled = review.getReviewRun(agentId, run.runId);
		}
		assert(settled.state === "ready", `the Review is ready, got ${settled.state} ${settled.error ?? ""}`);
		review.approveReviewRun(agentId, run.runId);
	}

	function addNote(agentId: string, topic: string, text: string, kind: "fact" | "item" = "fact"): string {
		const load = store.loadMemoryDocument(agentId);
		const id = entries.formatEntryId(load.doc.nextEntryNumber);
		const next = entries.applyUserEdit(load.doc, { op: "add", topic, kind, text, saved: "2026-11-01" }).doc;
		store.writeMemoryDocument(agentId, next, { why: "user_edit", snapshotLabel: "edit", operation: "add", entryId: id });
		return id;
	}

	/** A hand edit or a tick, as the pane saves it: the earlier wording stays in the room's copies and change rows. */
	function changeNote(agentId: string, edit: { op: "edit"; id: string; text: string } | { op: "status"; id: string; status: "done" }): void {
		const load = store.loadMemoryDocument(agentId);
		const next = entries.applyUserEdit(load.doc, { ...edit, today: "2026-11-02" }).doc;
		store.writeMemoryDocument(agentId, next, { why: "user_edit", snapshotLabel: "edit", operation: edit.op, entryId: edit.id });
	}

	/** Makes a note one the app wrote, as a Memorize's is, rather than one in her own words. */
	function notHers(agentId: string, id: string): void {
		const load = store.loadMemoryDocument(agentId);
		for (const topic of load.doc.topics) for (const entry of topic.entries) if (entry.id === id) delete entry.origin;
		store.writeMemoryDocument(agentId, load.doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: id });
	}

	// The planted codes: P on a page, folded, reworded to V, edited to H.
	const codes = createRoom("Codes room");
	converse(codes, "c_codes_0001", `Please keep the vendor code ${P} and the courier code ${O}.`);
	const afterFirstRemember = remember(codes, "c_codes_0001", "The vendor codes", [`- The vendor code is ${P}.`, `- The courier code is ${O}.`]);
	const foldingSave = await memorizeInProcess(codes);
	await reviewInProcess(codes, ["Codes"]);
	// A note alone in the topic named after its words, which a Review then read: its record lists that topic.
	const reviewedTopicRoom = createRoom("Archive delete reviewed topic");
	const REVIEWED_TOPIC_CODE = "ADREVCODE-3101";
	const reviewedTopicText = `- ${REVIEWED_TOPIC_CODE} opens the side shed.`;
	const reviewedTopic = (await import("../src/memory-placement.js")).titleFromNoteWords(reviewedTopicText);
	assert(reviewedTopic.includes(REVIEWED_TOPIC_CODE), `the topic is named after the note's words, got ${reviewedTopic}`);
	const reviewedTopicNote = addNote(reviewedTopicRoom, reviewedTopic, reviewedTopicText);
	await reviewInProcess(reviewedTopicRoom, [reviewedTopic]);
	// The conversation the first Remember opened reads V when it starts on the server; a Remember there closes it.
	const closedConversation = afterFirstRemember;
	absorb.resetAbsorbRunsForTests();
	review.resetReviewRunsForTests();

	// Later repeats: a note holds R; a later answer repeats it, Remember then Memorize leave a second note holding it,
	// and a later Remember leaves a waiting page holding it.
	const R = "RCODE-3001";
	const repeatRooms: Record<"keep" | "take", string> = { keep: createRoom("Repeats kept"), take: createRoom("Repeats taken") };
	for (const roomId of Object.values(repeatRooms)) {
		addNote(roomId, "Suppliers", `- The supplier code is ${R}.`);
		converse(roomId, "c_rep_0001", `The answer said ${R} again.`);
		const next = remember(roomId, "c_rep_0001", "The supplier again", [`- The supplier is still ${R}.`]);
		await memorizeInProcess(roomId);
		converse(roomId, next, `And once more ${R}.`);
		remember(roomId, next, "The supplier once more", [`- Once more ${R}.`]);
	}
	// The room's newest note, forgotten in a notes file that then loses its counter line (a hand edit can drop it): only
	// the forgotten ids keep the next note's id past it.
	const idRoom = createRoom("Id room");
	addNote(idRoom, "Ids", "- The first id note.");
	const newestId = addNote(idRoom, "Ids", "- The newest id note.");
	// Twins: two notes with the very same words, each its own id. Forgetting one leaves the other unless it is ticked.
	const T = "TWIN-6006";
	const twinsRoom = createRoom("Twins");
	const twins = [addNote(twinsRoom, "Suppliers", `- The spare key code is ${T}.`), addNote(twinsRoom, "Office", `- The spare key code is ${T}.`)];
	absorb.resetAbsorbRunsForTests();

	// Delete for good: a note holding D goes to the archive, then out of it.
	const D = "DCODE-6006";
	const deleting = createRoom("Delete for good");
	const deletedId = addNote(deleting, "Old", `- The old desk code is ${D}.`);

	// The archive's Delete: each note had two wordings, the first said in a conversation too. One note deleted from the
	// panel's archive; two at once, one archived and one ticked; one from Room settings' archive. A note beside them stays.
	const archiveDeletes = { one: createRoom("Archive delete one"), all: createRoom("Archive delete all"), settings: createRoom("Archive delete settings") };
	const archiveCodes = { one: ["ADONECODE-2101", "ADONECODE-2102"], all: ["ADALLCODE-2201", "ADALLCODE-2202", "ADTICKCODE-2203", "ADTICKCODE-2204"], settings: ["ADSETCODE-2301", "ADSETCODE-2302"] };
	const ARCHIVE_KEPT = "ADKEPTCODE-2401";
	const archiveDeleteIds: Record<keyof typeof archiveDeletes, string[]> = { one: [], all: [], settings: [] };
	for (const [key, roomId] of Object.entries(archiveDeletes) as Array<[keyof typeof archiveDeletes, string]>) {
		const codes = archiveCodes[key];
		addNote(roomId, "Old", `- The note that stays is ${ARCHIVE_KEPT}.`);
		for (let at = 0; at < codes.length; at += 2) {
			const ticked = key === "all" && at === 2;
			const id = addNote(roomId, "Old", ticked ? `- Send the ticket ${codes[at]}.` : `- The old rack code is ${codes[at]}.`, ticked ? "item" : "fact");
			changeNote(roomId, { op: "edit", id, text: ticked ? `- Send the ticket ${codes[at + 1]}.` : `- The old rack code is ${codes[at + 1]}.` });
			if (ticked) changeNote(roomId, { op: "status", id, status: "done" });
			archiveDeleteIds[key].push(id);
		}
		converse(roomId, "c_archive_0001", `The rack code was ${codes[0]}.`);
	}
	// On a shared server the archive's Delete stays as it was: two notes with two wordings each, deleted there by an
	// editor, one from the panel's archive and one from Room settings'.
	const sharedDeleteRoom = createRoom("Archive delete shared server");
	const SHARED_DELETE_CODES = { panel: ["ADSHARECODE-3101", "ADSHARECODE-3102"], settings: ["ADSHARECODE-3201", "ADSHARECODE-3202"] };
	const sharedDeleteIds = { panel: "", settings: "" };
	for (const key of ["panel", "settings"] as const) {
		const [first, second] = SHARED_DELETE_CODES[key];
		sharedDeleteIds[key] = addNote(sharedDeleteRoom, "Old", `- The shed code is ${first}.`);
		changeNote(sharedDeleteRoom, { op: "edit", id: sharedDeleteIds[key], text: `- The shed code is ${second}.` });
	}
	addNote(sharedDeleteRoom, "Old", "- Another note, so a copy holds the first.");
	// A note whose older text, kept by a Review under `-v1`, is brought back from the archive after the note itself
	// was archived: deleting the archived note leaves the one brought back in place.
	const versionRoom = createRoom("Archive delete version");
	const VERSION_LIVE = "ADVERCODE-2501";
	const VERSION_GONE = "ADVERCODE-2502";
	const versionNote = addNote(versionRoom, "Old", `- The locker code is ${VERSION_GONE}.`);
	addNote(versionRoom, "Old", "- Another note, so a copy holds the first.");
	// A note edited by hand whose first text a Review kept under `-v1`: that row alone is deleted, and the note's own
	// archived row stays. The same for Forget on an older text brought back from the archive.
	const olderRooms = { delete: createRoom("Archive delete older text"), forget: createRoom("Forget older text") };
	const olderCodes = { delete: ["ADOLDCODE-2801", "ADNEWCODE-2802"], forget: ["FGOLDCODE-2901", "FGNEWCODE-2902"] };
	const olderNotes: Record<keyof typeof olderRooms, string> = { delete: "", forget: "" };
	for (const [key, roomId] of Object.entries(olderRooms) as Array<[keyof typeof olderRooms, string]>) {
		const [older, newer] = olderCodes[key];
		olderNotes[key] = addNote(roomId, "Old", `- The cellar code is ${older}.`);
		changeNote(roomId, { op: "edit", id: olderNotes[key], text: `- The cellar code is ${newer}.` });
		addNote(roomId, "Old", "- Another note, so a copy holds the first.");
		store.appendArchive(roomId, [{ entry: { id: `${olderNotes[key]}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The cellar code is ${older}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	}
	// The same with the note still in use: its edit row keeps the words in use.
	const inUseOlderRoom = createRoom("Archive delete older text in use");
	const [IN_USE_OLDER, IN_USE_NEWER] = ["ADOLDCODE-2803", "ADNEWCODE-2804"];
	const inUseOlderNote = addNote(inUseOlderRoom, "Old", `- The cellar code is ${IN_USE_OLDER}.`);
	changeNote(inUseOlderRoom, { op: "edit", id: inUseOlderNote, text: `- The cellar code is ${IN_USE_NEWER}.` });
	addNote(inUseOlderRoom, "Old", "- Another note, so a copy holds the first.");
	store.appendArchive(inUseOlderRoom, [{ entry: { id: `${inUseOlderNote}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The cellar code is ${IN_USE_OLDER}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	// A note added with no topic named, alone in the topic named after its words; and one with a note beside it there.
	const topicRooms = { alone: createRoom("Archive delete own topic"), shared: createRoom("Archive delete shared topic") };
	store.appendArchive(versionRoom, [{ entry: { id: `${versionNote}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The locker code is ${VERSION_LIVE}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	// A Review that reworded two notes, the first changed by hand since: undoing the Review leaves it and records what
	// it says now. That wording is later kept as an older text, as a Review keeps one, and the note says something else.
	const leftNowRoom = createRoom("Archive delete left now");
	const LEFT_NOW = { gone: "ADLNCODE-3201", now: "ADLNNEW-3202" };
	const leftNowNote = addNote(leftNowRoom, "Shed", "- KREVIEWCODE-3200 is the shed code.");
	const leftNowOther = addNote(leftNowRoom, "Shed", "- KREVIEWCODE-3203 is the rack code.");
	for (const id of [leftNowNote, leftNowOther]) notHers(leftNowRoom, id);
	await reviewInProcess(leftNowRoom, ["Shed"]);
	changeNote(leftNowRoom, { op: "edit", id: leftNowNote, text: `- The shed code is ${LEFT_NOW.gone}.` });
	// Copies a killed write left of a Memorize's and a Review's journal, each holding the note's words.
	const journalCopyRoom = createRoom("Archive delete journal copies");
	const JOURNAL_COPY_CODE = "ADJRCODE-3501";
	const journalCopyNote = addNote(journalCopyRoom, "Old", `- The journal code is ${JOURNAL_COPY_CODE}.`);
	for (const name of ["memorize-run.json", "review-run.json"]) {
		const runtimeDir = path.join(agentsRoot, journalCopyRoom, "runtime");
		fs.mkdirSync(runtimeDir, { recursive: true });
		fs.writeFileSync(path.join(runtimeDir, `${name}.999999.tmp`), JSON.stringify({ schemaVersion: 1, slot: { run: { read: `The journal code is ${JOURNAL_COPY_CODE}.` } } }));
	}
	// Copies a killed write left of a conversation's start text, in the shapes of its two writers (an empty
	// conversation's rebuild, and the atomic write of a close and of the erase), each holding the note's words,
	// beside the conversation's own messages, which keep them.
	const startCopyRoom = createRoom("Archive delete start text copies");
	const START_COPY_CODE = "ADSTARTCODE-3701";
	const startCopyNote = addNote(startCopyRoom, "Old", `- The porch code is ${START_COPY_CODE}.`);
	{
		const sessions = path.join(agentsRoot, startCopyRoom, "runtime", "pi-sessions");
		fs.mkdirSync(sessions, { recursive: true });
		const startText = `## Memory\n- The porch code is ${START_COPY_CODE}.\n`;
		fs.writeFileSync(path.join(sessions, "c_start_0001.boot-prompt.txt.999999.mf1x2y.tmp"), startText);
		fs.writeFileSync(path.join(sessions, "c_start_0001.s000002.boot-prompt.txt.tmp-999999-1"), startText);
		fs.writeFileSync(path.join(sessions, "c_start_0001.jsonl"), `${JSON.stringify({ type: "message", message: { role: "user", content: `The porch code is ${START_COPY_CODE}.` } })}\n`);
	}
	// A note a Review rewords and saves; the saved run stays on the server's card.
	const savedReviewRoom = createRoom("Archive delete saved review");
	const SAVED_REVIEW_CODE = "KREVIEWCODE-3401";
	notHers(savedReviewRoom, addNote(savedReviewRoom, "Race", `- The saved code is ${SAVED_REVIEW_CODE}.`));
	// The same, with the saved Review's journal left behind by a removal that failed at the end of the run.
	const stuckJournalRoom = createRoom("Archive delete stuck review journal");
	const STUCK_JOURNAL_CODE = "KREVIEWCODE-3402";
	notHers(stuckJournalRoom, addNote(stuckJournalRoom, "Race", `- The saved code is ${STUCK_JOURNAL_CODE}.`));
	// Rooms whose notes are added through the routes: one named after its words, another moved out of it.
	const moveTopicRoom = createRoom("Archive delete moved neighbour");
	// A note whose archive record a killed save left a copy of, holding the topic named after the note.
	const eventCopyRoom = createRoom("Archive delete record copy");
	const EVENT_COPY_CODE = "ADEVCODE-3301";
	// A copy of the notes a killed save left before its rename, holding the note's words.
	const leftCopyRoom = createRoom("Archive delete left copy");
	const LEFT_COPY_CODE = "ADLEFTCODE-2701";
	const leftCopyNote = addNote(leftCopyRoom, "Old", `- The old rack code is ${LEFT_COPY_CODE}.`);
	addNote(leftCopyRoom, "Old", "- Another note, so the copy holds the first.");
	{
		const archiveDir = path.join(agentsRoot, leftCopyRoom, "L1b", "archive");
		const copy = fs.readdirSync(archiveDir).find((name) => name.endsWith(".md") && name !== "entries.md");
		assert(copy, "a save left a whole-file copy to plant beside");
		fs.copyFileSync(path.join(archiveDir, copy), path.join(archiveDir, `20261101T000000Z-before-edit_killed.md.tmp-999999-1`));
	}

	// The race: a note holding the room's code, and what each run reads.
	const RACE_CONVERSATION = "c_race_0001";
	const raceRooms = {
		memorizeWorking: createRoom("Race Memorize working"),
		memorizeWaiting: createRoom("Race Memorize waiting"),
		reviewWorking: createRoom("Race Review working"),
		reviewWaiting: createRoom("Race Review waiting"),
		rememberWorking: createRoom("Race Remember working"),
		rememberWaiting: createRoom("Race Remember waiting"),
	};
	const raceCode: Record<keyof typeof raceRooms, string> = { memorizeWorking: "KMWCODE-1001", memorizeWaiting: "KMQCODE-1002", reviewWorking: "KREVIEWCODE-1003", reviewWaiting: "KREVIEWCODE-1004", rememberWorking: "KRWCODE-1005", rememberWaiting: "KRQCODE-1006" };
	for (const [key, roomId] of Object.entries(raceRooms) as Array<[keyof typeof raceRooms, string]>) {
		const code = raceCode[key];
		const noteId = addNote(roomId, "Race", `- The race code is ${code}.`);
		// A Review's tidy leaves a note in her own words as it is: a Review room's note is one the app wrote.
		if (key.startsWith("review")) notHers(roomId, noteId);
		if (key.startsWith("memorize")) {
			converse(roomId, RACE_CONVERSATION, `The race code ${code} came up.`);
			remember(roomId, RACE_CONVERSATION, "The race code", [`- The race code ${code} came up again.`]);
		}
		if (key.startsWith("remember")) converse(roomId, RACE_CONVERSATION, `The race code ${code} came up.`);
	}
	// A Remember of a long conversation, read in parts on a small memory model: each part's notes are kept on disk.
	const partsRoom = createRoom("Remember parts");
	const partsCode = "KPARTCODE-1008";
	roomModels.writeRoomModels(partsRoom, { conversation: MODEL, memory: SMALL_MODEL });
	addNote(partsRoom, "Race", `- The race code is ${partsCode}.`);
	{
		const written = agents.writePersistentAgentThread(partsRoom, RACE_CONVERSATION, { state: "active", origin: "home", model: MODEL, items: [] }, {
			createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: partsRoom, threadId: RACE_CONVERSATION, model, cwd: repoRoot }),
		});
		const session = agents.openPersistentAgentPiSessionManager(partsRoom, written.thread.runtime as any, repoRoot);
		const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		for (let turn = 1; turn <= 40; turn++) {
			session.appendMessage({ role: "user", content: `${turn === 1 ? `The race code ${partsCode} came up. ` : ""}${`Turn ${turn} goes through the supplier review in the detail people use, with dates and figures. `.repeat(40)}`, timestamp: Date.now() } as any);
			session.appendMessage({ role: "assistant", content: [{ type: "text", text: `Answer to turn ${turn}: noted.` }], api: "openai-completions", provider: MODEL.provider, model: MODEL.model, usage, stopReason: "stop", timestamp: Date.now() } as any);
		}
	}
	// A Remember waiting in its dialog, discarded after a Forget, whose page another tab still holds. Its note is added
	// once the page is ready, so the conversation's start text never held it and the Forget leaves that text as it was.
	const discardRoom = createRoom("Remember discarded");
	const discardCode = "KRDCODE-1009";
	converse(discardRoom, RACE_CONVERSATION, `The race code ${discardCode} came up.`);
	// A whole-file copy that holds the note and can't be read at the Forget (its permission taken away, as a backup tool
	// or another account may leave it).
	const lockedRoom = createRoom("Locked copy");
	const lockedCode = "KLOCKCODE-1010";
	addNote(lockedRoom, "Race", `- The locked code is ${lockedCode}.`);
	addNote(lockedRoom, "Race", "- Another note, so a copy holds the first.");
	// Left behind in a room's working folders: a file the system put among Remember's conversations, and the copies a
	// killed write left of a Remember's part notes and of a first read, each holding the note's code.
	const leftRoom = createRoom("Left copies");
	const leftCode = "KLEFTCODE-1013";
	addNote(leftRoom, "Race", `- The left code is ${leftCode}.`);
	const leftRuntime = path.join(agentsRoot, leftRoom, "runtime");
	fs.mkdirSync(path.join(leftRuntime, "remember", "c_left_0001"), { recursive: true });
	fs.writeFileSync(path.join(leftRuntime, "remember", ".DS_Store"), "");
	fs.writeFileSync(path.join(leftRuntime, "remember", "c_left_0001", "parts.json.tmp-999999-1"), JSON.stringify({ notes: { k: `The left code is ${leftCode}.` } }));
	fs.writeFileSync(path.join(leftRuntime, "memorize-discussion.json.tmp-999999-1"), JSON.stringify({ read: `The left code is ${leftCode}.` }));
	// One from before the server started whose id now names a live process not the server's (pid 1 on a Mac or Linux).
	const reusedCopy = path.join(leftRuntime, "remember", "c_left_0001", "proposal.json.tmp-1-1");
	fs.writeFileSync(reusedCopy, JSON.stringify({ proposal: `The left code is ${leftCode}.` }));
	fs.utimesSync(reusedCopy, new Date("2020-01-01T00:00:00Z"), new Date("2020-01-01T00:00:00Z"));
	// A Remember's part notes in a folder Forget can't delete from.
	const stuckRoom = createRoom("Stuck parts");
	const stuckCode = "KSTUCKCODE-1014";
	addNote(stuckRoom, "Race", `- The stuck code is ${stuckCode}.`);
	const stuckDir = path.join(agentsRoot, stuckRoom, "runtime", "remember", "c_stuck_0001");
	fs.mkdirSync(stuckDir, { recursive: true });
	fs.writeFileSync(path.join(stuckDir, "parts.json"), JSON.stringify({ schemaVersion: 1, notes: { k: `The stuck code is ${stuckCode}.` } }));
	// A name-only note: the page says "We order boxes from Nordwindel every week.", the fold words it "Nordwindel supplies
	// packaging.", so the name opens the note's sentence.
	const nameRoom = createRoom("Name room");
	converse(nameRoom, "c_name_0001", `We order boxes from ${NAME} every week.`);
	remember(nameRoom, "c_name_0001", "Suppliers", [`- We order boxes from ${NAME} every week.`]);
	await memorizeInProcess(nameRoom);
	// Notes whose lines are other notes' lines: A is B and C's lines together, D is E's line and one more. The start text
	// writes them one after another, a blank line between each.
	const neighboursRoom = createRoom("Neighbours room");
	addNote(neighboursRoom, "Short", "- J4W\n- J5V");
	addNote(neighboursRoom, "Short", "- J4W");
	addNote(neighboursRoom, "Short", "- J5V");
	addNote(neighboursRoom, "Long", "- the pier crane is booked early.\n- the gate stays shut at night.");
	addNote(neighboursRoom, "Long", "- the pier crane is booked early.");
	converse(neighboursRoom, "c_neighbours_0001", "Hello there.");
	// A note with a blank line of its own, then two notes that are its two lines: in a start text the three read as
	// the same lines with the same gaps.
	const blankRoom = createRoom("Blank line room");
	addNote(blankRoom, "Codes", "- Q3X\n\n- Q4Y");
	addNote(blankRoom, "Codes", "- Q3X");
	addNote(blankRoom, "Codes", "- Q4Y");
	converse(blankRoom, "c_blank_0001", "Hello there.");
	// A memory never migrated, its notes bullets side by side: the first conversation, closed since, started on it. A
	// note added later migrates the file, and the second conversation starts on that.
	const rawRoom = createRoom("Raw memory room");
	const rawCurrent = path.join(agentsRoot, rawRoom, "L1b", "current.md");
	fs.writeFileSync(rawCurrent, fs.readFileSync(rawCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, "## Deep Memory\n\n- Ferry K7Q leaves at six.\n- Ferry R2D docks at nine.\n- Ferry M5T is the spare.\n"));
	assert(!entries.isMigratedMemoryDocument(fs.readFileSync(rawCurrent, "utf-8")), "the raw room's memory is not migrated yet");
	converse(rawRoom, "c_raw_0001", "Hello there.");
	agents.closePersistentAgentThreadForCheckpoint(rawRoom, "c_raw_0001", "cp_raw_0001");
	addNote(rawRoom, "Barges", "- Barge W8L moors at noon.");
	converse(rawRoom, "c_raw_0002", "Hello again.");
	// Standing instructions that hold the memory's own headings, before a memory with a note in it.
	const headingsRoom = createRoom("Headings room");
	(await import("../src/persistent-room-instructions.js")).writePersistentRoomInstructions(headingsRoom, INSTRUCTIONS_WITH_HEADINGS);
	addNote(headingsRoom, "Codes", "- The rack code is G7Q2.");
	addNote(headingsRoom, "Codes", "- The spare key is in the blue box.");
	// Blank lines at the memory's end, as a hand edit leaves them: the start text's trim takes them.
	fs.appendFileSync(path.join(agentsRoot, headingsRoom, "L1b", "current.md"), "  \n\n\n\n\n");
	converse(headingsRoom, "c_headings_0001", "Hello there.");
	// A memory never migrated and without its first line, the note an open item, the file ending in a space and blank
	// lines a hand edit left; and a start text no record names, as a creation a kill cut short leaves it.
	const itemsRoom = createRoom("Items room");
	fs.writeFileSync(path.join(agentsRoot, itemsRoom, "L1b", "current.md"), "## Chronos\n\n- Lifecycle state: ready\n\n## Deep Memory\n\nThe harbour team.\n\n## Active Items\n- The dock PIN is D9K4.\n- Call the harbour office.\n\n## Recent Context\n\nNone yet.  \n\n\n\n\n");
	converse(itemsRoom, "c_items_0001", "Hello there.");
	// A conversation begun while ticked items were still read: its start text holds one, in a memory ending in a space and
	// blank lines a hand edit left.
	const tickedRoom = createRoom("Ticked item room");
	addNote(tickedRoom, "Codes", "- The shed code is T7K9.");
	addNote(tickedRoom, "Codes", "- The ladder is behind the shed.");
	addNote(tickedRoom, "Active Items", "- Oil the shed door.", "item");
	{
		const doc = store.loadMemoryDocument(tickedRoom).doc;
		const item = doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.kind === "item");
		assert(item, "a new room's memory has an open item");
		const current = path.join(agentsRoot, tickedRoom, "L1b", "current.md");
		const { doc: ticked } = entries.applyUserEdit(doc, { op: "status", id: item.id, status: "done" } as any);
		const text = `${entries.renderMemoryDocument(ticked, "storage").trimEnd()}  \n\n\n\n\n`;
		fs.writeFileSync(current, text);
		converse(tickedRoom, "c_ticked_0001", "Hello there.");
		const start = startTextOf(tickedRoom, "c_ticked_0001");
		const now = entries.renderDesktopMemory(text, "");
		// What the start read then: the memory as written, ticked item and the hand edit's ends included, so only the
		// room's kept memories, read as they once were, find it.
		const then = entries.bootMemoryRenders(text, "")[2]!;
		assert(now !== then && start.text.includes(now.trim()), "the start text leaves the ticked item out, as it didn't once");
		fs.writeFileSync(start.file, start.text.replace(now.trim(), () => then.trim()));
		start.record.runtime.l1bFingerprint.value = crypto.createHash("sha256").update(then, "utf-8").digest("hex");
		fs.writeFileSync(path.join(agentsRoot, tickedRoom, "runtime", "threads", "c_ticked_0001.json"), JSON.stringify(start.record, null, 2));
	}
	// A memory never migrated with a second Chronos section after a "---" line and space at its end, as a hand edit
	// can leave it: the memory's own start is not the last "---" with a Chronos heading after it.
	const twiceRoom = createRoom("Twice room");
	const twiceCurrent = path.join(agentsRoot, twiceRoom, "L1b", "current.md");
	fs.writeFileSync(twiceCurrent, fs.readFileSync(twiceCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, "## Deep Memory\n\n- Locker L5P2 opens at eight.\n- The canteen closes at three.\n").trimEnd() + "\n\n---\n\n## Chronos\n\nUnrelated text.  \n\n\n");
	converse(twiceRoom, "c_twice_0001", "Hello there.");
	// Every section a second time after a "---" line, so a heading can't tell which join begins the memory.
	const doubledRoom = createRoom("Doubled room");
	const doubledCurrent = path.join(agentsRoot, doubledRoom, "L1b", "current.md");
	const doubledMemory = fs.readFileSync(doubledCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, "## Deep Memory\n\n- Locker D7Q3 opens at nine.\n").trimEnd();
	fs.writeFileSync(doubledCurrent, `${doubledMemory}\n\n---\n\n${doubledMemory.replace("- Locker D7Q3 opens at nine.", "- The lift is on the left.")}  \n\n\n`);
	converse(doubledRoom, "c_doubled_0001", "Hello there.");
	// Standing instructions that open with a memory heading, before a never-migrated memory whose own Deep Memory heading
	// ends in a no-break space and whose file ends in spaces and blank lines.
	const spacedRoom = createRoom("Spaced heading room");
	(await import("../src/persistent-room-instructions.js")).writePersistentRoomInstructions(spacedRoom, SPACED_ROOM_INSTRUCTIONS);
	const spacedCurrent = path.join(agentsRoot, spacedRoom, "L1b", "current.md");
	fs.writeFileSync(spacedCurrent, fs.readFileSync(spacedCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, "## Deep Memory\u00a0\n\n- The boat key is B4N8.\n- The office opens at eight.\n").trimEnd() + "  \n\n\n");
	converse(spacedRoom, "c_spaced_0001", "Hello there.");
	// The same, then the memory file changed outside the app and the record names a memory the room keeps no copy of; Remember closes that conversation, so a Memorize has a page to fold.
	const outsideRoom = createRoom("Edited outside room");
	(await import("../src/persistent-room-instructions.js")).writePersistentRoomInstructions(outsideRoom, SPACED_ROOM_INSTRUCTIONS);
	const outsideCurrent = path.join(agentsRoot, outsideRoom, "L1b", "current.md");
	fs.writeFileSync(outsideCurrent, fs.readFileSync(outsideCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, "## Deep Memory\u00a0\n\n- The pier light is Q6W1.\n- The office opens at eight.\n").trimEnd() + "  \n\n\n");
	converse(outsideRoom, "c_outside_0001", "Hello there.");
	fs.writeFileSync(outsideCurrent, fs.readFileSync(outsideCurrent, "utf-8").replace("- The office opens at eight.", "- The office opens at half past eight."));
	remember(outsideRoom, "c_outside_0001", "The pier", ["- The pier is busy on Mondays."]);
	{
		const file = path.join(agentsRoot, outsideRoom, "runtime", "threads", "c_outside_0001.json");
		const record = JSON.parse(fs.readFileSync(file, "utf-8"));
		record.runtime.l1bFingerprint.value = crypto.createHash("sha256").update("a memory no file holds").digest("hex");
		fs.writeFileSync(file, JSON.stringify(record, null, 2));
	}
	// A Forget cut short right after it wrote the start texts, before the memory file: one of two notes with the same
	// words, the other left, and a memory file ending in spaces and blank lines.
	const cutRoom = createRoom("Cut short room");
	const cutCurrent = path.join(agentsRoot, cutRoom, "L1b", "current.md");
	fs.writeFileSync(cutCurrent, fs.readFileSync(cutCurrent, "utf-8").replace(/## Deep Memory\n\n[^\n]*\n/, `## Deep Memory\n\n${CUT_TWIN}\n${CUT_TWIN}\n- The crane code is C3R5.\n`).trimEnd() + "  \n\n\n");
	converse(cutRoom, "c_cut_0001", "Hello there.");
	const cutTwins = store.loadMemoryDocument(cutRoom).doc.topics.flatMap((topic) => topic.entries).filter((entry) => entry.text.includes("The tide table")).map((entry) => entry.id);
	assert(cutTwins.length === 2, `the room has two notes with the same words, got ${cutTwins.length}`);
	{
		const forgetting = await import("../src/forget-note.js");
		const { commitIntentPath, writeCommitIntent } = await import("../src/memory-commit.js");
		const { notesOfStoredScope, ROOM_WORD_PLACES, storedEraseScopeLocked } = await import("../src/room-word-places.js");
		const instance = (await import("../src/persistent-agent-store.js")).createPersistentAgentInstance(cutRoom);
		const writeId = "forget_cut_short_0001";
		const scope = storedEraseScopeLocked(cutRoom, forgetting.noteWordingsLocked(cutRoom, [cutTwins[0]]));
		writeCommitIntent(instance.rootDir, "forget-note", { writeId, ids: [cutTwins[0]], at: new Date().toISOString(), eventRecordRelPath: instance.rootRelativePath(instance.memoryEditEventRecordPath(writeId)), budget: { budgetTokens: 0, reviewTargetTokens: 0, overBudget: false }, scope });
		ROOM_WORD_PLACES.find((place) => place.id === "start-texts")!.eraseNotes!(cutRoom, notesOfStoredScope(scope));
		assert(fs.existsSync(commitIntentPath(instance.rootDir, "forget-note")), "the cut-short Forget waits to be finished");
	}
	/** A Forget on the note cut short right before the notes file: every other place is erased, its intent waits. */
	async function forgetCutBeforeNotes(roomId: string, noteId: string): Promise<void> {
		const forgetting = await import("../src/forget-note.js");
		const { commitIntentPath, writeCommitIntent } = await import("../src/memory-commit.js");
		const { notesOfStoredScope, ROOM_WORD_PLACES, storedEraseScopeLocked } = await import("../src/room-word-places.js");
		const instance = (await import("../src/persistent-agent-store.js")).createPersistentAgentInstance(roomId);
		const writeId = `forget_late_cut_${roomId}`;
		const scope = storedEraseScopeLocked(roomId, forgetting.noteWordingsLocked(roomId, [noteId]));
		const notes = notesOfStoredScope(scope);
		writeCommitIntent(instance.rootDir, "forget-note", { writeId, ids: [noteId], at: new Date().toISOString(), eventRecordRelPath: instance.rootRelativePath(instance.memoryEditEventRecordPath(writeId)), budget: { budgetTokens: 0, reviewTargetTokens: 0, overBudget: false }, scope });
		for (const place of ROOM_WORD_PLACES) if (place.id !== "notes") place.eraseNotes?.(roomId, notes);
		assert(fs.existsSync(commitIntentPath(instance.rootDir, "forget-note")), "the cut-short Forget waits to be finished");
	}
	/** A page folded into a note, the note then edited by hand, then that Memorize undone: the note keeps its edit and its page comes back. Returns the note's id. */
	async function foldEditUndo(roomId: string, page: string, edited: string): Promise<string> {
		converse(roomId, `c_${roomId}_0001`, "Hello there.");
		remember(roomId, `c_${roomId}_0001`, "The vendor", [page]);
		const save = await memorizeInProcess(roomId);
		absorb.resetAbsorbRunsForTests();
		const folded = store.loadMemoryDocument(roomId).doc.topics.flatMap((topic) => topic.entries).find((entry) => codesIn(entry.text).some((code) => page.includes(code)));
		assert(folded, "the Memorize made a note from the page");
		const load = store.loadMemoryDocument(roomId);
		store.writeMemoryDocument(roomId, entries.applyUserEdit(load.doc, { op: "edit", id: folded.id, text: edited }).doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: folded.id });
		(await import("../src/memory-undo.js")).undoMemorySave(roomId, save);
		const current = fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8");
		assert(current.includes(edited.replace(/^- /, "")) && codesIn(page).every((code) => current.includes(code)), "the note keeps its edit and its page is back");
		return folded.id;
	}
	// A Forget cut short right before the notes file, on a note a Memorize made from a page and Undo then gave the page back.
	const lateRoom = createRoom("Late cut room");
	const lateNote = await foldEditUndo(lateRoom, `- The vendor code is ${LATE_P}.`, `- The vendor code is ${LATE_H}.`);
	await forgetCutBeforeNotes(lateRoom, lateNote);
	// While its intent waits: what the room's file tools reach of it, its permissions beside the notes file's, and a
	// temporary file of it a kill left before its rename, holding the note's words.
	const lateCommitDir = path.dirname((await import("../src/memory-commit.js")).commitIntentPath(path.join(agentsRoot, lateRoom), "forget-note"));
	const lateIntent = path.join(lateCommitDir, "forget-note.json");
	const lateIntentReach = await (async () => {
		const policyMod = await import("../src/persistent-room-workspace-policy.js");
		const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
		const folder = path.join(tempHome, "Rooms", "Tools room");
		fs.mkdirSync(folder, { recursive: true });
		const policy = policyMod.createPersistentRoomCapabilityPolicy({ agentId: lateRoom, conversationId: "c_tools", repoRoot, root: folder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		const tools = new Map(createPersistentRoomWorkspaceTools(policy, { asksNothing: () => true }).map((tool) => [String(tool.name), tool]));
		const reach: string[] = [];
		for (const [name, params] of [["read", { path: lateIntent }], ["ls", { path: lateCommitDir }], ["find", { path: lateCommitDir, pattern: "*" }], ["grep", { path: lateCommitDir, pattern: LATE_H }]] as const) {
			const tool = tools.get(name);
			if (!tool) continue;
			try {
				const result: any = await tool.execute(`call-${name}`, params as any, undefined, undefined, undefined as any);
				const text = (result?.content ?? []).map((part: any) => part.text ?? "").join("");
				if (text.includes("forget-note") || text.includes(LATE_H)) reach.push(`${name} reached it`);
			} catch {
				// Refused: what the row wants.
			}
		}
		// Its allowed neighbour: a file in the folder the room was given.
		fs.writeFileSync(path.join(folder, "given.txt"), "given words\n");
		let givenRead = false;
		try {
			const result: any = await tools.get("read")!.execute("call-given", { path: path.join(folder, "given.txt") } as any, undefined, undefined, undefined as any);
			givenRead = (result?.content ?? []).some((part: any) => String(part.text ?? "").includes("given words"));
		} catch {
			givenRead = false;
		}
		fs.rmSync(folder, { recursive: true, force: true });
		return { givenRead, tried: [...tools.keys()].filter((name) => ["read", "ls", "find", "grep"].includes(name)).length, reach };
	})();
	// portability-ok: the row compares these modes only off Windows.
	const lateIntentModes = { intent: fs.statSync(lateIntent).mode & 0o777, notes: fs.statSync(path.join(agentsRoot, lateRoom, "L1b", "current.md")).mode & 0o777 };
	fs.writeFileSync(path.join(lateCommitDir, "forget-note.json.tmp-1-1"), `{"scope":"${LATE_H}"}`, { mode: 0o600 });
	// The same note and page, for a Forget that can't finish and is sent again, and an edit, before it can.
	const heldRoom = createRoom("Held room");
	const heldNote = await foldEditUndo(heldRoom, `- The vendor code is ${HELD_P}.`, `- The vendor code is ${HELD_H}.`);
	// The same, with a note of the same words left, a memory file opening with spaces, and a conversation started on it.
	const lateTwinRoom = createRoom("Late cut twin room");
	const lateTwinNote = await foldEditUndo(lateTwinRoom, `- The vendor code is ${LATE_TWIN_P}.`, `- The vendor code is ${LATE_TWIN_H}.`);
	const lateTwinKept = addNote(lateTwinRoom, "Office", `- The vendor code is ${LATE_TWIN_H}.`);
	const lateTwinCurrent = path.join(agentsRoot, lateTwinRoom, "L1b", "current.md");
	fs.writeFileSync(lateTwinCurrent, `  \n${fs.readFileSync(lateTwinCurrent, "utf-8")}`);
	converse(lateTwinRoom, "c_late_twin_0002", "Hello again.");
	assert(startTextOf(lateTwinRoom, "c_late_twin_0002").text.includes(LATE_TWIN_P), "the conversation's start text holds the page's code");
	await forgetCutBeforeNotes(lateTwinRoom, lateTwinNote);
	const itemsPieces = path.join(agentsRoot, itemsRoom, "runtime", "pi-sessions");
	const itemsStart = fs.readdirSync(itemsPieces).find((name) => name.endsWith(".boot-prompt.txt"))!;
	fs.copyFileSync(path.join(itemsPieces, itemsStart), path.join(itemsPieces, "c_items_0099.boot-prompt.txt"));
	// An email address in lowercase, in a note added by hand, another note and a waiting page; one more note holds none.
	const emailRoom = createRoom("Email room");
	addNote(emailRoom, "Billing", `- Invoices go to ${EMAIL}.`);
	addNote(emailRoom, "Contacts", `- Ask ${EMAIL} about the March invoice.`);
	addNote(emailRoom, "Contacts", "- The office opens at nine.");
	converse(emailRoom, "c_email_0001", `Send the receipts to ${EMAIL} too.`);
	remember(emailRoom, "c_email_0001", "Receipts", [`- Send the receipts to ${EMAIL} too.`]);
	// The page and the fold both open with the name; another note of the room writes it mid-sentence.
	const openingRoom = createRoom("Opening name room");
	converse(openingRoom, "c_opening_0001", `${OPENING_NAME} is the packaging supplier.`);
	remember(openingRoom, "c_opening_0001", "Suppliers", [`- ${OPENING_NAME} is the packaging supplier.`]);
	await memorizeInProcess(openingRoom);
	addNote(openingRoom, "Orders", `- We order boxes from ${OPENING_NAME}.`);
	// A Memorize saved before the change log: its change file is taken away, so only its record and copies say which
	// page the note came from.
	const legacyRoom = createRoom("Legacy room");
	const legacyCode = "KLEGCODE-1011";
	converse(legacyRoom, "c_legacy_0001", `The legacy code ${legacyCode} came up.`);
	remember(legacyRoom, "c_legacy_0001", "The legacy code", [`- The legacy code ${legacyCode} came up.`, "- The weather was fine."]);
	const legacySave = await memorizeInProcess(legacyRoom);
	fs.rmSync(path.join(agentsRoot, legacyRoom, "L1b", "archive", "changes", `${legacySave}.json`));
	// The same, with an older note holding the code before that Memorize: ticked, it is no reason to miss the page.
	const legacyRepeatRoom = createRoom("Legacy repeat room");
	const legacyRepeatCode = "KLEGRCODE-1012";
	addNote(legacyRepeatRoom, "Orders", `- The old order ${legacyRepeatCode} was late.`);
	converse(legacyRepeatRoom, "c_legacy_repeat_0001", `The legacy code ${legacyRepeatCode} came up.`);
	remember(legacyRepeatRoom, "c_legacy_repeat_0001", "The legacy code", [`- The legacy code ${legacyRepeatCode} came up.`, "- The weather was fine."]);
	const legacyRepeatSave = await memorizeInProcess(legacyRepeatRoom);
	fs.rmSync(path.join(agentsRoot, legacyRepeatRoom, "L1b", "archive", "changes", `${legacyRepeatSave}.json`));
	// A Review first read still being made when Forget comes.
	const firstReadRoom = createRoom("Race first read");
	const firstReadCode = "KFRCODE-1007";
	addNote(firstReadRoom, "Race", `- The race code is ${firstReadCode}.`);

	const serverEnv = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
	server = startSmokeServer({ env: serverEnv });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 30_000);

	// --- 1. Planted codes ------------------------------------------------------------------------

	const codesRoot = path.join(agentsRoot, codes);
	let noteId = "";
	/** Remember on the room's open conversation, as the page asks for it. */
	async function startRemember(roomId: string, conversationId: string): Promise<void> {
		const asked = await api(`${room(roomId)}/checkpoint/propose`, "POST", { conversationId, density: "standard", rememberText: "", background: true, items: [] });
		assert(asked.status === 200 || asked.status === 202, `Remember starts, got ${asked.status} ${JSON.stringify(asked.body).slice(0, 200)}`);
	}
	const rememberRead = (roomId: string, conversationId: string) => pollUntil(() => api(`${room(roomId)}/checkpoint/progress?conversationId=${conversationId}`).then((answer) => answer.body), (body) => Boolean(body?.state) && body.state !== "reading", "the Remember");
	const rememberResult = (roomId: string, conversationId: string) => api(`${room(roomId)}/checkpoint/result?conversationId=${conversationId}`);
	const saveRemember = (roomId: string, proposal: any) => api(`${room(roomId)}/checkpoint/approve`, "POST", { conversationId: proposal.conversationId, model: MODEL, density: proposal.density, proposal, approvedRecentContext: proposal.proposedRecentContext });

	// On the server: the conversation the first Remember opened starts and reads V; a Remember with nothing to keep
	// closes it; a hand edit makes the note H; the conversation that Remember opened starts and reads H.
	let openConversation = "";
	await row("the closed conversation read the note's earlier wording when it started", async () => {
		const first = await Live.open(codes, closedConversation);
		await first.turn("Hello.");
		first.close();
		assert(seen.filter((call) => call.kind === "chat").at(-1)?.system.includes(V), "the conversation's start text holds V");
		rememberCodes = [];
		await startRemember(codes, closedConversation);
		await rememberRead(codes, closedConversation);
		rememberCodes = null;
		const proposal = (await rememberResult(codes, closedConversation)).body;
		assert(proposal?.proposedRecentContext, `Remember has a page, got ${JSON.stringify(proposal).slice(0, 200)}`);
		const saved = await saveRemember(codes, proposal);
		assert(saved.status === 200, `the Remember saves, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 300)}`);
		openConversation = String(saved.body.postCheckpoint.activeThreadId);
		const vNote = await noteHolding(codes, V);
		const edited = await api(`${room(codes)}/memory/entries/${vNote.id}`, "PUT", { text: `- The vendor code is ${H}.\n\n- ${S}` });
		assert(edited.status === 200, `the hand edit saves, got ${edited.status} ${JSON.stringify(edited.body).slice(0, 200)}`);
	});

	await row("the planted codes are where the saves put them, before the Forget", async () => {
		const note = await noteHolding(codes, H);
		noteId = note.id;
		assert(filesHolding([P]).some((file) => file.includes("/L1b/archive/")), `P sits in the archive, got ${filesHolding([P]).join(", ")}`);
		assert(filesHolding([V]).length > 0, "V sits in the copies and change rows");
		const closedStart = fs.readdirSync(path.join(codesRoot, "runtime", "pi-sessions")).filter((name) => name.startsWith(closedConversation) && name.endsWith(".boot-prompt.txt")).map((name) => fs.readFileSync(path.join(codesRoot, "runtime", "pi-sessions", name), "utf-8")).join("\n");
		assert(closedStart.includes(V), "the closed conversation read V in its start text");
	});

	/** One turn that asks memory_recall: the request with the start text, then the one that carries the tool's answer. */
	async function recallTurn(text: string): Promise<Seen[]> {
		await live!.turn(text);
		const first = seen.findIndex((call) => call.kind === "chat" && call.turnUser.includes(text));
		const answered = seen.slice(first).find((call) => call.kind === "chat" && call.tool);
		assert(first >= 0 && answered, `the turn asked memory_recall, got ${JSON.stringify(seen.slice(Math.max(first, 0)).map((call) => call.kind))}`);
		return [seen[first], answered];
	}

	await row("the open conversation and memory_recall read the note", async () => {
		live = await Live.open(codes, openConversation);
		const turn = await recallTurn(`RECALL ${H} before`);
		assert([P, V, H].some((code) => turn[0]?.system.includes(code)), "the open conversation's start text holds the note");
		assert(turn[0]?.system.includes(`- ${S}`), "the open conversation's start text holds the note's short line");
		assert(turn[1]?.tool.includes("[MEMORY RECALL") && turn[1].tool.includes(H), `memory_recall finds H, got ${turn[1]?.tool.slice(0, 300)}`);
		// Her first answer here gives the waiting summary its first call, which the provider refuses: it still waits when Memorize reads the room.
		await pollUntil(async () => seen.some((call) => call.kind === "summaries" && call.ended), (tried) => tried, "the waiting summary's first try");
	});

	await row("Memorize's and Review's first reads, and a turn typed about one, hold the note before the Forget", async () => {
		const memorize = await api(`${room(codes)}/absorb/assess`, "POST", {});
		assert(memorize.status === 200, `Memorize's first read answers, got ${memorize.status} ${JSON.stringify(memorize.body).slice(0, 200)}`);
		const turn = await api(`${room(codes)}/absorb/discuss`, "POST", { source: memorize.body.source, assessmentMarkdown: memorize.body.assessmentMarkdown, messages: [], userMessage: `Keep ${H} for sure.` });
		assert(turn.status === 200, `the discussion answers, got ${turn.status} ${JSON.stringify(turn.body).slice(0, 200)}`);
		const reviewRead = await api(`${room(codes)}/review/assess`, "POST", {});
		assert(reviewRead.status === 200 && String(reviewRead.body.assessmentMarkdown).includes(H), `Review's first read names H, got ${reviewRead.status} ${JSON.stringify(reviewRead.body).slice(0, 300)}`);
		const kept = ["memorize", "review"].map((kind) => fs.readFileSync(path.join(codesRoot, "runtime", `${kind}-discussion.json`), "utf-8"));
		assert(kept.every((text) => text.includes(H)), "both kept first reads hold H on disk");
	});

	await row("while an answer runs, Forget waits with the sheet's line; then the note goes", async () => {
		assert(live, "the open conversation is live");
		hold("chat");
		const before = live.ended();
		live.send("One more thing.");
		await heldNow("chat");
		let listing: { status: number; body: any };
		let refused: { status: number; body: any };
		try {
			listing = await api(`${room(codes)}/memory/entries/${noteId}/forget`);
			refused = await api(`${room(codes)}/memory/entries/${noteId}/forget`, "POST", { alsoIds: [], requestId: "forget-while-answering" });
		} finally {
			release("chat");
			await live.waitFor(() => live!.ended() > before, "the held answer's end");
			await live.idle();
		}
		// Behind this answer the reply for the waiting summary takes nothing, so its lines are left out to Archived notes: a save that tells the page
		// as well, before the Forget's is counted.
		await pollUntil(() => api(`${room(codes)}/memory/entries`).then((answer) => (answer.status === 200 ? (answer.body?.summaries ?? []).length : -1)), (left) => left === 0, "the waiting summary filed");
		await live.waitFor((frame) => frame.type === "memory_changed", "the filing's memory_changed");
		const toldBefore = live.frames.filter((frame) => frame.type === "memory_changed").length;
		assert(listing.status === 200 && listing.body?.readOnly === true, `the sheet's listing says an answer runs, got ${JSON.stringify(listing.body).slice(0, 200)}`);
		// The note was folded from a conversation whose page still waits, and edited by hand since: it still came from a chat.
		assert(listing.body?.fromChat === true, "a note from a chat, edited by hand since, still says the chat it came from stays");
		assert(refused.body?.code === "memory_room_busy", `Forget waits for the answer, got ${refused.status} ${JSON.stringify(refused.body).slice(0, 200)}`);
		const done = await api(`${room(codes)}/memory/entries/${noteId}/forget`, "POST", { alsoIds: [], requestId: "forget-codes-note" });
		assert(done.status === 200 && done.body?.forgotten?.includes(noteId), `the note goes once the answer ended, got ${done.status} ${JSON.stringify(done.body).slice(0, 200)}`);
		// The room's open page is told to read its memory again, and the message names the room and nothing of the note.
		await live.waitFor(() => live!.frames.filter((frame) => frame.type === "memory_changed").length > toldBefore, "the memory_changed message");
		const told = live.frames.filter((frame) => frame.type === "memory_changed");
		assert(told.length === toldBefore + 1 && told.every((frame) => JSON.stringify(frame) === JSON.stringify({ type: "memory_changed", agentId: codes })), `one memory_changed with the room alone, got ${JSON.stringify(told.slice(toldBefore))}`);
	});

	await row("after the Forget, no file but the conversations' own holds P, V or H", async () => {
		const left = filesHolding([P, V, H, S]);
		assert(left.length === 0, `the note's words stayed in ${left.join(", ")}`);
		assert(conversationFilesHolding(P, codes).length > 0, "the conversation it came from keeps its words (until a Forget of the message)");
	});

	await row("the page the note was folded from keeps another note's code in a sentence of its own", async () => {
		// The folding save's own row for the page, not the other note's rows in the same file.
		const log = JSON.parse(fs.readFileSync(path.join(codesRoot, "L1b", "archive", "changes", `${foldingSave}.json`), "utf-8"));
		const pageRow = (log.changes ?? []).find((row: any) => row?.what === "page" && row.before && !row.after);
		assert(pageRow && String(pageRow.before.text).includes(O), `the folded page's row keeps O, got ${JSON.stringify(pageRow).slice(0, 300)}`);
	});

	await row("History says a note was forgotten, with none of its words", async () => {
		const history = await api(`${room(codes)}/memory/history`);
		assert(history.status === 200, `History answers, got ${history.status}`);
		const text = JSON.stringify(history.body);
		assert((history.body.history ?? []).some((event: any) => event.kind === "forget"), "History has the Forget's line");
		assert(![P, V, H].some((code) => text.includes(code)), "History shows none of the note's words");
		assert(FORGOTTEN_NOTE_HISTORY_LINE === "A note was forgotten", "the line the page shows for it");
		const events = (history.body.history ?? []) as any[];
		const allForgotten = events.filter((event) => event.changes?.length && event.changes.every((change: any) => change.forgotten));
		assert(allForgotten.length > 0, "a save whose every row was forgotten is in History");
	});

	await row("the open conversation's next request reads no code, and memory_recall finds none", async () => {
		assert(live, "the open conversation is live");
		const turn = await recallTurn(`RECALL ${H} after`);
		assert(![P, V, H].some((code) => turn[0]?.system.includes(code)), "the start text holds no code after the Forget");
		assert(!turn[0]?.system.includes(S), "the start text holds none of the note's short line after the Forget");
		assert(turn[1]?.tool.includes("[MEMORY RECALL") || /no (matching )?rows|nothing/i.test(turn[1]?.tool ?? ""), `memory_recall answered, got ${turn[1]?.tool.slice(0, 300)}`);
		// The tool's answer names the query it was asked for; that echo is the person's own words.
		const found = turn[1]?.tool.split(`"${H}"`).join("") ?? "";
		assert(![P, V, H].some((code) => found.includes(code)), `memory_recall finds none of the note's words, got ${turn[1]?.tool.slice(0, 600)}`);
	});

	// --- 2. Sent again, and ids -------------------------------------------------------------------

	await row("the same Forget sent again erases nothing more, and the next note takes another id", async () => {
		const records = () => fs.readdirSync(path.join(codesRoot, "events", "memory-edit")).filter((name) => JSON.parse(fs.readFileSync(path.join(codesRoot, "events", "memory-edit", name), "utf-8")).kind === "forget").length;
		const before = records();
		assert(before === 1, `the Forget left one record, got ${before}`);
		const again = await api(`${room(codes)}/memory/entries/${noteId}/forget`, "POST", { alsoIds: [], requestId: "forget-codes-note" });
		assert(again.status === 200 && again.body?.forgotten?.includes(noteId), `the same Forget answers as the first, got ${again.status} ${JSON.stringify(again.body).slice(0, 200)}`);
		assert(records() === before, `no second record, got ${records()} for ${before}`);
		const added = await api(`${room(codes)}/memory/entries`, "POST", { kind: "fact", topic: "Codes", newTopic: false, text: "A new note after the Forget." });
		assert(added.status === 200 && added.body?.entry?.id && added.body.entry.id !== noteId, `the new note takes another id, got ${JSON.stringify(added.body?.entry?.id)}`);
		const number = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
		assert(number(added.body.entry.id) > number(noteId), `the new id is past the erased one: ${added.body.entry.id} after ${noteId}`);
	});

	await row("an erased id is never given out again, even by a notes file without its counter line", async () => {
		assert((await forget(idRoom, newestId)).status === 200, "Forget answers");
		const notesFile = path.join(agentsRoot, idRoom, "L1b", "current.md");
		const text = fs.readFileSync(notesFile, "utf-8");
		assert(/<!-- entries: next=\d+ -->/.test(text), "the notes file has its counter line");
		fs.writeFileSync(notesFile, text.replace(/^<!-- entries: next=\d+ -->\r?\n/m, ""));
		const added = await api(`${room(idRoom)}/memory/entries`, "POST", { kind: "fact", topic: "Ids", newTopic: false, text: "A note after the Forget." });
		const number = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
		assert(added.status === 200 && number(added.body?.entry?.id ?? "") > number(newestId), `the new id is past the erased one: ${added.body?.entry?.id} after ${newestId}`);
	});

	// --- 3. Undo -----------------------------------------------------------------------------------

	await row("Undo of an erased row is refused with one line; Undo of the folding save goes back note by note", async () => {
		const one = await api(`${room(codes)}/memory/undo`, "POST", { saveId: foldingSave, note: noteId });
		assert(one.status === 409 && one.body?.code === "memory_undo_forgotten" && /^This note was deleted on .+, so Undo can't bring it back\.$/.test(one.body?.error), `one row's Undo is refused with its line, got ${one.status} ${JSON.stringify(one.body).slice(0, 200)}`);
		const whole = await api(`${room(codes)}/memory/undo`, "POST", { saveId: foldingSave });
		assert(whole.status === 200, `the whole save goes back, got ${whole.status} ${JSON.stringify(whole.body).slice(0, 300)}`);
		assert(![P, V, H].some((code) => JSON.stringify(whole.body).includes(code)), "its answer holds none of the words");
		const notesNow = await api(`${room(codes)}/memory/entries`);
		assert(!(notesNow.body.topics ?? []).flatMap((topic: any) => topic.entries).some((entry: any) => String(entry.text).includes(O)), "the folding save's other note went back with it");
		assert(filesHolding([P, V, H]).length === 0, `Undo brought words back: ${filesHolding([P, V, H]).join(", ")}`);
	});

	await row("Memorize after that Undo brings back no P, and the other note's code again", async () => {
		const assessed = await api(`${room(codes)}/absorb/assess`, "POST", {});
		assert(assessed.status === 200, `the first read answers, got ${assessed.status} ${JSON.stringify(assessed.body).slice(0, 200)}`);
		const proposed = await api(`${room(codes)}/absorb/propose`, "POST", { assessmentMarkdown: assessed.body.assessmentMarkdown });
		assert(proposed.status === 202, `Memorize starts, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 200)}`);
		const run = await pollUntil(() => api(`${room(codes)}/absorb/runs/${proposed.body.runId}`).then((answer) => answer.body), (body) => !["prepass", "folding", "budget"].includes(body?.state), "the Memorize");
		assert(run.state === "ready", `the Memorize is ready, got ${run.state}`);
		const saved = await api(`${room(codes)}/absorb/approve`, "POST", { runId: proposed.body.runId });
		assert(saved.status === 200, `the Memorize saves, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		assert(filesHolding([P, V, H]).length === 0, `the Memorize brought words back: ${filesHolding([P, V, H]).join(", ")}`);
		await noteHolding(codes, O);
	});

	(live as Live | null)?.close();
	live = null;

	// --- 4. Delete for good ----------------------------------------------------------------------------

	await row("Delete for good keeps no words in its event record", async () => {
		assert((await api(`${room(deleting)}/memory/entries/${deletedId}`, "DELETE")).status === 200, "the note goes to the archive");
		const gone = await api(`${room(deleting)}/memory/archive/${deletedId}`, "DELETE");
		assert(gone.status === 200, `the archived note is deleted for good, got ${gone.status}`);
		const events = path.join(agentsRoot, deleting, "events");
		const holding = filesHolding([D], events);
		assert(holding.length === 0, `an event record keeps the deleted words: ${holding.join(", ")}`);
	});

	/** The archive's Delete as the page sends it, then the walk: no file of the room but its conversations' holds a wording. */
	async function archiveDeleteErases(key: keyof typeof archiveDeletes): Promise<void> {
		const roomId = archiveDeletes[key];
		const ids = archiveDeleteIds[key];
		for (const id of ids) {
			const note = (await api(`${room(roomId)}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.id === id);
			if (note?.status === "done") continue;
			assert((await api(`${room(roomId)}/memory/entries/${id}`, "DELETE")).status === 200, `the note ${id} goes to the archive`);
		}
		const gone = key === "settings" ? await api(`${room(roomId)}/memory/archive/${ids[0]}`, "DELETE") : await api(`${room(roomId)}/memory/archive/delete`, "POST", { ids });
		assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding(archiveCodes[key], path.join(agentsRoot, roomId));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
		assert(conversationFilesHolding(archiveCodes[key][0], roomId).length > 0, "what was said in the conversation stays there");
		await noteHolding(roomId, ARCHIVE_KEPT);
		const history = await api(`${room(roomId)}/memory/history`);
		assert(history.status === 200 && !archiveCodes[key].some((code) => JSON.stringify(history.body).includes(code)), "History keeps none of the deleted words");
		const words = memoryChangeListRows(history.body.history ?? []).map((each) => each.words);
		const said = ids.length === 1 ? "Deleted an archived note" : `Deleted ${ids.length} archived notes`;
		assert(words[0] === said, `History's newest row says ${said}, got ${JSON.stringify(words.slice(0, 3))}`);
		// The note's earlier rows say it was deleted, with none of its words.
		const earlier = (history.body.history ?? []).flatMap((event: any) => event.changes ?? []).filter((change: any) => change.forgotten).map((change: any) => memoryChangeWords(change));
		assert(earlier.length > 0 && earlier.every((line: string) => line === NOTE_LATER_DELETED_LINE), `the note's earlier rows say ${NOTE_LATER_DELETED_LINE}, got ${JSON.stringify(earlier)}`);
	}

	await row("the archive's Delete of one note leaves no file but the conversations' own holding any wording it had", async () => {
		await archiveDeleteErases("one");
	});

	await row("the archive's Delete all, an archived note and a ticked one, leaves no file but the conversations' own holding any of their wordings", async () => {
		await archiveDeleteErases("all");
	});

	await row("Room settings' archive Delete leaves no file but the conversations' own holding any wording the note had", async () => {
		await archiveDeleteErases("settings");
	});

	await row("deleting an archived note leaves its older text, brought back from the archive, in the notes", async () => {
		assert((await api(`${room(versionRoom)}/memory/entries/${versionNote}`, "DELETE")).status === 200, "the note goes to the archive");
		const back = await api(`${room(versionRoom)}/memory/archive/${versionNote}-v1/restore`, "POST");
		assert(back.status === 200, `the older text comes back, got ${back.status} ${JSON.stringify(back.body).slice(0, 200)}`);
		const gone = await api(`${room(versionRoom)}/memory/archive/delete`, "POST", { ids: [versionNote] });
		assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const kept = await noteHolding(versionRoom, VERSION_LIVE);
		assert(kept.id === `${versionNote}-v1`, `the note brought back stays, got ${kept.id}`);
		assert(!(await api(`${room(versionRoom)}/memory/archive?limit=50`)).body.entries.some((entry: any) => entry.id === versionNote), "the archived note is out of the archive");
		const left = filesHolding([VERSION_GONE], path.join(agentsRoot, versionRoom));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
	});

	for (const key of ["delete", "forget"] as const) {
		await row(key === "delete" ? "deleting a note's older text from the archive takes its words from the note's rows, and the note's own archived row stays" : "Forget on an older text brought back from the archive takes its words from the note's rows, and the note's own archived row stays", async () => {
			const roomId = olderRooms[key];
			const [older, newer] = olderCodes[key];
			const note = olderNotes[key];
			assert((await api(`${room(roomId)}/memory/entries/${note}`, "DELETE")).status === 200, "the note goes to the archive");
			if (key === "delete") {
				const gone = await api(`${room(roomId)}/memory/archive/delete`, "POST", { ids: [`${note}-v1`] });
				assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			} else {
				assert((await api(`${room(roomId)}/memory/archive/${note}-v1/restore`, "POST")).status === 200, "the older text comes back");
				const done = await forget(roomId, `${note}-v1`);
				assert(done.status === 200, `Forget answers, got ${done.status} ${JSON.stringify(done.body).slice(0, 200)}`);
			}
			const left = filesHolding([older], path.join(agentsRoot, roomId));
			assert(left.length === 0, `the older text stayed in ${left.join(", ")}`);
			const archive = (await api(`${room(roomId)}/memory/archive?limit=50`)).body.entries;
			assert(archive.some((entry: any) => entry.id === note && String(entry.text).includes(newer)), `the note's own archived row stays, got ${JSON.stringify(archive).slice(0, 300)}`);
		});
	}

	await row("deleting the archived older text of a note in use takes only the older words from its edit row, which keeps the words in use", async () => {
		const roomDir = path.join(agentsRoot, inUseOlderRoom);
		const changes = path.join(roomDir, "L1b", "archive", "changes");
		assert(filesHolding([IN_USE_OLDER], changes).some((file) => filesHolding([IN_USE_NEWER], changes).includes(file)), "the edit's change row holds both wordings before the Delete");
		const gone = await api(`${room(inUseOlderRoom)}/memory/archive/delete`, "POST", { ids: [`${inUseOlderNote}-v1`] });
		assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([IN_USE_OLDER], roomDir);
		assert(left.length === 0, `the older text stayed in ${left.join(", ")}`);
		assert((await noteHolding(inUseOlderRoom, IN_USE_NEWER)).id === inUseOlderNote, "the note stays in use");
		assert(filesHolding([IN_USE_NEWER], changes).length > 0, "the edit's change row still holds the words in use");
		// History never says the note itself was deleted: it is still in use.
		const history = await api(`${room(inUseOlderRoom)}/memory/history`);
		const erased = (history.body.history ?? []).flatMap((event: any) => event.changes ?? []).filter((change: any) => change.forgotten).map((change: any) => memoryChangeWords(change));
		assert(erased.length > 0 && erased.every((line: string) => line === EARLIER_WORDS_DELETED_LINE), `History's rows whose earlier words went say ${EARLIER_WORDS_DELETED_LINE}, got ${JSON.stringify(erased)}`);
	});

	// A note in use with its older text archived: a run's changes waiting for her pick on it, one holding the older
	// words and one the words in use.
	const heldUseRoom = createRoom("Archive delete older text with held changes");
	const [HELD_USE_OLDER, HELD_USE_NEWER, HELD_USE_RUN] = ["ADOLDCODE-3601", "ADNEWCODE-3602", "ADRUNCODE-3603"];
	const heldUseNote = addNote(heldUseRoom, "Old", `- The rack code is ${HELD_USE_OLDER}.`);
	changeNote(heldUseRoom, { op: "edit", id: heldUseNote, text: `- The rack code is ${HELD_USE_NEWER}.` });
	store.appendArchive(heldUseRoom, [{ entry: { id: `${heldUseNote}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The rack code is ${HELD_USE_OLDER}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	await row("deleting the archived older text of a note in use takes the waiting run change that holds the older words; the one holding the words in use stays", async () => {
		const roomDir = path.join(agentsRoot, heldUseRoom);
		const { readHeldChanges: heldRunChanges } = await import("../src/memory-apply.js");
		const side = (text: string) => ({ topic: "Old", section: "Deep Memory", entry: { id: heldUseNote, kind: "fact", saved: "2026-12-01", pinned: false, text } });
		const waiting = (runId: string, hers: string) => ({ id: `held_${runId}`, runKind: "memorize", runId, noteId: heldUseNote, readAt: "2026-12-01T00:00:00.000Z", heldAt: "2026-12-01T00:00:01.000Z", unseen: true, hers: side(hers), run: side(`- The rack code is ${HELD_USE_RUN}.`), why: "changed-since" });
		fs.writeFileSync(path.join(roomDir, "runtime", "memory-held.json"), JSON.stringify({ schemaVersion: 1, held: [waiting("run_in_use", `- The rack code is ${HELD_USE_NEWER}.`), waiting("run_older", `- The rack code is ${HELD_USE_OLDER}.`)], answered: [] }));
		assert(heldRunChanges(heldUseRoom).length === 2, "both run changes wait for her pick before the Delete");
		const gone = await api(`${room(heldUseRoom)}/memory/archive/delete`, "POST", { ids: [`${heldUseNote}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([HELD_USE_OLDER], roomDir);
		const stillWaiting = heldRunChanges(heldUseRoom).map((change) => change.runId);
		const wrong = [
			...(left.length > 0 ? [`the older text stayed in ${left.join(", ")}`] : []),
			...(stillWaiting.join() !== "run_in_use" ? [`only the run change on the words in use still waits for her pick, got ${JSON.stringify(stillWaiting)}`] : []),
		];
		assert(wrong.length === 0, wrong.join("; "));
		assert((await noteHolding(heldUseRoom, HELD_USE_NEWER)).id === heldUseNote, "the note stays in use");
	});

	// An archived note whose older text was brought back in its place: a run's change to the archived note, waiting
	// with hers empty since she took it out, and one to the older text now in use.
	const heldGoneRoom = createRoom("Archive delete note with held change and older text in use");
	const [HELD_GONE_TEXT, HELD_GONE_OLDER, HELD_GONE_RUN, HELD_GONE_RUN_LIVE] = ["AGNOTECODE-3701", "AGOLDCODE-3702", "AGRUNCODE-3703", "AGLIVECODE-3704"];
	const heldGoneNote = addNote(heldGoneRoom, "Old", `- The hatch code is ${HELD_GONE_TEXT}.`);
	store.appendArchive(heldGoneRoom, [{ entry: { id: `${heldGoneNote}-v1`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The hatch code is ${HELD_GONE_OLDER}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	await row("deleting an archived note whose older text is in use takes the run's change waiting on that note; one on the older text stays", async () => {
		const roomDir = path.join(agentsRoot, heldGoneRoom);
		const { readHeldChanges: heldRunChanges } = await import("../src/memory-apply.js");
		assert((await api(`${room(heldGoneRoom)}/memory/entries/${heldGoneNote}`, "DELETE")).status === 200, "the note goes to the archive");
		const back = await api(`${room(heldGoneRoom)}/memory/archive/${heldGoneNote}-v1/restore`, "POST");
		assert(back.status === 200, `the older text comes back, got ${back.status} ${JSON.stringify(back.body).slice(0, 200)}`);
		const side = (id: string, text: string) => ({ topic: "Old", section: "Deep Memory", entry: { id, kind: "fact", saved: "2026-12-01", pinned: false, text } });
		const waiting = (runId: string, noteId: string, hers: string | null, run: string) => ({ id: `held_${runId}`, runKind: "memorize", runId, noteId, readAt: "2026-12-01T00:00:00.000Z", heldAt: "2026-12-01T00:00:01.000Z", unseen: true, hers: hers === null ? null : side(noteId, hers), run: side(noteId, run), why: "changed-since" });
		fs.writeFileSync(path.join(roomDir, "runtime", "memory-held.json"), JSON.stringify({ schemaVersion: 1, held: [waiting("run_taken_out", heldGoneNote, null, `- The hatch code is ${HELD_GONE_RUN}.`), waiting("run_in_use", `${heldGoneNote}-v1`, `- The hatch code is ${HELD_GONE_OLDER}.`, `- The hatch code is ${HELD_GONE_RUN_LIVE}.`)], answered: [] }));
		assert(heldRunChanges(heldGoneRoom).length === 2, "both run changes wait for her pick before the Delete");
		const gone = await api(`${room(heldGoneRoom)}/memory/archive/delete`, "POST", { ids: [heldGoneNote] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const stillWaiting = heldRunChanges(heldGoneRoom).map((change) => change.runId);
		assert(stillWaiting.join() === "run_in_use", `only the run change on the older text in use still waits for her pick, got ${JSON.stringify(stillWaiting)}`);
		const left = filesHolding([HELD_GONE_TEXT], roomDir);
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
		assert((await noteHolding(heldGoneRoom, HELD_GONE_OLDER)).id === `${heldGoneNote}-v1`, "the older text stays in use");
	});

	// An archived note whose newer older text was brought back in its place, and an older text of it she leaves archived.
	const keptOlderRoom = createRoom("Archive delete note with older text in use and one kept");
	const [KEPT_OLDER_GONE, KEPT_OLDER_LIVE, KEPT_OLDER_KEPT] = ["AKGONECODE-3801", "AKLIVECODE-3802", "AKKEPTCODE-3803"];
	const keptOlderNote = addNote(keptOlderRoom, "Old", `- The rack code is ${KEPT_OLDER_GONE}.`);
	store.appendArchive(keptOlderRoom, [
		{ entry: { id: `${keptOlderNote}-v1`, kind: "fact", saved: "2026-11-02", pinned: false, text: `- The rack code is ${KEPT_OLDER_LIVE}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" },
		{ entry: { id: `${keptOlderNote}-v2`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The rack code is ${KEPT_OLDER_KEPT}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" },
	]);
	await row("deleting an archived note whose older text is in use leaves another older text of it she didn't tick in the archive", async () => {
		const roomDir = path.join(agentsRoot, keptOlderRoom);
		assert((await api(`${room(keptOlderRoom)}/memory/entries/${keptOlderNote}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(keptOlderRoom)}/memory/archive/${keptOlderNote}-v1/restore`, "POST")).status === 200, "the older text comes back");
		const gone = await api(`${room(keptOlderRoom)}/memory/archive/delete`, "POST", { ids: [keptOlderNote] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const archive = (await api(`${room(keptOlderRoom)}/memory/archive?limit=50`)).body.entries;
		assert(archive.some((entry: any) => entry.id === `${keptOlderNote}-v2` && String(entry.text).includes(KEPT_OLDER_KEPT)), `the older text she didn't tick stays in the archive, got ${JSON.stringify(archive).slice(0, 300)}`);
		assert(!archive.some((entry: any) => entry.id === keptOlderNote), "the archived note she ticked is out of the archive");
		const left = filesHolding([KEPT_OLDER_GONE], roomDir);
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
		assert((await noteHolding(keptOlderRoom, KEPT_OLDER_LIVE)).id === `${keptOlderNote}-v1`, "the older text stays in use");
	});

	// An archive from before ids were minted against it can hold two rows under one id: one is brought back and
	// reworded twice, so the id is in use, and the other is deleted from the archive, by its own Delete or with Delete
	// all. That row goes from the archive alone, as main deletes it: its words stay in the history and the copies, and
	// the note in use keeps every wording it had. Its card says so, and only once its id is in use; the Delete sends
	// back what its question said. When the note in use is archived after that question, the Delete would erase every
	// wording, both rows' included, so it is refused and nothing goes.
	for (const [at, [way, meanwhile]] of ([["one", false], ["all", false], ["one", true], ["all", true]] as const).entries()) {
		const twiceRoom = createRoom(`Archive delete note filed twice ${way}${meanwhile ? " archived meanwhile" : ""}`);
		const [TWICE_OLD, TWICE_MID, TWICE_NEW] = [`ATWICEOLD-39${at}1`, `ATWICEMID-39${at}3`, `ATWICENEW-39${at}2`];
		const twiceNote = addNote(twiceRoom, "Old", `- The yard code is ${TWICE_OLD}.`);
		const asked = `deleting the archived row of a note filed twice whose other row was brought back and reworded takes that row alone: its words stay where they were, and the note keeps every wording (${way === "one" ? "its Delete" : "Delete all"})`;
		const refused = `deleting the archived row of a note filed twice is refused when the note in use is archived after its question, and nothing goes (${way === "one" ? "its Delete" : "Delete all"})`;
		await row(meanwhile ? refused : asked, async () => {
			const roomDir = path.join(agentsRoot, twiceRoom);
			// The older archive's row, archived on a day of its own, then the note archived: Restore takes the newest row.
			store.appendArchive(twiceRoom, [{ entry: { id: twiceNote, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The yard code is ${TWICE_OLD}.` } as any, why: "user", topic: "Old", section: "Deep Memory", archived: "2026-11-02" }]);
			assert((await api(`${room(twiceRoom)}/memory/entries/${twiceNote}`, "DELETE")).status === 200, "the note goes to the archive");
			const rowsOf = async () => ((await api(`${room(twiceRoom)}/memory/archive?limit=50`)).body.entries as any[]).filter((entry) => entry.id === twiceNote);
			assert((await rowsOf()).length === 2, "the archive holds two rows under the note's id");
			assert((await rowsOf()).every((entry) => entry.idInUse === undefined), "while no note in use has the id, no row says its Delete leaves earlier versions");
			const back = await api(`${room(twiceRoom)}/memory/archive/${twiceNote}/restore`, "POST");
			assert(back.status === 200 && (await rowsOf()).length === 1, `one row comes back and one stays archived, got ${back.status} ${JSON.stringify(back.body).slice(0, 200)}`);
			for (const code of [TWICE_MID, TWICE_NEW]) {
				const reworded = await api(`${room(twiceRoom)}/memory/entries/${twiceNote}`, "PUT", { text: `- The yard code is ${code}.` });
				assert(reworded.status === 200, `the note brought back is reworded, got ${reworded.status} ${JSON.stringify(reworded.body).slice(0, 200)}`);
			}
			const archiveDir = path.join(roomDir, "L1b", "archive");
			const copiesHolding = (code: string) => filesHolding([code], archiveDir).filter((file) => !file.includes("/changes/") && path.basename(file) !== "entries.md");
			assert(copiesHolding(TWICE_MID).length > 0, "a copy holds the words between before the Delete");
			const said = (await rowsOf())[0]?.idInUse;
			// The archive's own rows, as filesHolding names files: from the home, with "/" on every system.
			const isArchiveRows = (file: string) => file.endsWith("/L1b/archive/entries.md");
			const oldHeld = filesHolding([TWICE_OLD], roomDir).filter((file) => !isArchiveRows(file));
			assert(oldHeld.some((file) => file.includes("/changes/")) && oldHeld.some((file) => !file.includes("/changes/")), `the archived row's words are in a change row and a copy before the Delete, got ${oldHeld.join(", ")}`);
			// The Delete sends back that its question said the row goes alone, as the page does.
			const deleteAsAsked = () => (way === "one" ? api(`${room(twiceRoom)}/memory/archive/${twiceNote}?inUse=1`, "DELETE") : api(`${room(twiceRoom)}/memory/archive/delete`, "POST", { ids: [twiceNote], inUse: [twiceNote] }));
			if (meanwhile) {
				const archivedElsewhere = await api(`${room(twiceRoom)}/memory/entries/${twiceNote}`, "DELETE");
				assert(archivedElsewhere.status === 200 && archivedElsewhere.body.alreadySaved === undefined, `the note in use is archived in another window, got ${archivedElsewhere.status} ${JSON.stringify(archivedElsewhere.body).slice(0, 300)}`);
				const holds = async (code: string) => (await rowsOf()).some((entry) => String(entry.text).includes(code));
				assert((await rowsOf()).length === 2 && await holds(TWICE_OLD) && await holds(TWICE_NEW), "the archive holds the older row and the note archived meanwhile, under one id");
				const late = await deleteAsAsked();
				assert(late.status === 409 && late.body.code === "memory_delete_changed", `the Delete asked before is refused, got ${late.status} ${JSON.stringify(late.body).slice(0, 200)}`);
				const stillHeld = new Set(filesHolding([TWICE_OLD], roomDir));
				const kept = [
					...(!(await holds(TWICE_OLD)) ? ["the older row stays in the archive"] : []),
					...oldHeld.filter((file) => !stillHeld.has(file)).map((file) => `the archived row's words stay in ${file}`),
					...(filesHolding([TWICE_MID], path.join(archiveDir, "changes")).length === 0 ? ["the edits' change rows still hold the note's earlier words"] : []),
					...(copiesHolding(TWICE_MID).length === 0 ? ["a copy still holds the note's earlier words"] : []),
					...(!(await holds(TWICE_NEW)) ? ["the note archived meanwhile stays in the archive with its words"] : []),
					...(filesHolding([TWICE_NEW], path.join(archiveDir, "changes")).length === 0 ? ["the change rows still hold the words archived meanwhile"] : []),
				];
				assert(kept.length === 0, kept.join("; "));
				return;
			}
			const gone = await deleteAsAsked();
			assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			assert((await rowsOf()).length === 0 && !filesHolding([TWICE_OLD], archiveDir).some(isArchiveRows), "the archived row is out of the archive");
			const stillHeld = new Set(filesHolding([TWICE_OLD], roomDir));
			const lost = oldHeld.filter((file) => !stillHeld.has(file));
			assert(lost.length === 0, `the archived row's words stay where they were, but left ${lost.join(", ")}`);
			assert((await noteHolding(twiceRoom, TWICE_NEW)).id === twiceNote, "the note in use stays, with its words");
			const own = [
				...(filesHolding([TWICE_NEW], path.join(archiveDir, "changes")).length === 0 ? ["the edit's change row still holds the words in use"] : []),
				...(filesHolding([TWICE_MID], path.join(archiveDir, "changes")).length === 0 ? ["the edits' change rows still hold the note's own earlier words"] : []),
				...(copiesHolding(TWICE_MID).length === 0 ? ["a copy still holds the note's own earlier words"] : []),
			];
			assert(own.length === 0, own.join("; "));
			assert(said === true, "the archived row under the id in use said its Delete leaves earlier versions");
		});
	}

	// The same older archive's row under the id in use, with words longer than the history keeps of a row deleted alone,
	// and the note's own older text with those words: once that older text is deleted, the history's shortened row goes too.
	const twinCutRoom = createRoom("Archive delete older text after its long twin row");
	const [CUT_HEAD, CUT_TAIL, CUT_NOW] = ["ACUTHEAD-4001", "ACUTTAIL-4002", "ACUTNOW-4003"];
	const twinCutWords = `- The pump code is ${CUT_HEAD}. ${"It sits behind the boiler and the fuse box in the cellar. ".repeat(4)}The tail code is ${CUT_TAIL}.`;
	const twinCutNote = addNote(twinCutRoom, "Old", twinCutWords);
	store.appendArchive(twinCutRoom, [{ entry: { id: twinCutNote, kind: "fact", saved: "2026-11-01", pinned: false, text: twinCutWords } as any, why: "user", topic: "Old", section: "Deep Memory", archived: "2026-11-02" }]);
	changeNote(twinCutRoom, { op: "edit", id: twinCutNote, text: `- The pump code is ${CUT_NOW}.` });
	store.appendArchive(twinCutRoom, [{ entry: { id: `${twinCutNote}-v1`, kind: "fact", saved: "2026-11-03", pinned: false, text: twinCutWords } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	await row("deleting a note's older text takes its words from the history's shortened row of its twin deleted alone before; the note in use keeps its words", async () => {
		const roomDir = path.join(agentsRoot, twinCutRoom);
		const changes = path.join(roomDir, "L1b", "archive", "changes");
		assert(twinCutWords.length > 200 && twinCutWords.indexOf(CUT_TAIL) > 200, "the words run past what the history keeps of a row deleted alone");
		const alone = await api(`${room(twinCutRoom)}/memory/archive/${twinCutNote}?inUse=1`, "DELETE");
		assert(alone.status === 200, `the twin row is deleted alone, got ${alone.status} ${JSON.stringify(alone.body).slice(0, 200)}`);
		assert(filesHolding([CUT_HEAD], changes).some((file) => !filesHolding([CUT_TAIL], changes).includes(file)), "the history keeps the twin row's first words alone, as a row deleted alone keeps them");
		const gone = await api(`${room(twinCutRoom)}/memory/archive/delete`, "POST", { ids: [`${twinCutNote}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([CUT_HEAD, CUT_TAIL], roomDir);
		const history = JSON.stringify((await api(`${room(twinCutRoom)}/memory/history`)).body);
		const wrong = [
			...(left.length > 0 ? [`the older text's words stayed in ${left.join(", ")}`] : []),
			...(history.includes(CUT_HEAD) ? ["History still shows the older text's first words"] : []),
		];
		assert(wrong.length === 0, wrong.join("; "));
		assert((await noteHolding(twinCutRoom, CUT_NOW)).id === twinCutNote, "the note stays in use with its words");
		assert(filesHolding([CUT_NOW], changes).length > 0, "the edit's change row still holds the words in use");
	});

	// The same, with the twin's words opening a bracket the history's shortened row cuts before it closes, and an older
	// text that starts as the twin does before that bracket: deleting that older text leaves the twin's row its words.
	const bracketRoom = createRoom("Archive delete older text beside a long twin row with a bracket");
	const [BRACKET_HEAD, BRACKET_TAIL, BRACKET_OLDER, BRACKET_NOW] = ["ABRHEAD-4101", "ABRTAIL-4102", "ABROLDER-4103", "ABRNOW-4104"];
	const bracketWords = `- The hose (it hangs by the ${BRACKET_HEAD} tap, ${"past the boiler and the fuse box in the cellar, ".repeat(4)}by the ${BRACKET_TAIL} door).`;
	const bracketNote = addNote(bracketRoom, "Old", bracketWords);
	store.appendArchive(bracketRoom, [{ entry: { id: bracketNote, kind: "fact", saved: "2026-11-01", pinned: false, text: bracketWords } as any, why: "user", topic: "Old", section: "Deep Memory", archived: "2026-11-02" }]);
	changeNote(bracketRoom, { op: "edit", id: bracketNote, text: `- The hose code is ${BRACKET_NOW}.` });
	store.appendArchive(bracketRoom, [{ entry: { id: `${bracketNote}-v1`, kind: "fact", saved: "2026-11-03", pinned: false, text: `- The hose code is ${BRACKET_OLDER}.` } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
	await row("deleting a note's older text leaves the history's shortened row of its twin deleted alone its words when they only start alike", async () => {
		const roomDir = path.join(agentsRoot, bracketRoom);
		const changes = path.join(roomDir, "L1b", "archive", "changes");
		assert(bracketWords.indexOf(")") > 200 && bracketWords.indexOf(BRACKET_TAIL) > 200, "the twin's bracket closes past what the history keeps of a row deleted alone");
		const twinRow = () => filesHolding([BRACKET_HEAD], changes).filter((file) => !filesHolding([BRACKET_TAIL], changes).includes(file));
		const alone = await api(`${room(bracketRoom)}/memory/archive/${bracketNote}?inUse=1`, "DELETE");
		assert(alone.status === 200 && twinRow().length > 0, `the twin row is deleted alone and the history keeps its first words, got ${alone.status} ${JSON.stringify(alone.body).slice(0, 200)}`);
		const gone = await api(`${room(bracketRoom)}/memory/archive/delete`, "POST", { ids: [`${bracketNote}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const wrong = [
			...(filesHolding([BRACKET_OLDER], roomDir).length > 0 ? [`the older text stayed in ${filesHolding([BRACKET_OLDER], roomDir).join(", ")}`] : []),
			...(twinRow().length === 0 ? ["the history's shortened row of the twin lost its first words"] : []),
		];
		assert(wrong.length === 0, wrong.join("; "));
		assert((await noteHolding(bracketRoom, BRACKET_NOW)).id === bracketNote, "the note stays in use with its words");
	});

	/**
	 * A room whose note in use has an archived twin under its id and an older text `-v1`, the twin then deleted alone.
	 * The note's words before its edit are the twin's, or `firstWords` when given; `alsoArchived` is another older text
	 * `-v2` the archive keeps.
	 */
	async function twinDeletedAlone(name: string, twinWords: string, olderWords: string, nowWords: string, firstWords = twinWords, alsoArchived?: string) {
		return twinDeletedAloneIn(createRoom(name), twinWords, olderWords, nowWords, firstWords, alsoArchived);
	}
	/** The same in a room a generated table's cases share: the room may hold the twins of the cases before it. */
	async function twinDeletedAloneIn(roomId: string, twinWords: string, olderWords: string, nowWords: string, firstWords = twinWords, alsoArchived?: string) {
		const noteId = addNote(roomId, "Old", firstWords);
		store.appendArchive(roomId, [{ entry: { id: noteId, kind: "fact", saved: "2026-11-01", pinned: false, text: twinWords } as any, why: "user", topic: "Old", section: "Deep Memory", archived: "2026-11-02" }]);
		changeNote(roomId, { op: "edit", id: noteId, text: nowWords });
		store.appendArchive(roomId, [{ entry: { id: `${noteId}-v1`, kind: "fact", saved: "2026-11-03", pinned: false, text: olderWords } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
		if (alsoArchived) store.appendArchive(roomId, [{ entry: { id: `${noteId}-v2`, kind: "fact", saved: "2026-11-04", pinned: false, text: alsoArchived } as any, why: "superseded", topic: "Old", section: "Deep Memory" }]);
		const roomDir = path.join(agentsRoot, roomId);
		const alone = await api(`${room(roomId)}/memory/archive/${noteId}?inUse=1`, "DELETE");
		assert(alone.status === 200, `the twin row is deleted alone, got ${alone.status} ${JSON.stringify(alone.body).slice(0, 200)}`);
		return { roomId, noteId, roomDir, changes: path.join(roomDir, "L1b", "archive", "changes") };
	}
	/**
	 * A generated table's rooms. A room to each case made the tables most of this smoke's time, so a track of cases (say
	 * one shape of older text) shares a room, TABLE_CASES_PER_ROOM cases to it, named after its first case. Each case
	 * there runs whole, built, deleted and checked, before the next one's note is added, and has codes of its own,
	 * as long as the table's, so no case reads, hides or holds another's words.
	 */
	const TABLE_CASES_PER_ROOM = 10;
	function tableRooms(): (track: string, name: string) => string {
		const open = new Map<string, { roomId: string; cases: number }>();
		return (track, name) => {
			let at = open.get(track);
			if (!at || at.cases === TABLE_CASES_PER_ROOM) open.set(track, (at = { roomId: createRoom(name), cases: 0 }));
			at.cases += 1;
			return at.roomId;
		};
	}
	/** A table's codes as numbered for one of its cuts or cases: the same names and lengths, other digits. */
	const tableCodes = (codes: readonly string[], number: number): string[] => codes.map((code) => code.replace(/\d{4}$/, String(number).padStart(4, "0")));

	// The twin's own words open "(saved " and never close it: no stamp, so an older text that starts as the twin does
	// before that bracket leaves the twin's shortened row its words.
	const [OPEN_HEAD, OPEN_TAIL, OPEN_OLDER, OPEN_NOW] = ["AOPHEAD-4201", "AOPTAIL-4202", "AOPOLDER-4203", "AOPNOW-4204"];
	const openWords = `- The hose (saved copies marked ${OPEN_HEAD} ${"hang past the boiler and the fuse box in the cellar ".repeat(5)}by the ${OPEN_TAIL} door.`;
	await row("deleting a note's older text leaves the history's shortened row of its twin deleted alone its words when the twin opens its own \"(saved\" bracket", async () => {
		assert(!openWords.includes(")") && openWords.indexOf(OPEN_HEAD) < 200 && openWords.indexOf(OPEN_TAIL) > 200, "the twin's bracket never closes, its first code inside what the history keeps");
		const twin = await twinDeletedAlone("Archive delete older text beside a twin opening saved words", openWords, `- The hose code is ${OPEN_OLDER}.`, `- The hose code is ${OPEN_NOW}.`);
		const twinRow = () => filesHolding([OPEN_HEAD], twin.changes).filter((file) => !filesHolding([OPEN_TAIL], twin.changes).includes(file));
		assert(twinRow().length > 0, "the history keeps the twin row's first words alone");
		const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const wrong = [
			...(filesHolding([OPEN_OLDER], twin.roomDir).length > 0 ? [`the older text stayed in ${filesHolding([OPEN_OLDER], twin.roomDir).join(", ")}`] : []),
			...(twinRow().length === 0 ? ["the history's shortened row of the twin lost its first words"] : []),
		];
		assert(wrong.length === 0, wrong.join("; "));
		assert((await noteHolding(twin.roomId, OPEN_NOW)).id === twin.noteId, "the note stays in use with its words");
	});

	// The twin's words are the older text's, with a "(saved …)" stamp the history's shortened row cuts in two, a date
	// alone or with its time: once that older text is deleted, the twin's shortened row goes too.
	const [STAMP_HEAD, STAMP_TAIL, STAMP_NOW] = ["ASTHEAD-4301", "ASTTAIL-4302", "ASTNOW-4303"];
	const stampLead = `- The pump code is ${STAMP_HEAD}. ${"It sits behind the boiler and the fuse box in the cellar. ".repeat(4)}`;
	const stampedWords = [`${stampLead.slice(0, 189)} (saved 2026-11-01)`, `${stampLead.slice(0, 176)} (saved 2026-11-01 14:30)`].map((lead) => `${lead} The tail code is ${STAMP_TAIL}.`);
	await row("deleting a note's older text takes its words from the history's shortened row of its twin deleted alone when that row cuts a saved date in two", async () => {
		for (const [stamped, stampWords] of stampedWords.entries()) {
			const stamp = stamped === 0 ? "a date" : "a date and time";
			assert(stampWords.indexOf("(saved ") < 200 && stampWords.indexOf(")") >= 200 && stampWords.indexOf(STAMP_TAIL) > 200, "the history's shortened row cuts the twin's saved date in two");
			const twin = await twinDeletedAlone(`Archive delete older text after its twin row with a saved date ${stamped}`, stampWords, stampWords, `- The pump code is ${STAMP_NOW}.`);
			assert(filesHolding([STAMP_HEAD], twin.changes).length > 0, `${stamp}: the history keeps the twin row's first words`);
			const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
			assert(gone.status === 200 && gone.body.deleted === 1, `${stamp}: the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			const left = filesHolding([STAMP_HEAD, STAMP_TAIL], twin.roomDir);
			const history = JSON.stringify((await api(`${room(twin.roomId)}/memory/history`)).body);
			const wrong = [
				...(left.length > 0 ? [`the older text's words stayed in ${left.join(", ")}`] : []),
				...(history.includes(STAMP_HEAD) ? ["History still shows the older text's first words"] : []),
			];
			assert(wrong.length === 0, `${stamp}: ${wrong.join("; ")}`);
			assert((await noteHolding(twin.roomId, STAMP_NOW)).id === twin.noteId, `${stamp}: the note stays in use with its words`);
		}
	});

	// A generated table. The twin's words are the older text's with a "(saved …)" stamp in every form: a date, a date
	// and time, a UTC time with Z and with an offset, a date in words, words with no date or time, a bare "(saved)" the
	// app's compare reads as the note's own words while the key of a deleted row's words sets it aside, or none at all.
	// The older text has no stamp or another date, and the words have brackets of their own. The twin's whole words are
	// held in the room (the edit's history row), in the archive (another older text of the note, which stays) or nowhere
	// once the twin is deleted alone. The history's shortened row of the twin is cut at every character from the space
	// before the stamp to the space after it. Once the older text is deleted, no word of it stays where its words went,
	// the shortened row included. A row of words
	// that were not erased stays whole: words another older text in the archive still holds as the app's compare reads
	// them, and a twin that parts from the older text within its shortened row's first 160 characters.
	const EVERY_CODES = ["AEVHEAD-4401", "AEVTAIL-4402", "AEVNOW-4403", "AEVOTHER-4404"] as const;
	/** The note in use's code where a row has a room to itself. */
	const EVERY_NOW = EVERY_CODES[2];
	const everyLeadOf = (head: string) => `- The pump (the grey one) code is ${head}. ${"It sits behind the boiler (by the fuse box) in the cellar. ".repeat(4)}`;
	/** Each stamp, and whether the app's compare reads the twin's words as the older text's. */
	const EVERY_STAMP = [
		{ stamp: "(saved 2026-11-01)", sameWords: true },
		{ stamp: "(saved 2026-11-01 14:30)", sameWords: true },
		{ stamp: "(saved 2026-11-01T14:30:00Z)", sameWords: true },
		{ stamp: "(saved 2026-11-01T14:30:00+01:00)", sameWords: true },
		{ stamp: "(saved 1 Nov 2026)", sameWords: true },
		{ stamp: "(saved earlier)", sameWords: true },
		{ stamp: "(saved)", sameWords: false },
		{ stamp: "", sameWords: true },
	] as const;
	const TWIN_HELD = ["in the room", "in the archive", "nowhere"] as const;
	await row("deleting a note's older text takes its words from the history's shortened row of its twin deleted alone wherever that row cuts the twin's saved stamp", async () => {
		const missed: string[] = [];
		const tableRoom = tableRooms();
		let cut = 0;
		for (const { stamp, sameWords } of EVERY_STAMP) for (let into = 0; into <= Math.max(stamp.length + 2, 8); into++) {
			// This cut's own codes: its nine cases share rooms with other cuts' cases.
			const [EVERY_HEAD, EVERY_TAIL, EVERY_NOW, EVERY_OTHER] = tableCodes(EVERY_CODES, cut++);
			const everyLead = everyLeadOf(EVERY_HEAD);
			const lead = everyLead.slice(0, 200 - into);
			const twinWords = `${lead} ${stamp ? `${stamp} ` : ""}The tail code is ${EVERY_TAIL}.`;
			assert(twinWords.indexOf(EVERY_HEAD) < 150 && twinWords.indexOf(EVERY_TAIL) > 200 && twinWords.slice(0, 200 - into) === lead, "the history's shortened row cuts the twin's words at this place in its stamp");
			const shapes = [
				{ older: "without the stamp", olderWords: `${lead} The tail code is ${EVERY_TAIL}.`, erased: true },
				{ older: "with another date", olderWords: `${lead} (saved 2026-10-05) The tail code is ${EVERY_TAIL}.`, erased: true },
				{ older: "parting from the twin at its 150th character", olderWords: `${everyLead.slice(0, 150)} names another pump, code ${EVERY_OTHER}.`, erased: false },
			];
			for (const [shape, { older, olderWords, erased }] of shapes.entries()) for (const held of TWIN_HELD) {
				const at = `${stamp || "no stamp"} cut after ${into}, older text ${older}, twin's whole words ${held}`;
				const twin = await twinDeletedAloneIn(tableRoom(`${shape}-${held}`, `Archive delete older text after its stamped twin ${(stamp || "none").replace(/[^\w]+/g, "-")}-${into}-${shape}-${held.replace(/ /g, "-")}`), twinWords, olderWords, `- The pump code is ${EVERY_NOW}.`, held === "in the room" ? twinWords : olderWords, held === "in the archive" ? twinWords : undefined);
				const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
				assert(gone.status === 200 && gone.body.deleted === 1, `${at}: the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
				const shortRows = filesHolding([EVERY_HEAD], twin.changes).filter((file) => !filesHolding([EVERY_TAIL, EVERY_OTHER], twin.changes).includes(file));
				const archived = filesHolding([EVERY_TAIL], path.join(twin.roomDir, "L1b", "archive")).filter((file) => !filesHolding([EVERY_TAIL], twin.changes).includes(file));
				// Words the archive still holds as another older text are not the deleted text's alone, so nothing of them goes.
				const twinKept = !erased || (held === "in the archive" && sameWords);
				const wrong: string[] = [];
				if (twinKept && shortRows.length === 0) wrong.push("the twin's shortened row lost words that were not erased");
				if (!twinKept && shortRows.length > 0) wrong.push("the twin's shortened row kept the older text's first words");
				if (erased && (sameWords || held === "nowhere") && !twinKept) {
					const left = filesHolding([EVERY_HEAD, EVERY_TAIL], twin.roomDir);
					if (left.length > 0) wrong.push(`the older text's words stayed in ${left.join(", ")}`);
					if (JSON.stringify((await api(`${room(twin.roomId)}/memory/history`)).body).includes(EVERY_HEAD)) wrong.push("History still shows the older text's first words");
				} else if (held === "in the room" && filesHolding([EVERY_TAIL], twin.changes).length === 0) wrong.push("the edit's row lost the twin's whole words");
				else if (held === "in the archive" && archived.length === 0) wrong.push("the archive lost the twin's whole words");
				const other = filesHolding([EVERY_OTHER], twin.roomDir);
				if (other.length > 0) wrong.push(`the older text's own code stayed in ${other.join(", ")}`);
				if (wrong.length > 0) missed.push(`${at}: ${wrong.join("; ")}`);
				assert((await noteHolding(twin.roomId, EVERY_NOW)).id === twin.noteId, `${at}: the note stays in use with its words`);
			}
		}
		for (const line of missed) console.log(`  missed: ${line}`);
		assert(missed.length === 0, `the table missed at ${missed.length} cuts, each printed above: ${missed.join("; ")}`);
	});

	// Rooms from before the history marked a shortened row: a note's words with no number, name or quote, the twin the
	// older text's words with no stamp or a saved date its row cuts in two. As the oldest builds wrote it, the delete's
	// record kept the twin's first 200 characters in its `text` and the history had no row of it; as later builds wrote
	// it, the history's row kept them without its `cut` mark. Once the older text is deleted, no word of it stays
	// anywhere, wherever the twin's whole words were held.
	const [OLD_HEAD, OLD_TAIL] = ["quillwort", "larkspurvine"];
	const oldLead = `- the spare key hangs behind the ${OLD_HEAD} cabinet, ${"next to the boiler and the fuse box in the cellar, ".repeat(4)}`;
	await row("deleting a note's older text takes its words from its twin's shortened text as older versions kept it, in the delete's record or an unmarked history row", async () => {
		const missed: string[] = [];
		for (const shape of ["the delete's record", "a history row without its mark"] as const) for (const [stamp, into] of [["", 4], ["(saved 2026-11-01)", 10]] as const) for (const held of ["in the room", "nowhere"] as const) {
			const lead = oldLead.slice(0, 200 - into);
			const twinWords = `${lead} ${stamp ? `${stamp} ` : ""}and the bell rope hangs by the ${OLD_TAIL} door.`;
			const olderWords = `${lead} and the bell rope hangs by the ${OLD_TAIL} door.`;
			assert(twinWords.indexOf(OLD_HEAD) < 150 && twinWords.indexOf(OLD_TAIL) > 200, "the twin's first words hold one marker word and its rest the other");
			const at = `${shape}, ${stamp || "no stamp"}, twin's whole words ${held}`;
			const twin = await twinDeletedAlone(`Archive delete older text after its twin kept as older versions did ${shape === "a history row without its mark" ? "unmarked" : "record"}-${stamp ? "stamp" : "plain"}-${held.replace(/ /g, "-")}`, twinWords, olderWords, `- The spare key code is ${EVERY_NOW}.`, held === "in the room" ? twinWords : olderWords);
			const shortRows = filesHolding([OLD_HEAD], twin.changes).filter((file) => !filesHolding([OLD_TAIL], twin.changes).includes(file));
			assert(shortRows.length === 1, `${at}: the history keeps the twin's first words in one row`);
			if (shape === "a history row without its mark") {
				for (const file of filesHolding(['"cut"', '"wordsKey"'], twin.roomDir)) {
					const full = path.join(tempHome, file);
					fs.writeFileSync(full, fs.readFileSync(full, "utf-8").replace(/,\s*"cut":\s*true/g, "").replace(/,\s*"wordsKey":\s*"[^"]*"/g, ""));
				}
				assert(filesHolding(['"cut"', '"wordsKey"'], twin.roomDir).length === 0, `${at}: no row is marked as shortened or names its whole words`);
			} else {
				const editId = path.basename(shortRows[0], ".json");
				fs.rmSync(path.join(tempHome, shortRows[0]));
				const records = filesHolding([editId], path.join(twin.roomDir, "events")).filter((file) => file.endsWith(".json"));
				assert(records.length === 1, `${at}: the delete's record is found, got ${records.join(", ")}`);
				const full = path.join(tempHome, records[0]);
				const record = JSON.parse(fs.readFileSync(full, "utf-8"));
				assert(record.edit?.op === "archive_delete" && record.edit.id === twin.noteId, `${at}: the record is the twin's delete`);
				record.edit.text = twinWords.slice(0, 200);
				fs.writeFileSync(full, `${JSON.stringify(record, null, 2)}\n`);
				assert(filesHolding([OLD_HEAD], twin.changes).every((file) => filesHolding([OLD_TAIL], twin.changes).includes(file)), `${at}: the history keeps no row of the twin's delete`);
			}
			const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
			assert(gone.status === 200 && gone.body.deleted === 1, `${at}: the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			const left = filesHolding([OLD_HEAD, OLD_TAIL], twin.roomDir);
			const history = JSON.stringify((await api(`${room(twin.roomId)}/memory/history`)).body);
			const wrong = [...(left.length > 0 ? [`the older text's words stayed in ${left.join(", ")}`] : []), ...(history.includes(OLD_HEAD) ? ["History still shows them"] : [])];
			if (wrong.length > 0) missed.push(`${at}: ${wrong.join("; ")}`);
			assert((await noteHolding(twin.roomId, EVERY_NOW)).id === twin.noteId, `${at}: the note stays in use with its words`);
		}
		for (const line of missed) console.log(`  missed: ${line}`);
		assert(missed.length === 0, `missed in ${missed.length} rooms, each printed above: ${missed.join("; ")}`);
	});

	// The longest stamps the app writes in a note's words: three dated saves in a row, as a note folded from three saves
	// carries them, and a date in words. The twin's shortened row is cut at every character of them, its whole words
	// held nowhere: once the older text, without the stamps, is deleted, no word of it stays.
	const LONG_STAMPS = ["(saved 2026-09-01) (saved 2026-10-02) (saved 2026-11-03)", "(saved 13 September 2026)"];
	/** Each cut, anywhere in these stamps, at which a word of the deleted older text stayed. */
	async function stampCutsMissed(stamps: readonly string[]): Promise<string[]> {
		const missed: string[] = [];
		const tableRoom = tableRooms();
		let cut = 0;
		for (const stamp of stamps) for (let into = 0; into <= stamp.length + 2; into++) {
			// This case's own codes: it shares a room with other cases.
			const [EVERY_HEAD, EVERY_TAIL, EVERY_NOW] = tableCodes(EVERY_CODES, cut++);
			const everyLead = everyLeadOf(EVERY_HEAD);
			const lead = everyLead.slice(0, 200 - into);
			const twinWords = `${lead} ${stamp} The tail code is ${EVERY_TAIL}.`;
			const olderWords = `${lead} The tail code is ${EVERY_TAIL}.`;
			assert(twinWords.indexOf(EVERY_TAIL) > 200 && twinWords.slice(0, 200 - into) === lead, "the history's shortened row cuts the twin's stamps at this place");
			const twin = await twinDeletedAloneIn(tableRoom("long stamps", `Archive delete older text after its twin with long stamps ${stamp.length}-${into}`), twinWords, olderWords, `- The pump code is ${EVERY_NOW}.`, olderWords);
			const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
			assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			const left = filesHolding([EVERY_HEAD, EVERY_TAIL], twin.roomDir);
			const history = JSON.stringify((await api(`${room(twin.roomId)}/memory/history`)).body);
			if (left.length > 0 || history.includes(EVERY_HEAD)) missed.push(`${stamp} cut after ${into}: ${[...left, ...(history.includes(EVERY_HEAD) ? ["History"] : [])].join(", ")}`);
		}
		for (const line of missed) console.log(`  missed: ${line}`);
		return missed;
	}
	await row("deleting a note's older text takes its words from its twin's shortened row cut anywhere in the longest stamps the app writes", async () => {
		const missed = await stampCutsMissed(LONG_STAMPS);
		assert(missed.length === 0, `missed at ${missed.length} cuts, each printed above: ${missed.join("; ")}`);
	});

	// The same with one "(saved …)" bracket of a person's own, longer than any stamp the app writes: the history's row of
	// a twin deleted alone knows its whole words, so a cut anywhere inside it still loses every word of the older text.
	await row("deleting a note's older text takes its words from its twin's history row cut anywhere inside a long saved bracket", async () => {
		const missed = await stampCutsMissed([`(saved ${"earlier ".repeat(12)}than the rest)`]);
		assert(missed.length === 0, `missed at ${missed.length} cuts, each printed above: ${missed.join("; ")}`);
	});

	// A twin whose words are exactly as long as what the history keeps of a row deleted alone, so its row is whole and
	// carries no mark, and which parts from the older text after their first 170 characters: deleting that older text
	// leaves the twin's words in the history.
	const [KEEP_TWIN, DROP_OLDER] = ["AKPTWIN-4501", "ADPOLDER-4502"];
	await row("deleting a note's older text leaves the whole history row of its twin deleted alone its words when they part after 160 characters", async () => {
		const lead = `- Common instructions for the cellar. ${"The boiler and the fuse box sit by the stairs. ".repeat(3)}`.padEnd(170, "x");
		const twinWords = `${lead} ${KEEP_TWIN} `.padEnd(ARCHIVE_DELETE_KEEP_CHARS, "n");
		const olderWords = `${lead} ${DROP_OLDER} and more words.`;
		assert(twinWords.length === ARCHIVE_DELETE_KEEP_CHARS && twinWords.slice(0, 170) === olderWords.slice(0, 170), "the twin is as long as a kept row and starts as the older text for 170 characters");
		const twin = await twinDeletedAlone("Archive delete older text beside a whole twin row", twinWords, olderWords, `- The cellar code is ${EVERY_NOW}.`, olderWords);
		assert(filesHolding([KEEP_TWIN], twin.changes).length === 1 && filesHolding(['"cut"'], twin.changes).length === 0, "the history keeps the twin's whole words in one row with no mark");
		const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const wrong = [
			...(filesHolding([KEEP_TWIN], twin.changes).length === 0 ? ["the twin's history row lost its words"] : []),
			...(filesHolding([DROP_OLDER], twin.roomDir).length > 0 ? [`the older text's words stayed in ${filesHolding([DROP_OLDER], twin.roomDir).join(", ")}`] : []),
		];
		assert(wrong.length === 0, wrong.join("; "));
	});

	// The history's row of a twin deleted alone knows its whole words by a key; once those words are erased, the key
	// goes with them, from every file in the room.
	const [KEY_HEAD, KEY_TAIL] = ["AKYHEAD-4601", "AKYTAIL-4602"];
	await row("the key of a twin's whole words goes from the room with those words", async () => {
		const keyWords = `- The pump code is ${KEY_HEAD}. ${"It sits behind the boiler and the fuse box in the cellar. ".repeat(4)}The tail code is ${KEY_TAIL}.`;
		const twin = await twinDeletedAlone("Archive delete older text after its twin row with a key", keyWords, keyWords, `- The pump code is ${EVERY_NOW}.`, "- The pump code was set by hand.");
		const rowsOf = (file: string): any[] => JSON.parse(fs.readFileSync(path.join(tempHome, file), "utf-8")).changes ?? [];
		const keys = filesHolding([KEY_HEAD], twin.changes).flatMap(rowsOf).filter((change) => change.what === "archive" && change.change === "deleted").map((change) => change.wordsKey);
		assert(keys.length === 1 && typeof keys[0] === "string" && keys[0].length > 0, `the twin's history row carries a key of its whole words, got ${JSON.stringify(keys)}`);
		const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
		assert(gone.status === 200 && gone.body.deleted === 1, `the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([KEY_HEAD, KEY_TAIL, keys[0]], twin.roomDir);
		assert(left.length === 0, `the twin's words or their key stayed in ${left.join(", ")}`);
	});

	// A twin whose words are the older text's with a bare "(saved)" stamp, whole or cut by the history after its stamp,
	// its whole words held nowhere: a stamp is not words, so once the older text is deleted no word of it stays.
	const [BARE_HEAD, BARE_TAIL] = ["ABRHEAD-4701", "ABRTAIL-4702"];
	await row("deleting a note's older text takes its words from the history row of its twin with a bare saved stamp", async () => {
		const missed: string[] = [];
		for (const [shape, lead] of [["whole", `- The pump code is ${BARE_HEAD}. It sits behind the boiler.`], ["cut", `- The pump code is ${BARE_HEAD}. ${"It sits behind the boiler and the fuse box in the cellar. ".repeat(2)}`]] as const) {
			const twinWords = `${lead} (saved) ${shape === "cut" ? "It sits behind the boiler and the fuse box in the cellar. ".repeat(2) : ""}The tail code is ${BARE_TAIL}.`;
			const olderWords = twinWords.replace(" (saved)", "");
			assert(shape === "whole" ? twinWords.length < ARCHIVE_DELETE_KEEP_CHARS : twinWords.indexOf(")") < 200 && twinWords.indexOf(BARE_TAIL) > 200, `${shape}: the twin's row keeps its stamp`);
			const twin = await twinDeletedAlone(`Archive delete older text after its twin with a bare saved stamp ${shape}`, twinWords, olderWords, `- The pump code is ${EVERY_NOW}.`, olderWords);
			assert(filesHolding([BARE_HEAD], twin.changes).length > 0, `${shape}: the history keeps the twin row's words`);
			const gone = await api(`${room(twin.roomId)}/memory/archive/delete`, "POST", { ids: [`${twin.noteId}-v1`] });
			assert(gone.status === 200 && gone.body.deleted === 1, `${shape}: the older text is deleted, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
			const left = filesHolding([BARE_HEAD, BARE_TAIL], twin.roomDir);
			const history = JSON.stringify((await api(`${room(twin.roomId)}/memory/history`)).body);
			if (left.length > 0 || history.includes(BARE_HEAD)) missed.push(`${shape}: ${[...left, ...(history.includes(BARE_HEAD) ? ["History"] : [])].join(", ")}`);
			assert((await noteHolding(twin.roomId, EVERY_NOW)).id === twin.noteId, `${shape}: the note stays in use with its words`);
		}
		assert(missed.length === 0, `the older text's words stayed: ${missed.join("; ")}`);
	});

	await row("a topic named after a deleted note's words goes with it, and one that holds another note is named after that one", async () => {
		const added: Record<keyof typeof topicRooms, { id: string; topic: string }> = {} as any;
		for (const [key, roomId] of Object.entries(topicRooms) as Array<[keyof typeof topicRooms, string]>) {
			const made = await api(`${room(roomId)}/memory/entries`, "POST", { kind: "fact", text: `- ADOWNCODE-3001 ${key} opens the back door.` });
			assert(made.status === 200, `the note is added, got ${made.status} ${JSON.stringify(made.body).slice(0, 200)}`);
			added[key] = { id: made.body.entry.id, topic: made.body.entry.topic };
			assert(added[key].topic.includes("ADOWNCODE-3001"), `the topic is named after the note's words, got ${added[key].topic}`);
		}
		const beside = await api(`${room(topicRooms.shared)}/memory/entries`, "POST", { kind: "fact", topic: added.shared.topic, text: "- The porch light stays on." });
		assert(beside.status === 200 && beside.body.entry.topic === added.shared.topic, `a note joins that topic, got ${JSON.stringify(beside.body).slice(0, 200)}`);
		for (const [key, roomId] of Object.entries(topicRooms) as Array<[keyof typeof topicRooms, string]>) {
			assert((await api(`${room(roomId)}/memory/entries/${added[key].id}`, "DELETE")).status === 200, "the note goes to the archive");
			assert((await api(`${room(roomId)}/memory/archive/delete`, "POST", { ids: [added[key].id] })).status === 200, "the archive's Delete answers");
		}
		const left = Object.values(topicRooms).flatMap((roomId) => filesHolding(["ADOWNCODE-3001"], path.join(agentsRoot, roomId)));
		assert(left.length === 0, `the topic's name stayed in ${left.join(", ")}`);
		const kept = await noteHolding(topicRooms.shared, "porch light");
		assert((kept as any).topic === "The porch light stays", `the topic with another note in it is named after that one, got ${(kept as any).topic}`);
	});

	await row("a note added with no topic named takes nothing of its words into the delete's record or History when the archive deletes it", async () => {
		const TOPIC_CODE = "ADTOPCODE-2601";
		const added = await api(`${room(archiveDeletes.one)}/memory/entries`, "POST", { kind: "fact", text: `- ${TOPIC_CODE} opens the side door at nine.` });
		assert(added.status === 200, `the note is added, got ${added.status} ${JSON.stringify(added.body).slice(0, 200)}`);
		const id = added.body.entry.id;
		assert((await api(`${room(archiveDeletes.one)}/memory/entries/${id}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(archiveDeletes.one)}/memory/archive/delete`, "POST", { ids: [id] })).status === 200, "the archive's Delete answers");
		// The delete's own record: the topic the add named after the note's words is a place Forget's erase leaves as it is.
		const records = filesHolding([TOPIC_CODE], path.join(agentsRoot, archiveDeletes.one, "events")).filter((file) => /\/forget_[^/]+\.json$/.test(file));
		assert(records.length === 0, `the delete's record keeps the note's words: ${records.join(", ")}`);
		const history = await api(`${room(archiveDeletes.one)}/memory/history`);
		assert(!JSON.stringify(history.body).includes(TOPIC_CODE), "History keeps none of the note's words");
	});

	await row("the archive's Delete takes the copy of the notes a killed save left", async () => {
		assert((await api(`${room(leftCopyRoom)}/memory/entries/${leftCopyNote}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(leftCopyRoom)}/memory/archive/delete`, "POST", { ids: [leftCopyNote] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([LEFT_COPY_CODE], path.join(agentsRoot, leftCopyRoom));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
	});

	await row("deleting a note a Review read takes the topic named after it from the Review's record", async () => {
		assert((await api(`${room(reviewedTopicRoom)}/memory/entries/${reviewedTopicNote}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(reviewedTopicRoom)}/memory/archive/delete`, "POST", { ids: [reviewedTopicNote] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([REVIEWED_TOPIC_CODE], path.join(agentsRoot, reviewedTopicRoom));
		assert(left.length === 0, `the topic's name stayed in ${left.join(", ")}`);
	});

	await row("deleting an older text takes it from a partial Undo's record of what the note says now, and that Undo sent again doesn't bring it back", async () => {
		const history = await api(`${room(leftNowRoom)}/memory/history?filter=all`);
		const save = (history.body.history ?? []).find((event: any) => (event.changes ?? []).some((change: any) => String(change.after ?? "").includes(TIDY_MARK)));
		assert(save?.saveId, `the Review's save is in History, got ${JSON.stringify(history.body).slice(0, 300)}`);
		const undo = { saveId: save.saveId, requestId: "left-now-undo" };
		const first = await api(`${room(leftNowRoom)}/memory/undo`, "POST", undo);
		assert(first.status === 200 && JSON.stringify(first.body).includes(LEFT_NOW.gone), `the Undo leaves the changed note and says what it says now, got ${first.status} ${JSON.stringify(first.body).slice(0, 300)}`);
		const changed = await api(`${room(leftNowRoom)}/memory/entries/${leftNowNote}`, "PUT", { text: `- The shed code is ${LEFT_NOW.now}.` });
		assert(changed.status === 200, `the note is changed again, got ${changed.status} ${JSON.stringify(changed.body).slice(0, 200)}`);
		store.appendArchive(leftNowRoom, [{ entry: { id: `${leftNowNote}-v9`, kind: "fact", saved: "2026-11-01", pinned: false, text: `- The shed code is ${LEFT_NOW.gone}.` } as any, why: "superseded", topic: "Shed", section: "Deep Memory" }]);
		const gone = await api(`${room(leftNowRoom)}/memory/archive/delete`, "POST", { ids: [`${leftNowNote}-v9`] });
		assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([LEFT_NOW.gone], path.join(agentsRoot, leftNowRoom));
		assert(left.length === 0, `the older text stayed in ${left.join(", ")}`);
		const again = await api(`${room(leftNowRoom)}/memory/undo`, "POST", undo);
		assert(!JSON.stringify(again.body).includes(LEFT_NOW.gone), `the Undo sent again brings the older text back: ${JSON.stringify(again.body).slice(0, 300)}`);
		await noteHolding(leftNowRoom, LEFT_NOW.now);
	});

	await row("the archive's Delete takes a copy of an archive record a killed save left, holding the topic named after the note", async () => {
		const made = await api(`${room(eventCopyRoom)}/memory/entries`, "POST", { kind: "fact", text: `- ${EVENT_COPY_CODE} opens the boat house.` });
		assert(made.status === 200 && String(made.body.entry?.topic).includes(EVENT_COPY_CODE), `the note is added under a topic named after it, got ${JSON.stringify(made.body).slice(0, 200)}`);
		assert((await api(`${room(eventCopyRoom)}/memory/entries/${made.body.entry.id}`, "DELETE")).status === 200, "the note goes to the archive");
		const records: string[] = [];
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (full.endsWith(".json") && fs.readFileSync(full, "utf-8").includes(EVENT_COPY_CODE)) records.push(full);
			}
		};
		walk(path.join(agentsRoot, eventCopyRoom, "events"));
		assert(records.length > 0, "a record of the archiving names the topic");
		fs.copyFileSync(records[0], `${records[0]}.tmp-999999-1`);
		assert((await api(`${room(eventCopyRoom)}/memory/archive/delete`, "POST", { ids: [made.body.entry.id] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([EVENT_COPY_CODE], path.join(agentsRoot, eventCopyRoom));
		assert(left.length === 0, `the topic's name stayed in ${left.join(", ")}`);
	});

	await row("the archive's Delete takes the copies a killed write left of a Memorize's and a Review's journal", async () => {
		assert((await api(`${room(journalCopyRoom)}/memory/entries/${journalCopyNote}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(journalCopyRoom)}/memory/archive/delete`, "POST", { ids: [journalCopyNote] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([JOURNAL_COPY_CODE], path.join(agentsRoot, journalCopyRoom));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
	});

	await row("the archive's Delete takes the copies a killed write left of a conversation's start text, and the conversation keeps its own words", async () => {
		assert((await api(`${room(startCopyRoom)}/memory/entries/${startCopyNote}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(startCopyRoom)}/memory/archive/delete`, "POST", { ids: [startCopyNote] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([START_COPY_CODE], path.join(agentsRoot, startCopyRoom));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
		assert(conversationFilesHolding(START_COPY_CODE, startCopyRoom).length === 1, "the conversation keeps its own messages");
	});

	await row("the archive's Delete takes a topic named after the note from a start text written after the note was archived, and the conversation keeps its own words", async () => {
		const code = "ADHEADCODE-3801";
		const roomId = createRoom("Archive delete heading in a start text");
		const made = await api(`${room(roomId)}/memory/entries`, "POST", { kind: "fact", text: `- ${code} opens the side shed at nine.` });
		assert(made.status === 200 && String(made.body.entry?.topic).includes(code), `the note is added under a topic named after it, got ${JSON.stringify(made.body).slice(0, 200)}`);
		assert((await api(`${room(roomId)}/memory/entries/${made.body.entry.id}`, "DELETE")).status === 200, "the note goes to the archive");
		// An archive up to 0.17 and early 0.18 left the topic there, empty.
		const { doc } = store.loadMemoryDocument(roomId);
		doc.topics.unshift({ section: "Deep Memory", title: made.body.entry.topic, heading: `### ${made.body.entry.topic}`, intro: "", entries: [] });
		store.writeMemoryDocument(roomId, doc, { why: "user_edit", snapshotLabel: "edit", operation: "move", entryId: made.body.entry.id });
		converse(roomId, "c_heading_0001", `The side shed code was ${code}.`);
		assert(startTextOf(roomId, "c_heading_0001").text.includes(code), "the start text holds the topic named after the archived note");
		assert((await api(`${room(roomId)}/memory/archive/delete`, "POST", { ids: [made.body.entry.id] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([code], path.join(agentsRoot, roomId));
		assert(left.length === 0, `the topic's name stayed in ${left.join(", ")}`);
		assert(conversationFilesHolding(code, roomId).length > 0, "the conversation keeps its own messages");
	});

	await row("a topic named after a deleted note goes from the copies and another note's rows once nothing is in it, that note kept under General in the copies", async () => {
		const code = "ADMOVECODE-3601";
		const made = await api(`${room(moveTopicRoom)}/memory/entries`, "POST", { kind: "fact", text: `- ${code} opens the cellar.` });
		assert(made.status === 200 && String(made.body.entry?.topic).includes(code), `the note is added under a topic named after it, got ${JSON.stringify(made.body).slice(0, 200)}`);
		const topic = made.body.entry.topic;
		const beside = await api(`${room(moveTopicRoom)}/memory/entries`, "POST", { kind: "fact", topic, text: "- The cellar light is on the left." });
		assert(beside.status === 200 && beside.body.entry.topic === topic, `a note joins that topic, got ${JSON.stringify(beside.body).slice(0, 200)}`);
		const moved = await api(`${room(moveTopicRoom)}/memory/entries/${beside.body.entry.id}`, "PUT", { topic: "Elsewhere" });
		assert(moved.status === 200, `the other note moves out, got ${moved.status} ${JSON.stringify(moved.body).slice(0, 200)}`);
		assert((await api(`${room(moveTopicRoom)}/memory/entries/${made.body.entry.id}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(moveTopicRoom)}/memory/archive/delete`, "POST", { ids: [made.body.entry.id] })).status === 200, "the archive's Delete answers");
		const left = filesHolding([code], path.join(agentsRoot, moveTopicRoom));
		assert(left.length === 0, `the topic's name stayed in ${left.join(", ")}`);
		const kept = await noteHolding(moveTopicRoom, "cellar light");
		assert((kept as any).topic === "Elsewhere", `the other note stays where it was moved, got ${(kept as any).topic}`);
		const copies = filesHolding(["cellar light"], path.join(agentsRoot, moveTopicRoom, "L1b", "archive")).filter((file) => file.endsWith(".md"));
		assert(copies.length > 0, "the copies still hold the other note");
		// Undo of the other note's move puts it back under General, a topic with a name.
		const history = await api(`${room(moveTopicRoom)}/memory/history?filter=all`);
		const move = (history.body.history ?? []).find((event: any) => event.operation === "move");
		assert(move?.saveId, `the move is in History, got ${JSON.stringify(history.body).slice(0, 300)}`);
		const undone = await api(`${room(moveTopicRoom)}/memory/undo`, "POST", { saveId: move.saveId, note: beside.body.entry.id });
		assert(undone.status === 200, `the move's Undo answers, got ${undone.status} ${JSON.stringify(undone.body).slice(0, 200)}`);
		const back = await noteHolding(moveTopicRoom, "cellar light");
		assert((back as any).topic === entries.MEMORY_GENERAL_TOPIC, `the moved note goes back under ${entries.MEMORY_GENERAL_TOPIC}, got ${JSON.stringify((back as any).topic)}`);
		const notesFile = fs.readFileSync(path.join(agentsRoot, moveTopicRoom, "L1b", "current.md"), "utf-8");
		assert(!/^#+\s*$/m.test(notesFile), "the notes hold no heading without a name");
	});

	// --- 5. Later repeats ------------------------------------------------------------------------------

	for (const [mode, roomId] of Object.entries(repeatRooms) as Array<["keep" | "take", string]>) {
		await row(mode === "keep" ? "later repeats are listed by value, unticked, and left unticked they stay" : "ticked repeats go by the same erase, and the answer stays in the chat", async () => {
			const first = await api(`${room(roomId)}/memory/entries`);
			const notes = (first.body.topics ?? []).flatMap((topic: any) => topic.entries).filter((entry: any) => String(entry.text).includes(R));
			assert(notes.length === 2, `two notes hold ${R}, got ${notes.length}`);
			const original = notes.find((entry: any) => entry.topic === "Suppliers") ?? notes[0];
			const other = notes.find((entry: any) => entry.id !== original.id);
			const done = await forget(roomId, original.id, { tickAll: mode === "take" });
			const group = (done.listing.groups ?? []).find((candidate: any) => candidate.value === R);
			assert(group && group.notes.some((hit: any) => hit.id === other.id) && group.pages.length === 1, `the listing names the other note and the waiting page under ${R}, got ${JSON.stringify(done.listing.groups)}`);
			assert(!(done.listing.groups ?? []).some((candidate: any) => candidate.value === "3001"), `the code's number in the same places is not listed again, got ${JSON.stringify(done.listing.groups)}`);
			assert(done.status === 200, `Forget answers, got ${done.status}`);
			const left = filesHolding([R], path.join(agentsRoot, roomId));
			if (mode === "keep") {
				const notesFile = fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8");
				assert(notesFile.includes(`Once more ${R}`), "left unticked, the waiting page keeps its line");
				assert(notesFile.includes(`The supplier is still ${R}`), "left unticked, the other note stays");
				await noteHolding(roomId, R);
			} else {
				assert(left.length === 0, `ticked, they went too, but ${R} stayed in ${left.join(", ")}`);
				assert(conversationFilesHolding(R, roomId).length > 0, "the answer stays in the chat");
				const history = await api(`${room(roomId)}/memory/history`);
				const forgot = (history.body.history ?? []).find((event: any) => event.kind === "forget");
				assert(forgot?.forgottenNotes === 2 && forgot?.forgottenPages === 1, `History counts the note, its ticked repeat and the waiting page, got ${JSON.stringify(forgot)}`);
			}
		});
	}

	await row("Forget takes a note alone: a waiting page's id is refused, and a list longer than one request takes is refused whole", async () => {
		const roomId = repeatRooms.keep;
		const note = await noteHolding(roomId, R);
		const listing = await api(`${room(roomId)}/memory/entries/${note.id}/forget`);
		const pageId = (listing.body.groups ?? []).flatMap((group: any) => group.pages).map((page: any) => page.id)[0];
		assert(pageId, `a waiting page holds the value, got ${JSON.stringify(listing.body).slice(0, 300)}`);
		const asPage = await api(`${room(roomId)}/memory/entries/${encodeURIComponent(pageId)}/forget`, "POST", { alsoIds: [], requestId: "forget-a-page" });
		assert(asPage.status === 400 && asPage.body?.code === "memory_entry_unknown", `a page's id is no note to Forget, got ${asPage.status} ${JSON.stringify(asPage.body).slice(0, 200)}`);
		const tooMany = await api(`${room(roomId)}/memory/entries/${note.id}/forget`, "POST", { alsoIds: Array.from({ length: 10_001 }, (_, at) => `m-${at}`), requestId: "forget-too-many" });
		assert(tooMany.status === 400 && tooMany.body?.error === FORGET_TOO_MANY_SENTENCE, `the long list is refused, got ${tooMany.status} ${JSON.stringify(tooMany.body).slice(0, 200)}`);
		const after = await api(`${room(roomId)}/memory/entries/${note.id}/forget`);
		assert(after.status === 200 && JSON.stringify(after.body.groups) === JSON.stringify(listing.body.groups), "the note and every repeat are still there");
	});

	await row("another note with the very same words stays when it is not ticked", async () => {
		const done = await forget(twinsRoom, twins[0]);
		assert(done.status === 200, `Forget answers, got ${done.status}`);
		const notes = await api(`${room(twinsRoom)}/memory/entries`);
		const left = (notes.body.topics ?? []).flatMap((topic: any) => topic.entries).map((entry: any) => entry.id);
		assert(!left.includes(twins[0]) && left.includes(twins[1]), `the forgotten note goes and its twin stays, got ${JSON.stringify(left)}`);
		assert(JSON.stringify(done.body.forgotten ?? []) === JSON.stringify([twins[0]]), `the answer names the forgotten note alone, got ${JSON.stringify(done.body.forgotten)}`);
	});

	// --- 6. The Forget race ------------------------------------------------------------------------------

	const raceLeft = (roomId: string, code: string, mark?: string) => {
		const left = filesHolding(mark ? [code, mark] : [code], path.join(agentsRoot, roomId));
		assert(left.length === 0, `the discarded run left words in ${left.join(", ")}`);
	};
	const callsHolding = (kind: Kind, code: string) => seen.filter((call) => call.kind === kind && call.text.includes(code)).length;

	async function startMemorize(roomId: string): Promise<string> {
		const assessed = await api(`${room(roomId)}/absorb/assess`, "POST", {});
		assert(assessed.status === 200, `the first read answers, got ${assessed.status} ${JSON.stringify(assessed.body).slice(0, 200)}`);
		const proposed = await api(`${room(roomId)}/absorb/propose`, "POST", { assessmentMarkdown: assessed.body.assessmentMarkdown });
		assert(proposed.status === 202, `Memorize starts, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 200)}`);
		return String(proposed.body.runId);
	}

	await row("a Memorize working when Forget comes is discarded whole, never saves, and its card says so", async () => {
		const roomId = raceRooms.memorizeWorking;
		const code = raceCode.memorizeWorking;
		hold("fold");
		const runId = await startMemorize(roomId);
		await heldNow("fold");
		const note = await noteHolding(roomId, code);
		const done = await forget(roomId, note.id, { tickAll: true });
		assert(done.status === 200, `Forget is never refused over a run, got ${done.status} ${JSON.stringify(done.body).slice(0, 200)}`);
		const heldCall = seen.filter((call) => call.kind === "fold").at(-1)!;
		release("fold");
		// The held call has ended (the stopped run let it go) before the files and the calls are counted.
		await pollUntil(async () => heldCall.ended === true, Boolean, "the held call ends");
		const run = await pollUntil(() => api(`${room(roomId)}/absorb/runs/${runId}`).then((answer) => answer.body), (body) => body?.state === "cancelled", "the run after the Forget");
		assert(run.discardedByForget === true && run.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its card says why, got ${JSON.stringify({ discarded: run.discardedByForget, error: run.error })}`);
		const saved = await api(`${room(roomId)}/absorb/approve`, "POST", { runId });
		assert(saved.status >= 400, `its save never lands, got ${saved.status}`);
		raceLeft(roomId, code, FOLD_MARK);
		assert(callsHolding("fold", code) === 1, `nothing starts again by itself: ${callsHolding("fold", code)} folds read the code`);
	});

	await row("a Memorize waiting on its card when Forget comes is discarded whole, and its Save is refused", async () => {
		const roomId = raceRooms.memorizeWaiting;
		const code = raceCode.memorizeWaiting;
		const runId = await startMemorize(roomId);
		const ready = await pollUntil(() => api(`${room(roomId)}/absorb/runs/${runId}`).then((answer) => answer.body), (body) => !["prepass", "folding", "budget"].includes(body?.state), "the Memorize");
		assert(ready.state === "ready" && JSON.stringify(ready).includes(FOLD_MARK), `the card waits with the fold, got ${ready.state}`);
		const note = await noteHolding(roomId, code);
		const done = await forget(roomId, note.id, { tickAll: true });
		assert(done.status === 200, `Forget is never refused over a run, got ${done.status}`);
		const run = (await api(`${room(roomId)}/absorb/runs/${runId}`)).body;
		assert(run.state === "cancelled" && run.discardedByForget === true && run.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `the card says why, got ${JSON.stringify({ state: run.state, error: run.error })}`);
		const saved = await api(`${room(roomId)}/absorb/approve`, "POST", { runId });
		assert(saved.status === 409 && saved.body?.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its Save is refused with the line, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		raceLeft(roomId, code, FOLD_MARK);
		assert(callsHolding("fold", code) === 1, "nothing starts again by itself");
	});

	async function startReview(roomId: string): Promise<string> {
		const started = await api(`${room(roomId)}/review/runs`, "POST", { depth: "tidy", topics: ["Race"] });
		assert(started.status === 202, `Review starts, got ${started.status} ${JSON.stringify(started.body).slice(0, 200)}`);
		return String(started.body.runId);
	}

	await row("a Review working when Forget comes is discarded whole, never saves, and its card says so", async () => {
		const roomId = raceRooms.reviewWorking;
		const code = raceCode.reviewWorking;
		hold("tidy");
		const runId = await startReview(roomId);
		await heldNow("tidy");
		const note = await noteHolding(roomId, code);
		assert((await forget(roomId, note.id)).status === 200, "Forget is never refused over a run");
		const heldCall = seen.filter((call) => call.kind === "tidy").at(-1)!;
		release("tidy");
		await pollUntil(async () => heldCall.ended === true, Boolean, "the held call ends");
		const run = await pollUntil(() => api(`${room(roomId)}/review/runs/${runId}`).then((answer) => answer.body), (body) => body?.state === "cancelled", "the run after the Forget");
		assert(run.discardedByForget === true && run.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its card says why, got ${JSON.stringify({ error: run.error })}`);
		assert((await api(`${room(roomId)}/review/runs/${runId}/approve`, "POST", {})).status >= 400, "its save never lands");
		raceLeft(roomId, code, TIDY_MARK);
		assert(callsHolding("tidy", code) === 1, "nothing starts again by itself");
	});

	await row("a Review waiting on its card when Forget comes is discarded whole, and its Save is refused", async () => {
		const roomId = raceRooms.reviewWaiting;
		const code = raceCode.reviewWaiting;
		const runId = await startReview(roomId);
		const ready = await pollUntil(() => api(`${room(roomId)}/review/runs/${runId}`).then((answer) => answer.body), (body) => ["ready", "failed", "cancelled"].includes(body?.state), "the Review");
		assert(ready.state === "ready" && JSON.stringify(ready).includes(TIDY_MARK), `the card waits with the tidy, got ${ready.state}`);
		const note = await noteHolding(roomId, code);
		assert((await forget(roomId, note.id)).status === 200, "Forget is never refused over a run");
		const run = (await api(`${room(roomId)}/review/runs/${runId}`)).body;
		assert(run.state === "cancelled" && run.discardedByForget === true && run.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `the card says why, got ${JSON.stringify({ state: run.state, error: run.error })}`);
		const saved = await api(`${room(roomId)}/review/runs/${runId}/approve`, "POST", {});
		assert(saved.status === 409 && saved.body?.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its Save is refused with the line, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		raceLeft(roomId, code, TIDY_MARK);
		assert(callsHolding("tidy", code) === 1, "nothing starts again by itself");
	});

	await row("deleting a note a saved Review read takes the journal a failed removal left of that Review, and its card never comes back", async () => {
		// A folder's mode does not stop its owner on Windows, nor anyone as root.
		const canForceFsRefusal = process.platform !== "win32" && process.getuid?.() !== 0;
		if (!canForceFsRefusal) return;
		const roomDir = path.join(agentsRoot, stuckJournalRoom);
		const runtime = path.join(roomDir, "runtime");
		const journal = path.join(runtime, "review-run.json");
		const runId = await startReview(stuckJournalRoom);
		const ready = await pollUntil(() => api(`${room(stuckJournalRoom)}/review/runs/${runId}`).then((answer) => answer.body), (body) => ["ready", "failed", "cancelled"].includes(body?.state), "the Review");
		assert(ready.state === "ready" && JSON.stringify(ready).includes(STUCK_JOURNAL_CODE), `the card waits with the tidy, got ${ready.state}`);
		// The save's own records go under runtime/commit, which keeps its mode; only the journal beside it can't go.
		fs.mkdirSync(path.join(runtime, "commit"), { recursive: true });
		fs.chmodSync(runtime, 0o500); // portability-ok: skipped on Windows and for root, above
		let saved: Awaited<ReturnType<typeof api>>;
		try {
			saved = await api(`${room(stuckJournalRoom)}/review/runs/${runId}/approve`, "POST", {});
		} finally {
			fs.chmodSync(runtime, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert(saved.status === 200, `the Review is saved, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		assert(fs.existsSync(journal) && fs.readFileSync(journal, "utf-8").includes(STUCK_JOURNAL_CODE), "the saved Review's journal stayed, holding the note's words");
		const note = await noteHolding(stuckJournalRoom, STUCK_JOURNAL_CODE);
		assert((await api(`${room(stuckJournalRoom)}/memory/entries/${note.id}`, "DELETE")).status === 200, "the note goes to the archive");
		const gone = await api(`${room(stuckJournalRoom)}/memory/archive/delete`, "POST", { ids: [note.id] });
		assert(gone.status === 200, `the archive's Delete answers, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		assert(!fs.existsSync(journal), "the saved Review's journal is gone");
		const card = await api(`${room(stuckJournalRoom)}/review/runs/${runId}`);
		assert(!JSON.stringify(card.body).includes(STUCK_JOURNAL_CODE), `the saved Review's card came back with the note's words: ${card.status} ${JSON.stringify(card.body).slice(0, 300)}`);
		const left = filesHolding([STUCK_JOURNAL_CODE], roomDir);
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
	});

	await row("deleting a note a saved Review reworded leaves none of its words on that Review's card", async () => {
		const runId = await startReview(savedReviewRoom);
		const ready = await pollUntil(() => api(`${room(savedReviewRoom)}/review/runs/${runId}`).then((answer) => answer.body), (body) => ["ready", "failed", "cancelled"].includes(body?.state), "the Review");
		assert(ready.state === "ready" && JSON.stringify(ready).includes(SAVED_REVIEW_CODE), `the card waits with the tidy, got ${ready.state}`);
		const saved = await api(`${room(savedReviewRoom)}/review/runs/${runId}/approve`, "POST", {});
		assert(saved.status === 200, `the Review is saved, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		const note = await noteHolding(savedReviewRoom, SAVED_REVIEW_CODE);
		assert((await api(`${room(savedReviewRoom)}/memory/entries/${note.id}`, "DELETE")).status === 200, "the note goes to the archive");
		assert((await api(`${room(savedReviewRoom)}/memory/archive/delete`, "POST", { ids: [note.id] })).status === 200, "the archive's Delete answers");
		const card = await api(`${room(savedReviewRoom)}/review/runs/${runId}`);
		assert(!JSON.stringify(card.body).includes(SAVED_REVIEW_CODE), `the saved Review's card still holds the note's words: ${card.status} ${JSON.stringify(card.body).slice(0, 300)}`);
		const left = filesHolding([SAVED_REVIEW_CODE], path.join(agentsRoot, savedReviewRoom));
		assert(left.length === 0, `a wording of the deleted note stayed in ${left.join(", ")}`);
	});

	/** The words a Remember may keep: its page kept for the dialog, under the room's runtime folder. */
	const rememberKept = (roomId: string, code: string) => filesHolding([code], path.join(agentsRoot, roomId, "runtime", "remember")).filter((file) => file.endsWith("proposal.json"));

	await row("a Remember reading when Forget comes is cancelled, keeps no page, and says why", async () => {
		const roomId = raceRooms.rememberWorking;
		const code = raceCode.rememberWorking;
		hold("remember");
		await startRemember(roomId, RACE_CONVERSATION);
		await heldNow("remember");
		const note = await noteHolding(roomId, code);
		assert((await forget(roomId, note.id)).status === 200, "Forget is never refused over a run");
		release("remember");
		await rememberRead(roomId, RACE_CONVERSATION);
		const result = await rememberResult(roomId, RACE_CONVERSATION);
		assert(result.status === 409 && result.body?.code === "memory_run_forgotten" && result.body?.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `its dialog says why, got ${result.status} ${JSON.stringify(result.body).slice(0, 200)}`);
		assert(rememberKept(roomId, code).length === 0, "no page is kept for it");
		assert(!fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8").includes(code), "nothing of it reached memory");
		assert(callsHolding("remember", code) === 1, "nothing starts again by itself");
	});

	await row("a Remember waiting in its dialog when Forget comes is discarded, and its Save is refused", async () => {
		const roomId = raceRooms.rememberWaiting;
		const code = raceCode.rememberWaiting;
		await startRemember(roomId, RACE_CONVERSATION);
		await rememberRead(roomId, RACE_CONVERSATION);
		const proposal = await rememberResult(roomId, RACE_CONVERSATION);
		assert(proposal.status === 200 && JSON.stringify(proposal.body).includes(code), `the dialog waits with a page holding the code, got ${proposal.status}`);
		const note = await noteHolding(roomId, code);
		assert((await forget(roomId, note.id)).status === 200, "Forget is never refused over a run");
		const result = await rememberResult(roomId, RACE_CONVERSATION);
		assert(result.status === 409 && result.body?.error === MEMORY_RUN_FORGOTTEN_SENTENCE, `the dialog says why, got ${result.status} ${JSON.stringify(result.body).slice(0, 200)}`);
		const saved = await saveRemember(roomId, proposal.body);
		assert(saved.status === 409 && saved.body?.code === "memory_run_forgotten", `its Save is refused, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		assert(rememberKept(roomId, code).length === 0, "the kept page is gone");
		assert(!fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8").includes(code), "nothing of it reached memory");
		assert(callsHolding("remember", code) === 1, "nothing starts again by itself");
	});

	await row("a Remember read in parts keeps none of its parts' notes once Forget comes", async () => {
		await startRemember(partsRoom, RACE_CONVERSATION);
		await rememberRead(partsRoom, RACE_CONVERSATION);
		const parts = filesHolding([partsCode], path.join(agentsRoot, partsRoom, "runtime", "remember")).filter((file) => file.endsWith("parts.json"));
		assert(parts.length === 1 && seen.some((call) => call.kind === "remember-part" && call.text.includes(partsCode)), `the parts' notes hold the code before the Forget, got ${JSON.stringify(parts)}`);
		const note = await noteHolding(partsRoom, partsCode);
		assert((await forget(partsRoom, note.id)).status === 200, "Forget is never refused over a Remember");
		const left = filesHolding([partsCode], path.join(agentsRoot, partsRoom)).filter((file) => !isConversationFile(file));
		assert(left.length === 0, `nothing of the Remember is kept, got ${left.join(", ")}`);
	});

	await row("a page another tab still holds is refused at Save after Forget and Discard", async () => {
		await startRemember(discardRoom, RACE_CONVERSATION);
		await rememberRead(discardRoom, RACE_CONVERSATION);
		const proposal = await rememberResult(discardRoom, RACE_CONVERSATION);
		assert(proposal.status === 200 && JSON.stringify(proposal.body).includes(discardCode), `the dialog waits with a page holding the code, got ${proposal.status}`);
		const added = await api(`${room(discardRoom)}/memory/entries`, "POST", { kind: "fact", topic: "Race", text: `- The race code is ${discardCode}.`, requestId: "add-discard-0001" });
		assert(added.status === 200, `the note is added, got ${added.status} ${JSON.stringify(added.body).slice(0, 200)}`);
		const note = await noteHolding(discardRoom, discardCode);
		assert((await forget(discardRoom, note.id)).status === 200, "Forget is never refused over a Remember");
		const discarded = await api(`${room(discardRoom)}/checkpoint/cancel`, "POST", { conversationId: RACE_CONVERSATION, discard: true });
		assert(discarded.status === 200, `Discard answers, got ${discarded.status}`);
		const saved = await saveRemember(discardRoom, proposal.body);
		assert(saved.status === 409 && saved.body?.code === "memory_run_forgotten", `the old page's Save is refused, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
		assert(!fs.readFileSync(path.join(agentsRoot, discardRoom, "L1b", "current.md"), "utf-8").includes(discardCode), "nothing of it reached memory");
	});

	await row("a copy that can't be read keeps the Forget unfinished, says so, and the next Forget takes it", async () => {
		// A file's mode does not stop its owner reading it on Windows, nor anyone as root.
		const canForceFsRefusal = process.platform !== "win32" && process.getuid?.() !== 0;
		if (!canForceFsRefusal) return;
		const lockedDir = path.join(agentsRoot, lockedRoom);
		const copies = filesHolding([lockedCode], lockedDir).filter((file) => /\/L1b\/archive\/[^/]+\.md$/.test(file));
		assert(copies.length > 0, `a whole-file copy holds the code, got ${filesHolding([lockedCode], lockedDir).join(", ")}`);
		const note = await noteHolding(lockedRoom, lockedCode);
		for (const file of copies) fs.chmodSync(path.join(tempHome, file), 0o000);
		let first: Awaited<ReturnType<typeof api>>;
		try {
			first = await api(`${room(lockedRoom)}/memory/entries/${note.id}/forget`, "POST", { alsoIds: [], requestId: "forget-locked-0001" });
		} finally {
			for (const file of copies) fs.chmodSync(path.join(tempHome, file), 0o600);
		}
		assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
		assert((await noteHolding(lockedRoom, lockedCode)).id === note.id, "the note is still listed, so Forget can be pressed again");
		const again = await forget(lockedRoom, note.id);
		assert(again.status === 200, `the next Forget finishes, got ${again.status} ${JSON.stringify(again.body).slice(0, 200)}`);
		const left = filesHolding([lockedCode], lockedDir);
		assert(left.length === 0, `nothing of the note is kept, got ${left.join(", ")}`);
	});

	await row("Forget takes the copies a killed write left of a Remember's notes and a first read, past a stray file, and one whose writer's id another process took since", async () => {
		const leftDir = path.join(agentsRoot, leftRoom);
		assert(filesHolding([leftCode], leftDir).length >= 4, "the note and the three left copies hold the code before the Forget");
		const note = await noteHolding(leftRoom, leftCode);
		const done = await forget(leftRoom, note.id);
		assert(done.status === 200, `Forget answers, got ${done.status} ${JSON.stringify(done.body).slice(0, 200)}`);
		const left = filesHolding([leftCode], leftDir);
		assert(left.length === 0, `nothing of the note is kept, got ${left.join(", ")}`);
	});

	await row("Remember's notes Forget can't delete keep the Forget unfinished, says so, and the next read of the room takes them", async () => {
		// A folder's mode does not stop its owner deleting in it on Windows, nor anyone as root.
		const canForceFsRefusal = process.platform !== "win32" && process.getuid?.() !== 0;
		if (!canForceFsRefusal) return;
		const note = await noteHolding(stuckRoom, stuckCode);
		fs.chmodSync(stuckDir, 0o500);
		let first: Awaited<ReturnType<typeof api>>;
		try {
			first = await api(`${room(stuckRoom)}/memory/entries/${note.id}/forget`, "POST", { alsoIds: [], requestId: "forget-stuck-0001" });
		} finally {
			fs.chmodSync(stuckDir, 0o700);
		}
		assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
		// The erase stays pending: the next read of the room finishes it, with nothing pressed again.
		const listed = await api(`${room(stuckRoom)}/memory/entries`);
		assert(listed.status === 200 && !JSON.stringify(listed.body).includes(stuckCode), `the next read of the room finishes the Forget, got ${listed.status} ${JSON.stringify(listed.body).slice(0, 200)}`);
		const left = filesHolding([stuckCode], path.join(agentsRoot, stuckRoom));
		assert(left.length === 0, `nothing of the note is kept, got ${left.join(", ")}`);
	});

	await row("a note that opens with a name takes the page's sentence with that name, however the page words it", async () => {
		const nameDir = path.join(agentsRoot, nameRoom);
		assert(filesHolding([`boxes from ${NAME}`], nameDir).length > 0, "the page's sentence is kept before the Forget");
		const note = await noteHolding(nameRoom, NAME);
		assert(note.text.trim().startsWith(`- ${NAME} supplies`), `the note opens with the name, got ${note.text}`);
		const done = await forget(nameRoom, note.id, { tickAll: true });
		assert(done.status === 200, `Forget answers, got ${done.status}`);
		assert(done.listing.memorizedFromPage === true, "the sheet says the waiting conversation it was memorized from may still say this");
		const left = filesHolding([NAME], nameDir);
		assert(left.length === 0, `no file but the conversation's own holds the name, got ${left.join(", ")}`);
	});

	await row("a name the note and its page both open with counts as the sheet lists it, so the page's sentence goes with nothing ticked", async () => {
		const openingDir = path.join(agentsRoot, openingRoom);
		assert(filesHolding(["is the packaging supplier"], openingDir).length > 0, "the page's sentence is kept before the Forget");
		const note = await noteHolding(openingRoom, `${OPENING_NAME} supplies`);
		const listing = await api(`${room(openingRoom)}/memory/entries/${note.id}/forget`);
		assert((listing.body.groups ?? []).some((group: any) => group.value === OPENING_NAME), `the sheet lists the name, got ${JSON.stringify(listing.body.groups ?? []).slice(0, 300)}`);
		assert((await forget(openingRoom, note.id)).status === 200, "Forget answers");
		const left = filesHolding(["is the packaging supplier"], openingDir);
		assert(left.length === 0, `no file but the conversation's own holds the page's sentence, got ${left.join(", ")}`);
		assert(filesHolding([`boxes from ${OPENING_NAME}`], openingDir).some((file) => file.endsWith("/L1b/current.md")), "left unticked, the other note stays");
	});

	await row("a note from a Memorize saved before the change log takes its page with an older repeat ticked beside it", async () => {
		const dir = path.join(agentsRoot, legacyRepeatRoom);
		assert(filesHolding([`legacy code ${legacyRepeatCode}`], dir).some((file) => /\/L1b\/archive\/[^/]+\.md$/.test(file)), "a copy keeps the page's sentence before the Forget");
		const note = await noteHolding(legacyRepeatRoom, `legacy code ${legacyRepeatCode}`);
		const done = await forget(legacyRepeatRoom, note.id, { tickAll: true });
		assert(done.status === 200 && JSON.stringify(done.listing.groups ?? []).includes("The old order"), `Forget answers with the older note ticked, got ${done.status} ${JSON.stringify(done.listing).slice(0, 300)}`);
		const left = filesHolding([legacyRepeatCode], dir);
		assert(left.length === 0, `no file but the conversation's own holds the code, got ${left.join(", ")}`);
	});

	await row("a note from a Memorize saved before the change log takes its page's sentence too", async () => {
		const legacyDir = path.join(agentsRoot, legacyRoom);
		assert(filesHolding([`legacy code ${legacyCode}`], legacyDir).some((file) => /\/L1b\/archive\/[^/]+\.md$/.test(file)), "a copy keeps the page's sentence before the Forget");
		const note = await noteHolding(legacyRoom, legacyCode);
		assert((await forget(legacyRoom, note.id)).status === 200, "Forget answers");
		const left = filesHolding([legacyCode], legacyDir);
		assert(left.length === 0, `no file but the conversation's own holds the code, got ${left.join(", ")}`);
		assert(filesHolding(["The weather was fine."], legacyDir).length > 0, "the page's other sentence stays");
	});

	await row("a note made of other notes' lines takes only its own from the start text: the notes beside it stay", async () => {
		const first = await Live.open(neighboursRoom, "c_neighbours_0001");
		await first.turn("Hello.");
		first.close();
		const before = seen.filter((call) => call.kind === "chat").at(-1)?.system ?? "";
		assert(before.includes("the gate stays shut at night.") && before.includes("J5V"), "the start text holds the notes before the Forget");
		const entries = (await api(`${room(neighboursRoom)}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries);
		for (const text of ["J4W\n- J5V", "the gate stays shut"]) {
			const note = entries.find((entry: any) => String(entry.text).includes(text));
			assert(note, `a note holds ${JSON.stringify(text)}`);
			assert((await forget(neighboursRoom, note.id)).status === 200, "Forget answers");
		}
		const again = await Live.open(neighboursRoom, "c_neighbours_0001");
		await again.turn("Again.");
		again.close();
		const after = seen.filter((call) => call.kind === "chat").at(-1)?.system ?? "";
		const memory = after.slice(after.indexOf("\n# What you know\n"));
		assert(!memory.includes("the gate stays shut at night."), "the forgotten note's own line goes");
		for (const kept of ["- J4W", "- J5V", "- the pier crane is booked early."]) assert(memory.includes(kept), `the next request still reads the note ${JSON.stringify(kept)}, got ${memory.slice(0, 600)}`);
	});

	await row("a note with a blank line of its own goes from the start text, and the two notes that are its lines stay", async () => {
		const memoryOf = (text: string) => text.slice(text.indexOf("\n# What you know\n"));
		const count = (text: string, line: string) => text.split(/\r?\n/).filter((each) => each === line).length;
		const before = memoryOf(startTextOf(blankRoom, "c_blank_0001").text);
		assert(count(before, "- Q3X") === 2 && count(before, "- Q4Y") === 2, `the start text holds the three notes, got ${before}`);
		const note = (await api(`${room(blankRoom)}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => String(entry.text).includes("\n\n"));
		assert(note, "the note with a blank line is listed");
		assert((await forget(blankRoom, note.id)).status === 200, "Forget answers");
		const after = memoryOf(startTextOf(blankRoom, "c_blank_0001").text);
		assert(count(after, "- Q3X") === 1 && count(after, "- Q4Y") === 1, `the note's lines go once, the two notes stay, got ${after}`);
	});

	await row("a start text whose memory never held the note stays byte for byte; one that did loses it and keeps the rest", async () => {
		const closedBefore = startTextOf(rawRoom, "c_raw_0001");
		const openBefore = startTextOf(rawRoom, "c_raw_0002");
		assert(!closedBefore.text.includes("W8L") && openBefore.text.includes("- Barge W8L moors at noon."), "only the second conversation started with the barge note");
		assert((await forget(rawRoom, (await noteHolding(rawRoom, "W8L")).id)).status === 200, "Forget answers");
		const closedAfter = startTextOf(rawRoom, "c_raw_0001");
		assert(closedAfter.file === closedBefore.file && closedAfter.text === closedBefore.text && JSON.stringify(closedAfter.record.runtime) === JSON.stringify(closedBefore.record.runtime), "the closed conversation's start text and record are untouched");
		const openAfter = startTextOf(rawRoom, "c_raw_0002").text;
		assert(!openAfter.includes("W8L"), "the second conversation's start text loses the note");
		for (const kept of RAW_NOTES) assert(openAfter.includes(kept), `the second conversation's start text keeps ${JSON.stringify(kept)}`);
	});

	await row("a start text from a memory never migrated keeps none of a forgotten note's words, keeps every other note, and is rewritten under a new name", async () => {
		const before = startTextOf(rawRoom, "c_raw_0001");
		assert(before.record.state === "closed", "the first conversation is closed");
		assert(before.text.includes(RAW_NOTES.join("\n")), `the start text holds the notes side by side, as the memory had them, got ${before.text.slice(before.text.indexOf("\n# What you know\n")).slice(0, 200)}`);
		assert((await forget(rawRoom, (await noteHolding(rawRoom, "K7Q")).id)).status === 200, "Forget answers");
		const left = filesHolding(["K7Q"], path.join(agentsRoot, rawRoom));
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
		for (const conversationId of ["c_raw_0001", "c_raw_0002"]) {
			const text = startTextOf(rawRoom, conversationId).text;
			for (const kept of RAW_NOTES.slice(1)) assert(text.includes(kept), `${conversationId}'s start text keeps ${JSON.stringify(kept)}`);
		}
		const after = startTextOf(rawRoom, "c_raw_0001");
		const sha256 = crypto.createHash("sha256").update(after.text, "utf-8").digest("hex");
		assert(after.record.runtime.bootPromptSha256 === sha256 && path.basename(after.file) === `c_raw_0001.${sha256.slice(0, 12)}.boot-prompt.txt`, `the record names the new file by its hash, got ${after.record.runtime.bootPromptSnapshotRelPath}`);
		assert(!fs.existsSync(before.file), "the old start text is gone");
		const memoryStart = (text: string) => text.indexOf("\n# What you know\n");
		assert(after.text.slice(0, memoryStart(after.text)) === before.text.slice(0, memoryStart(before.text)), "the start text around its memory stays as it was");
	});

	await row("standing instructions holding the memory's headings stay byte for byte when a note goes from the start text", async () => {
		const before = startTextOf(headingsRoom, "c_headings_0001").text;
		const memoryAt = (text: string) => text.lastIndexOf("\n# What you know\n");
		assert(before.includes("Answer only in German.") && before.slice(0, memoryAt(before)).includes("## Deep Memory\nAnswer only in German."), "the start text holds the instructions with the memory's headings, before the memory");
		assert((await forget(headingsRoom, (await noteHolding(headingsRoom, "G7Q2")).id)).status === 200, "Forget answers");
		const after = startTextOf(headingsRoom, "c_headings_0001").text;
		assert(!after.includes("G7Q2"), "the start text loses the note");
		assert(after.includes("- The spare key is in the blue box."), "the start text keeps the other note");
		assert(after.slice(0, memoryAt(after)) === before.slice(0, memoryAt(before)), "everything before the memory, the instructions included, stays byte for byte");
	});

	await row("a memory never migrated, without its first line and ending in blank lines, loses the note from the start text, and a start text no record names goes", async () => {
		assert(filesHolding(["D9K4"], path.join(agentsRoot, itemsRoom)).length >= 2, "the start texts hold the code before the Forget");
		assert((await forget(itemsRoom, (await noteHolding(itemsRoom, "D9K4")).id)).status === 200, "Forget answers");
		const left = filesHolding(["D9K4"], path.join(agentsRoot, itemsRoom));
		assert(left.length === 0, `no file of the room holds the code, got ${left.join(", ")}`);
		const start = startTextOf(itemsRoom, "c_items_0001");
		assert(start.text.includes("Call the harbour office."), "the start text keeps the other item");
		assert(start.record.runtime.l1bFingerprint.value === crypto.createHash("sha256").update(entries.renderDesktopMemory(fs.readFileSync(path.join(agentsRoot, itemsRoom, "L1b", "current.md"), "utf-8"), ""), "utf-8").digest("hex"), "the record's fingerprint is the memory the start text now holds");
		const again = await Live.open(itemsRoom, "c_items_0001");
		await again.turn("Again.");
		again.close();
		const request = seen.filter((call) => call.kind === "chat").at(-1)?.system ?? "";
		assert(!request.includes("D9K4") && request.includes("Call the harbour office."), "the next request reads the other item and not the code");
	});

	await row("a conversation begun while ticked items were still read loses a forgotten note, and keeps the note beside it", async () => {
		assert(startTextOf(tickedRoom, "c_ticked_0001").text.includes("T7K9"), "the start text holds the note before the Forget");
		const answer = await forget(tickedRoom, (await noteHolding(tickedRoom, "T7K9")).id);
		assert(answer.status === 200, `Forget answers, got ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		const after = startTextOf(tickedRoom, "c_ticked_0001").text;
		assert(!after.includes("T7K9") && after.includes("The ladder is behind the shed."), "the start text loses the note and keeps the other");
	});

	await row("a memory with a second Chronos section after a \"---\" line loses the note from the start text, or Forget doesn't say it finished", async () => {
		assert(startTextOf(twiceRoom, "c_twice_0001").text.includes("Locker L5P2"), "the start text holds the note before the Forget");
		const answer = await forget(twiceRoom, (await noteHolding(twiceRoom, "L5P2")).id);
		assert(answer.status === 200, `Forget answers, got ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		const left = filesHolding(["L5P2"], path.join(agentsRoot, twiceRoom));
		assert(left.length === 0, `no file of the room holds the code, got ${left.join(", ")}`);
		assert(startTextOf(twiceRoom, "c_twice_0001").text.includes("The canteen closes at three."), "the start text keeps the other note");
		const again = await Live.open(twiceRoom, "c_twice_0001");
		await again.turn("Again.");
		again.close();
		const request = seen.filter((call) => call.kind === "chat").at(-1)?.system ?? "";
		assert(!request.includes("L5P2") && request.includes("The canteen closes at three."), "the next request reads the other note and not the code");
	});

	await row("a memory with every section twice, the note before the second, loses the note from the start text, found by its own fingerprint", async () => {
		assert(startTextOf(doubledRoom, "c_doubled_0001").text.includes("Locker D7Q3"), "the start text holds the note before the Forget");
		const answer = await forget(doubledRoom, (await noteHolding(doubledRoom, "D7Q3")).id);
		assert(answer.status === 200, `Forget answers, got ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		const after = startTextOf(doubledRoom, "c_doubled_0001").text;
		assert(!after.includes("D7Q3") && after.includes("The lift is on the left."), "the start text loses the note and keeps the other copy's");
	});

	await row("instructions opening with a memory heading stay byte for byte when a note goes from a memory whose own heading differs from it", async () => {
		const before = startTextOf(spacedRoom, "c_spaced_0001").text;
		const instructionsEnd = before.indexOf(SPACED_ROOM_INSTRUCTIONS) + SPACED_ROOM_INSTRUCTIONS.length;
		assert(instructionsEnd > SPACED_ROOM_INSTRUCTIONS.length && before.includes("B4N8"), "the start text holds the instructions and the note");
		const answer = await forget(spacedRoom, (await noteHolding(spacedRoom, "B4N8")).id);
		assert(answer.status === 200, `Forget answers, got ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		const after = startTextOf(spacedRoom, "c_spaced_0001").text;
		assert(after.slice(0, instructionsEnd) === before.slice(0, instructionsEnd), "everything up to the instructions' end stays byte for byte");
		assert(!after.includes("B4N8") && after.includes("The office opens at eight."), "the start text loses the note and keeps the other");
		const again = await Live.open(spacedRoom, "c_spaced_0001");
		await again.turn("Again.");
		again.close();
		const request = seen.filter((call) => call.kind === "chat").at(-1)?.system ?? "";
		assert(request.includes(SPACED_ROOM_INSTRUCTIONS) && !request.includes("B4N8"), "the next request reads the instructions and not the code");
	});

	await row("a conversation whose memory the room no longer keeps: Forget refuses before it erases anything, and the room's saves go on", async () => {
		const outsideDir = path.join(agentsRoot, outsideRoom);
		const before = startTextOf(outsideRoom, "c_outside_0001").text;
		assert(before.includes("Q6W1"), "the closed conversation's start text holds the note");
		const note = await noteHolding(outsideRoom, "Q6W1");
		const answer = await forget(outsideRoom, note.id);
		assert(answer.status === 409 && answer.body?.error === FORGET_EARLIER_CONVERSATION_SENTENCE, `Forget says why it can't, got ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
		assert(startTextOf(outsideRoom, "c_outside_0001").text === before, "the start text stays byte for byte");
		assert((await noteHolding(outsideRoom, "Q6W1")).id === note.id, "the note is still in the notes");
		const waiting = (["memory", "remember", "forget", "forget-note"] as const).filter((kind) => fs.existsSync(commitIntentPath(outsideDir, kind)));
		assert(waiting.length === 0, `no save waits to be finished, which a linked room's turn would wait on, got ${waiting.join(", ")}`);
		const assessed = await api(`${room(outsideRoom)}/absorb/assess`, "POST", {});
		assert(assessed.status === 200, `Memorize's first read answers, got ${assessed.status} ${JSON.stringify(assessed.body).slice(0, 200)}`);
		const proposed = await api(`${room(outsideRoom)}/absorb/propose`, "POST", { assessmentMarkdown: assessed.body.assessmentMarkdown });
		assert(proposed.status === 202, `Memorize starts, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 200)}`);
		const run = await pollUntil(() => api(`${room(outsideRoom)}/absorb/runs/${proposed.body.runId}`).then((reply) => reply.body), (body) => !["prepass", "folding", "budget"].includes(body?.state), "the Memorize");
		assert(run.state === "ready", `the Memorize is ready, got ${run.state}`);
		const saved = await api(`${room(outsideRoom)}/absorb/approve`, "POST", { runId: proposed.body.runId });
		assert(saved.status === 200, `the Memorize saves, got ${saved.status} ${JSON.stringify(saved.body).slice(0, 200)}`);
	});

	await row("a Forget cut short after the start texts, the memory ending in blank lines and the note's twin left, finishes when the room is next read", async () => {
		const cutDir = path.join(agentsRoot, cutRoom);
		const notes = await api(`${room(cutRoom)}/memory/entries`);
		assert(notes.status === 200, `the notes answer, got ${notes.status}`);
		assert(!fs.existsSync(commitIntentPath(cutDir, "forget-note")), "a read of the room finished the Forget");
		const ids = (notes.body?.topics ?? []).flatMap((topic: any) => topic.entries).map((entry: any) => entry.id);
		assert(!ids.includes(cutTwins[0]) && ids.includes(cutTwins[1]), `the forgotten note is gone and its twin stays, got ${ids.join(", ")}`);
		const start = startTextOf(cutRoom, "c_cut_0001").text;
		assert(start.split(CUT_TWIN).length - 1 === 1 && start.includes("The crane code is C3R5."), "the start text holds the twin's words once, and the other note");
	});

	await row("a Forget cut short before the notes file, on a note whose page Undo gave back, finishes with the page's code gone too", async () => {
		const notes = await api(`${room(lateRoom)}/memory/entries`);
		assert(notes.status === 200, `the notes answer, got ${notes.status}`);
		assert(!fs.existsSync(commitIntentPath(path.join(agentsRoot, lateRoom), "forget-note")), "a read of the room finished the Forget");
		const left = filesHolding([LATE_P, LATE_H], path.join(agentsRoot, lateRoom));
		assert(left.length === 0, `no file of the room holds the note's codes, its memory and commit folders included, got ${left.join(", ")}`);
		assert(!fs.existsSync(lateIntent) && !fs.readdirSync(lateCommitDir).some((name) => name.startsWith("forget-note.json")), `the intent and the temporary file a kill left are gone, got ${fs.readdirSync(lateCommitDir).join(", ")}`);
	});

	await row("while a Forget that couldn't finish waits, a Forget sent again and an edit are refused, and the first finishes with its own words", async () => {
		if (os.platform() === "win32" || process.getuid?.() === 0) return console.log("    (skipped: a file can't be made unreadable here)");
		const heldDir = path.join(agentsRoot, heldRoom);
		// A record the erase reads and an edit never does, so only the Forget fails while it can't be read.
		const record = (fs.readdirSync(path.join(heldDir, "events"), { recursive: true }) as string[]).map((name) => path.join(heldDir, "events", name)).find((file) => file.endsWith(".json"));
		assert(record, "the room keeps an event record");
		fs.chmodSync(record, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const first = await forget(heldRoom, heldNote, { requestId: "forget-held-1" });
			assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the first Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
			const again = await api(`${room(heldRoom)}/memory/entries/${heldNote}/forget`, "POST", { alsoIds: [], requestId: "forget-held-2" });
			assert(again.status === 409 && again.body?.error === FORGET_WAITS_SENTENCE, `the Forget sent again is refused, got ${again.status} ${JSON.stringify(again.body).slice(0, 200)}`);
			const edit = await api(`${room(heldRoom)}/memory/entries/${heldNote}`, "PUT", { text: `- Use ${HELD_N} only.` });
			assert(edit.status === 409 && edit.body?.error === FORGET_WAITS_SENTENCE, `an edit while the Forget waits is refused, got ${edit.status} ${JSON.stringify(edit.body).slice(0, 200)}`);
		} finally {
			fs.chmodSync(record, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		const notes = await api(`${room(heldRoom)}/memory/entries`);
		assert(notes.status === 200, `the notes answer, got ${notes.status}`);
		assert(!fs.existsSync(commitIntentPath(heldDir, "forget-note")), "a read of the room finished the Forget");
		const left = filesHolding([HELD_P, HELD_H, HELD_N], heldDir);
		assert(left.length === 0, `no file of the room holds the note's, its page's or the refused edit's code, got ${left.join(", ")}`);
		const added = await api(`${room(heldRoom)}/memory/entries`, "POST", { kind: "fact", topic: "Codes", newTopic: false, text: "A note once the Forget finished." });
		assert(added.status === 200, `once the Forget finished, a note can be added, got ${added.status} ${JSON.stringify(added.body).slice(0, 200)}`);
	});

	await row("a waiting Forget's intent is out of the room's file tools' reach, and written with the notes file's permissions", async () => {
		assert(lateIntentReach.tried >= 2 && lateIntentReach.givenRead, `the room's read and list tools work on the folder it was given, got ${lateIntentReach.tried} tools, read ${lateIntentReach.givenRead}`);
		assert(lateIntentReach.reach.length === 0, `no file tool reads or lists the intent, got ${lateIntentReach.reach.join(", ")}`);
		if (os.platform() !== "win32") assert(lateIntentModes.intent === 0o600 && lateIntentModes.intent === lateIntentModes.notes, `the intent is private as the notes file is, got ${lateIntentModes.intent.toString(8)} and ${lateIntentModes.notes.toString(8)}`);
	});

	await row("the same with a twin left and a conversation started on a memory opening with spaces: the Forget finishes and the start text loses the page's code", async () => {
		const notes = await api(`${room(lateTwinRoom)}/memory/entries`);
		assert(notes.status === 200, `the notes answer, got ${notes.status}`);
		assert(!fs.existsSync(commitIntentPath(path.join(agentsRoot, lateTwinRoom), "forget-note")), "a read of the room finished the Forget");
		const ids = (notes.body?.topics ?? []).flatMap((topic: any) => topic.entries).map((entry: any) => entry.id);
		assert(!ids.includes(lateTwinNote) && ids.includes(lateTwinKept), `the forgotten note is gone and its twin stays, got ${ids.join(", ")}`);
		const left = filesHolding([LATE_TWIN_P], path.join(agentsRoot, lateTwinRoom));
		assert(left.length === 0, `no file of the room holds the page's code, got ${left.join(", ")}`);
		assert(startTextOf(lateTwinRoom, "c_late_twin_0002").text.includes(LATE_TWIN_H), "the start text keeps the twin's words");
	});

	await row("an email address counts as a value: the sheet lists the other note and page holding it, and Forget takes it from them", async () => {
		const emailDir = path.join(agentsRoot, emailRoom);
		const note = await noteHolding(emailRoom, "Invoices go to");
		const done = await forget(emailRoom, note.id, { tickAll: true });
		const group = (done.listing.groups ?? []).find((found: any) => found.value === EMAIL);
		assert(group && group.notes.length === 1 && group.pages.length === 1, `the sheet lists the address with the other note and the page, got ${JSON.stringify(done.listing.groups ?? []).slice(0, 300)}`);
		assert(done.listing.memorizedFromPage === false, "a note added by hand gets the sheet's plain sentence");
		assert(done.listing.fromChat === false, "a note added by hand names no chat it came from");
		assert(done.status === 200, `Forget answers, got ${done.status}`);
		const left = filesHolding([EMAIL], emailDir);
		assert(left.length === 0, `no file but the conversation's own holds the address, got ${left.join(", ")}`);
		assert(filesHolding(["The office opens at nine."], emailDir).some((file) => file.endsWith("/L1b/current.md")), "a note without the address stays");
	});

	await row("a Review first read still being made when Forget comes is not kept", async () => {
		hold("review-read");
		const reading = api(`${room(firstReadRoom)}/review/assess`, "POST", {});
		await heldNow("review-read");
		const note = await noteHolding(firstReadRoom, firstReadCode);
		assert((await forget(firstReadRoom, note.id)).status === 200, "Forget is never refused over a first read");
		release("review-read");
		// The asker still gets the read made before the Forget, as an answer already shown stays in the chat.
		assert((await reading).status === 200, "the first read answers");
		assert(filesHolding([firstReadCode], path.join(agentsRoot, firstReadRoom)).length === 0, `nothing of it is kept, got ${filesHolding([firstReadCode], path.join(agentsRoot, firstReadRoom)).join(", ")}`);
	});

	// --- Learning, which reads memory as it stands when it starts --------------------------------

	const learnApi = await import("../src/memory-learn.js");
	const { setMemoryOn } = await import("../src/memory-switch.js");
	const { readHeldChanges } = await import("../src/memory-apply.js");
	/** A room that learns, in this process, from one conversation that names no code; its note holds the code. */
	function learnRoom(name: string, code: string): { roomId: string; noteId: string; conversationId: string; dir: string } {
		const roomId = createRoom(name);
		const dir = path.join(agentsRoot, roomId);
		const noteId = addNote(roomId, "Codes", `- The vendor code is ${code}.`);
		setMemoryOn(roomId, true, new Date(Date.now() - 60_000));
		plantLearnStart(dir, null);
		const conversationId = `c_${name.toLowerCase().replace(/\W+/g, "_")}_0001`;
		converse(roomId, conversationId, "We confirmed the vendor with the supplier today.");
		return { roomId, noteId, conversationId, dir };
	}
	const learnCalls = () => seen.filter((call) => call.kind === "learn").length;
	const learnSavesOf = (dir: string) => (fs.existsSync(path.join(dir, "events", "chat-learn")) ? fs.readdirSync(path.join(dir, "events", "chat-learn")).filter((name) => name.endsWith(".json")) : []);
	const journalOf = (dir: string, conversationId: string) => path.join(dir, "runtime", "learn", `${conversationId}.json`);

	await row("while a Forget that couldn't finish waits, a learn doesn't start: it pays for no call, saves nothing and holds nothing of the note for her", async () => {
		if (os.platform() === "win32" || process.getuid?.() === 0) return console.log("    (skipped: a file can't be made unreadable here)");
		const learning = learnRoom("Learn wait room", LEARN_WAIT);
		const record = (fs.readdirSync(path.join(learning.dir, "events"), { recursive: true }) as string[]).map((name) => path.join(learning.dir, "events", name)).find((file) => file.endsWith(".json"));
		assert(record, "the room keeps an event record");
		fs.chmodSync(record, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const first = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-wait" });
			assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
			const calls = learnCalls();
			learnApi.requestLearn(learning.roomId, learning.conversationId, "now");
			await learnApi.learnsSettledForTests();
			assert(learnCalls() === calls, `the learn made no model call, got ${learnCalls() - calls}`);
			assert(learnSavesOf(learning.dir).length === 0, `the learn saved nothing, got ${learnSavesOf(learning.dir).join(", ")}`);
			const held = readHeldChanges(learning.roomId);
			assert(held.length === 0, `nothing of the learn waits for her pick, got ${JSON.stringify(held).slice(0, 300)}`);
		} finally {
			fs.chmodSync(record, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		const notes = await api(`${room(learning.roomId)}/memory/entries`);
		assert(notes.status === 200, `the notes answer, got ${notes.status}`);
		assert(!fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "a read of the room finished the Forget");
		const left = filesHolding([LEARN_WAIT], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, the learn's journal included, got ${left.join(", ")}`);
	});

	await row("a learn that read the note before a Forget saves nothing, holds nothing of it for her, and keeps no journal of it", async () => {
		const learning = learnRoom("Learn race room", LEARN_RACE);
		hold("learn");
		learnApi.requestLearn(learning.roomId, learning.conversationId, "now");
		await heldNow("learn");
		assert(fs.readFileSync(journalOf(learning.dir, learning.conversationId), "utf-8").includes(LEARN_RACE), "the learn's journal holds memory as it read it");
		const gone = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-race" });
		assert(gone.status === 200, `Forget is never refused over a learn, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		release("learn");
		await learnApi.learnsSettledForTests();
		assert(learnSavesOf(learning.dir).length === 0, `the learn saved nothing, got ${learnSavesOf(learning.dir).join(", ")}`);
		const held = readHeldChanges(learning.roomId);
		assert(held.length === 0, `nothing of the learn waits for her pick, so no pick brings the note back, got ${JSON.stringify(held).slice(0, 300)}`);
		const notes = await api(`${room(learning.roomId)}/memory/entries`);
		assert(notes.status === 200 && !JSON.stringify(notes.body).includes(LEARN_RACE), "the note stays gone");
		const left = filesHolding([LEARN_RACE], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, the learn's journal included, got ${left.join(", ")}`);
	});

	/** Memory switched off while the learn's call is out: its part is kept and its save waits for the next learn. */
	async function leaveLearnWaiting(learning: ReturnType<typeof learnRoom>, code: string): Promise<string> {
		hold("learn");
		learnApi.requestLearn(learning.roomId, learning.conversationId, "now");
		await heldNow("learn");
		setMemoryOn(learning.roomId, false);
		release("learn");
		await learnApi.learnsSettledForTests();
		setMemoryOn(learning.roomId, true);
		const journal = journalOf(learning.dir, learning.conversationId);
		assert(JSON.parse(fs.readFileSync(journal, "utf-8")).learn && fs.readFileSync(journal, "utf-8").includes(code), "the waiting learn's journal holds memory as it read it");
		return journal;
	}

	await row("Forget takes a waiting learn's journal, which holds memory as the learn read it", async () => {
		const learning = learnRoom("Learn journal room", LEARN_JOURNAL);
		const journal = await leaveLearnWaiting(learning, LEARN_JOURNAL);
		const gone = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-journal" });
		assert(gone.status === 200, `Forget is answered, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		const left = filesHolding([LEARN_JOURNAL], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
		assert(!fs.existsSync(journal) || !JSON.parse(fs.readFileSync(journal, "utf-8")).learn, "the learn that read the note is gone from the journal");
	});

	await row("a learn reading when a Forget couldn't finish saves nothing once that Forget finishes before its save", async () => {
		if (os.platform() === "win32" || process.getuid?.() === 0) return console.log("    (skipped: a file can't be made unreadable here)");
		const learning = learnRoom("Learn recover room", LEARN_RECOVER);
		const record = (fs.readdirSync(path.join(learning.dir, "events"), { recursive: true }) as string[]).map((name) => path.join(learning.dir, "events", name)).find((file) => file.endsWith(".json"));
		assert(record, "the room keeps an event record");
		hold("learn");
		learnApi.requestLearn(learning.roomId, learning.conversationId, "now");
		await heldNow("learn");
		fs.chmodSync(record, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const first = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-recover" });
			assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
		} finally {
			fs.chmodSync(record, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		// A read of the room finishes the Forget in the server's process, which can't stop a learn in this one: only the
		// change count it raised tells the learn.
		assert((await api(`${room(learning.roomId)}/memory/entries`)).status === 200, "the notes answer");
		assert(!fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "a read of the room finished the Forget");
		release("learn");
		await learnApi.learnsSettledForTests();
		assert(learnSavesOf(learning.dir).length === 0, `the learn saved nothing, got ${learnSavesOf(learning.dir).join(", ")}`);
		const held = readHeldChanges(learning.roomId);
		assert(held.length === 0, `nothing of the learn waits for her pick, so no pick brings the note back, got ${JSON.stringify(held).slice(0, 300)}`);
		const left = filesHolding([LEARN_RECOVER], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, the learn's journal included, got ${left.join(", ")}`);
	});

	await row("a learn that read memory just after a Forget couldn't finish saves nothing when its save finishes that Forget", async () => {
		if (os.platform() === "win32" || process.getuid?.() === 0) return console.log("    (skipped: a file can't be made unreadable here)");
		const learning = learnRoom("Learn late room", LEARN_LATE);
		const record = (fs.readdirSync(path.join(learning.dir, "events"), { recursive: true }) as string[]).map((name) => path.join(learning.dir, "events", name)).find((file) => file.endsWith(".json"));
		assert(record, "the room keeps an event record");
		hold("learn");
		learnApi.requestLearn(learning.roomId, learning.conversationId, "now");
		await heldNow("learn");
		const countFile = path.join(learning.dir, "runtime", "change-count.json");
		const counted = fs.existsSync(countFile) ? fs.readFileSync(countFile, "utf-8") : null;
		fs.chmodSync(record, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const first = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-late" });
			assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
		} finally {
			fs.chmodSync(record, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		// Stands in for a Forget in another process that wrote its intent and raised the count between the learn's check
		// for a waiting Forget and its read of the count: the count the learn holds is the count now, and the Forget waits.
		if (counted === null) fs.rmSync(countFile, { force: true });
		else fs.writeFileSync(countFile, counted);
		assert(fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "the Forget waits");
		release("learn");
		await learnApi.learnsSettledForTests();
		assert(!fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "the learn's save finished the Forget");
		assert(learnSavesOf(learning.dir).length === 0, `the learn saved nothing, got ${learnSavesOf(learning.dir).join(", ")}`);
		const held = readHeldChanges(learning.roomId);
		assert(held.length === 0, `nothing of the learn waits for her pick, so no pick brings the note back, got ${JSON.stringify(held).slice(0, 300)}`);
		const left = filesHolding([LEARN_LATE], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
	});

	await row("a learn folder that can't be read keeps the Forget unfinished, and the next read of the room takes the waiting learn's journal", async () => {
		if (os.platform() === "win32" || process.getuid?.() === 0) return console.log("    (skipped: a folder can't be made unreadable here)");
		const learning = learnRoom("Learn locked room", LEARN_LOCKED);
		const journal = await leaveLearnWaiting(learning, LEARN_LOCKED);
		const folder = path.dirname(journal);
		fs.chmodSync(folder, 0o000); // portability-ok: skipped on Windows and for root, above
		try {
			const first = await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-locked" });
			assert(first.status === 500 && first.body?.error === FORGET_NOT_FINISHED_SENTENCE, `the Forget says it did not finish, got ${first.status} ${JSON.stringify(first.body).slice(0, 200)}`);
			assert(fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "the Forget waits");
		} finally {
			fs.chmodSync(folder, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert((await api(`${room(learning.roomId)}/memory/entries`)).status === 200, "the notes answer");
		assert(!fs.existsSync(commitIntentPath(learning.dir, "forget-note")), "a read of the room finished the Forget");
		const left = filesHolding([LEARN_LOCKED], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
		assert(!JSON.parse(fs.readFileSync(journal, "utf-8")).learn, "the learn that read the note is gone from the journal");
	});

	await row("Forget takes the copy a killed write left of a learn's journal", async () => {
		const learning = learnRoom("Learn copy room", LEARN_COPY);
		const folder = path.join(learning.dir, "runtime", "learn");
		fs.mkdirSync(folder, { recursive: true });
		// Written by a process that is gone: the journal it was writing, with memory as its learn read it.
		const copy = path.join(folder, `${learning.conversationId}.json.tmp-999999-1`);
		fs.writeFileSync(copy, JSON.stringify({ schemaVersion: 1, learn: { sourceL1b: `- The vendor code is ${LEARN_COPY}.` } }));
		assert((await forget(learning.roomId, learning.noteId, { requestId: "forget-learn-copy" })).status === 200, "Forget is answered");
		const left = filesHolding([LEARN_COPY], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
	});

	await row("Forget takes the copy a killed write left of the changes waiting for her pick", async () => {
		const learning = learnRoom("Held copy room", HELD_COPY);
		const runtime = path.join(learning.dir, "runtime");
		fs.mkdirSync(runtime, { recursive: true });
		const copy = path.join(runtime, "memory-held.json.tmp-999999-1");
		fs.writeFileSync(copy, JSON.stringify({ schemaVersion: 1, changes: [{ noteId: learning.noteId, run: { entry: { text: `- The vendor code is ${HELD_COPY}.` } } }] }));
		assert((await forget(learning.roomId, learning.noteId, { requestId: "forget-held-copy" })).status === 200, "Forget is answered");
		const left = filesHolding([HELD_COPY], learning.dir);
		assert(left.length === 0, `no file of the room holds the note's code, got ${left.join(", ")}`);
	});

	await row("Forget takes the name of the file a note came from out of its change rows", async () => {
		const roomId = createRoom("Source room");
		const dir = path.join(agentsRoot, roomId);
		// As a Memorize or a learn of a file the room read saves it: the note names its file, and the save's change row
		// keeps the whole note.
		const load = store.loadMemoryDocument(roomId);
		const noteId = entries.formatEntryId(load.doc.nextEntryNumber);
		const next = entries.applyUserEdit(load.doc, { op: "add", topic: "Prices", kind: "fact", text: "- The supplier sent the spring price list.", saved: "2026-11-01" }).doc;
		for (const topic of next.topics) for (const entry of topic.entries) if (entry.id === noteId) entry.source = `price-list-${SOURCE_CODE}.pdf`;
		store.writeMemoryDocument(roomId, next, { why: "user_edit", snapshotLabel: "edit", operation: "add", entryId: noteId });
		assert(filesHolding([SOURCE_CODE], path.join(dir, "L1b", "archive", "changes")).length > 0, "a change row names the file before the Forget");
		assert((await forget(roomId, noteId, { requestId: "forget-source" })).status === 200, "Forget is answered");
		const left = filesHolding([SOURCE_CODE], dir);
		assert(left.length === 0, `no file of the room names the note's file, got ${left.join(", ")}`);
	});

	// Near the end, since the server stays a shared one from here on.
	await row("on a shared server an editor's archive Delete, from the panel and from Room settings, takes the archive row and leaves the note's words in the older copies and the change rows", async () => {
		await stopSmokeServer(server);
		server = startSmokeServer({ env: { ...serverEnv, SMOKE_ROOM_ROLE: "editor" } }, { shared: true });
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitForServer(server, baseUrl, 30_000);
		const toArchive = async (id: string) => assert((await api(`${room(sharedDeleteRoom)}/memory/entries/${id}`, "DELETE")).status === 200, `the note ${id} goes to the archive`);
		await toArchive(sharedDeleteIds.panel);
		const gone = await api(`${room(sharedDeleteRoom)}/memory/archive/delete`, "POST", { ids: [sharedDeleteIds.panel] });
		assert(gone.status === 200 && gone.body?.deleted === 1 && gone.body?.archive?.count === 0, `the panel's Delete takes the row, got ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`);
		await toArchive(sharedDeleteIds.settings);
		const goneOne = await api(`${room(sharedDeleteRoom)}/memory/archive/${sharedDeleteIds.settings}`, "DELETE");
		assert(goneOne.status === 200 && goneOne.body?.deleted && goneOne.body?.archive?.count === 0, `Room settings' Delete takes the row, got ${goneOne.status} ${JSON.stringify(goneOne.body).slice(0, 200)}`);
		const archive = path.join(agentsRoot, sharedDeleteRoom, "L1b", "archive");
		for (const code of [...SHARED_DELETE_CODES.panel, ...SHARED_DELETE_CODES.settings]) {
			const holding = filesHolding([code], archive);
			assert(holding.some((file) => /\/L1b\/archive\/[^/]+\.md$/.test(file)), `an older copy still holds ${code}, got ${holding.join(", ")}`);
			assert(holding.some((file) => file.includes("/L1b/archive/changes/")), `a change row still holds ${code}, got ${holding.join(", ")}`);
		}
	});

	// No erase on a shared server reads the key of a deleted note's whole words, so its rows name none: a key would let
	// a deleted tail be checked by guessing. A desktop row keeps its key (the key row above).
	await row("on a shared server the history rows of the archive's Delete name no key of the note's words", async () => {
		const changes = path.join(agentsRoot, sharedDeleteRoom, "L1b", "archive", "changes");
		const deletedRows = fs.readdirSync(changes).filter((file) => file.endsWith(".json"))
			.flatMap((file) => (JSON.parse(fs.readFileSync(path.join(changes, file), "utf-8")).changes ?? []) as any[])
			.filter((change) => change.what === "archive" && change.change === "deleted");
		const ids = deletedRows.map((change) => change.id).sort();
		assert(JSON.stringify(ids) === JSON.stringify([sharedDeleteIds.panel, sharedDeleteIds.settings].sort()), `each Delete wrote its history row, got ${JSON.stringify(ids)}`);
		const keyed = deletedRows.filter((change) => change.wordsKey !== undefined).map((change) => change.id);
		assert(keyed.length === 0, `no row names a key of the note's words, got one in ${keyed.join(", ")}`);
	});

	await row("nothing is written where an inherited setting moved the app's state", async () => {
		const written = fs.readdirSync(inheritedState, { recursive: true });
		assert(written.length === 0, `the smoke wrote outside its own home: ${written.join(", ")}`);
	});

	const failed = rows.filter((entry) => !entry.ok);
	assert(failed.length === 0, `${failed.length} of ${rows.length} rows failed:\n${failed.map((entry) => `- ${entry.name}: ${entry.detail}`).join("\n")}`);
	console.log(`forget note hard line smoke passed (${rows.length} rows)`);
} catch (error) {
	if (serverOutput.length) console.log(serverOutput.join("").slice(-3000));
	throw error;
} finally {
	(live as Live | null)?.close();
	for (const go of held.values()) go();
	gateway.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
