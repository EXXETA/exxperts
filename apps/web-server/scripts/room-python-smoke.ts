// The app's own Python in rooms, on a Mac with Apple silicon. A real server
// runs in this process on a throwaway home, with the gates' copy of uv as the
// app's bundled uv and a stand-in on 127.0.0.1 for Python's download site and
// its package site, serving the copy `scripts/fetch-python-fixtures.mjs`
// fetched and checked: Python's archive and the starter set's locked files. A
// gateway plays the model and makes real tool calls through real room
// connections; each row reads what the room's commands printed, the frames
// the connection got, and the store on disk.
//
// No row reaches the internet. A computer without the copy fails every row
// with the command that fetches it. On any other computer each row says it was
// skipped, by name: Windows' rows are in the windows-* smokes.
//
// The rows run in order: the first needs the server's first look at the
// store, and each later one starts from the store it sets up.
// Run: npm run smokes -- room-python
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { FETCH_COMMAND, pythonFixtures, serveFixtures } from "../../../scripts/fetch-python-fixtures.mjs";
import { authedFetch, freePort, putRunWithoutAsking, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, type AuthedFetchInit } from "./smoke-server-process.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

const ROWS = [
	"at the server's first look, a cut build, one cut during the starter set's install and an old one are swept and the current one stays",
	"a Commands-off turn and the box it reads in download nothing",
	"preparation starts at the start of an answer in a room whose Commands are on, before any command",
	"cold store, consent mid-answer: nothing downloads before the yes, and the same answer's command imports pandas on Python 3.14.10 after the wait",
	"the waiting line reaches the page through a real socket update while Python is set up, and is done once the command runs",
	"cold start with the starter set held back: a protected room's first command waits on its step, finds the build's list of fonts copied into the room and imports the thirteen libraries once the set arrives, and the next one writes a spreadsheet, a Word file, a PowerPoint file, a PDF and a chart",
	"a build that runs past the lease's limit, as across a computer's sleep, renews its lease, and another server's first look leaves it building",
	"while an old build is removed and the new one made read-only, the server still answers, and the build is read-only once current",
	"two rooms starting at once download Python and the starter set once, and both run Python 3.14.10",
	"while a build with a newer lock is incomplete, rooms keep the old one with its starter set, and take the new one once it is complete, between two commands of one answer too",
	"a wrong download keeps nothing and records why; then the person's Python 3.10 or newer answers, in a protected room and an unprotected one, and Apple's 3.9 or an older one never does",
	"a failed starter set download, a file that doesn't match its lock or a package site that can't be reached, keeps no build, records why, writes no .pth line, and the protected room's stand-in says why",
	"in a protected room python, python3, pip and pip3 are the room's 3.14.10, never /usr/bin/python3, and pip installs into the room only",
	"pip counts the starter set as installed, with no network: installing a package the set holds installs nothing, and a room's own older version wins in that room only, leaving the set's files and another room's version unchanged",
	"each target's lock pins every package to one version with a hash on every file, and the install takes ready-built files only, with the build's own Python, copy mode on Windows, and no cache left behind",
	"a build of Python without the starter set named current is not ready: a command waits for the build with the set, and the room's setup is made again on it, keeping the room's own installs",
	"an unprotected room's commands use its own setup in its data, and their PATH holds no protected setup",
	"a server acting as a win-x64 PC with protection off: python, python3, pip and pip3 are the room's 3.14.10",
	"a command run outside the room's protection gets no setup and no stand-ins on its PATH",
	"the assistant's Python line names the starter set when it is ready, and says Python with its libraries isn't ready, and why, when it isn't",
	"a new protected room has a copy of the build's list of fonts before its first command, every font it names opens inside the room, and its first import of pyplot with a figure takes under 5 s, leaving the copy as it was",
	"a protected room whose Matplotlib folder already holds a list keeps it as it is",
];

if (process.platform !== "darwin" || process.arch !== "arm64") {
	for (const name of ROWS) console.log(`  skip ${name} (needs a Mac with Apple silicon)`);
	process.exit(0);
}

