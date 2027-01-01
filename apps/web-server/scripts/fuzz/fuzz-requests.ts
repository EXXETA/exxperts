// Sends the server broken, huge, repeated and simultaneous requests on every address it has, on a made-up home.
//
//   npx tsx scripts/fuzz/fuzz-requests.ts [seed] [seconds] [only]
//
// What counts as a find: the server ends or hangs, an answer of 500 or more, an answer that shows a program's own error,
// one that takes long, or rooms that read differently after a restart.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remoteRoutePolicyKeys } from "../../src/remote-route-policy.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, oddValue, seeded, type Random } from "./fuzz-random.js";

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src");

/** Left out: they move the data folder, open a window on this computer, or ask for an outside service. */
const LEFT_OUT = [/state-home|state-profile/, /choose-folder/, /\/open$/, /auth\/login$/, /searxng\/setup/, /voice\/models/, /remote\/(enable|disable|test)/, /^GET \/auth\/session/, /browser\/live/, /^GET \/ws/, /keep-awake/];

interface Route { method: string; url: string; fields: string[]; words: string[]; query: string[] }

/** Each address with the names its code reads and the words it compares with, read from the source. */
function routes(): Route[] {
	const sources = fs.readdirSync(srcDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".ts")).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"));
	const parts = new Map<string, string>();
	for (const source of sources) for (const [, method, url, code] of source.matchAll(/\napp\.(get|post|put|patch|delete)(?:<[^\n]*?>)?\(\s*"([^"]+)"([\s\S]*?)(?=\n(?:app\.|export |function |const |\/\*\*))/g)) parts.set(`${method!.toUpperCase()} ${url}`, code!);
	return remoteRoutePolicyKeys().filter((key) => !LEFT_OUT.some((out) => out.test(key))).map((key) => {
		const [method, url] = key.split(" ") as [string, string];
		const code = parts.get(key) ?? "";
		const typed = [...code.matchAll(/as (?:Partial<)?\{([^}]*)\}/g)].flatMap(([, inner]) => [...inner!.matchAll(/(\w+)\??:/g)].map(([, name]) => name!));
		const read = [...code.matchAll(/\b(?:body|input|query|patch|payload)\??\.(\w+)/g)].map(([, name]) => name!);
		const names = [...new Set([...typed, ...read])].filter((name) => !["length", "error", "params"].includes(name));
		const words = [...new Set([...code.matchAll(/"([\w-]{2,30})"/g)].map(([, word]) => word!))];
		return { method, url, fields: names, words, query: names };
	});
}

/** Ids and names seen in answers, by the kind of address part they fill. */
class Seen {
	private readonly of = new Map<string, Set<string>>();
	add(kind: string, value: unknown): void {
		if (typeof value !== "string" || !value || value.length > 200) return;
		const set = this.of.get(kind) ?? new Set();
		if (set.size < 60) this.of.set(kind, set.add(value));
	}
	learn(value: unknown, depth = 0): void {
		if (depth > 8 || !value || typeof value !== "object") return;
		for (const [key, inner] of Object.entries(value)) {
			if (typeof inner === "string" && /id$|^name$|^filename$|^path$|key$|token$|^day$|^note$/i.test(key)) this.add(key, inner);
			else this.learn(inner, depth + 1);
		}
	}
	any(kind: string, random: Random): string | undefined {
		const wanted: Record<string, string[]> = { id: ["room"], targetId: ["room"], room: ["room"], agentId: ["room"], roomId: ["room"], threadId: ["threadId", "activeThreadId", "conversationId"], conversationId: ["threadId", "activeThreadId", "conversationId"], entryId: ["entryId", "id"], jobId: ["jobId", "id"], name: ["name", "filename"], item: ["id", "itemId"], runId: ["runId", "id"], questionId: ["id"], taskId: ["taskId", "id"] };
		const all = (wanted[kind] ?? [kind, "id"]).flatMap((name) => [...this.of.get(name) ?? []]);
		return all.length ? random.pick(all) : undefined;
	}
}

