// A stand-in model for the smokes that drive a room's learning, and the rooms
// they learn in.
//
// The model is a local OpenAI-compatible gateway. A learn's call (memory-learn.ts)
// gets a note for each "FACT <words>." the part holds, sourced to its message,
// unless the smoke scripts another reply (an ask for shorter notes, unscripted,
// gets an empty list, so the first notes stay); a smoke can hold a learn's call
// unanswered to look at the room meanwhile. A room's own request (it carries
// the room's tools) makes the tool calls the smoke scripts, then answers in
// words. Every request is kept, so a smoke can look for what must never leave.
//
// The room helpers load the room modules on their first call: call them after
// the smoke has pointed HOME and EXXETA_PERSISTENT_AGENTS_ROOT at its own home.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { formatEntryId, parseMemoryDocument, renderMemoryDocument } from "../src/memory-entries.js";

/** What starts a learn's call, as memory-learn-prompt.ts words it. */
export const LEARN_TASK = "## Task: Learn this part of the chat";
/** What only a learn's call over a room's old summaries carries: the line on its summary lines, as memory-learn-prompt.ts words it. */
export const SUMMARIES_TASK = '- A line marked "summary" is the room\'s own record of an earlier conversation';
/** What starts the one more ask for notes over the limit, of a learn or a move, as memory-learn-prompt.ts words it. */
export const SHORTEN_TASK = "## Task: Shorten these notes";
export const OLD_NOTES_TASK = "## Task: Rewrite these notes";
/** What starts a move's call that brings older notes up to date with a batch's new ones, as memory-learn-prompt.ts words it. */
export const NEWER_WORDS_TASK = "## Task: Bring older notes up to date";
/** What starts a move's one question a batch on old sentences a later line may settle, as memory-learn-prompt.ts words it. */
export const SETTLED_TASK = "## Task: Check old sentences against later lines";
/** What starts a learn's one more ask, whether its new notes replace older ones it was not shown, as memory-learn-older.ts words it. */
export const OLDER_NOTES_TASK = "## Task: Does a new note replace an older one";
/** The ask, once a part, to put notes in the person's language again (memory-learn-prompt.ts languagePrompt). */
export const GENDER_TASK = "## Task: Take a guess out of these notes";
export const LANGUAGE_TASK = "## Task: Put these notes in the right language";
/** The small call for what was told and no note holds (told-not-noted.ts). It is answered and counted beside the learn calls. */
export const TOLD_TASK = "## Task: Notes for what was told";
/** The small call for a note that says "to do" of what was just told as done (still-to-do.ts), kept apart the same way. */
export const STILL_TO_DO_TASK = "## Task: Is this still to be done";
/** The small call for notes told with a matter that is to be forgotten (told-with-it.ts). */
export const WAY_NOW_TASK = "## Task: How each rule reads now";
/** The second look at how a rule reads now, where code can't tell. */
export const WAY_RIGHT_TASK = "## Task: Whether each rule is put right";
export const WAYS_OUTGROWN_TASK = "## Task: Which rules no longer fit";
export const WITH_IT_TASK = "## Task: Which notes go too";
const isLearnCall = (prompt: string) => [OLDER_NOTES_TASK, GENDER_TASK, LANGUAGE_TASK, LEARN_TASK, SUMMARIES_TASK, SHORTEN_TASK, OLD_NOTES_TASK, NEWER_WORDS_TASK, SETTLED_TASK].some((task) => prompt.includes(task));

export interface LearnCall { model: string; /** The account it was billed to: the key it was sent with. */ key: string; body: string; prompt: string }
/** A room's own request: the tools it offered and what it held. */
export interface RoomRequest { tools: string[]; body: string }

