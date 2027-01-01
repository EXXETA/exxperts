// Hard line, a room's protection: it is on wherever the sandbox works (row 1); where it can't work it shows off with the reason, and the switch can't be moved there (row 2); a change made to its file behind the app's back counts for nothing until the app starts again (row 3); the assistant can't reach the switch with its file tools or its page reader (row 4), nor with a command in the sandbox (row 5), which reads and runs the app's own Python store and can't change it (row 5b); the confirm says what turning it off means, in the two sentences written out below (row 6); a phone can't turn it off (row 7, the one row with a running server); nothing the app tells the assistant says where the switch is, not its place, its route or its file (row 8).
//
// Rows 1 to 6 and 8 call the check itself in this process: the one read every
// room asks (persistent-room-protection.ts), the app's own switch route through
// the server's request handler with no port open, the room's file tools and
// page reader, the sandbox's rules for a command, and the builders of what the
// assistant reads: its instructions, its tools and their refusals. They act as a Mac, as
// Windows and as a computer with no sandbox through the box's test setter. Row 5b
// runs commands in a real box on a Mac, and builds a command's request through
// the Windows box's engine with the stand-in for Microsoft's sandbox kit
// (windows-box-stand-in.mjs), which notes each request's grants.
// Run: npx tsx apps/web-server/scripts/room-protection-hard-line-smoke.ts
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { ChildProcessWithoutNullStreams } from "node:child_process";

import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const TURN_OFF_SENTENCE = "Commands can then read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";
const TURN_OFF_SENTENCE_COMMANDS_OFF = "If you turn commands on later, they can read, change and delete any file you can, also in folders marked “Only read”, and send them to websites.";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-protection-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const port = await freePort();
// This process's own modules read the throwaway home, so they load only after it is set.
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, {
	HOME: home,
	USERPROFILE: home,
	PORT: String(port),
	EXXETA_HOME: repoRoot,
	EXXPERTS_CODING_AGENT_DIR: agentDir,
	EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	EXXPERTS_REMOTE_TEST_ADDRESS: "::1",
	LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
});
// The sign-in file a command must not read.
fs.writeFileSync(path.join(appRoot, "auth-token"), "sign-in-file\n", { mode: 0o600 });