let fixtures: ReturnType<typeof pythonFixtures>;
try {
	fixtures = pythonFixtures();
} catch (error) {
	for (const name of ROWS) console.log(`  FAIL ${name}: ${(error as Error).message}`);
	console.log(`room python smoke: 0 passed, ${ROWS.length} failed (run \`${FETCH_COMMAND}\`)`);
	process.exit(1);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const waitUntil = waitEvery(25, 60_000);
// Seven times the longest stretch of a build on an idle Mac, for slower cores and a busy machine, and still a sixth of
// the shortest stretch that walks or removes a build on the server's thread.
const MAX_STRETCH_CPU_MS = 100;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-python-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const MODEL = { provider: "openai-compatible", model: "room-model" };
const VERSION = fixtures.pin.python.version;

// --- The gateway plays the model: each leg of a turn makes its scripted calls, then it answers in words.
type Call = { name: string; args: Record<string, unknown> };
let legs: Call[][] = [];
/** Runs before the gateway answers a leg, by its number in the turn: what a row does between two commands of one answer. */
let beforeLeg: ((leg: number) => Promise<void>) | null = null;
/** Each request the model got, as sent: what the assistant read. */
const modelReads: string[] = [];
const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", async () => {
		modelReads.push(body);
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		const sinceUser = messages.slice(messages.map((message) => message?.role).lastIndexOf("user") + 1);
		const done = sinceUser.filter((message) => message?.role === "assistant").length;
		const leg = (parsed.tools ?? []).length > 0 ? legs[done] : undefined;
		if (leg && beforeLeg) await beforeLeg(done);
		const base = { id: `cmpl_${done}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		if (leg) {
			const tool_calls = leg.map((call, index) => ({ index, id: `call_${Date.now()}_${done}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		} else {
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Done." }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 4, total_tokens: 154 } }));
		}
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
writeSetting(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
writeSetting(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-room-python" } });
writeSetting(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
writeSetting(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });

// --- The server, in this process, on a throwaway home, carrying the gates' uv as its own.
const port = await freePort();
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXPERTS_TEST_SHELL_PLATFORM", "EXXPERTS_TEST_WINDOWS_BOX", "VIRTUAL_ENV", "UV_PYTHON_INSTALL_MIRROR", "UV_DEFAULT_INDEX", "UV_INDEX"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, {
	HOME: home,
	USERPROFILE: home,
	PORT: String(port),
	EXXETA_HOME: repoRoot,
	EXXPERTS_CODING_AGENT_DIR: agentDir,
	EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	EXXETA_BUNDLED_TOOLS_DIR: fixtures.uvTools,
	EXXPERTS_TEST_INTROSPECTION: "1",
	LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
});
const store = await import("../src/room-python/python-store.js");
const { RoomPython } = await import("../src/room-python/room-python.js");
const { COMMANDS_TURNED_ON } = await import("../src/room-box/folder-question.js");
const { PERSISTENT_ROOM_COMMANDS_START_ON_FILE } = await import("../src/persistent-room-workspace-policy.js");
const { ANSWER_FLOOR_MS, PYTHON_STARTER_SET, pythonStandInLine } = await import("../src/room-box/card-text.js");
const { FONT_LIST_FOLDER, STARTER_PTH } = await import("../src/room-python/room-step.js");
const starterSet = await import("../src/room-python/starter-set.js");

// What the first look sweeps, made before the server starts: a cut build, one cut during the starter set's install, an old one, and the current one.
const builds = path.join(store.storeFolder(), "builds");
fs.mkdirSync(path.join(builds, ".tmp-cut", "python", "bin"), { recursive: true });
fs.writeFileSync(path.join(builds, ".tmp-cut", "python", "bin", "half"), "");
fs.chmodSync(path.join(builds, ".tmp-cut", "python", "bin"), 0o555); // portability-ok: this smoke runs only on a Mac with Apple silicon
fs.mkdirSync(path.join(builds, ".tmp-cut-set", "python", "bin"), { recursive: true });
fs.mkdirSync(path.join(builds, ".tmp-cut-set", "starter", "pandas"), { recursive: true });
fs.writeFileSync(path.join(builds, ".tmp-cut-set", "python", "bin", "python3.14"), "");
fs.writeFileSync(path.join(builds, ".tmp-cut-set", "starter", "pandas", "half.py"), "");
fs.mkdirSync(path.join(builds, "python-3.14.9"), { recursive: true });
fs.mkdirSync(path.join(builds, "python-kept"), { recursive: true });
fs.writeFileSync(path.join(store.storeFolder(), "current.json"), JSON.stringify({ build: "python-kept" }));

await import("../src/index.js");
await waitUntil(() => fetch(`http://127.0.0.1:${port}/healthz`).then((response) => response.ok, () => false), "the server is up");

// --- The store, as the rows set it up.
/** Makes a tree writable again, so it can be renamed or removed; links are left alone. */
function writable(root: string): void {
	const stat = fs.lstatSync(root, { throwIfNoEntry: false });
	if (!stat || stat.isSymbolicLink()) return;
	if (stat.isDirectory()) {
		fs.chmodSync(root, 0o755);
		for (const name of fs.readdirSync(root)) writable(path.join(root, name));
	} else fs.chmodSync(root, 0o644 | (stat.mode & 0o111)); // portability-ok: this smoke runs only on a Mac with Apple silicon
}
/** No store at all, as on a computer that never had one. Waits for a build under way to end first. */
async function coldStore(): Promise<void> {
	await waitUntil(() => store.storeView().state !== "preparing", "no build is under way");
	writable(store.storeFolder());
	fs.rmSync(store.storeFolder(), { recursive: true, force: true });
}
/**
 * A stand-in for Python's download site and its package site, named as uv's
 * mirror and index; `held` answers nothing, or none of the starter set's
 * files, until `release`.
 */
async function downloadSite(options: { held?: true | "starter"; wrong?: "python" | "wheel" } = {}) {
	let release = () => {};
	const held = options.held ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
	const site = await serveFixtures({ ...(options.held === true ? { hold: held } : { holdWheels: held }), wrong: options.wrong ?? null });
	process.env.UV_PYTHON_INSTALL_MIRROR = site.url;
	process.env.UV_DEFAULT_INDEX = site.indexUrl;
	return { ...site, release };
}
/** The lock uv installs on this computer. */
const lock = starterSet.STARTER_LOCKS["mac-arm64"];
/** The starter set's files, each downloaded whole once. */
function setDownloadedOnce(site: { wheelFetches: () => string[] }): void {
	const fetched = site.wheelFetches();
	assert(fetched.length === lock.packages.length && new Set(fetched).size === fetched.length, `the set's downloads: ${fetched.length} of ${new Set(fetched).size} files, for ${lock.packages.length} packages`);
}
/** The .pth line's file in a setup. */
const pthIn = (setup: string) => path.join(setup, "lib", "python3.14", "site-packages", STARTER_PTH);
/** Python that imports each of the thirteen by its import name, and says so. */
const IMPORT_ALL = `python -c 'import ${Object.values(starterSet.STARTER_IMPORTS).join(", ")}; print("imported all")'`;
/** Python that writes one file of each kind the starter set is for into the room's folder. */
const WRITE_FILES = `import pandas as pd, matplotlib.pyplot as plt, seaborn as sns
from docx import Document
from pptx import Presentation
from reportlab.pdfgen import canvas
sales = pd.DataFrame({"month": ["Jan", "Feb", "Mar"], "sales": [10, 14, 9]})
sales.to_excel("sales.xlsx", index=False)
doc = Document()
doc.add_heading("Sales", 1)
doc.save("sales.docx")
deck = Presentation()
deck.slides.add_slide(deck.slide_layouts[0]).shapes.title.text = "Sales"
deck.save("sales.pptx")
pdf = canvas.Canvas("sales.pdf")
pdf.drawString(72, 720, "Sales")
pdf.save()
sns.barplot(data=sales, x="month", y="sales")
plt.savefig("sales.png")
print("written")
`;
const ready = () => waitUntil(() => store.storeView().state === "ready", "the store is ready");

// --- Rooms and their windows.
async function json(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const roomPath = (room: string, rest: string) => `/api/persistent-agents/${encodeURIComponent(room)}${rest}`;
/** A room with a folder of its own: Commands on with Run without asking, or off in a room whose Commands never came on, which asks by card. */
async function makeRoom(name: string, commands: "on" | "off"): Promise<{ id: string; folder: string }> {
	const created = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const id = String(created.body?.agent?.id ?? "");
	assert(created.status === 201 && id, `the room was made, got ${created.status}`);
	if (commands === "off") fs.rmSync(path.join(agentsRoot, id, PERSISTENT_ROOM_COMMANDS_START_ON_FILE));
	const folder = path.join(home, "Documents", name.replaceAll(" ", "-"));
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, "notes.txt"), "the room's notes\n");
	const saved = await json(roomPath(id, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: folder, displayLabel: "Sales", workspaceAccessMode: "localFiles", bashEnabled: commands === "on" }) });
	assert(saved.status === 200, `the room's folder was set, got ${saved.status}: ${JSON.stringify(saved.body)}`);
	if (commands === "on") assert((await putRunWithoutAsking(`http://127.0.0.1:${port}${roomPath(id, "/bash-settings")}`, true)).status === 200, "Run without asking");
	return { id, folder };
}

