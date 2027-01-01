// The made-up world the README's and the guide's pictures are taken in: one person's rooms, with their notes, chats,
// files, tasks, mail and calendar, one website, and a scripted model. Everything stays on this computer and nobody in it
// is real, so a picture can never show a person's own rooms. picture-take.ts opens it and takes the pictures.
//
//   npx tsx scripts/picture-world.ts [port]     (from apps/web-server, after npm run build)
//
// prints the address to open, for looking around by hand.
//
// The website has a name of its own in the pictures, casa-do-mirante.example. Where that name leads to this computer
// (a line in /etc/hosts, port 80 free) the room opens it by name; elsewhere by number, and the pictures show that.
import dns from "node:dns/promises";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sampleCalendars, startCalendarStandIn } from "./everyday-calendar-stand-in.mjs";
import { startMailStandIn } from "./everyday-mail-stand-in.mjs";
import { parseMemoryDocument, renderMemoryDocument } from "../src/memory-entries.js";
import { chatLinesOf, notesShownIn, plantLearnStart, promptTextOf } from "./smoke-learn-model.js";
import { modelGateway, type GatewayCall } from "./smoke-model-gateway.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { authedFetch, keptPort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { INN, innSite } from "./picture-world-inn.js";
import { MAILS, ROOMS, SENT, TASKS } from "./picture-world-rooms.js";
import { SCRIPT, type Leg } from "./picture-world-script.js";

const PASSWORD = "sample-app-password";
const ME = "robin@example.com";
const MINUTE = 60_000;
const NOTHING_USED = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

export interface PictureWorld {
	baseUrl: string;
	/** The address that opens the app signed in; a page adds its own `#/...`. */
	entry: string;
	/** Each room's id, by its name. */
	rooms: Record<string, string>;
	/** Milliseconds between the words of an answer: a film gives them time, a picture does not. */
	pace: { words: number; think: number };
	post(route: string, body: unknown, method?: string): Promise<any>;
	log(): string;
	close(): Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => String((part as { text?: unknown }).text ?? "")).join("\n") : "");

/** What a room learns from its chat here: each script line that carries `learns` gives its notes, once its words are in the part the model is shown. */
function learned(prompt: string): string {
	const lines = chatLinesOf(prompt), notes = notesShownIn(prompt);
	const ops = SCRIPT.flatMap(({ asks, learns }) => {
		const from = lines.find(({ text }) => asks.test(text));
		if (!from || !learns) return [];
		return learns.flatMap(({ instead, done, topic, text }): object[] => {
			const old = notes.find((note) => (instead ?? done)?.test(note.text));
			if (done) return old ? [{ op: "done", id: old.id, sources: [from.ref] }] : [];
			return [old ? { op: "change", id: old.id, text, sources: [from.ref] } : { op: "add", topic, text, sources: [from.ref] }];
		});
	});
	return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
}

/** The planted notes as notes the room took from its chat some days ago: a later word of the person's then changes them in place, as it does for real ones. */
function agesOf(file: string, now: number): void {
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf8"));
	for (const [at, entry] of doc.topics.flatMap((topic) => topic.entries).entries()) entry.kind !== "item" && Object.assign(entry, { origin: "chat", saved: new Date(now - (4 + at) * 86_400_000).toISOString().slice(0, 10) });
	fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
}

/** A question to all rooms: what is still open, each fact with the number its room has in what the model is shown. */
function acrossRooms(prompt: string): string | null {
	const room = (name: string) => /\d+/.exec(new RegExp(`# \\[\\[\\d+\\]\\] ${name}`).exec(prompt)?.[0] ?? "")?.[0];
	const [kitchen, mum, tax] = [room("Kitchen renovation"), room("Mum's 70th birthday"), room("Tax return")];
	return kitchen && mum && tax ? `Three things are open, and the lamp comes first:\n\n- **The lamp over the table** is the last choice for the kitchen, and the tiler starts on 11 January [[${kitchen}]]\n- **The ground floor** for the birthday dinner, which the restaurant still has to confirm [[${mum}]]\n- **The bank's interest statement** for your tax return [[${tax}]]` : null;
}

