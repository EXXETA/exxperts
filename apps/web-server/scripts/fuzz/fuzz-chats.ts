// Chats at random in several rooms at once, each open in two windows, with an AI whose answers break off, stall or are
// nonsense (fuzz-model.ts), windows that drop and come back, and frames no page would send.
//
//   npx tsx scripts/fuzz/fuzz-chats.ts [seed] [seconds]
//
// What counts as a find: the server ends or stands still, a message is lost without a word or kept twice, words of one
// room turn up in another, a room no longer answers once the AI is well again, or a chat reads differently after a restart.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SMOKE_AUTH_HEADERS } from "../smoke-server-process.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel, type FuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, oddValue, seeded, type Random } from "./fuzz-random.js";

const WebSocketImpl: any = (await import("ws")).default;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface Sent { room: string; mark: string; how: "prompt" | "steer"; at: number; refused?: string; on?: Window; /** The server named it in a frame of its answer. */ taken?: true }

export interface Item { id: string; kind: string; text?: string }

export class Window {
	socket?: any;
	ready = false;
	asks: Array<{ id: string; frame: Record<string, unknown> }> = [];
	frames = 0;
	/** What went both ways, newest last, for a find's story. */
	story: string[] = [];
	/** When it went away, each time. */
	left: number[] = [];
	private tell(way: string, text: string): void { this.story.push(`${Date.now() % 1e6} ${way} ${text.slice(0, 2_000)}`); }
	constructor(private readonly server: FuzzServer, readonly room: string, private readonly thread: () => string, private readonly sent: Map<string, Sent>, private readonly odd: string[]) {}
	open(): Promise<void> {
		this.close();
		this.tell("==", "opens");
		const socket = this.socket = new WebSocketImpl(`${this.server.baseUrl.replace("http", "ws")}/ws?persistentAgentId=${this.room}&conversationId=${encodeURIComponent(this.thread())}&reattach=1&follow=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		return new Promise((resolve) => {
			const settle = () => { clearTimeout(late); resolve(); };
			const late = setTimeout(settle, 8_000);
			socket.on("error", settle).on("close", (code: number, why: Buffer) => { this.tell("==", `closed by the server ${code} ${why}`); this.ready = false; settle(); });
			socket.on("message", (raw: Buffer) => {
				this.frames += 1;
				this.tell("<-", raw.toString());
				let frame: Record<string, any>;
				try { frame = JSON.parse(raw.toString()) as Record<string, any>; } catch { this.odd.push(`a frame that is no JSON: ${raw.toString().slice(0, 100)}`); return; }
				for (const [, id] of raw.toString().matchAll(/"(?:promptId|itemId)":"([uk]\d+_\w+?)(?:-|")/g)) { const mine = this.sent.get(id!); if (mine) mine.taken = true; }
				if (frame.type === "ready") { this.ready = true; settle(); }
				if (frame.type === "ui_request" || frame.type === "extension_ui_request") this.asks.push({ id: String(frame.id), frame });
				// Back with this page, which holds it and shows it as not sent.
				if (frame.type === "steer_returned") for (const { id } of (frame.messages ?? []) as Array<{ id: string }>) { const mine = this.sent.get(id); if (mine) mine.refused = "returned"; }
				if ((frame.type === "error" || /refused|withdrawn/.test(String(frame.type))) && typeof frame.id === "string") { const mine = this.sent.get(frame.id); if (mine) mine.refused = String(frame.code ?? frame.reason ?? frame.message ?? frame.type); }
			});
		});
	}
	send(frame: unknown): boolean {
		if (this.socket?.readyState !== WebSocketImpl.OPEN) return false;
		this.tell("->", JSON.stringify(frame));
		this.socket.send(typeof frame === "string" ? frame : JSON.stringify(frame));
		return true;
	}
	close(): void { if (this.socket) { this.tell("==", "goes away"); this.left.push(Date.now()); } this.socket?.removeAllListeners("message"); this.socket?.terminate(); this.socket = undefined; this.ready = false; }
}

/** A chat's messages as the page shows them: what the app set aside when it shortened the chat stands above the rest. */
export async function chatItems(server: FuzzServer, room: string, thread: string): Promise<{ items: Item[]; raw: string }> {
	const at = `/api/persistent-agents/${room}/threads/${encodeURIComponent(thread)}`;
	const { text } = await server.ask("GET", at);
	try {
		const read = JSON.parse(text) as { items?: Item[]; thread?: { items?: Item[] } };
		const items = [...read.items ?? read.thread?.items ?? []];
		for (let before: number | undefined, parts = 0; parts < 200; parts += 1) {
			const answer = JSON.parse((await server.ask("GET", `${at}/earlier${before === undefined ? "" : `?before=${before}`}`)).text) as { segment: { seq: number; items: Item[] } | null };
			if (!answer.segment) break;
			items.unshift(...answer.segment.items);
			before = answer.segment.seq;
		}
		return { items, raw: text };
	} catch (error) { return { items: [], raw: `${String(error).slice(0, 200)} ${text}` }; }
}

/** The part of a window's story from a message on. */
const around = (story: string[], mark: string): string => { const at = story.findIndex((line) => line.includes("->") && line.includes(mark)); return story.slice(Math.max(0, at - 4), at + 16).map((line) => `      ${line.slice(0, 280)}`).join("\n"); };

const FRAME_TYPES = ["prompt", "continue", "stop_beside", "abort", "stop_reveal", "steer", "hold", "held_drop", "steer_withdraw", "line_edit", "line_withdraw", "forget_notice_seen", "effort", "ui_response", "room_folder_remove", "room_folder_restore", "room_commands_off", "still_here", "conversation_seen", "consult", "consult_abort", "consult_done", "consult_remove", "task_abort", "task_iterate", "nothing_known"];
const FRAME_FIELDS = ["id", "text", "shown", "transfers", "effort", "explicit", "line", "voice", "itemId", "messages", "edit", "level", "value", "path", "consultId", "taskId", "forget", "replaces", "replacesHeld", "sendOn", "again", "memoryOff", "targets", "question", "skip", "now", "declines", "forNext", "quotes"];

/** What a message replies to: messages of any room, and now and then nothing of the kind. */
const quotesOf = (random: Random, ids: string[]): unknown => (random.chance(0.15) ? oddValue(random) : Array.from({ length: random.int(8) }, () => (random.chance(0.1) ? oddValue(random) : { of: random.pick([...ids.slice(-20), "gone"]), by: random.pick(["room", "person"]), text: random.pick([...ODD_TEXTS, "All is well.", "long ".repeat(3_000)]), ...(random.chance(0.3) ? { part: true } : {}), ...(random.chance(0.2) ? { from: "pi_picture_3" } : {}) })));

export interface ChatRun { turns: number; finds: string[]; did: Record<string, number> }

export async function fuzzChats(server: FuzzServer, model: FuzzModel, seed: string, seconds: number, rooms = 4): Promise<ChatRun> {
	const finds: string[] = [];
	const did: Record<string, number> = {};
	const sent = new Map<string, Sent>();
	const list = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string; activeThread?: { threadId?: string } }>).slice(0, rooms);
	const until = Date.now() + seconds * 1_000;
	const threadNow = async (room: string): Promise<string> => {
		const { text } = await server.ask("GET", `/api/persistent-agents/${room}/runtime`);
		const found = /"activeThreadId":"([^"]+)"/.exec(text)?.[1];
		return found ?? "none";
	};
	const threads = new Map<string, string>();
	for (const { id } of list) threads.set(id, await threadNow(id));

	const roomLane = async (room: string, which: number): Promise<Window[]> => {
		const random: Random = seeded(`${seed}/chat/${which}`);
		const windows = [0, 1].map(() => new Window(server, room, () => threads.get(room)!, sent, finds));
		await windows[0]!.open();
		let count = 0;
		const act = async (): Promise<void> => {
			const window = random.pick(windows);
			if (!window.socket) return window.open();
			const id = `u${which}_${(count += 1)}`, mark = `mark-${which}-${count}-end`;
			const what = random.pick(["prompt", "prompt", "prompt", "steer", "steer", "abort", "drop", "drop after sending", "reload", "answer a question", "answer a question", "withdraw", "effort", "hold", "nonsense", "nonsense", "continue", "both windows", "new window", "wait", "wait", "wait"]);
			did[what] = (did[what] ?? 0) + 1;
			const text = `${mark} ${random.chance(0.3) ? random.pick(ODD_TEXTS) : random.pick(["please look at the notes", "what is next?", "make a file with the costs", "x".repeat(random.pick([10, 20_000]))])}`;
			const say = (how: Sent["how"], on: Window) => { if (on.send({ type: how, id, text, ...(random.chance(0.5) ? { shown: { text, files: [] } } : {}), ...(random.chance(0.1) ? { memoryOff: true } : {}), ...(random.chance(0.1) ? { voice: true } : {}), ...(random.chance(0.35) ? { quotes: quotesOf(random, [...sent.keys()]) } : {}) })) sent.set(id, { room, mark, how, at: Date.now(), on }); };
			switch (what) {
				case "prompt": say("prompt", window); break;
				case "steer": say("steer", window); break;
				case "both windows": say("prompt", windows[0]!); if (windows[1]!.socket) { count += 1; const other = `u${which}_${count}`; const second = `mark-${which}-${count}-end`; if (windows[1]!.send({ type: "prompt", id: other, text: second })) sent.set(other, { room, mark: second, how: "prompt", at: Date.now(), on: windows[1] }); } break;
				case "abort": window.send({ type: "abort", shown: random.int(50), ...(random.chance(0.2) ? { forNext: true } : {}) }); break;
				case "drop": window.close(); break;
				case "drop after sending": say(random.chance(0.7) ? "prompt" : "steer", window); await wait(random.pick([0, 5, 60])); window.close(); break;
				case "reload": await window.open(); break;
				case "answer a question": { const ask = window.asks.shift(); if (ask) window.send({ type: "ui_response", id: ask.id, value: random.pick<unknown>([true, false, "yes", null, "once", "always", oddValue(random)]) }); break; }
				case "withdraw": window.send({ type: "steer_withdraw", id: `u${which}_${Math.max(1, count - 1 - random.int(3))}`, edit: random.chance(0.5) }); break;
				case "effort": window.send({ type: "effort", level: random.pick(["low", "high", "off", "x"]), explicit: random.chance(0.5) }); break;
				case "hold": { const words = `${mark} held`; if (window.send({ type: "hold", messages: [{ id, text: words }] })) sent.set(id, { room, mark, how: "steer", at: Date.now(), on: window }); break; }
				case "continue": window.send({ type: "continue", id }); break;
				case "nonsense": window.send(random.chance(0.25) ? random.pick(["", "{", "null", "5", "[]", "\"x\"", "\u0000", "[".repeat(20_000)]) : { type: random.pick(FRAME_TYPES), ...Object.fromEntries(FRAME_FIELDS.filter(() => random.chance(0.25)).map((field) => [field, oddValue(random)])) }); break;
				case "new window": await random.pick(windows).open(); break;
				case "wait": await wait(random.pick([20, 200, 900])); break;
			}
			await wait(random.pick([0, 0, 10, 80]));
		};
		while (Date.now() < until && server.alive()) await act();
		return windows;
	};
	// Every room and window waits while the server stands still.
	let watching = true, longest = 0;
	const watch = (async () => { while (watching && server.alive()) { const { ms } = await server.ask("GET", "/healthz", undefined, { timeoutMs: 60_000 }); longest = Math.max(longest, ms); await wait(200); } })();
	const windowsOf = await Promise.all(list.map(({ id }, which) => roomLane(id, which)));
	if (!server.alive()) return { turns: model.asked.length, finds: [...finds, "THE SERVER ENDED"], did };

	// The AI is well again: each room answers a plain question.
	model.share = 0;
	const itemsOf = (room: string) => chatItems(server, room, threads.get(room)!);
	await Promise.all(list.map(async ({ id: room }, which) => {
		for (const window of windowsOf[which]!) window.close();
		await wait(300);
		const window = new Window(server, room, () => threads.get(room)!, sent, finds);
		await window.open();
		let answered = false;
		const log: string[] = [];
		for (let tries = 0; tries < 6 && !answered; tries += 1) {
			window.send({ type: "abort" });
			await wait(700);
			window.socket?.on("message", (raw: Buffer) => { const text = raw.toString(); if (log.length < 400) log.push(text.slice(0, 200)); });
			window.send({ type: "prompt", id: `u${which}_last${tries}`, text: `last-${which}-${tries} are you well?` });
			for (let waited = 0; waited < 80 && !answered; waited += 1) {
				await wait(100);
				const { items } = await itemsOf(room);
				const at = items.findIndex((item) => item.id === `u${which}_last${tries}`);
				answered = at >= 0 && items.slice(at + 1).some((item) => /All is well/.test(item.text ?? ""));
			}
			if (!answered) await window.open();
		}
		if (!answered) finds.push(`${room} no longer answers: ${[...new Set(log.map((line) => line.replace(/"seq":\d+/, "").slice(0, 160)))].slice(-6).join(" | ")}`);
		window.close();
	}));
	await wait(1_000);

	watching = false;
	await watch;
	if (longest > 5_000) finds.push(`the server stood still for ${Math.round(longest / 1_000)} s`);

	// Every message is in its chat once, or its page was told, or it is held.
	const after = new Map<string, Item[]>();
	for (const { id: room } of list) {
		const { items, raw } = await itemsOf(room);
		if (items.length === 0) finds.push(`${room}: the chat can't be read or is empty: ${raw.slice(0, 200)}`);
		after.set(room, items);
	}
	const heldFile = (room: string) => { const folder = path.join(server.home, ".exxperts", "app", "personalized-agents", room, "runtime"); return fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /held/.test(entry.name + entry.parentPath)).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).join("\n"); };
	const held = new Map(list.map(({ id }) => [id, heldFile(id)]));
	for (const [id, one] of sent) {
		const own = after.get(one.room)!.filter((item) => item.kind === "user" && (item.text ?? "").includes(one.mark));
		if (own.length > 1) finds.push(`${one.how} ${id} stands ${own.length} times in ${one.room}`);
		// A page keeps what went out as it lost its connection until the server names it, and holds it when it is back. On a
		// busy computer the server reads a frame seconds later, and lets a message go whose page has left.
		const lost = one.on?.left.find((at) => at >= one.at);
		if (own.length === 0 && !one.refused && (one.taken || lost === undefined || lost - one.at > 15_000) && !held.get(one.room)!.includes(one.mark)) finds.push(`${one.how} ${id} is nowhere, and its page was told nothing${one.taken ? " (its answer had begun)" : ""}${one.on ? `\n${around(one.on.story, one.mark)}` : ""}`);
		if (own.length === 0 && finds.at(-1)?.startsWith(`${one.how} ${id} is nowhere`)) finds[finds.length - 1] += `\n   in every window:\n${windowsOf.flat().filter((window) => window.room === one.room).flatMap((window) => window.story).filter((line) => new RegExp(`${id}\\b|${one.mark}`).test(line)).sort().map((line) => { const at = line.search(new RegExp(`${id}\\b|${one.mark}`)); return `      ${line.slice(0, 60)} … ${line.slice(Math.max(0, at - 60), at + 80)}`; }).join("\n")}`;
		for (const [room, items] of after) if (room !== one.room && JSON.stringify(items).includes(one.mark)) finds.push(`${id} of ${one.room} stands in ${room}`);
	}
	const ids = new Map<string, number>();
	for (const [room, items] of after) { ids.clear(); for (const { id } of items) ids.set(id, (ids.get(id) ?? 0) + 1); for (const [id, times] of ids) if (times > 1) finds.push(`${room}: the item ${id} stands ${times} times`); }
	for (const body of model.asked) {
		const marks = new Set([...body.matchAll(/mark-(\d+)-\d+-end/g)].map(([, which]) => which));
		if (marks.size > 1) { finds.push(`one request to the AI holds words of rooms ${[...marks].join(" and ")}`); break; }
	}
	await server.stop();
	await server.start();
	for (const { id: room } of list) {
		const { items: all, raw } = await itemsOf(room);
		const before = after.get(room)!;
		if (all.length === 0 && before.length > 0) { finds.push(`${room} can't be read after a restart, or is empty: ${raw.slice(0, 300)}`); continue; }
		// A task whose time came while the app was closed runs once it is back.
		const known = new Set(before.map(({ id }) => id)), items = all.filter(({ id }) => known.has(id) || !/scheduled/.test(id));
		if (JSON.stringify(items.map(({ id, kind, text }) => [id, kind, text])) !== JSON.stringify(before.map(({ id, kind, text }) => [id, kind, text]))) {
			// The first place where the two part, with what stands before it.
			const told = ({ id, kind, text }: (typeof items)[number]) => `${kind} ${id} ${(text ?? "").replace(/\s+/g, " ").slice(0, 110)}`, at = items.findIndex((item, n) => !before[n] || told(item) !== told(before[n]!));
			finds.push(`${room} reads differently after a restart: ${before.length} items before, ${items.length} after\n   before:\n      ${before.slice(Math.max(0, at - 2), at + 4).map(told).join("\n      ")}\n   after:\n      ${items.slice(Math.max(0, at - 2), at + 6).map(told).join("\n      ")}`);
		}
	}
	return { turns: model.asked.length, finds, did };
}