export interface LearnModel {
	/** The gateway's base URL, for models.json. */
	url: string;
	learnCalls: LearnCall[];
	toldCalls: LearnCall[];
	/** The reply to a call for what was told: no note unless a smoke sets another. */
	toldReplyFor: (call: LearnCall) => string;
	/** The calls for what may be done by now, and their reply: nothing is, unless a smoke says so. */
	doneCalls: LearnCall[];
	doneReplyFor: (call: LearnCall) => string;
	/** How a way of working reads now (way-now.ts). `wayReplyFor` gives none that is clear unless a check says otherwise. */
	wayCalls: LearnCall[];
	wayReplyFor: (call: LearnCall) => string;
	/** Which of the others no longer fit what the person told: each does unless a check says otherwise. */
	outgrownCalls: LearnCall[];
	outgrownReplyFor: (call: LearnCall) => string;
	/** Whether that is right: no answer unless a check gives one. */
	rightCalls: LearnCall[];
	rightReplyFor: (call: LearnCall) => string;
	/** The calls for notes told with what is to be forgotten, and their reply: none is sure, unless a smoke says so. */
	withItCalls: LearnCall[];
	withItReplyFor: (call: LearnCall) => string;
	/** Every other request without tools (a probe, a title, Remember's reads), with its key and what it was sent. */
	otherCalls: Array<{ model: string; key: string; body: string }>;
	roomRequests: RoomRequest[];
	/** The tool calls the room's next requests make, in turn; a request with none left answers in words. A call may name its own id. */
	roomLegs: Array<Array<{ name: string; arguments: object; id?: string }>>;
	/** Every room request and learn call, in the order they came. */
	order: Array<"room" | "learn">;
	/** The most learn calls in flight at once since the smoke last set it. */
	maxLearnInFlight: number;
	/** A learn call this returns true for gets no answer until `letHeldGo`. */
	holdIf: (call: LearnCall) => boolean;
	held: Array<{ call: LearnCall; answer: () => void }>;
	/** The reply to a learn call: `factsReply` unless a smoke sets another. */
	replyFor: (call: LearnCall) => string;
	/** How a learn call's reply ends: "length" for one the model's output limit cut off. */
	finishFor: (call: LearnCall) => "stop" | "length";
	/** The reply to any other request without tools: a probe, a title. */
	otherReplyFor: (prompt: string) => string;
	/** While set, every learn call is refused with this HTTP status (402: the account's credit is spent). */
	refuseWith: number | null;
	/** A learn call this answers with 429, as a provider's rate limit does: the others go through. */
	refuseIf: (call: LearnCall) => boolean;
	/** Stops holding, and answers every call held. */
	letHeldGo(): void;
	/** While true, the room's requests get no answer until `letRoomsGo`: an answer that is still running. */
	holdRooms: boolean;
	roomsHeld: Array<() => void>;
	/** Stops holding the room's requests, and answers every one held. */
	letRoomsGo(): void;
	/** While true, other requests without tools (an asked room's answer) get no answer until `letOthersGo`, each with the reply it had as it came. */
	holdOthers: boolean;
	othersHeld: Array<() => void>;
	letOthersGo(): void;
	/** The room's next requests this many are refused with a 400, a failure no retry sends again. */
	refuseRooms: number;
	/** The words a room's answer ends with. */
	roomAnswer: string;
	/** What the room says before it calls a tool; nothing while it is empty. */
	roomSaysFirst: string;
	close(): void;
}

/** A request body's message texts, joined: what a learn's call holds. */
export function promptTextOf(rawBody: string): string {
	try {
		const parsed = JSON.parse(rawBody) as { messages?: Array<{ content?: unknown }> };
		const parts: string[] = [];
		const collect = (content: unknown): void => {
			if (typeof content === "string") parts.push(content);
			else if (Array.isArray(content)) for (const item of content) collect((item as { text?: unknown }).text);
		};
		for (const message of parsed.messages ?? []) collect(message.content);
		return parts.join("\n");
	} catch {
		return rawBody;
	}
}

/** The chat a learn call reads, without the notes it is shown. */
export const chatOf = (call: LearnCall): string => call.prompt.slice(call.prompt.indexOf("## The chat"));

