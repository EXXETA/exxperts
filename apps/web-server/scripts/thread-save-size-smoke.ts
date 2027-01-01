// A long conversation stays openable: the thread save carries every chat item
// of the open conversation, and opening a room from Home fetches the thread and
// saves it again before it opens. Boots the real server against an isolated
// HOME with a real room, saves a conversation of about 2 MB, reads it back and
// saves it again the way the open does. So does one with a step the AI gave a
// field named as an object's own members are: only that field goes.
import nodeAssert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-thread-save-size-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(tempAgentRuntimeRoot, { recursive: true, mode: 0o700 });
fs.writeFileSync(
	path.join(tempAgentRuntimeRoot, "models.json"),
	JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "gpt-5.5", name: "GPT-5.5", contextWindow: 128000, maxTokens: 16384 }] } } }, null, 2),
);
fs.writeFileSync(path.join(tempAgentRuntimeRoot, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-smoke-key" } }));
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = tempAgentsRoot;
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

// A conversation of many tool calls, each result near the runtime's 50 KB cut.
function longItems(): unknown[] {
	const items: unknown[] = [];
	const result = "x".repeat(48 * 1024);
	for (let i = 0; i < 42; i++) {
		items.push({ kind: "user", id: `u${i}`, text: `Read part ${i}.`, ts: 1_759_000_000_000 + i });
		items.push({ kind: "tool", id: `t${i}`, name: "read", args: { path: `part-${i}.md` }, status: "done", result });
		items.push({ kind: "assistant", id: `a${i}`, text: `Part ${i} read.`, ts: 1_759_000_000_500 + i });
	}
	return items;
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
try {
	const roomId = createPersistentAgentFromScaffoldInput({ displayName: "Long Conversation Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
	const start = async () => {
		server = startSmokeServer({
			env: {
				...process.env,
				HOME: tempHome, USERPROFILE: tempHome,
				PORT: String(port),
				...SMOKE_SERVER_AUTH_ENV,
				EXXETA_HOME: repoRoot,
				EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot,
				EXXETA_PERSISTENT_AGENTS_ROOT: tempAgentsRoot,
			},
		});
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitForServer(server, baseUrl, 15000);
	};
	await start();

	const threadUrl = `${baseUrl}/api/persistent-agents/${encodeURIComponent(roomId)}/threads/pi_long_conversation01`;
	const save = (items: unknown[]) => authedFetch(threadUrl, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ state: "active", origin: "home", items }),
	});

	// 1. A save of about 2 MB is accepted and every item is stored.
	const items = longItems();
	const bytes = Buffer.byteLength(JSON.stringify({ state: "active", origin: "home", items }));
	assert(bytes > 2_000_000 && bytes < 2_300_000, `the save should be about 2 MB, got ${bytes} bytes`);
	const saved = await save(items);
	const savedText = await saved.text();
	assert(saved.status === 200, `a ${bytes}-byte save: expected 200, got ${saved.status}: ${savedText.slice(0, 200)}`);
	console.log(`  ok  a ${bytes}-byte thread save is accepted`);

	// 2. The room opens again: the thread reads back whole, and the open's
	// re-save of everything it read is accepted too.
	const fetched = await authedFetch(threadUrl);
	assert(fetched.status === 200, `reading the thread back: expected 200, got ${fetched.status}`);
	const record = ((await fetched.json()) as { thread: { items: Array<{ id: string; result?: string }> } }).thread;
	assert(record.items.length === items.length, `stored items: expected ${items.length}, got ${record.items.length}`);
	assert(record.items.filter((item) => item.result?.length === 48 * 1024).length === 42, "every tool result is stored whole");
	console.log(`  ok  all ${items.length} items are stored`);
	const reopened = await save(record.items);
	assert(reopened.status === 200, `the open's re-save: expected 200, got ${reopened.status}`);
	console.log("  ok  the room opens again (read back, saved again)");

	// 3. The same conversation with two such fields, as the server keeps a step the AI called that way.
	const saying = 'Keep "__proto__": 1 as I wrote it.';
	const whole = record.items.map((item) => (item.id === "u3" ? { ...item, text: saying } : item));
	assert((await save(whole)).status === 200, "a message about such a name is saved");
	await stopSmokeServer(server!);
	const threadFile = path.join(tempAgentsRoot, roomId, "runtime", "threads", "pi_long_conversation01.json");
	const kept = fs.readFileSync(threadFile, "utf-8");
	const odd = kept.replace('"path": "part-1.md"', '"path": "part-1.md", "__proto__": { "admin": true }').replace('"path": "part-2.md"', '"path": "part-2.md", "constructor": { "prototype": { "admin": true } }');
	assert(odd.includes('"__proto__": {') && odd.includes('"constructor": {'), "both fields stand in the saved file");
	fs.writeFileSync(threadFile, odd);
	await start();
	const opened = (await (await authedFetch(threadUrl)).json()) as { thread: { items: unknown[] } };
	assert(JSON.stringify(opened).includes('"__proto__":{'), "the page is given the step as it was called");
	const again = await save(opened.thread.items);
	assert(again.status === 200, `the open's re-save with such fields: expected 200, got ${again.status}`);
	const after = ((await (await authedFetch(threadUrl)).json()) as { thread: { items: unknown[] } }).thread;
	nodeAssert.deepEqual(after.items, JSON.parse(kept).items, "only the two fields are gone");
	console.log("  ok  a step with a field named __proto__ or constructor keeps no room shut: the field goes, all else stays");

	console.log("thread-save-size smoke: PASS");
} catch (error) {
	console.error("thread-save-size smoke: FAIL:", (error as Error).message);
	console.error(serverOutput.slice(-20).join(""));
	console.error(`  temp root kept for inspection: ${tempRoot}`);
	process.exitCode = 1;
} finally {
	if (server) await stopSmokeServer(server);
	if (process.exitCode !== 1) fs.rmSync(tempRoot, { recursive: true, force: true });
}