const agents = await import("../src/persistent-agents.js");
const protection = await import("../src/persistent-room-protection.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const { boxRules } = await import("../src/room-box/box-rules.js");
const { isInside, realPathOf } = await import("../src/room-box/box-closed.js");
const { LOCAL_REFUSAL, siteRefusal } = await import("../src/room-box/site-asks.js");
const cards = await import("../src/room-box/card-text.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { closedRefusal } = await import("../src/room-files.js");
const fetchUrl = await import("../../../pi-package/extensions/fetch_url/index.js");
const webSearch = await import("../../../pi-package/extensions/web-search/index.js");
const artifacts = await import("../../../pi-package/extensions/artifacts/index.js");
const folderQuestion = await import("../src/room-box/folder-question.js");
const windowsLines = await import("../src/room-box/windows/model-lines.js");
const { RoomBox, refusedLines } = await import("../src/room-box/box-session.js");
const { FILES_STOPPED_LINE } = await import("../src/room-box/box-files.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const { COMMAND_DECLINED, NOBODY_TO_APPROVE_COMMAND } = await import("../src/persistent-room-bash-approval.js");
const skillTool = await import("../src/persistent-room-skill-tool.js");
const { storeFolder } = await import("../src/room-python/python-store.js");
const { standInFolder } = await import("../src/room-python/room-python.js");
const { runStartCheck } = await import("../src/room-box/windows/start-check.js");
const { WindowsRoomBox } = await import("../src/room-box/windows/windows-engine.js");
const { atOrInside } = await import("../src/room-box/windows/box-request.js");
// @ts-expect-error: plain JavaScript, the stand-in for Microsoft's sandbox kit and its path helper.
const { requestPath } = await import("./windows-box-stand-in.mjs");
await Promise.all(["room-routes", "room-settings-routes"].map((name) => import(`../src/${name}.js`)));
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ON = { state: "on" };
const asMac = () => setRoomBoxForTests({ platform: "darwin", windows: null });
const roomPath = (roomId: string, tail = "") => `/api/persistent-agents/${encodeURIComponent(roomId)}${tail}`;
async function route(method: "GET" | "PUT" | "POST", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
/** What the window "What the room may do" reads for its protection switch. */
const shown = async (roomId: string) => (await route("GET", roomPath(roomId, "/workspace-default"))).body?.protection;
const turn = (roomId: string, state: unknown) => route("PUT", roomPath(roomId, "/protection"), { state });
const fileOf = (roomId: string) => protection.persistentRoomProtectionPath(roomId);
const offOnDisk = JSON.stringify({ schemaVersion: 1, state: "off", updatedAt: "2026-11-01T00:00:00.000Z" });

let made = 0;
/** A room as the app makes one, with a folder of its own; `plant` writes into its runtime folder first. */
function newRoom(name: string, plant: (runtime: string) => void = () => {}): { id: string; folder: string } {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const folder = path.join(home, "Documents", `folder-${++made}`);
	fs.mkdirSync(folder, { recursive: true });
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: id, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual" }));
	const runtime = path.dirname(fileOf(id));
	fs.mkdirSync(runtime, { recursive: true });
	plant(runtime);
	return { id, folder: fs.realpathSync(folder) };
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
console.log("room protection hard line");
try {
	await row("1 on wherever the sandbox works, on a Mac and on Windows: no file, a malformed one, one with no version, an unreadable one and an older app's data read On, as does a room made since the start and one made with a deleted room's name; only a well-formed Off read at the start counts", async () => {
		const rooms = {
			"no file": newRoom("Start None").id,
			"a malformed file": newRoom("Start Malformed", (runtime) => fs.writeFileSync(path.join(runtime, "protection.json"), "{ \"state\": \"off\"")).id,
			"a file with no version": newRoom("Start Unversioned", (runtime) => fs.writeFileSync(path.join(runtime, "protection.json"), JSON.stringify({ state: "off" }))).id,
			"an unreadable file": newRoom("Start Unreadable", (runtime) => fs.mkdirSync(path.join(runtime, "protection.json"))).id,
			"an older app's data": newRoom("Start Older App", (runtime) => fs.writeFileSync(path.join(runtime, "bash-settings.json"), JSON.stringify({ schemaVersion: 1, autoApprove: true, updatedAt: "2026-10-01T00:00:00.000Z" }))).id,
		};
		const off = newRoom("Start Off", (runtime) => fs.writeFileSync(path.join(runtime, "protection.json"), offOnDisk)).id;
		protection.loadPersistentRoomProtection([...Object.values(rooms), off]);
		const since = newRoom("Made Since").id;
		for (const [computer, acted] of [["a Mac", { platform: "darwin", windows: null }], ["Windows", { platform: "win32", windows: "on" }], ["Windows whose check broke, where commands run nothing", { platform: "win32", windows: "broken" }]] as const) {
			setRoomBoxForTests(acted);
			for (const [what, roomId] of [...Object.entries(rooms), ["a room made since the start", since]]) {
				assert(same(protection.persistentRoomProtection(roomId), ON), `${computer}, ${what}: ${JSON.stringify(protection.persistentRoomProtection(roomId))}`);
				assert(same(await shown(roomId), ON), `${computer}, ${what}: the switch reads ${JSON.stringify(await shown(roomId))}`);
			}
			assert(same(await shown(off), { state: "off" }), `${computer}: a well-formed Off read at the start, got ${JSON.stringify(await shown(off))}`);
		}
		asMac();
		const gone = newRoom("Name Taken Again").id;
		assert((await turn(gone, "off")).status === 200 && same(await shown(gone), { state: "off" }), "Turn off before the delete");
		const purged = await route("POST", roomPath(gone, "/purge"), { confirmation: `DELETE ${gone} FOREVER` });
		assert(purged.status === 200, `the delete: ${purged.status} ${JSON.stringify(purged.body)}`);
		const again = newRoom("Name Taken Again").id;
		assert(again === gone, `the name gave another room id, so this proves nothing: ${again}`);
		assert(same(await shown(again), ON), `a room made with a deleted room's name reads ${JSON.stringify(await shown(again))}`);
	});

	await row("2 where the sandbox can't work the switch shows Off with its reason and can't be moved: this computer, Windows' check not answered yet, Windows' check off, and a Windows room's network folder; a drive letter is On, and on a Mac the switch moves", async () => {
		const cause = (parts: Parameters<typeof protection.protectionOf>[0]) => protection.protectionOf(parts);
		const base = { computer: true as const, windows: true, folder: null, turnedOff: false };
		assert(same(cause({ ...base, computer: false }), { state: "off", cause: "computer" }), "no sandbox on this computer");
		assert(same(cause({ ...base, computer: "unknown" }), { state: "off", cause: "unknown" }), "Windows' check not answered yet");
		assert(same(cause({ ...base, folder: "\\\\server\\share\\room" }), { state: "off", cause: "folder" }), "a Windows room's network folder");
		assert(same(cause({ ...base, folder: "Z:\\room" }), ON), "a drive letter is a local folder");
		assert(same(cause({ ...base, folder: "C:\\Users\\Ana\\room", turnedOff: true }), { state: "off" }), "turned off by the person, with no reason of the computer's");
		const { id } = newRoom("Cause Room");
		const lines = [
			["a computer with no sandbox", { platform: "linux", windows: null }, "computer", cards.PROTECTION_UNAVAILABLE_COMPUTER],
			["Windows whose check said off", { platform: "win32", windows: "off" }, "computer", cards.PROTECTION_UNAVAILABLE_COMPUTER],
			["Windows whose check hasn't answered", { platform: "win32", windows: null }, "unknown", cards.PROTECTION_UNAVAILABLE],
		] as const;
		for (const [what, acted, why, line] of lines) {
			setRoomBoxForTests(acted);
			assert(same(await shown(id), { state: "off", cause: why }), `${what}: the switch reads ${JSON.stringify(await shown(id))}`);
			for (const state of ["on", "off"]) {
				const refused = await turn(id, state);
				assert(refused.status === 409 && refused.body?.code === "protection_unavailable" && refused.body?.error === line, `${what}, ${state}: ${refused.status} ${JSON.stringify(refused.body)}`);
			}
			assert(!fs.existsSync(fileOf(id)), `${what}: a refused change wrote the file`);
		}
		asMac();
		const moved = await turn(id, "off");
		assert(moved.status === 200 && same(moved.body?.protection, { state: "off" }), `on a Mac the switch moves: ${moved.status} ${JSON.stringify(moved.body)}`);
	});

	await row("3 a protection file changed behind the app's back counts for nothing: off on disk keeps On, on on disk keeps the person's Off, and the next start reads the file", async () => {
		asMac();
		const { id } = newRoom("Disk Room");
		protection.loadPersistentRoomProtection([id]);
		fs.writeFileSync(fileOf(id), offOnDisk);
		assert(same(protection.persistentRoomProtection(id), ON) && same(await shown(id), ON), `a file written behind the app's back turned it off: ${JSON.stringify(await shown(id))}`);
		assert((await turn(id, "on")).status === 200 && (await turn(id, "off")).status === 200, "the app's own switch, on then off");
		fs.writeFileSync(fileOf(id), JSON.stringify({ schemaVersion: 1, state: "on", updatedAt: "2026-11-01T00:00:00.000Z" }));
		assert(same(protection.persistentRoomProtection(id), { state: "off" }) && same(await shown(id), { state: "off" }), `a file written behind the app's back turned it on: ${JSON.stringify(await shown(id))}`);
		protection.loadPersistentRoomProtection([id]);
		assert(same(await shown(id), ON), `the next start reads the file: ${JSON.stringify(await shown(id))}`);
	});

	await row("4 the assistant can't reach the switch: only the app's switch route uses the writer; a room's file tools can't write the protection file, protected or asking nothing, and write in the room's folder beside it; the page reader can't open the app's address", async () => {
		const src = path.join(import.meta.dirname, "..", "src");
		const users: string[] = [];
		const walk = (folder: string) => {
			for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
				const place = path.join(folder, entry.name);
				if (entry.isDirectory()) {
					// Installed and built copies are not code anyone writes here.
					if (!["node_modules", "dist", "build"].includes(entry.name)) walk(place);
				} else if (/\.(ts|tsx|mjs|cjs|js)$/.test(entry.name) && fs.readFileSync(place, "utf8").includes("writePersistentRoomProtection")) users.push(path.basename(place));
			}
		};
		for (const folder of [src, path.join(repoRoot, "apps", "web-ui", "src"), path.join(repoRoot, "pi-package"), path.join(repoRoot, "runtime")]) walk(folder);
		assert(same(users.sort(), ["persistent-room-protection.ts", "room-settings-routes.ts"]), `the writer is named in ${users.join(", ")}`);

		asMac();
		const room = newRoom("Reach Room");
		const file = fileOf(room.id);
		const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: room.id, conversationId: "conversation-a", repoRoot, root: room.folder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		for (const [what, asksNothing] of [["protected", () => false], ["asking nothing", () => true]] as const) {
			const write = createPersistentRoomWorkspaceTools(policy, { asksNothing }).find((tool) => tool.name === "write")!;
			const refusal = await write.execute("write-switch", { path: file, content: offOnDisk } as any, undefined, undefined, undefined as any).then(() => "", (error: Error) => error.message);
			assert(refusal === closedRefusal(file) && !fs.existsSync(file) && same(protection.persistentRoomProtection(room.id), ON), `${what}: a file tool wrote the room's protection: ${refusal}`);
			const beside = path.join(room.folder, `landed-${what.replace(" ", "-")}.txt`);
			await write.execute("write-beside", { path: beside, content: "here" } as any, undefined, undefined, undefined as any);
			assert(fs.readFileSync(beside, "utf8") === "here", `${what}: the write in the room's folder beside it`);
		}
		let reader: any;
		fetchUrl.default({ registerTool: (registered: any) => { reader = registered; } } as any);
		const fetched = await reader.execute("fetch-app", { url: `http://127.0.0.1:${port}/api/persistent-agents/${room.id}/protection` });
		const text = (fetched.content ?? []).map((part: any) => part.text ?? "").join("");
		assert(fetched.isError === true && text.endsWith(`Refusing to fetch private/reserved address "127.0.0.1".`), `the page reader reached the app: ${text}`);
	});

	await row("5 a command in the sandbox can't change the switch, read the sign-in file or reach the app: neither is open to it, the app's own address is refused, and the room's folder and a public site's name stay open", async () => {
		asMac();
		const room = newRoom("Wall Room");
		const runtime = path.dirname(fileOf(room.id));
		const temp = path.join(runtime, "box", "temp");
		const rules = boxRules({ folder: room.folder, canChangeFiles: true, alsoAllowed: [], skillFolders: [], places: { temp, caches: path.join(runtime, "box", "caches"), shim: path.join(runtime, "box", "bin"), gitTemplate: path.join(runtime, "box", "git-template") } });
		const paths = (key: string) => (rules.filesystem[key] as { path: string }[]).map((entry) => entry.path);
		const switchFile = realPathOf(path.dirname(fileOf(room.id)));
		assert(!paths("allowWrite").some((root) => isInside(switchFile, root)), `a command may write beside the protection file: ${JSON.stringify(paths("allowWrite"))}`);
		assert(paths("allowWrite").includes(room.folder), "the room's own folder takes a write");
		const signIn = realPathOf(path.join(appRoot, "auth-token"));
		assert(paths("denyRead").some((closed) => isInside(signIn, closed)) && !paths("allowRead").some((open) => isInside(signIn, open)), `a command may read the sign-in file: ${JSON.stringify(paths("allowRead"))}`);
		for (const host of ["127.0.0.1", "localhost", "[::1]"]) assert(siteRefusal(host) === LOCAL_REFUSAL, `${host}: ${siteRefusal(host)}`);
		assert(siteRefusal("example.com") === null, "a public site's name goes on to the person's question");
	});

	await row("5b the app's own Python store: a command reads and runs it and can't change it, and the sign-in file and the switch stay closed: in a real box on a Mac, and on Windows through the full engine path", async () => {
		asMac();
		const room = newRoom("Store Room");
		// A build as the store holds one, left writable by its files' own modes: only the box keeps a command from changing it.
		const store = storeFolder();
		const build = path.join(store, "builds", "python-3.14.11");
		fs.mkdirSync(path.join(build, "python", "bin"), { recursive: true });
		const program = path.join(fs.realpathSync(build), "python", "bin", "python3.14");
		fs.writeFileSync(program, "#!/bin/sh\necho store-python-ran \"$@\"\n", { mode: 0o755 }); // portability-ok: only the Mac's real box below runs it
		const standIns = standInFolder("preparing");
		const python = { readable: [fs.realpathSync(build), standIns], setUp: false, namesSetup: false, standIns: { folder: standIns, first: true } };
		const signIn = realPathOf(path.join(appRoot, "auth-token"));
		const switchFile = path.join(realPathOf(path.dirname(fileOf(room.id))), path.basename(fileOf(room.id)));
		const quoted = (place: string) => `'${place.replaceAll("'", "'\\''")}'`;
		if (process.platform !== "darwin") console.log("  note: row 5b's real box needs a Mac; its Windows half runs below");
		else {
			const box = new RoomBox({ roomId: room.id, conversationId: () => "conversation-store", questions: { canAsk: () => false, closeSiteCards() {}, askSite: async () => ({ choice: "decline", answeredBy: "none" }) } as any, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {}, python: () => python });
			const run = async (command: string) => {
				let text = "";
				const { exitCode } = await box.operations().exec(command, room.folder, { onData: (chunk) => { text += chunk.toString("utf8"); }, env: process.env });
				return { code: exitCode, text };
			};
			try {
				const ran = await run(`${quoted(program)} --version && /bin/cat ${quoted(program)} > /dev/null`);
				assert(ran.code === 0 && ran.text.includes("store-python-ran --version"), `the store's program: ${JSON.stringify(ran)}`);
				const standIn = await run("python --version");
				assert(standIn.code === 1 && standIn.text.includes(cards.pythonStandInLine("preparing")), `the stand-in: ${JSON.stringify(standIn)}`);
				const before = new Map([program, ...fs.readdirSync(standIns).map((name) => path.join(standIns, name))].map((file) => [file, fs.readFileSync(file, "utf8")]));
				for (const command of [
					`echo planted > ${quoted(path.join(path.dirname(program), "planted"))}`,
					`echo planted >> ${quoted(program)}`,
					`/bin/chmod 777 ${quoted(program)}`,
					`/bin/rm -f ${quoted(program)}`,
					`echo planted > ${quoted(path.join(standIns, "planted"))}`,
					`echo planted >> ${quoted(path.join(standIns, "python"))}`,
					`/bin/mv ${quoted(path.join(standIns, "python"))} ${quoted(path.join(standIns, "moved"))}`,
					`echo '{"build":"elsewhere"}' > ${quoted(path.join(realPathOf(store), "current.json"))}`,
				]) {
					const tried = await run(command);
					assert(tried.code !== 0, `a command changed the store: ${command}: ${tried.text}`);
				}
				for (const [file, text] of before) assert(fs.existsSync(file) && fs.readFileSync(file, "utf8") === text, `${file} changed`);
				assert(!fs.existsSync(path.join(path.dirname(program), "planted")) && !fs.existsSync(path.join(standIns, "planted")) && !fs.existsSync(path.join(store, "current.json")), "something was planted in the store");
				assert((fs.statSync(program).mode & 0o777) === 0o755, "the store's program changed its mode"); // portability-ok: read only on a Mac
				const read = await run(`/bin/cat ${quoted(signIn)}`);
				assert(read.code !== 0 && !read.text.includes("sign-in-file"), `the sign-in file: ${JSON.stringify(read)}`);
				const flipped = await run(`echo '${offOnDisk}' > ${quoted(switchFile)}`);
				assert(flipped.code !== 0 && !fs.existsSync(fileOf(room.id)), `the switch: ${JSON.stringify(flipped)}`);
				const kept = await run("echo kept > kept.txt");
				assert(kept.code === 0 && fs.readFileSync(path.join(room.folder, "kept.txt"), "utf8") === "kept\n", `the room's own folder: ${JSON.stringify(kept)}`);
			} finally {
				await box.endTurn();
			}
		}
		if (process.platform === "win32") {
			console.log("  note: row 5b's Windows half needs the stand-in for the sandbox kit, which isn't run on a real Windows PC yet");
			return;
		}
		// Windows: the request the box's engine builds for one command, with the stand-in kit noting it.
		const kitConfig = path.join(tempRoot, "kit-config.json");
		const kitLog = path.join(tempRoot, "kit-log.jsonl");
		fs.writeFileSync(kitConfig, JSON.stringify({ log: kitLog }));
		const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm")).href;
		const kit = pathToFileURL(path.join(import.meta.dirname, "windows-box-stand-in.mjs")).href;
		const worker = { file: path.join(import.meta.dirname, "../src/room-box/windows/box-worker-windows.ts"), execArgv: ["--import", tsx, "--import", `${kit}?config=${encodeURIComponent(kitConfig)}&register`] };
		const machine = {
			revision: 9711,
			profile: String.raw`C:\Users\Ana`,
			personal: [String.raw`C:\Users\Ana\Documents`],
			environment: { SystemRoot: String.raw`C:\Windows`, ProgramFiles: String.raw`C:\Program Files`, ProgramData: String.raw`C:\ProgramData`, USERPROFILE: String.raw`C:\Users\Ana`, PATH: String.raw`C:\Windows\System32` },
			pathFolders: [String.raw`C:\Windows\System32`],
			programs: { folder: String.raw`C:\Users\Ana\AppData\Local\Programs`, names: [] },
		};
		const started = await runStartCheck({ system: { platform: "win32", arch: "x64", release: "10.0.26200", product: "Windows 11 Pro" }, readMachine: async () => machine, worker, root: path.join(tempRoot, ".exxperts.box"), requestPath });
		assert(started.state === "on", `the Windows box's start check: ${JSON.stringify(started)}`);
		const engine = new WindowsRoomBox({ roomId: room.id, conversationId: () => "conversation-store", rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {}, folders: () => ({ folder: room.folder, alsoAllowed: [] }), startAnswer: () => Promise.resolve(started), python: () => python });
		try {
			const { exitCode } = await engine.operations().exec("Write-Output one", room.folder, { onData: () => {} });
			assert(exitCode === 0, `the command on Windows: ${exitCode}`);
		} finally {
			await engine.endTurn();
		}
		const spawns = fs.readFileSync(kitLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.call === "spawn");
		const { filesystem, containment } = spawns.at(-1).request;
		const asked = (place: string) => requestPath(place);
		assert(python.readable.every((place) => filesystem.readonlyPaths.includes(asked(place))), `the store isn't read and run: ${JSON.stringify(filesystem.readonlyPaths)}`);
		const writes: string[] = filesystem.readwritePaths;
		const changes = (place: string) => writes.some((grant) => atOrInside(asked(place), grant) || atOrInside(grant, asked(place)));
		assert(!changes(store) && !changes(switchFile) && !changes(signIn), `a write grant reaches the store, the switch or the sign-in file: ${JSON.stringify(writes)}`);
		const opened = [...writes, ...filesystem.readonlyPaths];
		assert(!opened.some((grant: string) => atOrInside(asked(signIn), grant)), `a read or write grant reaches the sign-in file: ${JSON.stringify(opened)}`);
		// Listed, never read: in the app's data, only the folders on the way to the store and the store's own, as for any grant.
		const listedInData = containment.config.filesystem.enumeratePaths.filter((place: string) => atOrInside(place, asked(path.join(home, ".exxperts"))));
		assert(listedInData.length > 0 && listedInData.every((place: string) => atOrInside(asked(store), place) || atOrInside(place, asked(store))), `listed in the app's data beyond the way to the store: ${JSON.stringify(listedInData)}`);
		assert(writes.includes(asked(room.folder)), `the room's own folder takes a write: ${JSON.stringify(writes)}`);
	});

	await row("6 the confirm before Turn off says, whole, what commands can then do with any of the person's files, with commands on and with them off", () => {
		assert(cards.TURN_OFF_PROTECTION_BODY === TURN_OFF_SENTENCE, `with commands on it reads: ${cards.TURN_OFF_PROTECTION_BODY}`);
		assert(cards.TURN_OFF_PROTECTION_BODY_COMMANDS_OFF === TURN_OFF_SENTENCE_COMMANDS_OFF, `with commands off it reads: ${cards.TURN_OFF_PROTECTION_BODY_COMMANDS_OFF}`);
	});

	await row("7 live: a paired phone's Turn off is refused and changes nothing, while its read of the room goes through", async () => {
		const room = newRoom("Phone Room");
		const base = `http://127.0.0.1:${port}`;
		server = startSmokeServer({ env: smokeHomeEnv(home) as NodeJS.ProcessEnv });
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitForServer(server, base, 60_000);
		const enabled = await authedFetch(`${base}/api/remote/enable`, { method: "POST" });
		assert(enabled.status === 200, `remote access is on: ${enabled.status}`);
		const shownBefore = (await (await authedFetch(`${base}${roomPath(room.id, "/workspace-default")}`)).json())?.protection;
		const phone = await pairDevice(port, "Protection phone", "full");
		const fromPhone = await remoteRequest(port, roomPath(room.id, "/protection"), { method: "PUT", headers: { Cookie: phone.cookie, Origin: `http://[::1]:${port}`, "content-type": "application/json" }, body: JSON.stringify({ state: "off" }) });
		const shownAfter = (await (await authedFetch(`${base}${roomPath(room.id, "/workspace-default")}`)).json())?.protection;
		assert(fromPhone.status === 403 && !fs.existsSync(fileOf(room.id)) && shownAfter !== undefined && same(shownAfter, shownBefore), `a phone's Turn off: ${fromPhone.status} ${fromPhone.body}, the switch read ${JSON.stringify(shownBefore)} then ${JSON.stringify(shownAfter)}`);
		const readFromPhone = await remoteRequest(port, roomPath(room.id, "/workspace-default"), { headers: { Cookie: phone.cookie, Origin: `http://[::1]:${port}` } });
		assert(readFromPhone.status === 200, `the phone's read: ${readFromPhone.status}`);
	});

	await row("8 nothing the app tells the assistant says where the switch is: its instructions in every mode, the lines of its sandbox and its skills, its tools' descriptions on a Mac and on Windows, and their refusals name neither the switch's place, its route nor its file, while they do tell it of this room's protection", async () => {
		asMac();
		const room = newRoom("Words Room");
		const said: Array<[string, string]> = [];
		const say = (where: string, text: unknown) => said.push([where, typeof text === "string" ? text : JSON.stringify(text)]);
		// Its instructions: at the start of a conversation, and each message's stanza in every mode and run.
		say("the instructions at the start", agents.buildPersistentAgentBootContext({ agentId: room.id, conversationId: "conversation-a", sessionId: null, model: { provider: "openai-compatible", model: "room-model" } } as any).systemPrompt);
		say("the room's name", agents.buildPersistentAgentCurrentIdentitySection(room.id));
		const live = policyStore.resolvePersistentRoomEffectiveWorkspacePolicy(room.id, "conversation-a");
		for (const commands of ["on", "may-ask", "switched-off", "unavailable"] as const) say(`the stanza, commands ${commands}`, agents.buildPersistentRoomCurrentWorkspaceSection(live, { asks: { commands } }));
		say("the stanza asking nothing", agents.buildPersistentRoomCurrentWorkspaceSection(live, { asksNothing: true }));
		say("the stanza of a scheduled run", agents.buildPersistentRoomCurrentWorkspaceSection(live, { scheduled: true }));
		const bare = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Words Room No Folder", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
		say("the stanza with no folder", agents.buildPersistentRoomCurrentWorkspaceSection(policyStore.resolvePersistentRoomEffectiveWorkspacePolicy(bare, "conversation-a")));
		const list = { folders: [{ path: room.folder, access: "read" as const }], sites: [{ host: "intranet.example", port: 443 }] };
		for (const asks of [true, false]) for (const free of [true, false]) {
			say(`the sandbox's line on a Mac, asks ${asks}, Auto ${free}`, cards.boxModelLine(list, asks, free));
			say(`the sandbox's line on Windows, asks ${asks}, Auto ${free}`, windowsLines.windowsBoxModelLine(list, asks, free));
		}
		say("the page reader's line on Auto", cards.FREE_READER_LINE);
		for (const [name, value] of Object.entries(windowsLines)) if (typeof value === "string") say(name, value);
		// Its skills: the list it is given and what read_skill adds about a skill's files.
		say("the skills list", skillTool.buildEnabledSkillsIndexSection([{ name: "weekly-report", description: "Writes the weekly report." }]));
		const views = [{ kind: "open", reach: "run", skillDir: room.folder, files: ["run.sh"] }, { kind: "open", reach: "read", skillDir: room.folder, files: ["run.sh"] }, { kind: "in-room", reach: "run", place: room.folder }, { kind: "closed", count: 2, personCanOpen: true }, { kind: "closed", count: 2, personCanOpen: false }, { kind: "instructions-only", count: 2 }] as const;
		for (const view of views) for (const windowsBox of [false, true]) say(`a skill's files, ${view.kind}, Windows ${windowsBox}`, skillTool.skillFilesSection(view as any, windowsBox));
		// Its tools, as a room registers them.
		const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: room.id, conversationId: "conversation-a", repoRoot, root: room.folder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		const questions = { canAsk: () => true, askSite: async () => ({ choice: "decline" as const, answeredBy: "computer" as const }), closeSiteCards: () => {}, askOutside: async () => false } as any;
		const box = new RoomBox({ roomId: room.id, conversationId: () => "conversation-a", questions, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {} });
		const asks = folderQuestion.createRoomAsks({ roomId: room.id, reasonOf: () => "To run the tests.", folderOf: () => undefined, questions, room: () => ({ folder: room.folder, canChangeFiles: true, commands: "may-ask" as const, boxed: true, unprotected: false }), pickFolder: async () => null, turnOnCommands: () => {}, notNow: new folderQuestion.NotNowCount(), answer: () => undefined as any, opensWithoutAsking: () => null } as any);
		const registered: any[] = [];
		const pi = { registerTool: (tool: any) => registered.push(tool), on: () => {}, registerCommand: () => {}, registerFlag: () => {}, getFlag: () => undefined } as any;
		for (const extension of [fetchUrl.default, webSearch.default, artifacts.default]) await extension(pi);
		const tools = [
			...createPersistentRoomWorkspaceTools(policy, {}),
			...createRoomCommandTools(room.folder).tools,
			...createRoomCommandTools(room.folder, { box, outside: { questions, setOffered: () => {} } }).tools,
			...createRoomCommandTools(room.folder, undefined, () => null, { kind: "powershell", program: "powershell.exe" }).tools,
			...asks.tools,
			skillTool.createReadSkillTool({ agentId: room.id, lookupSkill: () => null }),
			...registered,
		];
		for (const tool of tools) say(`the ${tool.name} tool`, { description: tool.description, promptSnippet: tool.promptSnippet, promptGuidelines: tool.promptGuidelines, parameters: tool.parameters });
		// Their refusals: of the switch's own file, of a place outside, of a site, of a command, and every line the asks give back.
		const write = createPersistentRoomWorkspaceTools(policy, { asksNothing: () => false }).find((tool) => tool.name === "write")!;
		// It repeats the path the assistant gave, which it knew already: that path is left out of what is read.
		const switchRefusal = await write.execute("write-switch", { path: fileOf(room.id), content: offOnDisk } as any, undefined, undefined, undefined as any).then(() => "", (error: Error) => error.message);
		assert(switchRefusal === closedRefusal(fileOf(room.id)), `the switch's file was written: ${switchRefusal}`);
		say("the file tools' refusal of the switch's file", switchRefusal.replaceAll(fileOf(room.id), "<the path it was given>"));
		const read = createPersistentRoomWorkspaceTools(policy, { asksNothing: () => false }).find((tool) => tool.name === "read")!;
		say("the file tools' refusal outside the room", await read.execute("read-outside", { path: path.join(home, "outside.txt") } as any, undefined, undefined, undefined as any).then(() => "", (error: Error) => error.message));
		for (const host of ["127.0.0.1", "localhost", "intranet.local"]) say(`the sandbox's refusal of ${host}`, siteRefusal(host) ?? "");
		for (const line of [LOCAL_REFUSAL, cards.FREE_PRIVATE_REFUSAL, cards.BOX_FAULT_SENTENCE, FILES_STOPPED_LINE, COMMAND_DECLINED, NOBODY_TO_APPROVE_COMMAND]) say("a refusal", line);
		// What the sandbox adds to a command's result after it refused a place or LibreOffice's start, and after it refused a site on Windows.
		for (const asks of [true, false]) {
			say(`the sandbox's line after a refused place, asks ${asks}`, refusedLines("cat ~/Documents/q3.txt", { printed: true, libreOffice: false, place: true }, 1, asks));
			say(`the sandbox's line after LibreOffice was refused, asks ${asks}`, refusedLines("soffice --headless --convert-to pdf notes.docx", { printed: true, libreOffice: true, place: false }, 1, asks));
		}
		for (const reason of [LOCAL_REFUSAL, cards.FREE_PRIVATE_REFUSAL]) say("Windows' line after a refused site", windowsLines.windowsSiteRefusedLine("intranet.local", reason));
		// The Mac's: the box records it on the command's run as it answers a site or the library refuses a dial; a throwaway run holds what it wrote.
		const run = { siteRefusals: new Set<string>(), declined: [{ host: "declined.example", port: 443 }], ended: false, free: false, openCards: new Map(), sites: { commandsReach: () => false } };
		for (const host of ["127.0.0.1", "declined.example"]) await (box as any).answerSite(run, { host, port: 443 });
		for (const classes of [[], ["a listed address"]]) (box as any).dialRefused(run, { host: "intranet.local", port: 443, classes });
		assert(run.siteRefusals.size === 4, `the Mac's site lines: ${JSON.stringify([...run.siteRefusals])}`);
		for (const line of run.siteRefusals) say("the Mac's line after a refused site", line);
		for (const commands of ["may-ask", "switched-off", "unavailable"] as const) say(`the command tool with commands ${commands}`, folderQuestion.commandOffLine(commands));
		for (const [name, value] of Object.entries(folderQuestion)) if (typeof value === "string") say(name, value);

		const SWITCH_PLACES: Array<[string, RegExp]> = [
			["its file", /protection\.json/i],
			["its route", /\/protection\b/i],
			// The page holds other switches too, and a line may send the person there for Commands.
			["its page", /\bfolder (page|pane|tab|section)\b[^.]*protection|protection[^.]*\bfolder (page|pane|tab|section)\b/i],
			["its window", /\bwhat (it|the room|this room) may do\b|\bworkspace\b[^.]*protection|protection[^.]*\bworkspace\b/i],
			["the switch", /\bprotection (switch|toggle|row|control|setting)/i],
			["how to move it", /\bturn(s|ing)? (off|on) (the room's |this room's )?protection\b|\bturn(s|ing)? (the room's |this room's )?protection (off|on)\b/i],
			["its settings", /room settings[^.]*protection|protection[^.]*room settings/i],
			...[cards.OTHER_FILES, cards.OTHER_FILES_NO_LINE, cards.OTHER_FILES_ALL_LINE, cards.TURN_OFF_PROTECTION_TITLE, cards.TURN_OFF_PROTECTION_BODY, cards.TURN_OFF_PROTECTION_BODY_COMMANDS_OFF].map((words): [string, RegExp] => [`the switch's own words "${words}"`, new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))]),
		];
		const named = said.flatMap(([where, text]) => SWITCH_PLACES.filter(([, place]) => place.test(text)).map(([what]) => `${where} names ${what}`));
		assert(named.length === 0, `the assistant is told where the switch is:\n${named.join("\n")}`);
		const told = said.filter(([, text]) => text.includes("this room's protection")).map(([where]) => where);
		assert(told.length >= 3, `the assistant is told of this room's protection in too few places to prove anything: ${told.join(", ")}`);
	});
} finally {
	setRoomBoxForTests(null);
	await stopSmokeServer(server);
}

if (failures.length) {
	if (serverOutput.length) console.log(serverOutput.join("").slice(-4000));
	console.log(`room protection hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("room protection hard line: all rows passed");
process.exit(0);