/** The chat as a learn call shows it: each message's id and first line. */
export function chatLinesOf(prompt: string): Array<{ ref: string; who: string; text: string }> {
	const out: Array<{ ref: string; who: string; text: string }> = [];
	for (const line of prompt.slice(prompt.indexOf("## The chat")).split("\n")) {
		const row = /^\[(M\d+)[^\]]* · ([^\]·]+)\] (.*)$/.exec(line);
		if (row) out.push({ ref: row[1], who: row[2].trim(), text: row[3] });
	}
	return out;
}

/** The notes a learn call is shown, by id: "- [m-0004] text". */
export function notesShownIn(prompt: string): Array<{ id: string; text: string }> {
	const notes = prompt.slice(prompt.indexOf("## Notes"), prompt.indexOf("## The chat"));
	return [...notes.matchAll(/^- \[([^\]]+)\] (.*)$/gm)].map((row) => ({ id: row[1], text: row[2] }));
}

/** A model that obeys: one note per "FACT <words>." in the part, sourced to its message, then `extra` ops. */
export function factsReply(prompt: string, extra: object[] = []): string {
	const ops = chatLinesOf(prompt).flatMap(({ ref, text }) => [...text.matchAll(/FACT (.+?)\.(?=\s|$)/g)].map((fact) => ({ op: "add", topic: "Facts", text: `${fact[1]}.`, sources: [ref] })));
	return `\`\`\`json\n${JSON.stringify({ ops: [...ops, ...extra] })}\n\`\`\``;
}

/** A model that rewrites: each old note in the call holding "; " splits there, its first part the change and the rest added, each naming the note. */
export function oldNotesSplitReply(prompt: string): string {
	const ops = [...prompt.slice(prompt.indexOf("## Notes")).matchAll(/^- \[(m-\d+)[^\]]*\] (.+)$/gm)].flatMap(([, id, text]) => {
		const [first, ...rest] = text.replace(/^- /, "").split("; ");
		return rest.length === 0 ? [] : [{ op: "change", id, text: `${first}.`, sources: [id] }, ...rest.map((part) => ({ op: "add", topic: "Old topic", text: part.endsWith(".") ? part : `${part}.`, sources: [id] }))];
	});
	return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
}

/** Notes as a Memorize kept them, under a topic of their own, written into a room's memory file on `saved` (a day long past, by default); their ids, in order. */
export function plantOldNotes(file: string, texts: string[], saved = "2026-09-15"): string[] {
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
	const ids = texts.map((_, at) => formatEntryId(doc.nextEntryNumber + at));
	doc.topics.push({ section: "Deep Memory", title: "Old topic", heading: "### Old topic", intro: "", entries: texts.map((text, at) => ({ id: ids[at], kind: "fact" as const, saved, from: "RC-0001", pinned: false, text: `- ${text}` })) });
	doc.nextEntryNumber += texts.length;
	fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
	return ids;
}

/** An open item as a Memorize kept it before rooms learned by themselves, written into a room's memory file; its id. */
export function plantOldItem(file: string, text: string): string {
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
	const id = formatEntryId(doc.nextEntryNumber);
	const items = doc.topics.find((topic) => topic.section === "Active Items");
	if (!items) throw new Error("the memory file has no Active Items");
	items.entries.push({ id, kind: "item", status: "open", saved: "2026-09-15", from: "RC-0001", pinned: false, text });
	doc.nextEntryNumber += 1;
	fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
	return id;
}

/** The summaries' lines a call of the update shows. */
export const summaryShownIn = (prompt: string): string => prompt.slice(prompt.indexOf("## The chat"));

/** A model that obeys a call of the update: one note per "FACT <words>." of the summary lines it is shown, sourced to its line, then `extra` ops. */
export function summariesFactsReply(prompt: string, extra: object[] = []): string {
	return factsReply(prompt, extra);
}

/** Words as a quote is matched against a line: case, spaces and punctuation aside. */
const quoteWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * A scripted reply to a call of the update, its ops' quotes read as sources: an op written with a "quote" of the summary
 * and no sources names the summary line that holds the quote, as a model names the line a note comes from. An op whose
 * quote no line holds names none.
 */
