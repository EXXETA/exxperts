// A room gets another name, and its own folder with it: what is kept of its files follows, in-process.
//
// N1 earlier versions, deleted files, the way back of an answer and a task that waits for files in the folder go on
// N2 a page that was open names a file by its old path: every way to it leads to the new one, and what is written lands there
// N3 a name after a name after a name, and back to the first
// N4 stopped between the folder's new name and the rest: the next start or the next look ends it
// N5 another room takes the old name: neither reaches the other's files, by a page, a version or a way back, and what was meant there never lands in its own
// N6 what was being noted as the folder got its name isn't lost
// N7 a room that a version before this one renamed finds its versions again
// N8 what another room waits for can't be read or saved just then: it never waits in a folder that a new room got
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wordFile, wordParagraph } from "./office-fixtures.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

delete process.env.EXXPERTS_OWN_FOLDERS;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-new-name-files-")));
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXETA_PERSISTENT_AGENTS_ROOT"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_LOGIN_HOME: home }, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policies = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { endNewNames, ownFolderIfNone, ownFolderOf, renameOwnFolder } = await import("../src/room-own-folder.js");
const { keepChange, versionsOf } = await import("../src/room-file-versions.js");
const { addFolderWait, readFolderWaits } = await import("../src/folder-waits/folder-waits.js");
const { saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
await import("../src/room-files-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const row = (text: string) => console.log(`✓ ${text}`);
const rooms = path.join(home, ".exxperts rooms");
const create = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const read = policies.readPersistentRoomDefaultCapabilityPolicy;
const text = (...at: string[]) => fs.readFileSync(path.join(rooms, ...at), "utf8");
const put = (words: string | Buffer, ...at: string[]) => { fs.mkdirSync(path.dirname(path.join(rooms, ...at)), { recursive: true }); fs.writeFileSync(path.join(rooms, ...at), words); };

async function ask(roomId: string, method: "GET" | "POST", route: string, sent: Record<string, unknown> = {}): Promise<{ status: number; body: any }> {
	const query = method === "GET" ? `?${new URLSearchParams(sent as Record<string, string>)}` : "";
	const answer = await app.inject({ method, url: `/api/persistent-agents/${roomId}/folder${route}${query}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" }, ...(method === "POST" ? { payload: sent } : {}) });
	let body: any = answer.rawPayload;
	try { body = JSON.parse(answer.body); } catch { /* bytes */ }
	return { status: answer.statusCode, body };
}
const good = async (...asked: Parameters<typeof ask>) => { const answer = await ask(...asked); assert.equal(answer.status, 200, `${asked[1]} ${asked[2]}: ${JSON.stringify(answer.body).slice(0, 300)}`); return answer.body; };

let calls = 0;
/** The room writes a file with its own tool; the step's id. */
async function writes(roomId: string, file: string, content: string): Promise<string> {
	const tool = createPersistentRoomWorkspaceTools(read(roomId)!).find((each) => each.name === "write")!;
	const result = await tool.execute(`call-${calls += 1}`, { path: file, content, overwrite: true } as never, undefined, undefined, undefined as never) as { details: { fileStep: { id: string } } };
	return result.details.fileStep.id;
}
const deleted = async (roomId: string): Promise<string[]> => (await good(roomId, "GET", "/deleted")).files.map((each: { name: string }) => each.name);
/** A room whose plan the room wrote over, and whose old notes the person deleted. */
async function worked(name: string): Promise<{ id: string; step: string }> {
	const id = create(name);
	put("mine, written for hours\n", name, "plan.md");
	put("old\n", name, "old.md");
	const step = await writes(id, "plan.md", "short\n");
	await good(id, "POST", "/delete", { path: "old.md" });
	assert.deepEqual([versionsOf(id, path.join(rooms, name, "plan.md")).length, await deleted(id)], [2, ["old.md"]]);
	return { id, step };
}
/** All of it is there under this name: the versions, the deleted file and the way back. */
async function stands(id: string, step: string, name: string): Promise<void> {
	assert.equal((await good(id, "GET", "/versions", { path: path.join(rooms, name, "plan.md") })).versions.length, 2, `${name}: the versions`);
	assert.deepEqual(await deleted(id), ["old.md"], `${name}: the deleted file`);
	const changes = await good(id, "GET", "/changes", { steps: step });
	assert.deepEqual(changes.files.map((each: any) => [each.real, each.stands, each.undo]), [[path.join(rooms, name, "plan.md"), "done", true]], `${name}: the change`);
}

try {
	// ── N1 ──
	const garden = await worked("Garden");
	const wait = await addFolderWait(garden.id, { name: "New ones", instructions: "Say what came.", folder: path.join(rooms, "Garden"), kind: "any", words: [] } as never, false);
	assert.ok(wait && !("trouble" in wait), JSON.stringify(wait));
	const other = create("Other");
	assert.deepEqual(await addFolderWait(other, { name: "Theirs", instructions: "Say what came.", folder: path.join(rooms, "Garden"), kind: "any", words: [] } as never, false), { trouble: "refused" }, "a room watches what another made");
	// As a version before let it.
	const waitsOf = (id: string) => path.join(policies.persistentAgentRootPath(id), "runtime", "folder-waits.json");
	fs.copyFileSync(waitsOf(garden.id), waitsOf(other));
	put(await wordFile(wordParagraph("A letter")), "Garden", "letter.docx");
	const tagged = (await good(garden.id, "GET", "/text", { path: path.join(rooms, "Garden", "plan.md") })).version as string;
	assert.equal(renameOwnFolder(garden.id, "Garden", "Garden 2027"), path.join(rooms, "Garden 2027"));
	await stands(garden.id, garden.step, "Garden 2027");
	assert.deepEqual([garden.id, other].map((id) => readFolderWaits(id)[0]!.folder), [path.join(rooms, "Garden 2027"), path.join(rooms, "Garden 2027")], "what waits for files there waits at the new place");
	row("versions, deleted files, the way back and what waits for files follow the folder");

	// ── N2 ──
	const old = (name: string) => path.join(rooms, "Garden", name);
	for (const [method, route, sent] of [
		["GET", "", { path: path.join(rooms, "Garden") }], ["GET", "/file", { path: old("plan.md") }], ["GET", "/text", { path: old("plan.md") }], ["GET", "/versions", { path: old("plan.md") }],
		["GET", "/file", { path: old("letter.docx") }], ["GET", "/view", { path: old("letter.docx") }], ["GET", "/place", { path: old("letter.docx"), quote: "letter" }],
		["GET", "/changes/words", { steps: garden.step, path: old("plan.md") }],
	] as const) assert.notEqual((await ask(garden.id, method, route, sent)).status, 403, `${route || "/"} by the old path`);
	assert.deepEqual((await good(garden.id, "GET", "/changes/words", { steps: garden.step, path: old("plan.md") })).before[0], "mine, written for hours");
	await good(garden.id, "POST", "/text", { path: old("plan.md"), from: tagged, text: "short\nand what I wrote meanwhile\n", editing: "0123456789abcdef" });
	assert.equal(text("Garden 2027", "plan.md"), "short\nand what I wrote meanwhile\n");
	assert.equal(fs.existsSync(path.join(rooms, "Garden")), false, "the old folder came back");
	const stamp = (await good(garden.id, "GET", "/changes", { steps: garden.step })).files[0].now as string;
	const undone = await good(garden.id, "POST", "/changes", { steps: [garden.step], to: "before", paths: [old("plan.md")], anyway: { [old("plan.md")]: stamp } });
	assert.deepEqual(undone.left, []);
	assert.equal(text("Garden 2027", "plan.md"), "mine, written for hours\n");
	for (const outside of [path.join(rooms, "Garden", "..", "Other", "x.md"), path.join(rooms, "Gardener", "x.md"), path.join(home, ".exxperts", "app", "settings.json")]) assert.ok([403, 404].includes((await ask(garden.id, "GET", "/file", { path: outside })).status), outside);
	fs.symlinkSync(home, path.join(rooms, "Garden 2027", "out"));
	put("theirs\n", "..", "theirs.txt");
	assert.notEqual((await ask(garden.id, "GET", "/file", { path: old("out/theirs.txt") })).status, 200, "a link out of the folder, by the old name");
	row("a page that names a file by its old path reaches it at the new one, and nothing else");

	// ── N3 ──
	const chain = await worked("Trip");
	for (const [from, to] of [["Trip", "Lisbon"], ["Lisbon", "Lisbon trip"], ["Lisbon trip", "Porto"]] as const) assert.ok(renameOwnFolder(chain.id, from, to), to);
	await stands(chain.id, chain.step, "Porto");
	for (const name of ["Trip", "Lisbon", "Lisbon trip"]) assert.equal((await ask(chain.id, "GET", "/file", { path: path.join(rooms, name, "plan.md") })).status, 200, name);
	assert.ok(renameOwnFolder(chain.id, "Porto", "Trip"));
	await stands(chain.id, chain.step, "Trip");
	row("through several names and back to the first");

	// ── N4 ──
	const recordOf = (id: string) => path.join(policies.persistentAgentRootPath(id), "runtime", "own-folder.json");
	for (const how of ["at the start", "as it is opened"] as const) {
		const cut = await worked(`Cut ${how}`), from = path.join(rooms, `Cut ${how}`), to = path.join(rooms, `Mended ${how}`);
		assert.ok(await addFolderWait(cut.id, { name: "New ones", instructions: "Say what came.", folder: from, kind: "any", words: [] } as never, false));
		fs.writeFileSync(recordOf(cut.id), JSON.stringify({ ...JSON.parse(fs.readFileSync(recordOf(cut.id), "utf8")), becomes: to }));
		fs.renameSync(from, to);
		if (how === "at the start") endNewNames();
		else (await import("../src/room-own-folder.js")).ownFolderIfNone(cut.id);
		await stands(cut.id, cut.step, `Mended ${how}`);
		assert.equal(read(cut.id)!.roots[0]!.path, to);
		assert.equal(readFolderWaits(cut.id)[0]!.folder, to);
		assert.equal("becomes" in JSON.parse(fs.readFileSync(recordOf(cut.id), "utf8")), false);
	}
	const notYet = await worked("Not yet");
	fs.writeFileSync(recordOf(notYet.id), JSON.stringify({ ...JSON.parse(fs.readFileSync(recordOf(notYet.id), "utf8")), becomes: path.join(rooms, "Never") }));
	endNewNames();
	await stands(notYet.id, notYet.step, "Not yet");
	assert.equal(ownFolderOf(notYet.id), path.join(rooms, "Not yet"));
	row("cut short before or after the folder had its name, all is there after the next start or the next look");

	// ── N5 ──
	const first = await worked("Bake");
	agents.renamePersistentAgent(first.id, "Bread");
	assert.ok(renameOwnFolder(first.id, "Bake", "Bread"));
	const second = create("Bake");
	assert.equal(ownFolderOf(second), path.join(rooms, "Bake"));
	put("the second room's\n", "Bake", "plan.md");
	put("only here\n", "Bake", "secret.md");
	for (const name of ["plan.md", "secret.md"]) assert.equal((await ask(first.id, "GET", "/text", { path: path.join(rooms, "Bake", name) })).status, 403, `${name} is the other room's by that path`);
	await stands(first.id, first.step, "Bread");
	await good(first.id, "POST", "/changes", { steps: [first.step], to: "before" });
	assert.equal(text("Bake", "plan.md"), "the second room's\n");
	assert.equal(text("Bread", "plan.md"), "mine, written for hours\n");
	assert.equal(versionsOf(second, path.join(rooms, "Bake", "plan.md")).length, 0);
	// Not even where a list a version before made names that folder: it is the other room's.
	saveAlsoAllowedFolders(first.id, [{ path: path.join(rooms, "Bake"), access: "write" }]);
	assert.equal((await ask(first.id, "GET", "/text", { path: path.join(rooms, "Bake", "plan.md") })).status, 403);
	saveAlsoAllowedFolders(first.id, []);
	row("another room that takes the old name keeps its files to itself");

	// ── N6 ──
	const late = await worked("Late");
	assert.ok(renameOwnFolder(late.id, "Late", "Later"));
	keepChange(late.id, path.join(rooms, "Late", "plan.md"), { bytes: Buffer.from("short\n"), at: Date.now() }, Buffer.from("noted late\n"));
	assert.equal(versionsOf(late.id, path.join(rooms, "Later", "plan.md")).length, 3, "one more beside the two");
	assert.equal(versionsOf(late.id, path.join(rooms, "Late", "plan.md")).length, 0);
	row("what was noted under the old name as it changed is among the file's versions");

	// ── N7 ──
	const older = await worked("Tests"), index = path.join(policies.persistentAgentRootPath(older.id), "runtime", "file-versions", "index.json");
	fs.renameSync(path.join(rooms, "Tests"), path.join(rooms, "Tested"));
	policies.writePersistentRoomDefaultCapabilityPolicy({ ...read(older.id)!, roots: policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: older.id, repoRoot: process.cwd(), root: path.join(rooms, "Tested"), workspaceAccessMode: "localFiles", source: "own" }).roots });
	fs.writeFileSync(recordOf(older.id), JSON.stringify({ schemaVersion: 1, path: path.join(rooms, "Tested") }));
	assert.ok(Object.keys(JSON.parse(fs.readFileSync(index, "utf8")).files)[0]!.includes("Tests"));
	endNewNames();
	await stands(older.id, older.step, "Tested");
	row("a room that was renamed before names were noted finds its versions again");

	// ── N8 ──
	const { readFileSync, renameSync } = fs, waitsFile = (id: string) => path.join(policies.persistentAgentRootPath(id), "runtime", "folder-waits.json");
	const refused = (code: string) => { throw Object.assign(new Error(code), { code }); };
	/** While it runs, this room's list of what it waits for can't be read, or not be saved. */
	const failing = <T>(how: "read" | "save", id: string, run: () => T): T => {
		if (how === "read") fs.readFileSync = ((file: any, ...more: any[]) => (String(file) === waitsFile(id) ? refused("EMFILE") : (readFileSync as any)(file, ...more))) as typeof readFileSync;
		else fs.renameSync = (from, to) => (String(to) === waitsFile(id) ? refused("ENOSPC") : renameSync(from, to));
		try { return run(); } finally { Object.assign(fs, { readFileSync, renameSync }); }
	};
	// Another room's list, as a version before let it name this folder.
	const alsoWatch = (id: string, from: string) => fs.copyFileSync(waitsFile(from), waitsFile(id));
	const watches = (id: string) => path.basename(readFolderWaits(id)[0]!.folder), record = (id: string) => JSON.parse(fs.readFileSync(recordOf(id), "utf8"));
	const ownNames = (...ids: string[]) => ids.map((id) => path.basename(ownFolderOf(id)!));
	for (const how of ["read", "save"] as const) {
		const mine = await worked(`Tax ${how}`), watcher = create(`Watcher ${how}`), stored = create(`Stored ${how}`), other = create(`Other ${how}`), from = path.join(rooms, `Tax ${how}`);
		assert.ok(await addFolderWait(mine.id, { name: "New ones", instructions: "Say what came.", folder: from, kind: "any", words: [] } as never, false));
		for (const id of [watcher, stored]) alsoWatch(id, mine.id);
		agents.archivePersistentAgent(stored, { confirmation: `DELETE ${stored}` });
		agents.renamePersistentAgent(mine.id, `Taxes ${how}`);
		assert.equal(failing(how, watcher, () => renameOwnFolder(mine.id, `Tax ${how}`, `Taxes ${how}`)), path.join(rooms, `Taxes ${how}`));
		assert.deepEqual([watches(watcher), record(mine.id).left], [`Tax ${how}`, from], "it stays noted");
		await stands(mine.id, mine.step, `Taxes ${how}`);
		assert.equal(failing(how, watcher, () => renameOwnFolder(mine.id, `Taxes ${how}`, `Levy ${how}`)), null, "one after the other");
		// Upper and lower case are one on most Macs and on Windows.
		assert.equal(renameOwnFolder(other, `Other ${how}`, `TAX ${how}`), null);
		assert.deepEqual(ownNames(create(`tax ${how}`), other), [`tax ${how} 2`, `Other ${how}`], "no room gets the old name meanwhile");
		if (how === "read") endNewNames();
		else ownFolderIfNone(mine.id);
		assert.deepEqual([[mine.id, watcher, stored].map(watches), "left" in record(mine.id)], [Array(3).fill(`Taxes ${how}`), false], "the next start or look ends it, for an archived room too");

		// Closed half way, and the start can't end it either.
		const cut = await worked(`Rent ${how}`), was = path.join(rooms, `Rent ${how}`), becomes = path.join(rooms, `Rents ${how}`);
		fs.writeFileSync(waitsFile(watcher), JSON.stringify({ version: 1, waits: readFolderWaits(watcher).map((wait) => ({ ...wait, folder: was })) }));
		fs.writeFileSync(recordOf(cut.id), JSON.stringify({ ...record(cut.id), becomes }));
		agents.renamePersistentAgent(cut.id, `Rents ${how}`);
		assert.deepEqual(ownNames(create(`Rent ${how}`)), [`Rent ${how} 2`], "nor while it is under way");
		fs.renameSync(was, becomes);
		failing(how, watcher, endNewNames);
		await stands(cut.id, cut.step, `Rents ${how}`);
		assert.equal(renameOwnFolder(other, `Other ${how}`, `Rent ${how}`), null);
		assert.equal(renameOwnFolder(cut.id, `Rents ${how}`, `Lease ${how}`), path.join(rooms, `Lease ${how}`), "its next name ends the one before");
		assert.deepEqual([watches(watcher), "left" in record(cut.id)], [`Lease ${how}`, false]);
		assert.equal(renameOwnFolder(other, `Other ${how}`, `Rent ${how}`), was, "then it is free");
	}
	row("where what another room waits for can't be read or saved, no room gets the old name before it is");
	console.log("room new name files smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