function scriptedModel(pace: PictureWorld["pace"], origin: string) {
	let count = 0;
	return http.createServer((req, res) => {
		let body = "";
		req.on("data", (part) => { body += part; });
		req.on("end", async () => {
			const parsed = JSON.parse(body || "{}") as { model?: string; tools?: Array<{ function?: { name?: string; description?: string } }>; messages?: Array<{ role: string; content: unknown }> };
			const messages = (parsed.messages ?? []).map(({ role, content }) => ({ role, text: textOf(content) }));
			const base = { id: `cmpl_${(count += 1)}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: parsed.model };
			const send = (delta: unknown, finish: string | null = null, usage?: unknown) => { if (!res.destroyed) res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`); };
			const begin = () => res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
			const say = async (words: string, slowly: boolean) => {
				for (const piece of slowly && pace.words > 0 ? words.match(/\s*\S+/g) ?? [words] : [words]) { send({ role: "assistant", content: piece }); if (slowly && pace.words > 0) await wait(pace.words); }
				send({}, "stop", { prompt_tokens: 9_400, completion_tokens: Math.ceil(words.length / 4), total_tokens: 9_400 + Math.ceil(words.length / 4) });
				res.end("data: [DONE]\n\n");
			};
			begin();
			const tools = parsed.tools ?? [];
			if (tools.length === 0) return void say(/## Task: Learn/.test(promptTextOf(body)) ? learned(promptTextOf(body)) : /## Task: /.test(promptTextOf(body)) ? '```json\n{"ops": [], "notes": []}\n```' : acrossRooms(promptTextOf(body)) ?? "KEEP", false);
			// The room adds notes of its own after the person's words, so the last message a script line knows counts.
			const at = messages.map(({ role, text }) => role === "user" && SCRIPT.some(({ asks }) => asks.test(text))).lastIndexOf(true);
			const line = SCRIPT.find(({ asks }) => asks.test(messages[at]?.text ?? ""));
			const since = messages.slice(at + 1).filter(({ role }) => role === "tool").map(({ text }) => text);
			// A first page that needs a yes is handed back once, to be asked for with the others: the same call again.
			const held = since.filter((text) => /^Not opened yet/.test(text)).length;
			const leg: Leg = line?.legs[since.length - held] ?? { says: "Done." };
			await wait(pace.think);
			if ("waits" in leg) { while (!res.destroyed) await wait(500); return; }
			if ("says" in leg) return void say(leg.says, true);
			// A ref keeps its name while its page stays, so the newest page text that has it counts.
			const ref = (shape: RegExp) => /\[ref=(\w+)\]/.exec(messages.map(({ text }) => text).join("\n").split("\n").reverse().find((each) => shape.test(each)) ?? "")?.[1] ?? "missing";
			const about = tools.find((tool) => tool.function?.name === "mcp")?.function?.description ?? "";
			const mail = [...about.matchAll(/([\w-]+) is "([^"]+)"/g)].find(([, , shown]) => /mail/i.test(shown!))?.[1] ?? "mail";
			const calls: GatewayCall[] = leg.calls({ ref, mail, origin, results: since });
			send({ role: "assistant", content: leg.first ?? null, tool_calls: calls.map((call, index) => ({ index, id: `call_${count}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) });
			send({}, "tool_calls", { prompt_tokens: 9_100, completion_tokens: 40, total_tokens: 9_140 });
			res.end("data: [DONE]\n\n");
		});
	});
}

const listening = async (server: http.Server, port = 0): Promise<number> => {
	await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
	return (server.address() as AddressInfo).port;
};

/** The website under its own name where this computer allows that, or by number. */
async function startInn(): Promise<{ server: http.Server; origin: string }> {
	const server = innSite();
	const mine = await dns.lookup(INN).then(({ address }) => address.startsWith("127."), () => false);
	if (mine && await listening(server, 80).then(() => true, () => false)) return { server, origin: `http://${INN}` };
	return { server, origin: `http://127.0.0.1:${await listening(server)}` };
}

export async function startPictureWorld(options: { port?: number } = {}): Promise<PictureWorld> {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-pictures-")));
	const home = path.join(root, "robin"), agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "Europe/Zurich" });
	for (const name of ["EXXPERTS_STATE_HOME", "EXXPERTS_DATA_DIR"]) delete process.env[name];

	const pace = { words: 0, think: 0 };
	const inn = await startInn();
	const model = scriptedModel(pace, inn.origin);
	await listening(model);
	// Only the settings that point the rooms at the scripted model come from the smokes' gateway; the name is one no company has.
	const settings = modelGateway();
	settings.server.address = () => model.address();
	settings.writeSettings(agentDir, appDir);
	for (const file of [path.join(agentDir, "models.json"), path.join(appDir, "openai-compatible-ai-profile.json")]) fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("Synthetic Gateway", "Your AI").replaceAll("Room Model", "Your AI"));

	const now = Date.now();
	const mail = await startMailStandIn({ address: ME, password: PASSWORD, messages: MAILS(now, ME), sent: SENT(now, ME) });
	const calendar = await startCalendarStandIn({ user: ME, password: PASSWORD, calendars: sampleCalendars(new Date(), ME) });

	const agents = await import("../src/persistent-agents.js");
	const memory = await import("../src/memory-entries-api.js"), used = await import("../src/persistent-room-last-used.js");
	const lock = { provider: "openai-compatible", model: "room-model", label: "Your AI" };
	const rooms: Record<string, string> = {};
	for (const [place, room] of ROOMS.entries()) {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName: room.name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
		rooms[room.name] = id;
		for (const [topic, notes] of Object.entries(room.notes)) for (const text of notes) memory.addMemoryEntry(id, { kind: "fact", topic, text } as never);
		for (const text of room.open ?? []) memory.addMemoryEntry(id, { kind: "item", text });
		// A room made now, not one from before rooms learned by themselves: those say once that their memory was brought up to date.
		plantLearnStart(path.join(agentsRoot, id), null);
		agesOf(path.join(agentsRoot, id, "L1b", "current.md"), now);
		const ended = now - room.minutesAgo * MINUTE;
		const items = room.chat.flatMap(([you, it], at) => {
			const ts = ended - (room.chat.length - 1 - at) * 26 * 60 * MINUTE;
			return [{ kind: "user", id: `u${place}_${at}`, text: you, ts }, { kind: "assistant", id: `a${place}_${at}`, text: it, ts: ts + 9_000, done: true }];
		});
		const thread = `pi_picture_${place}`;
		// Kept as a real chat is, in a session of its own, or the room could not learn from it.
		const written = agents.writePersistentAgentThread(id, thread, { state: "standby", origin: "home", model: lock, items } as never, {
			createRuntime: ({ model: chosen }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: id, threadId: thread, model: chosen, cwd: home }),
		});
		if (written.thread.runtime.kind !== "pi-session-jsonl") throw new Error(`${room.name} has no session file`);
		const session = agents.openPersistentAgentPiSessionManager(id, written.thread.runtime, home) as { appendMessage(message: unknown): string };
		for (const { kind, text, ts } of items) session.appendMessage(kind === "user" ? { role: "user", content: text, timestamp: ts } : { role: "assistant", content: [{ type: "text", text }], api: "openai-completions", provider: lock.provider, model: lock.model, usage: NOTHING_USED, stopReason: "stop", timestamp: ts });
		agents.writePersistentAgentRuntimeState(id, { state: "standby", activeThreadId: thread, model: lock } as never);
		used.recordPersistentRoomLastUsed(id, "server", {}, new Date(ended));
	}

	const port = options.port ?? await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
	const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "Europe/Zurich", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_KEY_STORE: "off", EXXPERTS_LINUX_BOX: "off", EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
	let log = "";
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log = (log + String(part)).slice(-60_000); });
	await waitForServer(server, baseUrl, { tries: 300 });
	await markWhatsNewSeen(baseUrl);
	const post: PictureWorld["post"] = async (route, body, method = "POST") => {
		const answer = await authedFetch(`${baseUrl}${route}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		const text = await answer.text();
		if (!answer.ok) throw new Error(`${method} ${route}: ${answer.status} ${text.slice(0, 400)}`);
		return text ? JSON.parse(text) : null;
	};
	await post("/api/your-name", { name: "Robin" }, "PUT");
	for (const room of ROOMS) {
		if (room.door) await post(`/api/persistent-agents/${rooms[room.name]}/look`, { look: room.door });
		for (const [filename, text] of Object.entries(room.files ?? {})) await post(`/api/persistent-agents/${rooms[room.name]}/files`, { filename, contentBase64: Buffer.from(text).toString("base64") });
	}
	for (const { room, ...task } of TASKS) await post(`/api/persistent-agents/${rooms[room]}/schedules`, { type: "cron", enabled: true, ...task });
	const account = await post("/api/everyday-apps/mail", { address: ME, password: PASSWORD, may: "write", servers: { imap: { host: "127.0.0.1", port: mail.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: mail.smtpPort, security: "none" } } });
	const dates = await post("/api/everyday-apps/calendar", { server: calendar.url, user: ME, password: PASSWORD, may: "write" });
	for (const room of ROOMS.filter(({ mail: on }) => on)) for (const { name } of [account, dates]) await post(`/api/persistent-agents/${rooms[room.name]}/mcp-connectors`, { action: "grant", name }, "PUT");

	return {
		baseUrl, rooms, pace, post, log: () => log,
		entry: `${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`,
		close: async () => {
			await stopSmokeServer(server as never);
			for (const each of [model, inn.server]) { each.closeAllConnections(); each.close(); }
			await Promise.all([mail.close(), calendar.close()]);
			fs.rmSync(root, { recursive: true, force: true });
		},
	};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const world = await startPictureWorld({ port: Number(process.argv[2]) || undefined });
	console.log(`Open  ${world.entry}#/\nStop it with Ctrl+C.`);
	for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void world.close().finally(() => process.exit(0)));
}
