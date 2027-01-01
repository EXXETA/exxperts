// Requests that arrive broken at the routes a file is changed through beside the chat: bodies cut off in the middle, wrong
// lengths and kinds, huge numbers, values of the wrong kind, repeated values, and names no page would send. Written on a
// bare connection, so nothing puts them right on the way.
//
//   npx tsx scripts/fuzz/odd-asks.ts [seed] [seconds]
//
// What counts as a find: the server ends or stops answering, an answer of 500 or more, a program's own error words, a file
// changed by a request that was not a whole save, or anything written outside the room's folder and its chat files.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { wordFile, wordParagraph } from "../office-fixtures.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, oddValue, seeded, type Random } from "./fuzz-random.js";

const [seed = "1", seconds = "50"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0);
const home = copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-odd-asks-${seed}`), model.port);
const agents = path.join(home, ".exxperts", "app", "personalized-agents");
Object.assign(process.env, { HOME: home, EXXPERTS_LOGIN_HOME: home, EXXETA_PERSISTENT_AGENTS_ROOT: agents });
const store = await import("../../src/persistent-room-workspace-policy.js");
const room = fs.readdirSync(agents).filter((name) => fs.existsSync(path.join(agents, name, "agent.json"))).sort()[0]!;
const folder = path.join(home, "Odd Folder"), shelf = path.join(agents, room, "files"), secret = path.join(home, "outside.txt");
fs.mkdirSync(folder); fs.mkdirSync(shelf, { recursive: true });
fs.writeFileSync(secret, "not the room's\n");
store.writePersistentRoomDefaultCapabilityPolicy(store.createPersistentRoomDefaultCapabilityPolicy({ agentId: room, repoRoot: path.resolve(import.meta.dirname, "../../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Odd Folder", source: "manual" }));
const server = await startFuzzServer(home);
const port = Number(new URL(server.baseUrl).port), at = `/api/persistent-agents/${room}`;
const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");
const word = await wordFile(wordParagraph("Start at nine")), text = Buffer.from("one line\n".repeat(40));
const FILES: Record<string, Buffer> = { "plan.txt": text, "plan.docx": word };
const reset = () => { for (const place of [folder, shelf]) for (const [name, bytes] of Object.entries(FILES)) fs.writeFileSync(path.join(place, name), bytes); };
reset();
const whole = (place: string) => Object.fromEntries((fs.readdirSync(place, { recursive: true, withFileTypes: true })).filter((each) => each.isFile() && !each.name.startsWith(".upload")).map((each) => { const file = path.join(each.parentPath, each.name); return [path.relative(place, file), idOf(fs.readFileSync(file))]; }));
const finds: string[] = [], told = new Set<string>(), counts: Record<string, number> = {}, said = new Map<string, number>();
const find = (what: string, key = what) => { const short = key.replace(/\d+/g, "N").slice(0, 110); if (told.has(short)) return; told.add(short); finds.push(what); console.log("found:", what.slice(0, 600)); };

const NAMES = (random: Random): string => random.pick([...ODD_TEXTS, "plan.txt", "plan.txt.", "plan.txt ", "PLAN.TXT", "plan.txt/", "./plan.txt", "../outside.txt", "..%2foutside.txt", "a/../plan.txt", "plan.txt\u0000.docx", "x".repeat(255), "x".repeat(5_000), "e\u0301.txt", "\u00e9.txt", "con.txt", ".env", ".git/config", "files/plan.txt", "~/plan.txt", secret, folder, path.join(folder, "plan.txt"), path.join(folder, "..", "outside.txt"), `${folder}//plan.txt`, `${folder}/plan.txt/`, `file://${folder}/plan.txt`, "\\\\server\\share", "plan.txt?x=1", "plan.txt#a", "👍".repeat(70)]);
interface Asked { method: string; route: string; type: string; body: Buffer; note: string; mayChange: boolean }
const enc = (words: string): string => { try { return encodeURIComponent(words); } catch { return "%ED%A0%80"; } };
function built(random: Random): Asked {
	const inChat = random.chance(0.5), office = random.chance(0.4), name = office ? "plan.docx" : "plan.txt", odd = random.chance(0.5) ? NAMES(random) : null;
	const place = odd ?? (inChat ? name : path.join(folder, name)), bytes = FILES[name]!;
	const from = random.chance(0.6) ? idOf(bytes) : random.pick(["", "0".repeat(64), "f".repeat(63), "../x", "NaN"]);
	const editing = random.chance(0.8) ? "0123456789abcdef" : random.pick(["", "x", "0123456789ABCDEF", "0123456789abcdef0"]);
	const step = random.pick(["text", "text", "bytes", "bytes", "version", "rename", "delete", "get", "changes", "deleted", "undo"]);
	const own = (rest: string) => (inChat ? `${at}/files/${random.chance(0.9) ? enc(place) : place.replace(/[\r\n ]/g, "")}/${rest}` : `${at}/folder/${rest}`);
	let body: any = null, route: string, method = "POST", raw: Buffer | null = null;
	const base = inChat ? {} : { path: place };
	if (step === "text") { route = own("text"); body = { ...base, from, editing, text: random.pick(["new words\n", "", "x".repeat(400_001), "\u0000", "\ud800"]), ...(random.chance(0.3) ? { aside: random.pick([true, "true", 1]), over: random.pick([true, "anyway", 7]) } : {}) }; }
	else if (step === "bytes") {
		const query: Array<[string, string]> = [...(inChat ? [] : [["path", place] as [string, string]]), ["from", from], ["editing", editing]];
		if (random.chance(0.3)) query.push([random.pick(["from", "path", "editing", "copy", "aside", "acts", "gone", "over", "opened", "keep", "styled"]), random.pick(["1", "99999999999999999999", "-1", "all words", "1e9", "", "%00"])]);
		if (random.chance(0.2)) query.push(["copy", "1"]);
		route = `${own("bytes")}?${query.map(([key, value]) => { try { return `${key}=${enc(value)}`; } catch { return `${key}=%ED%A0%80`; } }).join("&")}`;
		raw = random.pick([word, word.subarray(0, 100), Buffer.alloc(0), Buffer.from("PK\u0003\u0004"), Buffer.alloc(random.pick([1, 70_000]), 7)]);
	}
	else if (step === "version") { route = own("version"); body = { ...base, version: random.pick([from, "x", null, 5, [from], { a: 1 }]), seen: random.pick([undefined, from, 5, null]) }; }
	else if (step === "rename") { route = own("rename"); body = { ...base, newName: random.pick([NAMES(random), 5, null, ["a.txt"], { toString: "x" }]) }; }
	else if (step === "delete") { route = own("delete"); body = { ...base }; }
	else if (step === "undo") { route = own("delete/undo"); body = { token: random.pick([oddValue(random), "../../files", "0".repeat(24)]) }; }
	else if (step === "changes") { route = `${at}/folder/changes`; body = { steps: random.pick([oddValue(random), ["x"], "a,b"]), paths: oddValue(random), to: random.pick(["before", "after", 5]), anyway: oddValue(random) }; }
	else if (step === "deleted") { route = `${at}/folder/deleted`; body = { token: random.pick([oddValue(random), "../..", "0".repeat(24), "."]), action: random.pick(["put back", "remove", "x", null]) }; }
	else {
		method = "GET"; const kind = random.pick(["text", "bytes", "version", "versions", "peek", "view", "file", "place", "changes", "changes/words", "deleted", "rename"]);
		const value = enc(place.replace(/[\ud800-\udfff]/g, "x"));
		route = `${own(kind)}?${random.pick([`path=${value}`, `path=${value}&path=${value}`, `path[]=${value}`, `path=${value}&version=${from}&version=x`, `path=${value}&version=${"9".repeat(4_000)}`, `path=%00`, `path=%`, `path=%ff%fe`, "", `path=${value}&steps=${"a,".repeat(3_000)}`, `path=${value}&steps=x&steps=y`, `path=${value}&words=1&version=${from}`, `place=${value}&path=${value}`])}`;
	}
	let note = step, mayChange = true;
	if (body && random.chance(0.35)) { const key = random.pick(Object.keys(body).length ? Object.keys(body) : ["path"]); body = random.chance(0.8) ? { ...body, [key]: oddValue(random) } : oddValue(random); note += `, ${key} odd`; }
	const sent = raw ?? (method === "GET" ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body) ?? ""));
	return { method, route: route.replace(/[^\x21-\x7e]/g, "_"), type: raw ? "application/octet-stream" : "application/json", body: sent, note, mayChange };
}

