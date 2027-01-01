// Broken frames on the app's own connections: wrong lengths, kinds and bytes, below what a page's own code can send. A
// browser never sends these, a faulty proxy or phone network may. The app serves everybody, so none of them may end it.
//
//   npx tsx scripts/fuzz/fuzz-frames.ts [seed] [seconds]
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { SMOKE_AUTH_HEADERS } from "../smoke-server-process.js";
import { askRoom } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "30"] = process.argv.slice(2);
const random = seeded(`${seed}/frames`), finds: string[] = [], did: Record<string, number> = {};
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0);
const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-frames-${seed}`), model.port));
const { hostname, port } = new URL(server.baseUrl), wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const bytes = (most: number): Buffer => crypto.createHash("shake256", { outputLength: 1 + random.int(most) }).update(`${seed}${random.int(1e9)}`).digest();

/** One frame as the protocol has it, or with a length, kind, mark or mask that isn't true. */
function frame(): Buffer {
	const words = random.pick([Buffer.from('{"type":"prompt","id":"u1","text":"hello"}'), Buffer.from('{"type":"still_here"}'), Buffer.alloc(0), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), bytes(300), bytes(70_000)]);
	const kind = random.pick([1, 1, 2, 0, 8, 9, 10, 3, 11, 15]), marks = random.pick([0x80, 0x80, 0x80, 0, 0xc0, 0xf0]), masked = random.chance(0.9);
	const says = random.pick([words.length, words.length, words.length, 0, words.length + 5, 2 ** 31, 2 ** 40]);
	const head = says < 126 ? Buffer.from([marks | kind, (masked ? 0x80 : 0) | says]) : says < 65_536 ? Buffer.from([marks | kind, (masked ? 0x80 : 0) | 126, says >> 8, says & 255]) : Buffer.concat([Buffer.from([marks | kind, (masked ? 0x80 : 0) | 127]), (() => { const long = Buffer.alloc(8); long.writeBigUInt64BE(BigInt(says)); return long; })()]);
	if (!masked) return Buffer.concat([head, words]);
	const mask = bytes(4).subarray(0, 4), full = Buffer.concat([mask, Buffer.alloc(4 - mask.length)]);
	return Buffer.concat([head, full, words.map((byte, n) => byte ^ full[n % 4]!)]);
}

const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).slice(0, 4).map(({ id }) => id);
const until = Date.now() + Number(seconds) * 1_000;
await Promise.all(Array.from({ length: 6 }, async () => {
	while (Date.now() < until && server.alive()) {
		const route = random.pick([`/ws?persistentAgentId=${random.pick(rooms)}&conversationId=none&reattach=1&follow=1`, "/ws/voice?mode=conversation", "/ws/voice", "/ws", "/ws?persistentAgentId=%00", "/ws/nothing"]);
		const socket = net.connect(Number(port), hostname);
		socket.on("error", () => {}).on("data", () => {});
		const key = random.chance(0.95) ? crypto.randomBytes(16).toString("base64") : "short";
		const headers = { Host: `${hostname}:${port}`, Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": random.pick(["13", "13", "13", "8", "x"]), ...(random.chance(0.5) ? { "Sec-WebSocket-Extensions": random.pick(["permessage-deflate", "permessage-deflate; server_max_window_bits=99", "x;;="]) } : {}), ...SMOKE_AUTH_HEADERS };
		socket.write(`GET ${route} HTTP/1.1\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`);
		await wait(random.pick([0, 5, 60, 400]));
		for (let left = random.int(6); left > 0 && !socket.destroyed; left -= 1) { const one = frame(); socket.write(random.chance(0.2) ? one.subarray(0, random.int(one.length)) : one); await wait(random.pick([0, 0, 10])); }
		const end = random.pick(["destroyed", "ended", "reset"] as const);
		did[end] = (did[end] ?? 0) + 1;
		if (end === "reset") socket.resetAndDestroy(); else if (end === "ended") { socket.end(); setTimeout(() => socket.destroy(), 200); } else socket.destroy();
	}
}));
if (!server.alive()) finds.push(`THE SERVER ENDED\n${server.log().slice(-3_000)}`);
else for (const room of rooms) { const wrong = await askRoom(server, room); if (wrong !== undefined) finds.push(`${room} doesn't answer afterwards: ${wrong.slice(0, 600)}`); }
await wait(1_000);
console.log(`seed ${seed}: ${Object.values(did).reduce((sum, each) => sum + each, 0)} connections, ${finds.length} finds, open in the end`, JSON.stringify(server.open()), JSON.stringify(did));
for (const find of finds) console.log("FIND", find);
console.log([...new Set(server.errors().map((line) => line.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 500)))].slice(0, 12).join("\n"));
if (server.alive()) await server.stop();
model.close();
process.exit(finds.length ? 1 : 0);