/** Asks a room a plain question on the chat it has open; what went wrong, or nothing. A room that says why it can't is fine. */
export async function askRoom(server: FuzzServer, room: string, id = `ufine_${Date.now()}`, story: string[] = []): Promise<string | undefined> {
	const thread = /"activeThreadId":"([^"]+)"/.exec((await server.ask("GET", `/api/persistent-agents/${room}/runtime`)).text)?.[1] ?? "pi_fuzz_new";
	const window = new Window(server, room, () => thread, new Map(), []);
	await window.open();
	window.send({ type: "prompt", id, text: "Are you well?" });
	let answered = false;
	for (let waited = 0; waited < 80 && !answered; waited += 1) { await wait(100); answered = window.story.some((line) => /All is well|"type":"error",.*"message":"/.test(line)); }
	window.close();
	story.push(...window.story);
	// A room whose own files are gone says so in its status.
	if (!answered && (await server.ask("GET", `/api/persistent-agents/${room}/status`)).text.includes("missing")) return undefined;
	return answered ? undefined : window.story.filter((line) => !/status/.test(line)).slice(-4).join(" | ");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "30"] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-chats-${seed}`), model.port));
	const before = server.memory();
	const { turns, finds, did } = await fuzzChats(server, model, seed, Number(seconds));
	console.log(`seed ${seed}: ${turns} requests to the AI, memory ${Math.round(before)} → ${Math.round(server.memory())} MB`, JSON.stringify(did));
	for (const find of finds) console.log("FIND", find.slice(0, 5_000));
	console.log("--- error lines");
	const lines = new Map<string, number>();
	for (const line of server.errors()) { const short = line.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 900); lines.set(short, (lines.get(short) ?? 0) + 1); }
	for (const [line, count] of [...lines].slice(0, 40)) console.log(`${count}× ${line}`);
	fs.writeFileSync(path.join(os.tmpdir(), `exxperts-fuzz-chats-${seed}.log`), server.log());
	await server.stop();
	model.close();
	process.exit(0);
}