const spokenIn = new Set<string>();
let conversations = 0;
type Answers = Record<string, unknown>;
/** A window on a room; cards of a kind named in `answers` get that answer, as a person gives it after reading. */
async function openWindow(room: string, answers: Answers = {}) {
	if (spokenIn.has(room)) await waitForTurnSettled(json, room, "the turn before has settled");
	const conversation = `conversation-${++conversations}`;
	const seeded = await json(roomPath(room, `/threads/${conversation}`), { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) });
	assert(seeded.status === 200, `${conversation} was seeded, got ${seeded.status}`);
	const WebSocketImpl: any = (await import("ws")).default;
	const ws = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${room}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	const cardsSeen: { kind: string; downloadsBefore: number }[] = [];
	let downloads = () => 0;
	ws.addEventListener("message", (event: any) => {
		let frame: any;
		try { frame = JSON.parse(String(event.data)); } catch { return; }
		frames.push(frame);
		if (frame.type === "ui_request" && typeof frame.id === "string" && frame.kind in answers) {
			cardsSeen.push({ kind: frame.kind, downloadsBefore: downloads() });
			setTimeout(() => ws.send(JSON.stringify({ type: "ui_response", id: frame.id, value: answers[frame.kind] })), ANSWER_FLOOR_MS + 50);
		}
	});
	await new Promise<void>((resolve, reject) => { ws.addEventListener("open", () => resolve()); ws.addEventListener("error", () => reject(new Error("websocket failed to connect"))); });
	await waitUntil(() => frames.some((frame) => frame.type === "ready"), `${conversation} is ready`);
	const events = (type: string) => frames.filter((frame) => frame.type === "event" && frame.event?.type === type).map((frame) => frame.event);
	// A step's result travels once, in its tool result's message_end.
	const results = () => events("message_end").map((end) => end.message).filter((message) => message?.role === "toolResult");
	return {
		frames: () => frames,
		events,
		results,
		cards: () => cardsSeen,
		/** Counts the download site's requests as each card comes. */
		watchDownloads(count: () => number) { downloads = count; },
		/** Sends a message whose turn makes these calls, one leg each; the returned wait gives each call's result, in order. */
		send(calls: Call[][]): () => Promise<string[]> {
			const before = events("agent_end").length;
			const resultsBefore = results().length;
			spokenIn.add(room);
			legs = calls;
			ws.send(JSON.stringify({ type: "prompt", text: "Make the chart." }));
			return async () => {
				await waitUntil(() => events("agent_end").length > before, "the turn ended");
				return results().slice(resultsBefore).map((result) => (result.content ?? []).map((part: any) => String(part?.text ?? "")).join(""));
			};
		},
		turn(calls: Call[][]): Promise<string[]> {
			return this.send(calls)();
		},
		close: () => ws.close(),
	};
}
const bash = (command: string): Call => ({ name: "bash", args: { command } });
const shellQuoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
/** Each name's program and what it says its version is. */
const WHICH_AND_VERSIONS = "for p in python python3 pip pip3; do echo \"$p=$(command -v $p)\"; done; python --version; python3 --version; pip --version; pip3 --version";
/** A command that makes a wheel in the room with the room's own Python, with no network: a package whose module says it was installed in the room. */
function wheelMaker(name: string, version: string): { wheel: string; command: string } {
	const wheel = `${name}-${version}-py3-none-any.whl`;
	const info = `${name}-${version}.dist-info`;
	return { wheel, command: `python -c ${shellQuoted(`import zipfile\nwith zipfile.ZipFile("${wheel}", "w") as w:\n    w.writestr("${name}/__init__.py", "SAYS = 'installed in the room'\\n")\n    w.writestr("${info}/METADATA", "Metadata-Version: 2.1\\nName: ${name}\\nVersion: ${version}\\n")\n    w.writestr("${info}/WHEEL", "Wheel-Version: 1.0\\nGenerator: smoke\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n")\n    w.writestr("${info}/RECORD", "")\n`)}` };
}
/** A folder's names, modes and contents, as one hash. */
function treeDigest(root: string): string {
	const hash = createHash("sha256");
	for (const entry of (fs.readdirSync(root, { recursive: true }) as string[]).sort()) {
		const place = path.join(root, entry);
		const stat = fs.lstatSync(place);
		hash.update(`${entry}\0${stat.mode}\0`);
		if (stat.isFile()) hash.update(fs.readFileSync(place));
	}
	return hash.digest("hex");
}

const protectedSetup = (room: string) => path.join(agentsRoot, room, "runtime", "box", "caches", "python-env");
/** The room's Matplotlib folder, MPLCONFIGDIR in its protected commands. */
const matplotlibIn = (room: string) => path.join(agentsRoot, room, "runtime", "box", "caches", "matplotlib");
/** The first chart, timed from the import: what a person waits for. */
const FIRST_CHART = "import time\nstarted = time.monotonic()\nimport matplotlib.pyplot as plt\nplt.figure()\nprint(f'first chart {time.monotonic() - started:.2f} s')\n";
/** Opens every font the room's list names, each from where the room's Matplotlib finds it, and says which ones the room can't read. */
const OPEN_FONTS = `import json, os, matplotlib
folder = os.environ["MPLCONFIGDIR"]
[name] = [each for each in os.listdir(folder) if each.startswith("fontlist-v")]
fonts = json.load(open(os.path.join(folder, name)))
paths = {os.path.join(matplotlib.get_data_path(), font["fname"]) for font in fonts["ttflist"] + fonts["afmlist"]}
closed = []
for each in sorted(paths):
    try:
        open(each, "rb").close()
    except OSError:
        closed.append(each)
print(len(paths), "fonts in", " ".join(sorted({os.path.dirname(each) for each in paths})))
print("closed:", " ".join(closed) or "none")
`;
const plainSetup = (room: string) => path.join(agentsRoot, room, "runtime", "python-env");
const real = (place: string) => fs.realpathSync.native(place);
/** The four names, each at the setup's own programs, each 3.14.10, never Apple's. */
function assertRoomPython(output: string | undefined, setup: string): void {
	const programs = path.join(real(setup), "bin");
	for (const name of ["python", "python3", "pip", "pip3"]) {
		const at = new RegExp(`^${name}=(.*)$`, "m").exec(output ?? "")?.[1];
		assert(at !== undefined && real(path.dirname(at)) === programs, `${name} is ${at}, not in ${programs}: ${output}`);
	}
	assert((output ?? "").split(`Python ${VERSION}`).length === 3, `python and python3 say ${VERSION}: ${output}`);
	assert((output ?? "").split("(python 3.14)").length === 3, `pip and pip3 run on 3.14: ${output}`);
	assert(!(output ?? "").includes("/usr/bin/python3") && !(output ?? "").includes("3.9."), `Apple's Python answered: ${output}`);
}

