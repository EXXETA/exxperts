// A room with files in a very deep folder. Windows starts no program in a folder whose path has 258 letters or more, and
// Node then throws at the program's pipes, uncaught: such a file once ended the server each time its room was opened.
//
// F1  a folder of 370 letters is listed as any other, read by its path where Windows is asked, and its file opens
// F2  read that way, a folder swapped for a link right after the check shows nothing of what the link leads to
// F3  a room whose own folder is that deep: its file tools and search work; a command works, or on Windows says why not
// F4  where Windows would refuse a start, none is tried, and nobody is asked about it before
//
// Offline, no browser. Run: npm run smokes -- deep-folder
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync.native(os.homedir());
if (path.dirname(home) !== fs.realpathSync.native(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`deep folder smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- deep-folder`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { listRoomFolderLevel, pauseAfterCheckForTests, readRoomFolderFile } = await import("../src/room-folder-files.js");
const { createRoomCommandTools, plainShell } = await import("../src/room-command-tool.js");
const { folderTooDeep, programStartsIn } = await import("../src/long-folders.js");
// Red until the last line, and only once all is loaded: the handler would take a failed import for something it only has to note.
process.exitCode = 1;
const uncaught: unknown[] = [];
process.on("uncaughtException", (error) => uncaught.push(error));
const ok = (what: string) => console.log(`  ok   ${what}`);
const windows = process.platform === "win32";

let rooms = 0;
function room(root: string) {
	const agentId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: `Archive ${++rooms}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root, workspaceAccessMode: "localFiles", displayLabel: "Archive", source: "manual" }));
	return policyStore.readPersistentRoomDefaultCapabilityPolicy(agentId)!;
}
/** A folder below `top` whose whole path has this many letters. */
function deep(top: string, letters: number): string {
	let folder = top;
	while (folder.length < letters) folder = path.join(folder, "Minutes-of-the-meetings".slice(0, Math.max(1, letters - folder.length - 1)));
	fs.mkdirSync(folder, { recursive: true });
	return folder;
}

try {
	const top = path.join(home, "Archive");
	fs.mkdirSync(top);
	const policy = room(top);
	for (const letters of [256, 257, 258, 259, 262, 300, 370]) {
		const folder = deep(top, letters);
		fs.writeFileSync(path.join(folder, "second.txt"), "kept\n");
		for (const system of [process.platform, "win32"] as const) {
			const { entries } = await listRoomFolderLevel(policy, folder, system);
			const found = entries.find(({ name }) => name === "second.txt");
			assert.deepEqual([found?.kind, found?.bytes, found?.path], ["file", 5, path.join(folder, "second.txt")], `${letters} letters, as on ${system}`);
		}
		assert.equal((await readRoomFolderFile(policy, path.join(folder, "second.txt"))).bytes.toString(), "kept\n");
	}
	ok("F1 a file in a very deep folder is found and opens");

	const swapped = deep(top, 370), elsewhere = path.join(home, "Private");
	fs.mkdirSync(elsewhere);
	fs.writeFileSync(path.join(elsewhere, "secret.txt"), "secret\n");
	pauseAfterCheckForTests(async (real) => {
		fs.renameSync(real, `${real} aside`);
		fs.symlinkSync(elsewhere, real, "junction"); // Windows lets anybody make one of these.
	});
	await assert.rejects(listRoomFolderLevel(policy, swapped, "win32"), { code: "link_refused" });
	pauseAfterCheckForTests(null);
	ok("F2 a deep folder swapped for a link shows nothing");

	const own = deep(path.join(home, "Own"), 370), inside = room(own);
	const tools = createPersistentRoomWorkspaceTools(inside);
	const use = async (name: string, input: Record<string, unknown>) => (await tools.find((tool) => tool.name === name)!.execute(`use-${name}`, input as never, undefined, undefined, undefined as never)).content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	await use("write", { path: "notes.txt", content: "Dentist at nine\n" });
	assert.match(await use("read", { path: "notes.txt" }), /Dentist at nine/);
	assert.match(await use("grep", { pattern: "Dentist" }), /notes\.txt/);
	const command = createRoomCommandTools(own, undefined, () => null, plainShell()).tools[0]!.execute("run", { command: "echo works" } as never, undefined, undefined, undefined as never);
	if (windows) await assert.rejects(command, /No command was run: the path of this room's folder has 370 letters/);
	else assert.match(JSON.stringify((await command).content), /works/);
	ok("F3 a room in a very deep folder works, and says so where commands can't");

	assert.deepEqual([257, 258].map((letters) => programStartsIn("x".repeat(letters), "win32")), [true, false]);
	assert.deepEqual([folderTooDeep("x".repeat(400), "darwin"), folderTooDeep("x".repeat(257), "win32")], [null, null]);
	assert.match(folderTooDeep("x".repeat(258), "win32")!, /has 258 letters/);
	// Nobody is asked about a command that can't start: the guard is asked as on Windows, in a folder that is too deep and in one that isn't.
	const { createPersistentRoomBashApprovalGuard } = await import("../src/persistent-room-bash-approval.js");
	const guard = createPersistentRoomBashApprovalGuard({ isAutoApproved: () => false }), asked: (string | null)[] = [], system = Object.getOwnPropertyDescriptor(process, "platform")!;
	const askRun = async ({ folder }: { folder: string | null }) => { asked.push(folder); return true; };
	Object.defineProperty(process, "platform", { ...system, value: "win32" });
	const [refused, allowed] = [await guard.beforeBashCall("echo hi", { hasUI: true, cwd: "x".repeat(258), ui: { askRun, watcher: () => "desktop" } as never }), await guard.beforeBashCall("echo hi", { hasUI: true, cwd: "x".repeat(257), ui: { askRun, watcher: () => "desktop" } as never })];
	Object.defineProperty(process, "platform", system);
	assert.deepEqual([refused.allow, /has 258 letters/.test(JSON.stringify(refused)), allowed.allow, asked], [false, true, true, ["x".repeat(257)]]);
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(uncaught, [], "nothing that would end the server");
	ok("F4 no start is tried where Windows refuses it");
	console.log("deep folder smoke: ok");
	process.exit(0);
} catch (error) {
	console.error(error);
	process.exit(1);
}
