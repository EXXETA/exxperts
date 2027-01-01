// Long texts of shapes that make a careless search slow: one word without an end, a table of blanks, a list of numbers.
// Each goes in as a person's message, as the AI's answer and as a file the AI reads. While the app looks through one of
// them, every room and window waits.
//
//   npx tsx scripts/fuzz/fuzz-long.ts [letters] [only these shapes, with commas]
//
// What counts as a find: the app stands still for more than a second, with the place it stood at, or no answer comes.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Window } from "./fuzz-chats.js";
import { longShapes } from "./fuzz-shapes.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";

const [letters = "60000", only] = process.argv.slice(2);
const LONG = Number(letters), STILL_MS = 1_000;
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const shapes = longShapes(LONG, only);

// The AI answers with the shape it is told, or reads the file first.
let answer = "Fine.", read: string | undefined;
const model = http.createServer((req, res) => {
	let body = "";
	req.on("data", (part) => { body += part; }).on("end", () => {
		if (req.method !== "POST") return void res.writeHead(404).end();
		const asked = JSON.parse(body) as { tools?: unknown[]; messages: Array<{ role: string }> };
		const say = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "long", object: "chat.completion.chunk", created: 1, model: "room-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		const room = Boolean(asked.tools?.length);
		if (room && read && asked.messages.at(-1)?.role !== "tool" && !asked.messages.slice(-3).some(({ role }) => role === "tool")) { say({ role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path: read }) } }] }); say({}, "tool_calls"); }
		else { const words = room ? answer : "KEEP"; for (let at = 0; at < words.length; at += 2_000) say({ content: words.slice(at, at + 2_000) }); say({}, "stop"); }
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
process.env.FUZZ_STALL_MS = String(STILL_MS);
const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), "exxperts-fuzz-long"), (model.address() as AddressInfo).port));
const finds: string[] = [], slow: string[] = [];
const room = "garden";
let count = 0;
for (const [name, text] of shapes) for (const where of ["message", "answer", "file"] as const) {
	// Each in a chat of its own: a long one would be shortened.
	const thread = `pi_long_${(count += 1)}`;
	const put = await server.ask("PUT", `/api/persistent-agents/${room}/threads/${thread}`, { state: "active", origin: "launcher", items: [] });
	if (put.status !== 200) { finds.push(`no new chat: ${put.status} ${put.text.slice(0, 200)}`); break; }
	answer = where === "answer" ? text : "Fine.";
	read = undefined;
	if (where === "file") { read = `long-${count}.txt`; const kept = await server.ask("POST", `/api/persistent-agents/${room}/files`, { filename: read, contentBase64: Buffer.from(text).toString("base64") }); if (kept.status >= 300) finds.push(`the file is refused: ${kept.text.slice(0, 200)}`); }
	const window = new Window(server, room, () => thread, new Map(), []);
	await window.open();
	const from = server.log().length;
	let longest = 0, ended = false;
	const id = `u8_${count}`, words = where === "message" ? text : read ? `Read ${read} please` : "Tell me";
	const watch = (async () => { while (!ended) { const { ms } = await server.ask("GET", "/healthz", undefined, { timeoutMs: 120_000 }); longest = Math.max(longest, ms); await wait(20); } })();
	const began = performance.now();
	window.send({ type: "prompt", id, text: words, shown: { text: words, files: [] } });
	let answered = false;
	while (!answered && performance.now() - began < 60_000) { await wait(50); answered = window.story.some((line) => /<- .*("type":"agent_end"|"type":"error")/.test(line)); }
	await wait(150);
	ended = true;
	await watch;
	const stood = [...server.log().slice(from).matchAll(/^STALL (.*)$/gm)].map(([, at]) => at!.split(" < ").slice(0, 7).join(" < "));
	if (!answered) finds.push(`${name} as ${where}: no answer in a minute: ${window.story.slice(-2).join(" | ").slice(0, 400)}`);
	if (longest > STILL_MS || stood.length) finds.push(`${name} as ${where}: stood still for ${Math.round(longest)} ms at ${[...new Set(stood)].join("\n      and ")}`);
	else if (longest > 300) slow.push(`${name} as ${where} ${Math.round(longest)} ms`);
	window.close();
}
console.log(`${shapes.length} shapes of ${LONG} letters, ${count} chats; 0.3 to 1 s: ${slow.join(", ") || "none"}`);
for (const find of finds) console.log("FIND", find.slice(0, 1_500));
await server.stop();
model.closeAllConnections();
model.close();
process.exit(finds.length ? 1 : 0);