/** Sends it as it is; the answer, or "" where none came in time. */
function send(head: string, parts: Buffer[], end: "wait" | "cut", pause = 0): Promise<{ status: number; body: string; ms: number }> {
	return new Promise((resolve) => {
		const began = performance.now(), socket = net.connect(port, "127.0.0.1");
		let got = Buffer.alloc(0), over = false;
		const done = () => { if (over) return; over = true; clearTimeout(timer); socket.destroy(); const words = got.toString("utf8"); resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(words)?.[1] ?? 0), body: words.slice(words.indexOf("\r\n\r\n") + 4), ms: performance.now() - began }); };
		const timer = setTimeout(done, 12_000);
		socket.on("data", (part) => { got = Buffer.concat([got, part]); });
		socket.on("end", done); socket.on("error", done); socket.on("close", done);
		socket.on("connect", async () => {
			socket.write(head);
			for (const part of parts) { if (part.length && !socket.destroyed) socket.write(part); if (pause) await new Promise((next) => setTimeout(next, pause)); }
			if (end === "cut") setTimeout(() => { if (Math.random() < 0.5) socket.destroy(); else socket.end(); setTimeout(done, 200); }, 20);
		});
	});
}
const PROGRAM = /\bat \w+.*:\d+:\d+|TypeError|RangeError|undefined|ENOENT|EACCES|EPERM|ENAMETOOLONG|ERR_|Cannot read|is not a function|node_modules|must be of type|JSON at position|Unexpected token|\[object/;
const until = Date.now() + Number(seconds) * 1_000;
let step = 0, slowest = 0;
while (Date.now() < until && server.alive() && finds.length < 25) {
	step += 1;
	const random = seeded(`${seed}/asks/${step}`), asked = built(random);
	const trick = random.pick(["none", "none", "none", "none", "cut body", "cut body", "length too long", "length too short", "chunks cut", "wrong type", "no type", "two lengths", "gzip said", "huge length", "slow"]);
	let { body, type } = asked, headers = `Host: 127.0.0.1:${port}\r\nX-Exxperts-Auth: exxperts-smoke-pinned-auth-token\r\nx-exxperts-local-action: folder-files\r\nConnection: close\r\n`, length: number | string = body.length, parts = [body], end: "wait" | "cut" = "wait", torn = false;
	if (trick === "cut body" && body.length > 1) { parts = [body.subarray(0, 1 + random.int(body.length - 1))]; end = "cut"; torn = true; }
	if (trick === "length too long") { length = body.length + 50; end = "cut"; torn = true; }
	if (trick === "length too short" && body.length > 2) { length = 1 + random.int(body.length - 1); torn = asked.type === "application/json"; }
	if (trick === "wrong type") type = random.pick(["text/plain", "application/xml", "multipart/form-data; boundary=x", asked.type === "application/json" ? "application/octet-stream" : "application/json", "application/json; charset=utf-16", "x", "application/x-www-form-urlencoded"]);
	if (trick === "gzip said") headers += "Content-Encoding: gzip\r\n";
	if (trick === "huge length") { length = random.pick(["99999999999999999999", String(26 * 1024 * 1024 * 2), "-5", "1e3"]); end = "cut"; torn = true; }
	if (trick !== "no type") headers += `Content-Type: ${type}\r\n`;
	if (trick === "chunks cut") { headers += "Transfer-Encoding: chunked\r\n"; const half = body.subarray(0, Math.ceil(body.length / 2)); parts = [Buffer.from(`${half.length.toString(16)}\r\n`), half, Buffer.from(random.pick(["\r\nzz\r\n", "\r\n"]))]; end = "cut"; torn = true; }
	else if (asked.method !== "GET" || trick === "huge length") headers += `Content-Length: ${length}\r\n${trick === "two lengths" ? `Content-Length: ${body.length + 1}\r\n` : ""}`;
	if (trick === "slow") parts = [body.subarray(0, 5), body.subarray(5)];
	const before = [whole(folder), whole(shelf)], outside = fs.readFileSync(secret, "utf8");
	const answer = await send(`${asked.method} ${asked.route} HTTP/1.1\r\n${headers}\r\n`, parts, end, trick === "slow" ? 60 : 0);
	slowest = Math.max(slowest, answer.ms);
	const kind = `${asked.method} ${asked.route.slice(at.length).replace(/\?.*/s, "").replace(/\/files\/.*\/(text|bytes|versions?|rename|delete\/undo|delete|peek|view|file|place|changes(\/words)?|deleted)$/s, "/files/:name/$1").slice(0, 60)}`;
	const label = `step ${step} ${kind} (${asked.note}; ${trick}) sent ${asked.route.slice(at.length, at.length + 160)} ${asked.type.endsWith("json") ? asked.body.toString("utf8").slice(0, 200) : `${asked.body.length} bytes`}`;
	counts[`${answer.status}`] = (counts[`${answer.status}`] ?? 0) + 1;
	if (answer.status >= 400) { const words = `${answer.status} ${answer.body.slice(0, 160)}`; said.set(words, (said.get(words) ?? 0) + 1); }
	if (answer.status >= 500) find(`${label}: ${answer.status} ${answer.body.slice(0, 200)}`, `${kind} ${answer.status} ${answer.body}`);
	else if (answer.status >= 400 && PROGRAM.test(answer.body) && !/FST_ERR_|Route [A-Z]+:/.test(answer.body)) find(`${label}: a program's words: ${answer.status} ${answer.body.slice(0, 250)}`, `${answer.status} ${answer.body}`);
	if (answer.status === 0 && end === "wait" && answer.ms > 1_000) find(`${label}: no answer in ${Math.round(answer.ms)} ms`, `${kind} no answer ${trick}`);
	if (torn && answer.status === 0) await new Promise((resolve) => setTimeout(resolve, 30));
	const now = [whole(folder), whole(shelf)];
	if (fs.readFileSync(secret, "utf8") !== outside) find(`${label}: the file outside was changed`);
	const same = JSON.stringify(now) === JSON.stringify(before);
	if (!same && (answer.status >= 400 || torn)) find(`${label}: answered ${answer.status} and the files changed: ${JSON.stringify(before).length} to ${JSON.stringify(now).slice(0, 300)}`, `${kind} ${trick} changed`);
	if (!same) { counts.changed = (counts.changed ?? 0) + 1; for (const place of [folder, shelf]) for (const name of fs.readdirSync(place)) if (!(name in FILES) && !(name in before[place === folder ? 0 : 1]!)) fs.rmSync(path.join(place, name), { recursive: true }); reset(); }
	if (step % 100 === 0) { const alive = await server.ask("GET", `${at}/files`, undefined, { timeoutMs: 5_000 }); if (alive.status !== 200) find(`${label}: after it the server answers ${alive.status} ${alive.text.slice(0, 200)}`); }
}
if (!server.alive()) find(`THE SERVER ENDED at step ${step} ${server.log().slice(-1_500)}`);
console.log(`seed ${seed}: ${step} requests, slowest ${Math.round(slowest)} ms, memory ${Math.round(server.memory())} MB, open ${JSON.stringify(server.open())}`, JSON.stringify(counts));
for (const [words, times] of [...said].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log("SAID", times, words.replace(/\s+/g, " "));
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) if (!line.startsWith("STALL")) console.log("LOG", line);
for (const one of finds) console.log("FIND", one.slice(0, 1_000).replace(/\s+/g, " "));
await server.stop();
model.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