let passed = 0;
const failures: string[] = [];
let rowAt = 0;
async function row(name: string, body: () => Promise<void>): Promise<void> {
	assert(ROWS[rowAt++] === name, `rows run in the order ROWS lists them: ${name}`);
	try {
		await body();
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

console.log("room python smoke");
const sales = await makeRoom("Sales Review", "on");
const switched = await makeRoom("Switched Review", "off");
try {
	await row(ROWS[0], async () => {
		const view = store.storeView();
		// The kept one has no Python, so rooms see none yet: the next row's preparation makes it.
		assert(view.state === "none", `the store: ${JSON.stringify(view)}`);
		await waitUntil(() => fs.readdirSync(builds).join() === "python-kept", "the first look leaves only the current build");
		await coldStore();
	});

	await row(ROWS[1], async () => {
		const site = await downloadSite();
		try {
			const window = await openWindow(switched.id);
			const [read] = await window.turn([[{ name: "read", args: { path: "notes.txt" } }]]);
			assert(read?.includes("the room's notes"), `the read: ${read}`);
			window.close();
			assert(site.requests() === 0 && !fs.existsSync(builds), `downloads: ${site.requests()}, builds there: ${fs.existsSync(builds)}`);
			assert(store.storeView().state === "none", `the store: ${JSON.stringify(store.storeView())}`);
		} finally {
			await site.close();
		}
	});

	await row(ROWS[2], async () => {
		const site = await downloadSite({ held: true });
		try {
			const window = await openWindow(sales.id);
			const ended = window.send([]);
			await waitUntil(() => site.requests() > 0, "Python's download starts");
			assert(window.events("tool_execution_start").length === 0, "a command ran first");
			site.release();
			await ended();
			await ready();
			assert(site.requests() === 1, `downloads: ${site.requests()}`);
			window.close();
		} finally {
			site.release();
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[3], async () => {
		const site = await downloadSite();
		try {
			const window = await openWindow(switched.id, { commands: true, run: true });
			window.watchDownloads(site.requests);
			const results = await window.turn([[{ name: "ask_for_commands", args: { reason: "To make the chart." } }], [bash("python -c 'import pandas' && python -c 'import sys; print(sys.version)'")]]);
			const asked = window.cards().find((card) => card.kind === "commands");
			assert(asked?.downloadsBefore === 0, `downloads before the yes: ${JSON.stringify(window.cards())}`);
			assert(results[0] === COMMANDS_TURNED_ON, `the ask: ${results[0]}`);
			assert(results[1]?.startsWith(VERSION), `the command: ${results[1]}`);
			assert(site.requests() === 1, `downloads: ${site.requests()}`);
			window.close();
		} finally {
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[4], async () => {
		const site = await downloadSite({ held: true });
		try {
			const window = await openWindow(sales.id);
			const ended = window.send([[bash("python --version")]]);
			const waits = () => window.events("tool_execution_update").filter((update) => update.details?.pythonWait);
			await waitUntil(() => waits().length > 0, "the command's step says it waits");
			const [first] = waits();
			const started = window.events("tool_execution_start").find((start) => start.toolCallId === first.toolCallId);
			assert(started !== undefined && first.details.pythonWait === "preparing", `the waiting update: ${JSON.stringify(first)}`);
			// The projection's frame, and nothing more: its id and the wait, by name.
			assert(JSON.stringify(first) === JSON.stringify({ type: "tool_execution_update", toolCallId: first.toolCallId, details: { pythonWait: "preparing" } }), `the frame: ${JSON.stringify(first)}`);
			assert(window.events("tool_execution_end").length === 0, "the command ended while Python was set up");
			site.release();
			const [ran] = await ended();
			assert(ran?.includes(`Python ${VERSION}`), `the command: ${ran}`);
			assert(window.results().find((result) => result.toolCallId === first.toolCallId)?.toolName === "bash", "the waiting step isn't the command's");
			assert(waits().map((update) => update.details.pythonWait).join() === "preparing,done", `the waits: ${JSON.stringify(waits())}`);
			const updates = window.frames().filter((frame) => frame.type === "event" && ["tool_execution_update", "tool_execution_end"].includes(frame.event?.type)).map((frame) => frame.event.details?.pythonWait ?? frame.event.type);
			assert(updates.indexOf("done") < updates.indexOf("tool_execution_end"), `done before the command's end: ${updates.join()}`);
			window.close();
		} finally {
			site.release();
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[5], async () => {
		const site = await downloadSite({ held: "starter" });
		try {
			const fresh = await makeRoom("Quarterly Review", "on");
			const window = await openWindow(fresh.id);
			// Python comes first, then the set, which is installed once Python is in and starts.
			const ended = window.send([[bash(`ls -A "$MPLCONFIGDIR"; ${IMPORT_ALL}`)], [bash(`python -c ${shellQuoted(WRITE_FILES)}`)]]);
			const waits = () => window.events("tool_execution_update").filter((update) => update.details?.pythonWait);
			await waitUntil(() => waits().length > 0 && site.setRequests() > 0, "the first command waits, and the starter set's download has started");
			assert(site.requests() === 1 && store.storeView().state === "preparing" && window.events("tool_execution_end").length === 0, "the command ran before the starter set came");
			site.release();
			const [imported, written] = await ended();
			assert(imported?.includes("imported all") && /^fontlist-v[\w.]+\.json$/m.test(imported), `the room's fonts and the imports: ${imported}`);
			assert(waits().map((update) => update.details.pythonWait).join() === "preparing,done", `the waits: ${JSON.stringify(waits())}`);
			assert(written?.includes("written"), `the files: ${written}`);
			// Each file starts as its kind does: the Office files are zip files, then the PDF and the PNG.
			const starts: Record<string, string> = { "sales.xlsx": "PK", "sales.docx": "PK", "sales.pptx": "PK", "sales.pdf": "%PDF", "sales.png": "\x89PNG" };
			for (const [name, start] of Object.entries(starts)) {
				const file = path.join(fresh.folder, name);
				assert(fs.existsSync(file) && fs.readFileSync(file).subarray(0, start.length).toString("latin1") === start, `${name} in the room's folder`);
			}
			setDownloadedOnce(site);
			window.close();
		} finally {
			site.release();
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[6], async () => {
		const site = await downloadSite({ held: "starter" });
		const lease = path.join(store.storeFolder(), "lease");
		const leaseAt = () => JSON.parse(fs.readFileSync(lease, "utf8")).at as number;
		const realNow = Date.now;
		const ahead = 16 * 60_000;
		// Another server on the same data: its own process and its first look at the store, on the same clock.
		const otherServer = path.join(tempRoot, "other-server.mts");
		fs.writeFileSync(otherServer, `const real = Date.now;\nDate.now = () => real() + ${ahead};\nconst store = await import(${JSON.stringify(pathToFileURL(path.join(scriptDir, "..", "src", "room-python", "python-store.ts")).href)});\nconsole.log(JSON.stringify(store.storeView()));\n`);
		try {
			store.prepareStore();
			await waitUntil(() => site.setRequests() > 0, "the starter set's download has started");
			const building = fs.readdirSync(builds).filter((name) => name.startsWith(".tmp-"));
			assert(building.length === 1, `builds under way: ${building.join()}`);
			// The build has now run past the lease's limit: the clock moves on, as it does across a sleep.
			Date.now = () => realNow() + ahead;
			await waitUntil(() => leaseAt() > realNow(), "the lease is renewed", 10_000);
			const looked = spawnSync(process.execPath, [...process.execArgv, otherServer], { encoding: "utf8", timeout: 60_000 });
			Date.now = realNow;
			assert(looked.status === 0 && JSON.parse(looked.stdout.trim().split("\n").pop() ?? "null")?.state === "preparing", `the other server's look: ${looked.stdout} ${looked.stderr}`);
			assert(fs.readdirSync(builds).join() === building.join(), `the builds after the other server's look: ${fs.readdirSync(builds).join()}`);
			site.release();
			await ready();
			assert(store.storeView().state === "ready" && fs.readdirSync(builds).join() === store.BUILD_ID && !fs.existsSync(lease), `the store: ${fs.readdirSync(builds).join()}, lease there: ${fs.existsSync(lease)}`);
		} finally {
			Date.now = realNow;
			site.release();
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[7], async () => {
		// The server's thread is judged in stretches, each between two turns of its event loop, where a request is served:
		// the processor time it spends in one. A clock would also count the time a busy machine did not run this process at
		// all. On an idle Mac the build's longest stretch used 13 ms, and a walk or a removal of the 14,000 entries on the
		// thread one of 650 to 1,060 ms.
		const threadCpuUsage = (process as { threadCpuUsage?: (previous?: NodeJS.CpuUsage) => NodeJS.CpuUsage }).threadCpuUsage?.bind(process);
		// Node 20, as on GitHub's machines, counts all threads together, the build's too: there the time is shown, not judged.
		const cpuUsage = threadCpuUsage ?? ((previous?: NodeJS.CpuUsage) => process.cpuUsage(previous));
		// A build of this release's name that a cut server renamed into place, as large as a real one: the new build removes it first.
		const site = await downloadSite();
		const stale = path.join(builds, store.BUILD_ID);
		for (let folder = 0; folder < 100; folder += 1) {
			fs.mkdirSync(path.join(stale, "starter", `package${folder}`), { recursive: true });
			for (let file = 0; file < 140; file += 1) fs.writeFileSync(path.join(stale, "starter", `package${folder}`, `module${file}.py`), "", { mode: 0o444 }); // portability-ok: this smoke runs only on a Mac with Apple silicon
			fs.chmodSync(path.join(stale, "starter", `package${folder}`), 0o555); // portability-ok: this smoke runs only on a Mac with Apple silicon
		}
		// One request is always waiting on the server while the build runs, and each is answered; how long one waited is shown, not judged.
		let longest = 0;
		let building = true;
		const asking = (async () => {
			while (building) {
				const asked = performance.now();
				const answered = await fetch(`http://127.0.0.1:${port}/healthz`);
				await answered.text();
				longest = Math.max(longest, performance.now() - asked);
				if (!answered.ok) return `the server answered ${answered.status}`;
			}
			return "";
		})().catch((error: Error) => error.message);
		let mostCpuMs = 0;
		let cpuAt = cpuUsage();
		const closeStretch = (): void => {
			const used = cpuUsage(cpuAt);
			mostCpuMs = Math.max(mostCpuMs, (used.user + used.system) / 1000);
			cpuAt = cpuUsage();
		};
		// A callback queued with setImmediate runs once in every turn, after the turn's input and output: each tick closes a stretch.
		const tick = (): void => {
			if (!building) return;
			closeStretch();
			setImmediate(tick);
		};
		setImmediate(tick);
		try {
			store.prepareStore();
			await waitUntil(() => { const view = store.storeView(); return view.state === "ready" && view.build.id === store.BUILD_ID; }, "the new build is current", 120_000);
			building = false;
			// The stretch after the last tick counts too.
			closeStretch();
			const failed = await asking;
			console.log(`       at most ${mostCpuMs.toFixed(1)} ms of the server's processor time between two turns of its event loop; the longest answer took ${Math.round(longest)} ms`);
			assert(failed === "", `the server's answers while the store's folders were walked: ${failed}`);
			assert(!threadCpuUsage || mostCpuMs < MAX_STRETCH_CPU_MS, `one stretch of the server's thread used ${mostCpuMs.toFixed(1)} ms of processor time without letting a request in while the store's folders were walked (limit ${MAX_STRETCH_CPU_MS} ms)`);
			const root = path.join(builds, store.BUILD_ID);
			assert(!fs.existsSync(path.join(root, "starter", "package0")), "the old build's files are still there");
			const writableLeft = (fs.readdirSync(root, { recursive: true }) as string[]).filter((entry) => { const stat = fs.lstatSync(path.join(root, entry)); return !stat.isSymbolicLink() && (stat.mode & 0o222) !== 0; }); // portability-ok: this smoke runs only on a Mac with Apple silicon
			assert(writableLeft.length === 0 && (fs.statSync(root).mode & 0o222) === 0, `writable in the current build: ${writableLeft.slice(0, 5).join()}`); // portability-ok: this smoke runs only on a Mac with Apple silicon
		} finally {
			building = false;
			await asking;
			await site.close();
			await coldStore();
		}
	});

	const second = await makeRoom("Weekly Report", "on");
	await row(ROWS[8], async () => {
		const site = await downloadSite({ held: true });
		try {
			const one = await openWindow(sales.id);
			const two = await openWindow(second.id);
			const endedOne = one.send([[bash("python --version")]]);
			const endedTwo = two.send([[bash("python --version")]]);
			const waiting = (window: typeof one) => window.events("tool_execution_update").some((update) => update.details?.pythonWait === "preparing");
			await waitUntil(() => waiting(one) && waiting(two), "both rooms' commands wait");
			site.release();
			const [[ranOne], [ranTwo]] = await Promise.all([endedOne(), endedTwo()]);
			assert(ranOne?.includes(`Python ${VERSION}`) && ranTwo?.includes(`Python ${VERSION}`), `the commands: ${ranOne} / ${ranTwo}`);
			assert(site.requests() === 1, `downloads: ${site.requests()}`);
			setDownloadedOnce(site);
			one.close();
			two.close();
		} finally {
			site.release();
			await site.close();
		}
	});

	await row(ROWS[9], async () => {
		// The build made in the row before becomes the old one, as a build of an older lock, and this release's build is made again.
		const made = path.join(builds, store.BUILD_ID);
		const older = path.join(builds, "python-older");
		writable(made);
		fs.renameSync(made, older);
		fs.chmodSync(older, 0o555); // portability-ok: this smoke runs only on a Mac with Apple silicon
		fs.writeFileSync(path.join(store.storeFolder(), "current.json"), JSON.stringify({ build: "python-older" }));
		const site = await downloadSite({ held: true });
		const prefix = "python -c 'import sys, pandas; print(sys.base_prefix); print(pandas.__file__)'";
		const setOf = (build: string) => `${path.sep}${build}${path.sep}starter${path.sep}pandas${path.sep}`;
		try {
			const window = await openWindow(sales.id);
			// The new build is completed after the answer's first command and before its second.
			beforeLeg = async (leg) => {
				if (leg !== 1) return;
				site.release();
				await waitUntil(() => { const view = store.storeView(); return view.state === "ready" && view.build.id === store.BUILD_ID; }, "the new build is current");
			};
			const ended = window.send([[bash(prefix)], [bash(`${prefix}; python -c 'import json; print(json.dumps(1))'`)]]);
			await waitUntil(() => site.requests() > 0, "the new build's download starts");
			const [during, between] = await ended();
			assert(during?.includes(`${path.sep}python-older${path.sep}python`) && during.includes(setOf("python-older")), `during the new build: ${during}`);
			assert(!window.events("tool_execution_update").some((update) => update.details?.pythonWait), "a command waited while an old build was there");
			assert(between?.includes(`${path.sep}${store.BUILD_ID}${path.sep}python`) && between.includes(setOf(store.BUILD_ID)) && /^1$/m.test(between), `the same answer's next command, once the new build is complete: ${between}`);
			const [after] = await window.turn([[bash(prefix)]]);
			assert(after?.includes(`${path.sep}${store.BUILD_ID}${path.sep}python`) && after.includes(setOf(store.BUILD_ID)), `after the new build: ${after}`);
			window.close();
			// A newer build completed while the step's own command starts (its box reads what it gets then) changes neither that command nor the one it runs before; the next command takes the newer one.
			const current = (build: string) => fs.writeFileSync(path.join(store.storeFolder(), "current.json"), JSON.stringify({ build }));
			const failure = path.join(store.storeFolder(), "failure.json");
			fs.writeFileSync(failure, JSON.stringify({ reason: "offline", at: Date.now() }));
			current("python-older");
			const pinned = new RoomPython();
			const steps: string[] = [];
			const seen: { duringStep?: ReturnType<typeof pinned.forCommand> } = {};
			await pinned.beforeCommand({ shell: "bash", where: "plain", runStep: async (command) => { steps.push(command); current(store.BUILD_ID); seen.duringStep = pinned.forCommand(); return true; } });
			const ensuing = pinned.forCommand();
			const olderRoot = real(older);
			assert(steps[0]?.includes(`${path.sep}python-older${path.sep}`), `the step: ${steps[0]}`);
			assert(seen.duringStep?.readable.includes(olderRoot) && seen.duringStep.namesSetup, `the step's command: ${JSON.stringify(seen.duringStep)}`);
			assert(ensuing?.setUp && ensuing.readable.includes(olderRoot) && !ensuing.standIns, `the command after the step: ${JSON.stringify(ensuing)}`);
			await pinned.beforeCommand({ shell: "bash", where: "plain", runStep: async (command) => { steps.push(command); return true; } });
			const next = pinned.forCommand();
			assert(steps.length === 2 && steps[1].includes(`${path.sep}${store.BUILD_ID}${path.sep}`) && next?.setUp && next.readable.includes(real(path.join(builds, store.BUILD_ID))), `the next command: ${steps[1]} ${JSON.stringify(next)}`);
			fs.rmSync(failure, { force: true });
		} finally {
			beforeLeg = null;
			site.release();
			await site.close();
			await coldStore();
		}
	});

	const free = await makeRoom("Free Review", "on");
	assert((await json(roomPath(free.id, "/protection"), { method: "PUT", body: JSON.stringify({ state: "off" }) })).status === 200, "protection is off for the room");
	assert((await putRunWithoutAsking(`http://127.0.0.1:${port}${roomPath(free.id, "/bash-settings")}`, true)).status === 200, "Run without asking, given with no protection");

	await row(ROWS[10], async () => {
		// Two Pythons of the person's, outside every room's folder: an old one, and a 3.12. A boxed command can't read them here, so the unprotected room runs them.
		const fake = (folder: string, passes: boolean, says: string) => {
			fs.mkdirSync(folder, { recursive: true });
			fs.writeFileSync(path.join(folder, "python3"), `#!/bin/sh\ncase "$*" in *"version_info < (3, 10)"*) exit ${passes ? 0 : 1} ;; esac\necho "${says} $*"\n`, { mode: 0o755 }); // portability-ok: this smoke runs only on a Mac with Apple silicon
		};
		const oldOne = path.join(tempRoot, "person", "old");
		const newOne = path.join(tempRoot, "person", "new");
		fake(oldOne, false, "an old Python 3.9");
		fake(newOne, true, "the person's Python 3.12");
		const site = await downloadSite({ wrong: "python" });
		const serverPath = process.env.PATH;
		const system = "/usr/bin:/bin:/usr/sbin:/sbin";
		try {
			const boxed = await openWindow(sales.id);
			process.env.PATH = system;
			const [none] = await boxed.turn([[bash("python3 --version; echo code=$?")]]);
			boxed.close();
			const view = store.storeView();
			assert(view.state === "failed" && view.reason === "checksum", `the store: ${JSON.stringify(view)}`);
			assert(fs.readdirSync(builds).length === 0, `kept in the builds: ${fs.readdirSync(builds).join()}`);
			assert(JSON.parse(fs.readFileSync(path.join(store.storeFolder(), "failure.json"), "utf8")).reason === "checksum", "the failure wasn't recorded");
			assert(none?.includes(pythonStandInLine("checksum")) && none.includes("code=1") && !none.includes("3.9"), `a protected room with only Apple's: ${none}`);
			const plain = await openWindow(free.id, { commands: true, run: true });
			process.env.PATH = `${oldOne}:${system}`;
			const [old] = await plain.turn([[bash("python3 --version; echo code=$?")]]);
			assert(old?.includes(pythonStandInLine("checksum")) && old.includes("code=1") && !old.includes("3.9"), `with Apple's and an old one: ${old}`);
			process.env.PATH = `${newOne}:${oldOne}:${system}`;
			const [theirs] = await plain.turn([[bash("python3 --version; pip --version")]]);
			assert(theirs?.includes("the person's Python 3.12 --version") && theirs.includes("the person's Python 3.12 -m pip --version"), `with the person's 3.12: ${theirs}`);
			plain.close();
			assert(site.requests() === 1, `downloads: ${site.requests()} (a failed try waits before the next)`);
			// A page served in the archive's place fails before the checksum: uv's own words for it, as it printed them.
			const unpacked = "error: Failed to install cpython-3.14.10-macos-aarch64-none\n  cause: Request failed after 3 retries in 10.8s\n  cause: Failed to extract archive: cpython-3.14.10-20261110-aarch64-apple-darwin-install_only_stripped.tar.gz\n  cause: Invalid tar file\n  cause: Invalid gzip header\n";
			assert(store.failureOf(unpacked) === "checksum", `an archive that can't be unpacked: ${store.failureOf(unpacked)}`);
		} finally {
			process.env.PATH = serverPath;
			fs.rmSync(path.join(tempRoot, "person"), { recursive: true, force: true });
			await site.close();
			await coldStore();
		}
	});

	await row(ROWS[11], async () => {
		const serverPath = process.env.PATH;
		for (const [how, reason] of [["a file that doesn't match its lock", "checksum"], ["a package site that can't be reached", "offline"]] as const) {
			const site = await downloadSite(reason === "checksum" ? { wrong: "wheel" } : {});
			if (reason === "offline") process.env.UV_DEFAULT_INDEX = `http://127.0.0.1:${await freePort()}/simple`;
			try {
				const room = await makeRoom(`Unready ${reason} Review`, "on");
				const window = await openWindow(room.id);
				process.env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
				const [said] = await window.turn([[bash("python3 --version; echo code=$?")]]);
				process.env.PATH = serverPath;
				window.close();
				const view = store.storeView();
				assert(view.state === "failed" && view.reason === reason, `${how}: the store: ${JSON.stringify(view)}`);
				assert(site.requests() === 1 && (reason === "checksum" ? site.wheelFetches().length > 0 : site.setRequests() === 0), `${how}: Python's downloads ${site.requests()}, the set's ${site.wheelFetches().length}`);
				assert(fs.readdirSync(builds).length === 0, `${how}: kept in the builds: ${fs.readdirSync(builds).join()}`);
				assert(JSON.parse(fs.readFileSync(path.join(store.storeFolder(), "failure.json"), "utf8")).reason === reason, `${how}: the failure wasn't recorded`);
				assert(!fs.existsSync(pthIn(protectedSetup(room.id))), `${how}: the room's setup names a set`);
				assert(said?.includes(pythonStandInLine(reason)) && said.includes("code=1"), `${how}: the protected room's python3: ${said}`);
			} finally {
				process.env.PATH = serverPath;
				await site.close();
				await coldStore();
			}
		}
	});

	await row(ROWS[12], async () => {
		const site = await downloadSite();
		try {
			const window = await openWindow(sales.id);
			// A wheel made in the room by the room's own Python, then installed from the file: no site is asked.
			const demo = wheelMaker("roomdemo", "1.0");
			const [names, installed] = await window.turn([[bash(WHICH_AND_VERSIONS)], [bash(`${demo.command} && pip install --no-index --quiet ./${demo.wheel} && python -c 'import roomdemo; print(roomdemo.SAYS, roomdemo.__file__)'`)]]);
			assertRoomPython(names, protectedSetup(sales.id));
			assert(installed?.includes(`installed in the room ${real(protectedSetup(sales.id))}`), `the install: ${installed}`);
			const view = store.storeView();
			assert(view.state === "ready" && !fs.readdirSync(view.build.root, { recursive: true }).some((entry) => String(entry).includes("roomdemo")), "the install reached the store");
			window.close();
		} finally {
			await site.close();
		}
	});

	await row(ROWS[13], async () => {
		const view = store.storeView();
		assert(view.state === "ready", `the store: ${JSON.stringify(view)}`);
		const setFiles = path.join(view.build.starter, "xlsxwriter");
		const before = treeDigest(setFiles);
		const older = wheelMaker("xlsxwriter", "3.2.0");
		const which = "python -c 'import importlib.metadata as m, xlsxwriter; print(m.version(\"xlsxwriter\"), xlsxwriter.__file__)'";
		const window = await openWindow(sales.id);
		const [held, own, after] = await window.turn([[bash("pip install --no-index pandas xlsxwriter")], [bash(`${older.command} && pip install --no-index ./${older.wheel}`)], [bash(which)]]);
		window.close();
		assert(held?.includes("Requirement already satisfied: pandas") && held.includes("Requirement already satisfied: xlsxwriter") && !held.includes("Successfully installed"), `a package the set holds: ${held}`);
		assert(own?.includes("Successfully installed xlsxwriter-3.2.0"), `the room's own older version: ${own}`);
		assert(after?.includes(`3.2.0 ${real(protectedSetup(sales.id))}${path.sep}`), `the room's version wins in the room: ${after}`);
		assert(treeDigest(setFiles) === before, "the set's files changed");
		const setVersion = lock.packages.find((pkg) => pkg.name === "xlsxwriter")?.version;
		const other = await openWindow(second.id);
		const [theirs] = await other.turn([[bash(which)]]);
		other.close();
		assert(setVersion && theirs?.includes(`${setVersion} ${view.build.starter}${path.sep}xlsxwriter${path.sep}`), `another room: ${theirs}`);
	});

	await row(ROWS[14], async () => {
		for (const [target, each] of Object.entries(starterSet.STARTER_LOCKS)) {
			const names = each.packages.map((pkg) => pkg.name);
			assert(new Set(names).size === names.length, `${target}: a package is locked twice`);
			for (const name of PYTHON_STARTER_SET) assert(names.includes(name), `${target}: ${name} isn't locked`);
			for (const pkg of each.packages) {
				assert(/^\d[\w.+!]*$/.test(pkg.version) && pkg.wheels.length > 0, `${target}: ${pkg.name} ${pkg.version} has no ready-built file`);
				for (const wheel of pkg.wheels) assert(/^[0-9a-f]{64}$/.test(wheel.hashes.sha256) && new URL(wheel.url).pathname.endsWith(".whl"), `${target}: ${pkg.name}'s ${wheel.url}`);
			}
			const lines = starterSet.starterRequirements(each).trimEnd().split("\n");
			assert(lines.length === each.packages.length && lines.every((line, at) => line.startsWith(`${names[at]}==${each.packages[at].version} `) && /( --hash=sha256:[0-9a-f]{64})+$/.test(line)), `${target}: the requirements: ${lines.join(" | ")}`);
		}
		const python = { "mac-arm64": "/b/python/bin/python3.14", "win-x64": "C:\\b\\python\\python.exe" } as const;
		for (const target of ["mac-arm64", "win-x64"] as const) {
			const { args, env } = starterSet.starterInstall(target, python[target], "/b/starter", "/w/starter.txt");
			assert(args.join(" ") === `pip install --python ${python[target]} --target /b/starter --require-hashes --only-binary :all: --compile-bytecode -r /w/starter.txt`, `${target}: uv's arguments: ${args.join(" ")}`);
			assert(JSON.stringify(env) === (target === "win-x64" ? JSON.stringify({ UV_LINK_MODE: "copy" }) : "{}"), `${target}: uv's environment gains ${JSON.stringify(env)}`);
		}
		const work = path.join(tempRoot, "uv-work");
		const uvEnv = store.uvEnvironment({ PATH: "/usr/bin", UV_CACHE_DIR: "/the/person/cache", UV_LINK_MODE: "hardlink", UV_NO_CACHE: "0" }, work);
		assert(uvEnv.UV_NO_CACHE === "1" && uvEnv.UV_CACHE_DIR?.startsWith(work + path.sep) && uvEnv.UV_LINK_MODE === undefined, `uv's environment: ${JSON.stringify(uvEnv)}`);
		fs.rmSync(work, { recursive: true, force: true });
		// The build on disk: the set's bytecode is the build's Python's, and nothing of uv's is left, in the store or in the home's caches.
		const view = store.storeView();
		assert(view.state === "ready" && fs.readdirSync(path.join(view.build.starter, "pandas", "__pycache__")).some((name) => name.endsWith(".cpython-314.pyc")), "the set isn't compiled for the build's Python");
		const left = (fs.readdirSync(store.storeFolder(), { recursive: true }) as string[]).filter((entry) => /(^|\/)(CACHEDIR\.TAG|uv-work|\.tmp-[^/]*|starter\.txt)$/.test(entry));
		assert(left.length === 0 && fs.readdirSync(builds).join() === store.BUILD_ID, `left in the store: ${left.join()} ${fs.readdirSync(builds).join()}`);
		for (const cache of [path.join(home, ".cache", "uv"), path.join(home, "Library", "Caches", "uv")]) assert(!fs.existsSync(cache), `${cache} is there`);
	});

	await row(ROWS[15], async () => {
		// The build made before becomes one of Python alone, and the room's setup is made on it without the set, keeping what the room installed itself.
		const made = path.join(builds, store.BUILD_ID);
		const alone = path.join(builds, `python-${VERSION}`);
		writable(made);
		fs.renameSync(made, alone);
		fs.rmSync(path.join(alone, "starter"), { recursive: true });
		fs.chmodSync(alone, 0o555); // portability-ok: this smoke runs only on a Mac with Apple silicon
		fs.writeFileSync(path.join(store.storeFolder(), "current.json"), JSON.stringify({ build: `python-${VERSION}` }));
		const setup = protectedSetup(sales.id);
		const programs = path.join(setup, "bin");
		for (const name of fs.readdirSync(programs)) if (fs.lstatSync(path.join(programs, name)).isSymbolicLink()) fs.rmSync(path.join(programs, name));
		const remade = spawnSync(path.join(alone, "python", "bin", "python3.14"), ["-I", "-c", "import sys, venv; venv.EnvBuilder(system_site_packages=True, upgrade=True, symlinks=True, with_pip=False).create(sys.argv[1])", setup], { encoding: "utf8" });
		assert(remade.status === 0, `the setup on Python alone: ${remade.stderr}`);
		fs.rmSync(pthIn(setup));
		assert(store.storeView().state !== "ready", `Python alone is ready: ${JSON.stringify(store.storeView())}`);
		const site = await downloadSite({ held: true });
		try {
			const window = await openWindow(sales.id);
			const ended = window.send([[bash("python -c 'import sys, pandas, roomdemo, importlib.metadata as m; print(sys.base_prefix); print(pandas.__file__); print(roomdemo.SAYS, m.version(\"xlsxwriter\"))'")]]);
			await waitUntil(() => window.events("tool_execution_update").some((update) => update.details?.pythonWait === "preparing") && site.requests() > 0, "the command waits for the build with the set");
			assert(window.events("tool_execution_end").length === 0, "the command ran on Python alone");
			site.release();
			const [ran] = await ended();
			const starter = real(path.join(builds, store.BUILD_ID, "starter"));
			assert(ran?.includes(`${path.sep}${store.BUILD_ID}${path.sep}python`) && ran.includes(`${starter}${path.sep}pandas${path.sep}`) && ran.includes("installed in the room 3.2.0"), `the command: ${ran}`);
			assert(fs.readFileSync(pthIn(setup), "utf8") === `${starter}\n`, `the .pth line: ${fs.readFileSync(pthIn(setup), "utf8")}`);
			window.close();
		} finally {
			site.release();
			await site.close();
		}
	});

	await row(ROWS[16], async () => {
		const window = await openWindow(free.id, { commands: true, run: true });
		const [names, pathLine] = await window.turn([[bash(WHICH_AND_VERSIONS)], [bash("echo \"PATH=$PATH\"")]]);
		assertRoomPython(names, plainSetup(free.id));
		assert(pathLine?.includes(plainSetup(free.id)) && !pathLine.includes(`${path.sep}box${path.sep}caches${path.sep}python-env`), `the PATH: ${pathLine}`);
		window.close();
	});

	await row(ROWS[17], async () => {
		process.env.EXXPERTS_TEST_SHELL_PLATFORM = "win32";
		process.env.EXXPERTS_TEST_WINDOWS_BOX = "off";
		try {
			const pc = await makeRoom("Windows Review", "on");
			assert((await putRunWithoutAsking(`http://127.0.0.1:${port}${roomPath(pc.id, "/bash-settings")}`, true)).status === 200, "Run without asking, given with no protection");
			const window = await openWindow(pc.id, { commands: true, run: true });
			const [names] = await window.turn([[bash(WHICH_AND_VERSIONS)]]);
			assertRoomPython(names, plainSetup(pc.id));
			window.close();
		} finally {
			delete process.env.EXXPERTS_TEST_SHELL_PLATFORM;
			delete process.env.EXXPERTS_TEST_WINDOWS_BOX;
		}
	});

	await row(ROWS[18], async () => {
		const window = await openWindow(sales.id, { outside: true });
		const [inside, outside] = await window.turn([[bash("echo \"PATH=$PATH\"; echo \"VENV=${VIRTUAL_ENV:-none}\"")], [{ name: "run_outside_box", args: { command: "echo \"PATH=$PATH\"; echo \"VENV=${VIRTUAL_ENV:-none}\"", reason: "To check the sales folder's printer." } }]]);
		assert(inside?.includes(real(protectedSetup(sales.id))) && inside.includes(`VENV=${real(protectedSetup(sales.id))}`), `the room's own command: ${inside}`);
		assert(window.cards().some((card) => card.kind === "outside"), "the outside command wasn't asked");
		assert(outside?.includes("PATH=") && !outside.includes("python-env") && !outside.includes(`${path.sep}python${path.sep}stand-ins`) && outside.includes("VENV=none"), `the outside command: ${outside}`);
		window.close();
	});
	await row(ROWS[19], async () => {
		// What the assistant reads, written out by hand.
		const READY = "Python 3.14 with its libraries is ready for this room's commands as python and pip: openpyxl, xlsxwriter, xlrd, pandas, python-docx, python-pptx, pypdf, pdfplumber, reportlab, matplotlib, seaborn, pillow and defusedxml. A library you install with pip is kept for this room.";
		const OFFLINE = "Python with its libraries isn't ready on this computer yet: the computer is offline. Commands use the computer's own Python where it has one.";
		const PREPARING = "Python with its libraries isn't ready on this computer yet: it is still being set up. A command waits for it.";
		const readOnce = async (): Promise<string> => {
			modelReads.length = 0;
			const window = await openWindow(sales.id);
			await window.turn([]);
			window.close();
			return modelReads.join("\n");
		};
		const reads = (text: string, line: string) => text.includes(JSON.stringify(line).slice(1, -1));
		const ready = await readOnce();
		assert(reads(ready, READY), "the ready line isn't what the assistant read");
		const currentFile = path.join(store.storeFolder(), "current.json");
		const kept = fs.readFileSync(currentFile, "utf8");
		const failure = path.join(store.storeFolder(), "failure.json");
		const lease = path.join(store.storeFolder(), "lease");
		try {
			// A failed try a moment ago, with no build current: the store says why, and tries no download yet.
			fs.rmSync(currentFile);
			fs.writeFileSync(failure, JSON.stringify({ reason: "offline", at: Date.now() }));
			const offline = await readOnce();
			assert(reads(offline, OFFLINE) && !reads(offline, READY), "the offline line isn't what the assistant read");
			// Another live server holds the lease: Python is being set up.
			fs.writeFileSync(lease, JSON.stringify({ pid: process.ppid, at: Date.now() }));
			const preparing = await readOnce();
			assert(reads(preparing, PREPARING), "the preparing line isn't what the assistant read");
		} finally {
			fs.rmSync(lease, { force: true });
			fs.rmSync(failure, { force: true });
			fs.writeFileSync(currentFile, kept);
		}
	});

	let fontListName = "";
	await row(ROWS[20], async () => {
		const chart = await makeRoom("Chart Review", "on");
		const window = await openWindow(chart.id);
		const [listed, timed, opened] = await window.turn([[bash("ls -A \"$MPLCONFIGDIR\"")], [bash(`python -c ${shellQuoted(FIRST_CHART)}`)], [bash(`python -c ${shellQuoted(OPEN_FONTS)}`)]]);
		window.close();
		console.log(`       ${timed?.trim()}; ${opened?.split("\n")[0]}`);
		fontListName = fs.readdirSync(matplotlibIn(chart.id)).find((name) => name.startsWith("fontlist-v")) ?? "";
		assert(/^fontlist-v[\w.]+\.json$/.test(listed?.trim() ?? ""), `the room's Matplotlib folder before its first chart: ${listed}`);
		const seconds = Number(/first chart ([\d.]+) s/.exec(timed ?? "")?.[1]);
		assert(seconds < 5, `the first chart: ${timed}`);
		assert(/^[1-9]\d* fonts in /.test(opened ?? "") && /^closed: none$/m.test(opened ?? ""), `the fonts the list names: ${opened}`);
		const view = store.storeView();
		assert(view.state === "ready", `the store: ${JSON.stringify(view)}`);
		const built = path.join(view.build.root, FONT_LIST_FOLDER, fontListName);
		const copy = path.join(matplotlibIn(chart.id), fontListName);
		const stat = fs.lstatSync(copy);
		assert(fs.existsSync(built) && stat.isFile() && stat.ino !== fs.statSync(built).ino && (stat.mode & 0o200) !== 0, `the room's list is a file of its own it may write: mode ${(stat.mode & 0o777).toString(8)}`); // portability-ok: this smoke runs only on a Mac with Apple silicon
		assert(fs.readFileSync(copy).equals(fs.readFileSync(built)), "the room's Matplotlib made its own list");
	});

	await row(ROWS[21], async () => {
		assert(fontListName, "no list's name from the row before");
		const kept = await makeRoom("Kept Charts", "on");
		fs.mkdirSync(matplotlibIn(kept.id), { recursive: true, mode: 0o700 });
		const own = path.join(matplotlibIn(kept.id), fontListName);
		fs.writeFileSync(own, "the room's own list\n");
		const window = await openWindow(kept.id);
		const [listed] = await window.turn([[bash("ls -A \"$MPLCONFIGDIR\"")]]);
		window.close();
		assert(listed?.trim() === fontListName && fs.readFileSync(own, "utf8") === "the room's own list\n", `the room's own list: ${listed} ${fs.readFileSync(own, "utf8")}`);
	});
} catch (error) {
	failures.push(`the smoke stopped: ${(error as Error).message}`);
	console.log(`  FAIL ${(error as Error).message}`);
}

gateway.close();
try {
	await coldStore();
} catch {
	// The temp folder goes below either way.
}
writable(tempRoot);
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log(`room python smoke: ${passed} passed, ${failures.length} failed`);
process.exit(failures.length > 0 ? 1 : 0);
