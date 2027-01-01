// How a new room starts (new-rooms-setting.ts), against the real server and its stored choices. Nothing chosen: as
// before, it works by itself where the computer protects it. Set to ask: every room made from then on asks, also one
// made from another room and one that only then gets its first folder, while the rooms already there stay as they
// were, and going back changes none of them either. A file that can't be read, or holds anything else, asks.
// Acting as a computer that protects rooms and as one that can't, at the same time. Offline: no model is called.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

async function walk(platform: "darwin" | "linux"): Promise<void> {
	const baseUrl = `http://127.0.0.1:${await freePort()}`;
	const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-new-rooms-start-")));
	const tempHome = path.join(tempRoot, "home"), appData = path.join(tempHome, ".exxperts", "app");
	const agentsRoot = path.join(appData, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
	for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stored = path.join(appData, "new-rooms.json"), protects = platform === "darwin";
	let server: ChildProcessWithoutNullStreams | undefined;
	const output: string[] = [];
	const ask = async (address: string, body?: unknown, method = body === undefined ? "GET" : "PUT") => {
		const answer = await authedFetch(`${baseUrl}/api${address}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
		return { status: answer.status, json: await answer.json() as any };
	};
	const api = async (...call: Parameters<typeof ask>): Promise<any> => {
		const { status, json } = await ask(...call);
		if (status >= 300) throw new Error(`${call[0]}: ${status} ${JSON.stringify(json).slice(0, 300)}`);
		return json;
	};
	const newRoom = async (displayName: string): Promise<string> => (await api("/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }, "POST")).agent.id;
	const from = async (id: string, name: string): Promise<string> => {
		return (await api(`/persistent-agents/${id}/new-room`, { name, bring: { files: false, instructions: false, skills: false, connectors: false }, folder: { kind: "later" } }, "POST")).roomId;
	};
	/** What the room does without asking: whether it runs programs and opens websites, and whether it has programs at all. */
	const stands = async (id: string): Promise<string> => {
		const [{ settings }, { policy }] = await Promise.all([api(`/persistent-agents/${id}/bash-settings`), api(`/persistent-agents/${id}/workspace-default`)]);
		return `programs ${policy?.bashEnabled ? "on" : "off"}, ${settings.autoApprove ? "by itself" : "asks"}, websites ${settings.opensSites ? "open" : "asked"}`;
	};
	const is = async (id: string, wanted: string, what: string) => { const now = await stands(id); assert(now === wanted, `${platform}: ${what}: ${now}, not ${wanted}`); };
	const FREE = protects ? "programs on, by itself, websites open" : "programs off, asks, websites asked", ASKS = protects ? "programs on, asks, websites asked" : "programs off, asks, websites asked";
	try {
		server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: new URL(baseUrl).port, ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_OWN_FOLDERS: "on", EXXPERTS_TEST_INTROSPECTION: "1", EXXPERTS_TEST_SHELL_PLATFORM: platform }) as NodeJS.ProcessEnv });
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);

		// Nothing chosen yet: as it always was.
		assert(JSON.stringify(await api("/settings/new-rooms")) === JSON.stringify({ ask: false, choice: protects }), `${platform}: the start: ${JSON.stringify(await api("/settings/new-rooms"))}`);
		const first = await newRoom("First Room"), bare = await newRoom("Bare Room");
		await waitUntil(async () => (await api(`/persistent-agents/${first}/bash-settings`)).protection?.cause !== "unknown", "the app knows what this computer can do", 30_000);
		await is(first, FREE, "a new room with nothing chosen");
		for (const wrong of [{}, { ask: "yes" }, { ask: null }, []]) assert((await ask("/settings/new-rooms", wrong)).status === 400, `${platform}: ${JSON.stringify(wrong)} is taken for a choice`);
		assert(!fs.existsSync(stored), `${platform}: a refused choice is stored`);

		// New rooms ask: also one made from a room that works by itself. The ones there stay.
		assert((await api("/settings/new-rooms", { ask: true })).ask === true, `${platform}: the choice isn't answered`);
		const second = await newRoom("Second Room"), child = await from(first, "Child Room");
		await is(second, ASKS, "a new room, new rooms asking");
		await is(child, ASKS, "a room made from one that works by itself, new rooms asking");
		await is(first, FREE, "the room that was there");
		// A room from before that never chose, as one an update finds, gets its first folder only now.
		for (const file of ["bash-settings.json", "workspace-default.json", "commands-start-on.json", "own-folder.json"]) fs.rmSync(path.join(agentsRoot, bare, "runtime", file), { force: true });
		// Its programs stay off until it needs them, on every computer.
		await is(bare, "programs off, asks, websites asked", "a room that gets its first folder, new rooms asking");

		// And back: only what is made from now on works by itself, and one made from a room that asks still asks.
		await api("/settings/new-rooms", { ask: false });
		const third = await newRoom("Third Room"), quiet = await from(second, "Quiet Room"), loud = await from(first, "Loud Room");
		await is(third, FREE, "a new room, new rooms working by themselves again");
		await is(quiet, ASKS, "a room made from one that asks");
		await is(loud, FREE, "a room made from one that works by itself");
		for (const [id, name] of [[second, "Second"], [child, "Child"]] as const) await is(id, ASKS, `${name} Room after going back`);
		await is(bare, "programs off, asks, websites asked", "Bare Room after going back");

		// What can't be read as "they work by themselves" asks.
		for (const [n, body] of ["", "{", "null", "[]", "{}", '{"schemaVersion":1}', '{"schemaVersion":1,"ask":"false"}', '{"schemaVersion":2,"ask":false}', '{"ask":false}'].entries()) {
			fs.writeFileSync(stored, body);
			assert((await api("/settings/new-rooms")).ask === true, `${platform}: ${JSON.stringify(body)} reads as working by itself`);
			if (n === 1) await is(await newRoom("Broken Choice"), ASKS, "a new room, the choice unreadable");
		}
		fs.rmSync(stored);
		fs.mkdirSync(stored);
		assert((await api("/settings/new-rooms")).ask === true, `${platform}: a folder in its place reads as working by itself`);
		const refused = await ask("/settings/new-rooms", { ask: false });
		assert(refused.status === 500 && (await api("/settings/new-rooms")).ask === true, `${platform}: a choice that wasn't saved is answered as saved: ${JSON.stringify(refused)}`);
		console.log(`ok: ${protects ? "a computer that protects rooms" : "a computer that can't"}`);
	} catch (error) {
		console.error(output.join("").slice(-2000));
		throw error;
	} finally {
		if (server) await stopSmokeServer(server);
		fs.rmSync(tempRoot, { recursive: true, force: true });
	}
}

// The computer's own to choose: a phone reads it and is refused by the app's one list of what a phone may do.
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
assert(classifyRemoteRoute("GET", "/api/settings/new-rooms") === "read" && classifyRemoteRoute("PUT", "/api/settings/new-rooms") === "local", "a phone may choose how new rooms start");

const walked = await Promise.allSettled([walk("darwin"), walk("linux")]);
for (const one of walked) if (one.status === "rejected") throw one.reason;
console.log("new rooms start smoke passed");