const good = (field: string, route: Route, seen: Seen, random: Random): unknown => {
	const known = random.chance(0.6) ? seen.any(field, random) : undefined;
	if (known) return known;
	return random.pick<unknown>([...route.words, true, false, 1, 3, "A plain text.", "notes.md", "2026-12-30", "09:00", "0 9 * * 1", [], {}, os.tmpdir(), Buffer.from("plain words").toString("base64")]);
};

export interface Find { what: string; route: string; sent: string; answer: string }

const OWN_ERROR = /Cannot read propert|is not a function|is not iterable|is not defined|Invalid time value|Invalid array length|Maximum call stack|Converting circular|must be of type|argument must be|ENOENT|EISDIR|ENOTDIR|ENAMETOOLONG|EACCES|\bERR_[A-Z]|at \w+ \(|Unexpected token|in JSON at/;

/** Reads what the rooms hold, to compare before and after a restart. */
export async function roomsRead(server: FuzzServer): Promise<Record<string, string>> {
	const read: Record<string, string> = {};
	const list = await server.ask("GET", "/api/persistent-agents");
	let ids: string[] = [];
	try { ids = (JSON.parse(list.text) as Array<{ id: string }>).map(({ id }) => id); } catch {}
	read.rooms = `${list.status} ${ids.sort().join(" ")}`;
	for (const id of ids) for (const part of ["memory/entries", "schedules", "files", "instructions", "models", "memory-switch"]) {
		const { status, text } = await server.ask("GET", `/api/persistent-agents/${id}/${part}`);
		read[`${id} ${part}`] = `${status} ${text.replace(/"(nextRunAt|now|checkedAt|generatedAt|preflight\w*|lastPreflight\w*)":("[^"]*"|\d+)/g, "")}`;
	}
	return read;
}

export async function fuzzRequests(server: FuzzServer, seed: string, seconds: number, only?: RegExp, lanes = 6): Promise<{ sent: number; finds: Find[]; slow: string[]; statuses: Record<string, number> }> {
	const all = routes().filter(({ method, url }) => !only || only.test(`${method} ${url}`));
	const seen = new Seen();
	const finds: Find[] = [];
	const slow: string[] = [];
	const statuses: Record<string, number> = {};
	const list = JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>;
	for (const { id } of list) {
		seen.add("room", id);
		for (const part of ["memory/entries", "schedules", "files", "runtime", "tasks", "mcp-connectors", "status"]) try { seen.learn(JSON.parse((await server.ask("GET", `/api/persistent-agents/${id}/${part}`)).text)); } catch {}
	}
	const until = Date.now() + seconds * 1_000;
	let sent = 0;
	const kinds = new Set<string>();
	const lane = async (which: number) => {
		const random = seeded(`${seed}/${which}`);
		while (Date.now() < until && server.alive()) {
			const route = random.pick(all);
			// A room is thrown away for good only rarely, or none would be left.
			if (/purge|archive$|state/.test(route.url) && !random.chance(0.05)) continue;
			const url = route.url.replace(/:(\w+)|\*/g, (_, name: string | undefined) => {
				const known = random.chance(0.85) ? seen.any(name ?? "path", random) : undefined;
				const text = known ?? random.pick([...ODD_TEXTS, "x".repeat(300)]);
				try { return encodeURIComponent(text) || "%20"; } catch { return "%ED%A0%80"; }
			});
			const value = (field: string) => (random.chance(0.6) ? good(field, route, seen, random) : oddValue(random));
			let address = url, body: unknown, raw: string | Buffer | undefined, headers: Record<string, string> | undefined;
			if (route.method === "GET" || route.method === "DELETE" && random.chance(0.5)) {
				const query = new URLSearchParams();
				for (const field of route.query) if (random.chance(0.7)) { const one = value(field); query.append(field, String(typeof one === "object" ? JSON.stringify(one) : one).slice(0, 3_000)); if (random.chance(0.05)) query.append(field, "twice"); }
				if ([...query].length) address += `?${query}`;
			} else {
				const way = random.next();
				if (way < 0.82) body = Object.fromEntries(route.fields.filter(() => random.chance(0.8)).map((field) => [field, value(field)]));
				else if (way < 0.9) raw = random.pick(["", "{", "[]", "null", "5", "\"x\"", "{\"a\":1}{", "\u0000", "[".repeat(50_000)]);
				else if (way < 0.94) { raw = "a=1&b=2"; headers = { "content-type": random.pick(["application/x-www-form-urlencoded", "text/plain", "multipart/form-data; boundary=x", "application/octet-stream", ""]) }; }
				else if (way < 0.97) body = oddValue(random);
				else raw = JSON.stringify(Object.fromEntries(route.fields.map((field) => [field, "x".repeat(3_000_000)])));
			}
			const times = random.chance(0.12) ? 4 : 1;
			const answers = await Promise.all(Array.from({ length: times }, () => server.ask(route.method, address, body, { raw, headers })));
			for (const answer of answers) {
				sent += 1;
				const key = `${route.method} ${route.url}`;
				statuses[answer.status] = (statuses[answer.status] ?? 0) + 1;
				if (answer.status < 300) try { seen.learn(JSON.parse(answer.text)); } catch {}
				const what = answer.status === 0 ? `no answer (${answer.text})` : answer.status >= 500 ? `answered ${answer.status}` : answer.status >= 400 && OWN_ERROR.test(answer.text) ? "shows the program's own error" : undefined;
				const kind = `${key} ${what} ${answer.text.slice(0, 120).replace(/[\w-]*\d[\w-]*/g, "N").slice(0, 60)}`;
				if (what && !kinds.has(kind)) { kinds.add(kind); finds.push({ what, route: key, sent: `${address.slice(0, 200)} ${String(raw ?? JSON.stringify(body) ?? "").slice(0, 400)}`, answer: answer.text.slice(0, 300) }); }
				if (answer.ms > 3_000) slow.push(`${Math.round(answer.ms)} ms ${key} ${address.slice(0, 120)} ${String(raw ?? JSON.stringify(body) ?? "").slice(0, 200)}`);
			}
		}
	};
	await Promise.all(Array.from({ length: lanes }, (_, which) => lane(which)));
	return { sent, finds, slow, statuses };
}

/** What reads differently once the server was stopped and started again. */
export async function changedByRestart(server: FuzzServer): Promise<string[]> {
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	const before = await roomsRead(server);
	await server.stop();
	await server.start();
	const after = await roomsRead(server);
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => before[key] !== after[key]).map((key) => `${key} reads differently after a restart\n   before ${before[key]?.slice(0, 600)}\n   after  ${after[key]?.slice(0, 600)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "45", only] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed);
	const home = copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-requests-${seed}`), model.port);
	const server = await startFuzzServer(home);
	const memoryBefore = server.memory();
	const { sent, finds, slow, statuses } = await fuzzRequests(server, seed, Number(seconds), only ? new RegExp(only) : undefined);
	console.log(`seed ${seed}: ${sent} requests`, JSON.stringify(statuses), `memory ${Math.round(memoryBefore)} → ${Math.round(server.memory())} MB`, server.alive() ? "" : "THE SERVER ENDED");
	for (const find of finds) console.log(`FIND ${find.route}: ${find.what}\n   sent ${find.sent}\n   got  ${find.answer}`);
	for (const line of slow.slice(0, 20)) console.log("SLOW", line);
	if (server.alive()) for (const line of await changedByRestart(server)) console.log("FIND", line);
	console.log("--- error lines");
	const lines = new Map<string, number>();
	for (const line of server.errors()) { const short = line.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 700); lines.set(short, (lines.get(short) ?? 0) + 1); }
	for (const [line, count] of [...lines].slice(0, 60)) console.log(`${count}× ${line}`);
	fs.writeFileSync(path.join(os.tmpdir(), `exxperts-fuzz-requests-${seed}.log`), server.log());
	await server.stop();
	model.close();
	process.exit(0);
}
