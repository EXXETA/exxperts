// What a room deleted stays to be brought back also when something fails right then.
//
// S1  the list of what is kept can't be read while a command deletes, moves and writes over: all of it is there once it can
// S2  meanwhile undo and Put back say so and change nothing
// S3  a damaged list: what was deleted is still listed and comes back, and Delete for good frees the disk at once
// S4  exxperts is killed while a command runs: what it had taken away by then is among the deleted files
// S5  the same with hundreds of files: one folder, not hundreds of rows; and nothing is left behind of what was held
// S6  a disk that isn't there now has lost nothing
// S7  exxperts is killed while a command writes over small files in their place: how they were is among the deleted files, what only moved isn't
//
// It deletes files in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FilesChanged, FileStep, FilesUndone } from "../src/room-folder-shapes.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`deleted survives smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-deleted-survives`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
const { createRoomCommandTools, plainShell } = await import("../src/room-command-tool.js");
const toolOf = (folder: string, roomId: string) => createRoomCommandTools(folder, undefined, () => null, plainShell(), () => {}, undefined, () => [], { roomId }).tools[0]!;

// The run that is killed: this file once more, with the command as its only work.
if (process.env.SMOKE_CUT_OFF) {
	const { folder, roomId, command } = JSON.parse(process.env.SMOKE_CUT_OFF) as { folder: string; roomId: string; command: string };
	await toolOf(folder, roomId).execute("cut", { command } as never, undefined, undefined, undefined as never);
	process.exit(0);
}

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { persistentAgentRootPath } = await import("../src/persistent-room-workspace-policy.js");
await import("../src/room-files-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
const ok = (what: string) => console.log(`  ok   ${what}`);

let rooms = 0, folder = "", roomId = "", data = "";
const at = (name: string) => path.join(folder, ...name.split("/"));
function room(): void {
	folder = path.join(home, `Survey ${++rooms}`);
	fs.mkdirSync(folder);
	roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: `Survey ${rooms}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Survey", selectedVia: "user" } as never));
	data = path.join(persistentAgentRootPath(roomId), "runtime", "file-versions");
}
const put = (name: string, content: string | Buffer) => {
	fs.mkdirSync(path.dirname(at(name)), { recursive: true });
	fs.writeFileSync(at(name), content);
	fs.utimesSync(at(name), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
};
const films = crypto.randomBytes(12_000_000);
const plant = () => { put("notes.txt", "one\ntwo\n"); put("film.mov", films); put("Old/letter.txt", "Dear all\n"); put("plan.txt", "stays\n"); };
const standing = () => Object.fromEntries(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map((each) => [path.relative(folder, path.join(each.parentPath, each.name)).split(path.sep).join("/"), crypto.createHash("sha1").update(fs.readFileSync(path.join(each.parentPath, each.name))).digest("hex")]).sort(([a], [b]) => a!.localeCompare(b!)));
async function run(command: string): Promise<FileStep> {
	const result = await toolOf(folder, roomId).execute(`run-${Math.random()}`, { command } as never, undefined, undefined, undefined as never);
	return (result.details as { fileStep: FileStep }).fileStep;
}
async function send(method: "GET" | "POST", route: string, sent: Record<string, unknown> = {}) {
	const query = method === "GET" ? `?${new URLSearchParams(sent as Record<string, string>)}` : "";
	const got = await app.inject({ method, url: `/api/persistent-agents/${roomId}/folder/${route}${query}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" }, ...(method === "POST" ? { payload: sent } : {}) });
	return { status: got.statusCode, body: got.json() as any };
}
const deleted = async (): Promise<{ token: string; name: string; files?: number }[]> => (await send("GET", "deleted")).body.files;
const names = async () => (await deleted()).map(({ name }) => name).sort();
const index = () => path.join(data, "index.json");
const placed = () => fs.readdirSync(path.join(data, "deleted"));

/** Runs the command in a process of its own and kills it once `done`. */
async function cutOff(command: string, done: () => boolean): Promise<void> {
	const child = spawn(process.execPath, [...process.execArgv, import.meta.filename], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, SMOKE_CUT_OFF: JSON.stringify({ folder, roomId, command }) } });
	const ended = new Promise((resolve) => child.once("exit", resolve));
	const until = Date.now() + 40_000;
	while (!done()) {
		assert.ok(Date.now() < until && child.exitCode === null, "the command got as far as it should");
		await new Promise((next) => setTimeout(next, 25));
	}
	child.kill("SIGKILL");
	await ended;
}

