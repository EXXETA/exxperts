// Starts the app on homes whose saved files are cut off, damaged, of another shape or gone, as a full disk, a power cut,
// a sync program or an older app leaves them. Each start damages one file in every other room and one of the app's own.
//
//   npx tsx scripts/fuzz/fuzz-files.ts [seed] [seconds] [only]
//
// What counts as a find: the app does not start, an answer of 500 or more or a program's own error, a room nobody touched
// that reads differently, a room that no longer answers, or a damaged file written over with nothing kept of it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fuzzChats, askRoom } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded, type Random } from "./fuzz-random.js";
import { fuzzRequests } from "./fuzz-requests.js";

const APP = path.join(".exxperts", "app"), ROOMS = path.join(APP, "personalized-agents");

/** A leaf or branch of a JSON value changed to another kind. */
function reshaped(value: unknown, random: Random): unknown {
	if (value && typeof value === "object" && random.chance(0.85)) {
		const keys = Object.keys(value);
		if (keys.length) {
			const key = random.pick(keys);
			const copy = (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>;
			if (random.chance(0.15)) delete copy[key]; else copy[key] = reshaped(copy[key], random);
			return copy;
		}
	}
	return random.pick<unknown>([null, 5, -1, "x", "", true, [], {}, [null], [[]], { a: null }, ...ODD_TEXTS]);
}

type Way = "cut" | "empty" | "zeros" | "flipped" | "reshaped" | "other JSON" | "gone" | "a folder" | "half new" | "nonsense line" | "twice";
const WAYS: Way[] = ["cut", "cut", "empty", "zeros", "flipped", "reshaped", "reshaped", "reshaped", "reshaped", "other JSON", "gone", "a folder", "nonsense line", "twice"];

function damage(file: string, random: Random): { way: Way; left: Buffer | null } {
	const way = random.pick(WAYS), bytes = fs.readFileSync(file);
	const put = (data: Buffer | string) => { fs.writeFileSync(file, data); };
	switch (way) {
		case "cut": put(bytes.subarray(0, random.int(bytes.length + 1))); break;
		case "empty": put(""); break;
		case "zeros": { const from = random.int(bytes.length + 1); put(Buffer.concat([bytes.subarray(0, from), Buffer.alloc(bytes.length - from)])); break; }
		case "flipped": { const copy = Buffer.from(bytes); for (let left = 1 + random.int(5); left > 0 && copy.length; left -= 1) copy[random.int(copy.length)] = random.int(256); put(copy); break; }
		case "reshaped": {
			const text = bytes.toString("utf8");
			try { put(JSON.stringify(reshaped(JSON.parse(text), random), null, 2)); } catch {
				const lines = text.split("\n");
				const at = random.int(lines.length);
				try { lines[at] = JSON.stringify(reshaped(JSON.parse(lines[at]!), random)); } catch { lines[at] = random.pick(ODD_TEXTS); }
				put(lines.join("\n"));
			}
			break;
		}
		case "other JSON": put(random.pick(["null", "[]", "{}", "5", "\"x\"", "[null]", "{\"version\":999}"])); break;
		case "gone": fs.rmSync(file); break;
		case "a folder": fs.rmSync(file); fs.mkdirSync(file); break;
		case "nonsense line": put(Buffer.concat([bytes, Buffer.from("\n<<<<<<< HEAD\n")])); break;
		case "twice": put(Buffer.concat([bytes, bytes])); break;
		default:
	}
	return { way, left: way === "gone" || way === "a folder" ? null : fs.readFileSync(file) };
}

const filesIn = (folder: string): string[] => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)) : []);
/** A file's name without its ids, so that each kind of file is damaged as often as any other. */
const kindOf = (file: string) => file.replace(/personalized-agents\/[^/]+/, "personalized-agents/ROOM").replace(/schedules\/[^/]+\//, "schedules/ROOM/").replace(/[\w-]*\d[\w-]*/g, "N");

const READS = ["status", "memory/entries", "memory/archive", "memory/history", "memory/learning", "schedules", "files", "instructions", "models", "memory-switch", "mcp-connectors", "skill-settings", "workspace-policy", "maintenance-settings", "bash-settings", "browser", "jobs", "tasks", "mail-waits", "folder-waits", "also-allowed", "spending", "computer", "prompt-diagnostics", "background-runs", "scheduled-questions", "maintenance-diagnostics", "folder", "folder/deleted"];
const APP_READS = ["/api/home", "/api/persistent-agents", "/api/persistent-agents/archived", "/api/scheduled-tasks", "/api/scheduled-tasks/past", "/api/usage", "/api/usage/sums", "/api/usage/limit", "/api/ai/defaults", "/api/auth/status", "/api/settings/web-search", "/api/settings/instructions", "/api/settings/room-order", "/api/mcp/status", "/api/everyday-apps", "/api/report-offers", "/api/memory/ask/chat", "/api/find?q=kitchen", "/api/room-jobs", "/api/page-watches", "/api/mail-waits", "/api/folder-waits", "/api/skills", "/api/whats-new", "/api/copy", "/api/copy/what", "/api/keep-awake", "/api/remote/status", "/api/remote/devices", "/api/phone/notifications", "/api/voice/settings", "/api/notes-by", "/api/persistent-agent-ai-profiles/model-catalog"];
const PROGRAMS_OWN = /Cannot read propert|is not a function|is not iterable|Invalid time value|Maximum call stack|must be of type|Unexpected token|in JSON at|EISDIR|ENOENT|ENOTDIR/;
const steady = (text: string) => text.replace(/"(\w*At|\w*Ms|now|day|preflight\w*|revision|etag|ago|when|key)":("[^"]*"|[\d.]+)/g, "").slice(0, 200_000);

async function readsOf(server: FuzzServer, room: string): Promise<Record<string, string>> {
	const read: Record<string, string> = {};
	for (const part of ["memory/entries", "schedules", "files", "instructions"]) { const { status, text } = await server.ask("GET", `/api/persistent-agents/${room}/${part}`); read[part] = `${status} ${steady(text)}`; }
	return read;
}

/** A home with a bit of everything in it: the made one, after a while of odd chats and requests. */
export async function makeUsedHome(made: string, folder: string): Promise<void> {
	const model = await startFuzzModel("used", 0.3);
	const home = copyFuzzHome(made, `${folder}-work`, model.port);
	const server = await startFuzzServer(home);
	const up = () => { if (!server.alive()) throw new Error(`the server ended while a home was being used:\n${server.log().slice(-2_000)}`); };
	await fuzzChats(server, model, "used", 15, 8);
	up();
	model.share = 0;
	await fuzzRequests(server, "used", 8, /schedules|watches|how-tos|memory|instructions|look|follow|jobs|\/files|usage\/limit|room-order|settings|mail-waits|folder-waits|held|also-allowed|copy|ask/, 4);
	up();
	await server.stop();
	model.close();
	fs.rmSync(folder, { recursive: true, force: true });
	fs.cpSync(home, folder, { recursive: true, preserveTimestamps: true });
	fs.writeFileSync(path.join(folder, ".made-in"), home);
	fs.rmSync(home, { recursive: true, force: true });
}

export async function fuzzFiles(used: string, work: string, seed: string, seconds: number, only?: RegExp): Promise<{ starts: number; damaged: number; finds: string[] }> {
	const finds: string[] = [], told = new Set<string>();
	const model = await startFuzzModel(seed, 0);
	const until = Date.now() + seconds * 1_000;
	let starts = 0, damaged = 0;
	const control = await startFuzzServer(copyFuzzHome(used, `${work}-control`, model.port));
	const rooms = (JSON.parse((await control.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).map(({ id }) => id);
	const whole = new Map<string, Record<string, string>>();
	for (const room of rooms) whole.set(room, await readsOf(control, room));
	await control.stop();

	while (Date.now() < until) {
		starts += 1;
		const random = seeded(`${seed}/start/${starts}`);
		const home = copyFuzzHome(used, `${work}-home`, model.port);
		const done: Array<{ file: string; room?: string; way: Way; left: Buffer | null }> = [];
		const pickFile = (from: string[], room?: string) => {
			const kinds = new Map<string, string[]>();
			for (const file of from) { const short = path.relative(home, file); if (only && !only.test(short)) continue; const kind = kindOf(short); kinds.set(kind, [...kinds.get(kind) ?? [], file]); }
			if (kinds.size === 0) return;
			const file = random.pick(kinds.get(random.pick([...kinds.keys()].sort()))!.sort());
			done.push({ file, room, ...damage(file, random) });
		};
		const hurt = rooms.filter((_, at) => at % 2 === starts % 2), well = rooms.filter((room) => !hurt.includes(room));
		for (const room of hurt) pickFile([...filesIn(path.join(home, ROOMS, room)), ...filesIn(path.join(home, APP, "persistent-room-schedules", room))], room);
		pickFile([...filesIn(path.join(home, ".exxperts", "agent")), ...filesIn(path.join(home, APP))].filter((file) => !/personalized-agents\/[^.]|persistent-room-schedules\/|auth-token$/.test(file)));
		damaged += done.length;
		const story = (room?: string) => done.filter((one) => one.room === room).map(({ file, way }) => `${path.relative(home, file)} (${way})`).join(", ") || "nothing";
		const find = (what: string, room?: string) => {
			const key = `${what.replace(/[\w-]*\d[\w-]*/g, "N").slice(0, 110)} ${kindOf(story(room))}`;
			if (!told.has(key)) { told.add(key); finds.push(`start ${starts}: ${what}\n   damaged: ${story(room)}`); }
		};
		let server: FuzzServer;
		try { server = await startFuzzServer(home); } catch (error) { finds.push(`start ${starts}: THE APP DOES NOT START: ${(error as Error).message}\n   damaged: ${done.map(({ file, way }) => `${path.relative(home, file)} (${way})`).join(", ")}`); continue; }
		const check = (route: string, answer: { status: number; text: string }, room?: string) => {
			if (answer.status === 0 || answer.status >= 500 || (answer.status >= 400 && PROGRAMS_OWN.test(answer.text))) find(`GET ${room ? route.replace(room, ":id") : route} answered ${answer.status} ${answer.text.slice(0, 200)}`, room);
		};
		await Promise.all([
			...APP_READS.map(async (route) => { check(route, await server.ask("GET", route)); }),
			...hurt.flatMap((room) => READS.map(async (part) => { const route = `/api/persistent-agents/${room}/${part}`; check(route, await server.ask("GET", route), room); })),
			...well.map(async (room) => { const now = await readsOf(server, room); for (const [part, text] of Object.entries(whole.get(room)!)) if (now[part] !== text) find(`${part} of a room nobody touched reads differently: ${now[part]!.slice(0, 200)}`); }),
		]);
		const listed = await server.ask("GET", "/api/persistent-agents");
		// No list at all is one find of its own, not a room gone missing for each room.
		if (listed.status !== 200) find(`the list of rooms answered ${listed.status} ${listed.text.slice(0, 200)}`);
		else for (const room of rooms) if (!listed.text.includes(`"${room}"`)) find(`a room is no longer listed`, hurt.includes(room) ? room : undefined);
		const asked = [...hurt, random.pick(well)];
		await Promise.all(asked.map(async (room) => { const why = await askRoom(server, room); if (why) find(`the room no longer answers: ${why}`, hurt.includes(room) ? room : undefined); }));
		for (const { file, room, left, way } of done) {
			if (!left || left.length < 20 || way === "reshaped" || way === "other JSON") continue;
			const now = fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : null;
			if (now && (now.equals(left) || now.length >= left.length)) continue;
			const kept = filesIn(path.dirname(file)).some((other) => other !== file && fs.statSync(other).size === left.length && fs.readFileSync(other).equals(left));
			if (!kept) find(`a damaged file was ${now ? `written over (${left.length} bytes to ${now.length})` : "taken away"} and nothing of it was kept: ${kindOf(path.relative(home, file))}`, room);
		}
		if (!server.alive()) find(`the server ended: ${server.errors().slice(-1)[0]?.slice(0, 300)}`);
		// A damaged room says what it lacks as its page is opened, and the log says so too.
		for (const line of server.errors()) if (!/^STALL/.test(line) && !/"message":"(?:agent\.json is missing|L1[ab]\S* (?:is missing|can't be read)|L1b missing mandatory section)/.test(line)) find(`error line ${line.replace(/"(time|pid|reqId|hostname|req)":("[^"]*"|\d+|\{[^}]*\}),?/g, "").slice(0, 500)}`, hurt.find((room) => line.includes(room)));
		await server.kill();
	}
	model.close();
	return { starts, damaged, finds };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "50", only] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made"), used = `${made}-used`;
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	if (!fs.existsSync(path.join(used, ".made-in"))) await makeUsedHome(made, used);
	const { starts, damaged, finds } = await fuzzFiles(used, path.join(os.tmpdir(), `exxperts-fuzz-files-${seed}`), seed, Number(seconds), only ? new RegExp(only) : undefined);
	console.log(`seed ${seed}: ${starts} starts, ${damaged} files damaged, ${finds.length} finds`);
	for (const find of finds) console.log("FIND", find);
	process.exit(0);
}