export function sourcedByQuote(prompt: string, reply: string): string {
	if (!prompt.includes(SUMMARIES_TASK)) return reply;
	const block = /```json\n([\s\S]*?)\n```/.exec(reply);
	if (!block) return reply;
	let parsed: { ops?: Array<Record<string, unknown>> };
	try { parsed = JSON.parse(block[1]); } catch { return reply; }
	if (!Array.isArray(parsed.ops)) return reply;
	const lines = chatLinesOf(prompt);
	for (const op of parsed.ops) {
		if (typeof op.quote !== "string" || Array.isArray(op.sources)) continue;
		const quote = quoteWords(op.quote);
		op.sources = lines.filter((line) => quoteWords(line.text).includes(quote)).slice(0, 1).map((line) => line.ref);
	}
	return reply.replace(block[1], JSON.stringify(parsed));
}

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;

function stream(res: http.ServerResponse, model: string, id: string, delta: object, finish: string, usage: object): void {
	const base = { id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
	res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }] }));
	res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage }));
	res.write("data: [DONE]\n\n");
	res.end();
}

export async function startLearnModel(): Promise<LearnModel> {
	let inFlight = 0;
	const gateway = http.createServer((req, res) => {
		if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
			res.writeHead(404).end();
			return;
		}
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", () => {
			const prompt = promptTextOf(body);
			let parsed: { model?: unknown; tools?: Array<{ function?: { name?: unknown }; name?: unknown }> } = {};
			try { parsed = JSON.parse(body); } catch {}
			const model = String(parsed.model ?? "");
			const key = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
			if (!isLearnCall(prompt) && (parsed.tools ?? []).length > 0) {
				state.order.push("room");
				state.roomRequests.push({ tools: (parsed.tools ?? []).map((tool) => String(tool?.function?.name ?? tool?.name ?? "")), body });
				if (state.refuseRooms > 0) {
					state.refuseRooms -= 1;
					return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "This request is not accepted.", type: "invalid_request_error" } }));
				}
				const calls = state.roomLegs.shift() ?? [];
				const id = `cmpl_room_${state.roomRequests.length}`;
				const tool_calls = calls.map((call, index) => ({ index, id: call.id ?? `call_room_${state.roomRequests.length}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
				const reply = () => {
					if (res.destroyed) return;
					if (calls.length === 0) stream(res, model, id, { content: state.roomAnswer }, "stop", { prompt_tokens: 150, completion_tokens: 2, total_tokens: 152 });
					else stream(res, model, id, { ...(state.roomSaysFirst ? { content: state.roomSaysFirst } : {}), tool_calls }, "tool_calls", { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 });
				};
				if (state.holdRooms) state.roomsHeld.push(reply);
				else reply();
				return;
			}
			if (prompt.includes(TOLD_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.toldCalls.push(call);
				stream(res, model, `cmpl_told_${state.toldCalls.length}`, { content: state.toldReplyFor(call) }, "stop", { prompt_tokens: 500, completion_tokens: 40, total_tokens: 540 });
				return;
			}
			if (prompt.includes(STILL_TO_DO_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.doneCalls.push(call);
				stream(res, model, `cmpl_done_${state.doneCalls.length}`, { content: state.doneReplyFor(call) }, "stop", { prompt_tokens: 300, completion_tokens: 10, total_tokens: 310 });
				return;
			}
			if (prompt.includes(WITH_IT_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.withItCalls.push(call);
				stream(res, model, `cmpl_with_it_${state.withItCalls.length}`, { content: state.withItReplyFor(call) }, "stop", { prompt_tokens: 300, completion_tokens: 10, total_tokens: 310 });
				return;
			}
			if (prompt.includes(WAY_RIGHT_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.rightCalls.push(call);
				stream(res, model, `cmpl_right_${state.rightCalls.length}`, { content: state.rightReplyFor(call) }, "stop", { prompt_tokens: 300, completion_tokens: 10, total_tokens: 310 });
				return;
			}
			if (prompt.includes(WAYS_OUTGROWN_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.outgrownCalls.push(call);
				stream(res, model, `cmpl_outgrown_${state.outgrownCalls.length}`, { content: state.outgrownReplyFor(call) }, "stop", { prompt_tokens: 300, completion_tokens: 10, total_tokens: 310 });
				return;
			}
			if (prompt.includes(WAY_NOW_TASK)) {
				const call: LearnCall = { model, key, body, prompt };
				state.wayCalls.push(call);
				stream(res, model, `cmpl_way_${state.wayCalls.length}`, { content: state.wayReplyFor(call) }, "stop", { prompt_tokens: 300, completion_tokens: 10, total_tokens: 310 });
				return;
			}
			if (!isLearnCall(prompt)) {
				state.otherCalls.push({ model, key, body });
				const content = state.otherReplyFor(prompt);
				const reply = () => {
					if (!res.destroyed) stream(res, model, "cmpl_other", { content }, "stop", { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 });
				};
				if (state.holdOthers) state.othersHeld.push(reply);
				else reply();
				return;
			}
			const call: LearnCall = { model, key, body, prompt };
			state.order.push("learn");
			state.learnCalls.push(call);
			inFlight += 1;
			state.maxLearnInFlight = Math.max(state.maxLearnInFlight, inFlight);
			const answer = () => {
				inFlight -= 1;
				if (state.refuseWith !== null || state.refuseIf(call)) {
					if (!res.destroyed) res.writeHead(state.refuseWith ?? 429, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Insufficient credit on this account.", type: "insufficient_quota" } }));
					return;
				}
				if (!res.destroyed) stream(res, model, `cmpl_learn_${state.learnCalls.length}`, { content: sourcedByQuote(call.prompt, state.replyFor(call)) }, state.finishFor(call), { prompt_tokens: 1200, completion_tokens: 180, total_tokens: 1380 });
			};
			if (state.holdIf(call)) state.held.push({ call, answer });
			else answer();
		});
	});
	// An idle connection is never closed from here: a learn reusing one closed while the smoke's process was busy fails as a lost connection.
	gateway.keepAliveTimeout = 0;
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const state: LearnModel = {
		url: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`,
		learnCalls: [],
		toldCalls: [],
		toldReplyFor: () => '```json\n{"ops": []}\n```',
		doneCalls: [],
		doneReplyFor: () => '```json\n{"done": []}\n```',
		wayCalls: [],
		wayReplyFor: () => "```json\n{\"rules\": {}}\n```",
		outgrownCalls: [],
		outgrownReplyFor: () => "```json\n{\"rules\": {}}\n```",
		rightCalls: [],
		rightReplyFor: () => "```json\n{\"rules\": {}}\n```",
		withItCalls: [],
		withItReplyFor: () => '```json\n{"notes": {}}\n```',
		otherCalls: [],
		roomRequests: [],
		roomLegs: [],
		order: [],
		maxLearnInFlight: 0,
		holdIf: () => false,
		held: [],
		replyFor: (call) => (call.prompt.includes(SHORTEN_TASK) ? '```json\n{"notes": []}\n```' : factsReply(call.prompt)),
		finishFor: () => "stop",
		otherReplyFor: () => "OK",
		refuseWith: null,
		refuseIf: () => false,
		letHeldGo() {
			state.holdIf = () => false;
			for (const { answer } of state.held.splice(0)) answer();
		},
		holdRooms: false,
		roomsHeld: [],
		letRoomsGo() {
			state.holdRooms = false;
			for (const reply of state.roomsHeld.splice(0)) reply();
		},
		holdOthers: false,
		othersHeld: [],
		letOthersGo() {
			state.holdOthers = false;
			for (const reply of state.othersHeld.splice(0)) reply();
		},
		refuseRooms: 0,
		roomAnswer: "Done.",
		roomSaysFirst: "",
		close: () => gateway.close(),
	};
	return state;
}

/** Points a home's rooms at the stand-in model: `models` with their windows, the first the Memory model unless `memoryModel` names another. A model marked `reasoning` is sent a thinking level, as `reasoning_effort` in each call's body. */
export function writeLearnModelSettings(input: { agentDir: string; appDir: string; url: string; models: Array<{ id: string; contextWindow: number; reasoning?: true }>; memoryModel?: string }): void {
	fs.mkdirSync(input.agentDir, { recursive: true, mode: 0o700 });
	fs.mkdirSync(input.appDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(input.agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: input.url, api: "openai-completions", models: input.models.map((model) => ({ id: model.id, name: model.id, contextWindow: model.contextWindow, maxTokens: 16384, ...(model.reasoning ? { reasoning: true } : {}) })) } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(input.agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-learning-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(input.appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: input.models.map((model) => ({ modelId: model.id })), maintenanceModel: input.memoryModel ?? input.models[0].id }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(input.appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });
}

/** Where learning starts in a room, as the update writes it; null: a room made by this version, as its creation writes it. */
export function plantLearnStart(roomDir: string, learnsFrom: { conversationId: string; entryId: string } | null): void {
	const file = path.join(roomDir, "runtime", "memory-update.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, learnsFrom, doneAt: new Date().toISOString(), ...(learnsFrom ? {} : { answersMarked: true }) })}\n`);
}

/** Memory switched on at `at`, as the switch writes it. */
export function plantMemoryOn(roomDir: string, at: Date): void {
	const file = path.join(roomDir, "runtime", "memory-switch.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, on: true, changedAt: at.toISOString() })}\n`);
}

export const FILLER = "We went through the supplier review in the detail people use, with the dates and figures that matter later. ";
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

export interface LearnRoom {
	agentId: string;
	threadId: string;
	dir: string;
	sessionFile: string;
	session: { appendMessage(message: unknown): string; appendCustomEntry(customType: string, data?: unknown): string; branch(id: string): void; getEntry(id: string): { parentId: string | null } | undefined; getBranch(): Array<{ id: string }> };
}

/**
 * The rooms a smoke learns in, in this process: each with Memory on (unless asked off) since a minute before its
 * chat, a start record of null, and an open conversation on `chat`.
 */
export async function learnRooms(input: { root: string; cwd: string; chat: { provider: string; model: string }; model: LearnModel }) {
	const pa = await import("../src/persistent-agents.js");
	const learn = await import("../src/memory-learn.js");
	const { setMemoryOn } = await import("../src/memory-switch.js");
	const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
	let count = 0;
	const model = { ...input.chat, label: input.chat.model };
	const switchedOn = () => new Date(Date.now() - 60_000);

	function openThread(agentId: string, threadId: string, active = true): Pick<LearnRoom, "session" | "sessionFile"> {
		const written = pa.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model, items: [] }, {
			createRuntime: ({ model }) => pa.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd: input.cwd }),
		});
		if (written.thread.runtime.kind !== "pi-session-jsonl") throw new Error(`${threadId} has no session file`);
		if (active) pa.writePersistentAgentRuntimeState(agentId, { state: "active", activeThreadId: threadId, model });
		return { session: pa.openPersistentAgentPiSessionManager(agentId, written.thread.runtime, input.cwd) as LearnRoom["session"], sessionFile: path.join(input.root, agentId, written.thread.runtime.sessionFileRelPath) };
	}

	function makeRoom(label: string, options: { memory?: boolean } = {}): LearnRoom {
		count += 1;
		const agentId = pa.createPersistentAgentFromScaffoldInput({ displayName: `Learning ${label} ${count}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const threadId = `pi_learn_${count}`;
		const dir = path.join(input.root, agentId);
		// A room made on the desktop starts with Memory on; asked off, it has no switch file, as a room from before the update.
		if (options.memory !== false) setMemoryOn(agentId, true, switchedOn());
		else fs.rmSync(path.join(dir, "runtime", "memory-switch.json"), { force: true });
		plantLearnStart(dir, null);
		return { agentId, threadId, dir, ...openThread(agentId, threadId) };
	}

	/** Her message; `filler` repeats add bulk. Returns its entry id. */
	const said = (room: Pick<LearnRoom, "session">, text: string, filler = 0, at = Date.now()): string =>
		room.session.appendMessage({ role: "user", content: `${text} ${FILLER.repeat(filler)}`.trim(), timestamp: at });
	const answered = (room: Pick<LearnRoom, "session">, text: string, stopReason: "stop" | "error" = "stop", at = Date.now()): string =>
		room.session.appendMessage({ role: "assistant", content: [{ type: "text", text }], api: "openai-completions", provider: input.chat.provider, model: input.chat.model, usage, stopReason, timestamp: at });
	/** A tool call and its output. */
	function readTool(room: Pick<LearnRoom, "session">, output: string, tool: { name: string; arguments: object; id?: string; details?: object } = { name: "calendar", arguments: {} }): void {
		const id = tool.id ?? `call_${Math.random().toString(36).slice(2, 10)}`;
		room.session.appendMessage({ role: "assistant", content: [{ type: "toolCall", id, name: tool.name, arguments: tool.arguments }], api: "openai-completions", provider: input.chat.provider, model: input.chat.model, usage, stopReason: "toolUse", timestamp: Date.now() });
		room.session.appendMessage({ role: "toolResult", toolCallId: id, toolName: tool.name, content: [{ type: "text", text: output }], ...(tool.details ? { details: tool.details } : {}), isError: false, timestamp: Date.now() });
	}

	const notesOf = (agentId: string) => loadMemoryDocument(agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries);
	const noteTexts = (agentId: string) => notesOf(agentId).map((entry) => entry.text).join("\n");
	/** How many saves the room's learns have made. */
	const learnSaves = (room: Pick<LearnRoom, "dir">) => {
		try {
			return fs.readdirSync(path.join(room.dir, "events", "chat-learn")).filter((name) => name.endsWith(".json")).length;
		} catch {
			return 0;
		}
	};
	const journalOf = (room: Pick<LearnRoom, "dir" | "threadId">) => path.join(room.dir, "runtime", "learn", `${room.threadId}.json`);
	/** The learn the journal holds as cut, if any. */
	const cutLearnOf = (room: Pick<LearnRoom, "dir" | "threadId">) => (fs.existsSync(journalOf(room)) ? JSON.parse(fs.readFileSync(journalOf(room), "utf-8")).learn : undefined);

	/** Asks for a learn as `trigger` and waits until every learn asked has ended; the learn calls it made. */
	async function learnNow(room: Pick<LearnRoom, "agentId" | "threadId">, trigger: Parameters<typeof learn.requestLearn>[2] = "now"): Promise<LearnCall[]> {
		const since = input.model.learnCalls.length;
		learn.requestLearn(room.agentId, room.threadId, trigger);
		await learn.learnsSettledForTests();
		return input.model.learnCalls.slice(since);
	}

	/** Answers every held call and waits until every learn asked has ended. */
	async function letHeldGo(): Promise<void> {
		input.model.letHeldGo();
		await learn.learnsSettledForTests();
	}

	/**
	 * The app closed with the call that reads `words` in flight: the disk as it stood then, the learn's journal holding
	 * the parts it finished and that one waiting. The process is gone, so its learn ends here and its answer is lost.
	 */
	async function cutInFlight(room: LearnRoom, words: string): Promise<void> {
		input.model.holdIf = (call) => call.prompt.includes(words);
		learn.requestLearn(room.agentId, room.threadId, "now");
		const until = Date.now() + 60_000;
		while (input.model.held.length === 0) {
			if (Date.now() > until) throw new Error(`the call that reads "${words}" never went out`);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		const journal = fs.readFileSync(journalOf(room), "utf-8");
		const switchFile = path.join(room.dir, "runtime", "memory-switch.json");
		const memorySwitch = fs.readFileSync(switchFile, "utf-8");
		// Off for the moment the lost answer comes back, so this process saves nothing a closed app wouldn't have.
		setMemoryOn(room.agentId, false);
		await letHeldGo();
		fs.writeFileSync(journalOf(room), journal);
		fs.writeFileSync(switchFile, memorySwitch);
	}

	return { pa, learn, setMemoryOn, switchedOn, openThread, makeRoom, said, answered, readTool, notesOf, noteTexts, learnSaves, journalOf, cutLearnOf, learnNow, letHeldGo, cutInFlight };
}