try {
	room();
	plant();
	await run("echo more >> plan.txt");
	const was = standing();
	fs.renameSync(index(), `${index()}.away`);
	// A folder in its place can't be read as a file, whoever runs this.
	fs.mkdirSync(index());
	const step = await run("rm film.mov Old/letter.txt && mv plan.txt later.txt && echo new > notes.txt");
	const after = standing();
	assert.notEqual((await send("GET", "changes", { steps: step.id })).status, 200, "the list of changes doesn't say that all is lost");
	const refused = await send("POST", "changes", { steps: [step.id], to: "before" });
	assert.notEqual(refused.status, 200);
	assert.match(refused.body.error, /^[A-Z].*\.$/);
	console.log(`       it says: ${refused.body.error}`);
	assert.deepEqual(standing(), after, "and nothing was changed");
	ok("S2 while the list can't be read, undo says so and changes nothing");
	fs.rmdirSync(index());
	fs.renameSync(`${index()}.away`, index());
	assert.deepEqual(await names(), ["film.mov", "letter.txt"]);
	const seen = (await send("GET", "changes", { steps: step.id })).body as FilesChanged;
	assert.deepEqual(seen.files.filter(({ lost }) => lost), []);
	assert.deepEqual(((await send("POST", "changes", { steps: [step.id], to: "before" })).body as FilesUndone).left, []);
	assert.deepEqual(standing(), was);
	ok("S1 what a command took away meanwhile is there once it can be read");

	await run("rm film.mov notes.txt Old/letter.txt");
	fs.writeFileSync(index(), fs.readFileSync(index(), "utf8").slice(0, 200));
	assert.deepEqual(await names(), ["film.mov", "letter.txt", "notes.txt"]);
	const film = (await deleted()).find(({ name }) => name === "film.mov")!, letter = (await deleted()).find(({ name }) => name === "letter.txt")!;
	assert.equal((await send("POST", "deleted", { token: letter.token, action: "put back" })).status, 200);
	assert.equal(fs.readFileSync(at("Old/letter.txt"), "utf8"), "Dear all\n");
	assert.equal((await send("POST", "deleted", { token: film.token, action: "remove" })).status, 200);
	assert.deepEqual([placed().includes(film.token), await names()], [false, ["notes.txt"]]);
	assert.equal(fs.readdirSync(data).filter((name) => name.startsWith("index.damaged-")).length, 1);
	ok("S3 a damaged list costs no deleted file, and Delete for good means now");

	if (process.platform !== "win32") {
		room();
		plant();
		fs.mkdirSync(at(".private"));
		put(".private/inner.txt", "hidden\n");
		await cutOff("mv plan.txt moved.txt && rm -r Old film.mov .private && echo new > other && mv other notes.txt && exec sleep 3", () => fs.existsSync(at("notes.txt")) && fs.readFileSync(at("notes.txt"), "utf8") === "new\n");
		assert.deepEqual(await names(), [".private", "film.mov", "letter.txt", "notes.txt"]);
		assert.deepEqual(fs.readdirSync(path.join(data, "held")), [], "nothing is left of what was held");
		for (const { token } of await deleted()) assert.equal((await send("POST", "deleted", { token, action: "put back" })).status, 200);
		assert.ok(fs.readFileSync(at("film.mov")).equals(films));
		assert.deepEqual([fs.readFileSync(at("Old/letter.txt"), "utf8"), fs.readFileSync(at(".private/inner.txt"), "utf8"), fs.readFileSync(at("notes (2).txt"), "utf8"), fs.readFileSync(at("moved.txt"), "utf8")], ["Dear all\n", "hidden\n", "one\ntwo\n", "stays\n"]);
		ok("S4 what a command took away before exxperts was killed comes back");

		for (let n = 0; n < 500; n++) put(`Photos/${n % 5}/IMG_${n}.jpg`, `picture ${n}`);
		const all = standing();
		await cutOff("rm -r Photos && exec sleep 3", () => !fs.existsSync(at("Photos")));
		await run("echo next > next.txt");
		const rows = await deleted();
		assert.deepEqual(rows.map(({ files }) => files), [500]);
		assert.equal((await send("POST", "deleted", { token: rows[0]!.token, action: "put back" })).status, 200);
		fs.rmSync(at("next.txt"));
		assert.deepEqual(standing(), all);
		ok("S5 hundreds of them are one folder, found at the next command");

		await cutOff("rm film.mov && exec sleep 3", () => !fs.existsSync(at("film.mov")));
		fs.renameSync(folder, `${folder} away`);
		const { takeLeft } = await import("../src/command-held-left.js");
		await takeLeft(roomId);
		assert.equal(fs.readdirSync(path.join(data, "held")).length, 1);
		fs.renameSync(`${folder} away`, folder);
		assert.deepEqual(await names(), ["film.mov"]);
		ok("S6 a folder that isn't there now has lost nothing, and is looked through once it is back");

		// A program that says nothing of what it writes, and a shell that empties the file before it fills it.
		for (const [how, command] of [
			["a program", `node -e 'const fs = require("fs"); fs.renameSync("plan.txt", "moved.txt"); fs.writeFileSync("notes.txt", "new\\n"); fs.unlinkSync("Old/letter.txt"); setTimeout(() => {}, 3000)'`],
			["the shell", "mv plan.txt moved.txt && rm Old/letter.txt && echo new > notes.txt && exec sleep 3"],
		] as const) {
			room();
			plant();
			put(".secret.env", "key\n");
			await cutOff(command, () => fs.readFileSync(at("notes.txt"), "utf8") === "new\n" && !fs.existsSync(at("Old/letter.txt")));
			assert.deepEqual(await names(), ["letter.txt", "notes.txt"], how);
			assert.deepEqual(await names(), ["letter.txt", "notes.txt"], `${how}, once`);
			assert.deepEqual(fs.readdirSync(path.join(data, "held")), []);
			for (const { token } of await deleted()) assert.equal((await send("POST", "deleted", { token, action: "put back" })).status, 200);
			assert.deepEqual([fs.readFileSync(at("notes (2).txt"), "utf8"), fs.readFileSync(at("Old/letter.txt"), "utf8"), fs.readFileSync(at("moved.txt"), "utf8")], ["one\ntwo\n", "Dear all\n", "stays\n"], how);
		}
		room();
		for (let n = 0; n < 300; n++) put(`Notes/${n % 5}/note ${n}.txt`, `note ${n}`);
		const notes = standing();
		await cutOff(`node -e 'require("fs").rmSync("Notes", { recursive: true }); setTimeout(() => {}, 3000)'`, () => !fs.existsSync(at("Notes")));
		const [folderOf, ...others] = await deleted();
		assert.deepEqual([folderOf!.files, others], [300, []]);
		assert.equal((await send("POST", "deleted", { token: folderOf!.token, action: "put back" })).status, 200);
		assert.deepEqual(standing(), notes);
		ok("S7 small files a cut-off command wrote over in their place come back");
	}
	console.log("room deleted survives smoke: ok");
} finally {
	await app.close();
}
process.exit(0);
