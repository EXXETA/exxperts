// A room's own folder, on the server: every new room has one with commands
// started as its computer allows, under a name any disk takes and never one
// that is there already; a room from before gets one; a chosen folder given up
// leads back to it with its files and its switches; a copy of a room gets its
// own; a deleted room takes it along only while it is empty; and where it
// can't be made the room is made all the same, without one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

// The runner keeps them off for every other smoke.
delete process.env.EXXPERTS_OWN_FOLDERS;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-own-folder-server-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_LOGIN_HOME: home });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXETA_PERSISTENT_AGENTS_ROOT"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policies = await import("../src/persistent-room-workspace-policy.js");
const { ownFolderForOlderRoom, ownFolderIfNone, isOwnFolder, renameOwnFolder } = await import("../src/room-own-folder.js");
const { shownFor } = await import("../src/room-folder-files.js");
const { chatFilesForCommands, chatFilesLine } = await import("../src/room-chat-files.js");
const { persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { REPO_ROOT } = await import("../src/server-install-root.js");

const rooms = path.join(home, ".exxperts rooms");
const row = (text: string) => console.log(`✓ ${text}`);
const create = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const read = policies.readPersistentRoomDefaultCapabilityPolicy;
const folderOf = (roomId: string): string => {
	const policy = read(roomId);
	assert.ok(isOwnFolder(policy), `${roomId} works in its own folder`);
	return policy!.roots[0].path;
};
const choose = (roomId: string, root: string) => policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: REPO_ROOT, root, workspaceAccessMode: "localFiles", source: "manual" }));

try {
	// ── A new room ──
	const first = create("Expenses");
	assert.equal(folderOf(first), path.join(rooms, "Expenses"));
	assert.equal(fs.statSync(folderOf(first)).mode & (process.platform === "win32" ? 0 : 0o777), process.platform === "win32" ? 0 : 0o700);
	assert.equal(read(first)!.commands, "automatic", "commands start on where something holds them, and only there");
	// A Mac always holds them; elsewhere the runner keeps the room's own computer off.
	assert.equal(policies.persistentRoomCommandsRun(read(first)!.commands!, first), process.platform === "darwin", "they run where something holds them, and only there");
	assert.equal(ownFolderIfNone(first), null, "a second look makes nothing");
	assert.deepEqual(fs.readdirSync(rooms), ["Expenses"]);
	row("a new room has a folder under its name, for its person alone");

	// ── Names ──
	fs.mkdirSync(path.join(rooms, "Taxes"));
	fs.writeFileSync(path.join(rooms, "Taxes", "mine.txt"), "the person's\n");
	assert.equal(folderOf(create("Taxes")), path.join(rooms, "Taxes 2"));
	// Windows' Explorer opens nothing in a folder with a comma, and two names that differ by one never share a folder.
	assert.deepEqual([folderOf(create("Trip, 2026")), folderOf(create("Trip 2026"))], [path.join(rooms, "Trip 2026"), path.join(rooms, "Trip 2026 2")]);
	// Show marks the first thing in such a folder, not the folder among those of the other rooms.
	const trip = path.join(rooms, "Trip 2026");
	assert.equal(shownFor(trip), trip);
	for (const name of [".hidden", "desktop.ini", "Hotel.md"]) fs.writeFileSync(path.join(trip, name), "x");
	assert.equal(shownFor(trip), path.join(trip, "Hotel.md"));
	assert.equal(shownFor(path.join(rooms, "Taxes", "mine.txt")), path.join(rooms, "Taxes", "mine.txt"));
	assert.deepEqual(fs.readdirSync(path.join(rooms, "Taxes")), ["mine.txt"]);
	for (const [name, folder] of [["../../etc: the plan?", "etc the plan"], ["CON", "CON room"], ["...", "Room"], ["Größe & Maß.", "Größe & Maß"]] as const) {
		const own = folderOf(create(name));
		assert.equal(path.dirname(own), rooms, `${name} leads out of the rooms' folder`);
		assert.equal(path.basename(own), folder);
	}
	row("a folder that is there is never taken, and no name leads elsewhere");

	// ── Another name ──
	const venues = create("Compare the three");
	fs.writeFileSync(path.join(folderOf(venues), "plan.md"), "plan\n");
	const switches = { ...read(venues)!, roots: [], updatedAt: "" };
	assert.equal(renameOwnFolder(venues, "Compare the three", "Lisbon offsite"), path.join(rooms, "Lisbon offsite"));
	assert.equal(folderOf(venues), path.join(rooms, "Lisbon offsite"));
	assert.equal(fs.readFileSync(path.join(folderOf(venues), "plan.md"), "utf8"), "plan\n");
	assert.equal(fs.existsSync(path.join(rooms, "Compare the three")), false);
	assert.deepEqual({ ...read(venues)!, roots: [], updatedAt: "" }, switches, "only the folder's place changes");
	assert.equal(renameOwnFolder(venues, "Lisbon offsite", "Taxes"), null, "a name that is taken, by the person's own folder");
	assert.deepEqual(fs.readdirSync(path.join(rooms, "Taxes")), ["mine.txt"]);
	// Another room's task by file may wait in it: while those can't be read, no room gets the name it had (room-new-name-files-smoke).
	const waiting = create("Waiting"), waits = path.join(policies.persistentAgentRootPath(waiting), "runtime", "folder-waits.json"), record = path.join(policies.persistentAgentRootPath(venues), "runtime", "own-folder.json");
	const left = () => JSON.parse(fs.readFileSync(record, "utf8")).left as string | undefined;
	fs.mkdirSync(waits, { recursive: true });
	assert.equal(renameOwnFolder(venues, "Lisbon offsite", "Faro offsite"), path.join(rooms, "Faro offsite"));
	assert.deepEqual([folderOf(venues), left(), fs.readFileSync(path.join(folderOf(venues), "plan.md"), "utf8")], [path.join(rooms, "Faro offsite"), path.join(rooms, "Lisbon offsite"), "plan\n"], "the name it had stays noted");
	fs.rmdirSync(waits);
	assert.equal(renameOwnFolder(venues, "Faro offsite", "Lisbon offsite"), path.join(rooms, "Lisbon offsite"));
	assert.equal(left(), undefined);
	const guest = create("Guest");
	choose(guest, folderOf(venues));
	assert.equal(renameOwnFolder(venues, "Lisbon offsite", "Porto offsite"), null, "another room works in it");
	assert.equal(folderOf(venues), path.join(rooms, "Lisbon offsite"));
	policies.deletePersistentRoomDefaultCapabilityPolicy(guest);
	// Cut short after the folder had its new name, before the settings said so.
	fs.writeFileSync(path.join(policies.persistentAgentRootPath(venues), "runtime", "own-folder.json"), JSON.stringify({ schemaVersion: 1, path: path.join(rooms, "Lisbon offsite"), becomes: path.join(rooms, "Porto offsite") }));
	fs.renameSync(path.join(rooms, "Lisbon offsite"), path.join(rooms, "Porto offsite"));
	ownFolderIfNone(venues);
	assert.equal(fs.readFileSync(path.join(folderOf(venues), "plan.md"), "utf8"), "plan\n", "the files were lost to the room");
	row("a room's new name takes its folder along with its files, unless the name is taken or another room uses it");

	// ── A chosen folder and back ──
	const theirs = path.join(home, "Invoices");
	fs.mkdirSync(theirs);
	fs.writeFileSync(path.join(folderOf(first), "made.txt"), "made here\n");
	choose(first, theirs);
	assert.equal(ownFolderIfNone(first), null);
	assert.equal(read(first)!.roots[0].path, theirs, "a chosen folder was replaced");
	// On and off again: off alone changes nothing where they don't run yet.
	for (const bashEnabled of [true, false]) policies.writePersistentRoomDefaultCapabilityPolicy(policies.updatePersistentRoomCapabilityPolicyWorkspaceSettings(read(first)!, { workspaceAccessMode: "localFiles", bashEnabled }));
	policies.deletePersistentRoomDefaultCapabilityPolicy(first);
	ownFolderIfNone(first);
	assert.equal(fs.readFileSync(path.join(folderOf(first), "made.txt"), "utf8"), "made here\n");
	assert.equal(read(first)!.bashEnabled, false, "commands the person turned off came back on");
	row("a chosen folder given up leads back to the room's own, with its files, and commands stay off");

	// Reading only is the room's, not the folder's.
	const reader = create("Reader");
	const readTools = { kind: "custom" as const, allowedToolNames: ["read" as const, "ls" as const, "find" as const, "grep" as const] };
	policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: reader, repoRoot: REPO_ROOT, root: theirs, workspaceAccessMode: "localFiles", source: "manual", toolSelection: readTools }));
	policies.deletePersistentRoomDefaultCapabilityPolicy(reader);
	ownFolderIfNone(reader);
	assert.ok(isOwnFolder(read(reader)) && !read(reader)!.modes.write, "a room that only reads may change files again");
	row("a room that only reads keeps to it in its own folder");

	fs.rmSync(folderOf(first), { recursive: true });
	ownFolderIfNone(first);
	assert.ok(fs.statSync(folderOf(first)).isDirectory());
	row("one the person removed is made again, empty");

	// ── A room from before, and one whose settings can't be read ──
	const before = create("Older");
	fs.rmSync(folderOf(before), { recursive: true });
	fs.rmSync(policies.persistentRoomWorkspaceDefaultPath(before));
	fs.rmSync(path.join(policies.persistentAgentRootPath(before), "runtime", "own-folder.json"));
	ownFolderIfNone(before);
	assert.equal(folderOf(before), path.join(rooms, "Older"));
	fs.writeFileSync(policies.persistentRoomWorkspaceDefaultPath(before), "{ half");
	ownFolderIfNone(before);
	assert.equal(fs.readFileSync(policies.persistentRoomWorkspaceDefaultPath(before), "utf8"), "{ half");
	row("a room from before gets one, and settings that can't be read are left alone");

	// ── A room 0.17 made, with no folder, met by this version ──
	const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
	await import("../src/room-settings-routes.js");
	app.log.level = "silent";
	const files = JSON.parse(gunzipSync(fs.readFileSync(new URL("./fixtures/room-from-0.17.0.json.gz", import.meta.url))).toString("utf8")) as Record<string, string>;
	const now = new Date().toISOString();
	const startOn = { "commands-start-on.json": { schemaVersion: 1, createdAt: now }, "bash-settings.json": { schemaVersion: 1, autoApprove: false, runWithoutAsking: "automatic", perProtection: true, updatedAt: now } };
	const kept = (commands: string, canChangeFiles = true) => ({ "commands-kept.json": { schemaVersion: 1, commands, canChangeFiles } });
	// As it was made: with nothing said of commands, or with files that would start them with a folder the person chose; or its folder given up, commands on, switched off, or a room that only reads.
	for (const [name, more, commands, writes] of [["plain", {}, "off", true], ["starts-on", startOn, "off", true], ["kept-on", kept("on"), "off", true], ["kept-automatic", { ...startOn, ...kept("automatic", false) }, "off", false], ["kept-switched-off", kept("switched-off"), "switched-off", true]] as const) {
		const id = `boat-house-${name}`, dir = policies.persistentAgentRootPath(id);
		for (const [file, text] of [...Object.entries(files), ...Object.entries(more).map(([file, body]) => [path.join("runtime", file), JSON.stringify(body)] as const)]) {
			fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
			fs.writeFileSync(path.join(dir, file), text.replaceAll('"boat-house"', `"${id}"`).replace("Persistent agent id: boat-house", `Persistent agent id: ${id}`));
		}
		const settings = path.join(dir, "runtime", "bash-settings.json"), was = fs.existsSync(settings) ? fs.readFileSync(settings, "utf8") : null;
		if (name === "plain") {
			const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${id}/workspace-default`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
			assert.equal(answer.statusCode, 200, answer.body);
			assert.equal(answer.json().policy.bashEnabled, false, "the page shows its commands off");
		} else ownFolderForOlderRoom(id);
		const stands = read(id)!;
		assert.ok(isOwnFolder(stands), `${name}: it gets a folder`);
		assert.deepEqual([stands.commands, stands.bashEnabled, stands.modes.write], [commands, false, writes], `${name}: opening it switched something on`);
		assert.equal(fs.existsSync(settings) ? fs.readFileSync(settings, "utf8") : null, was, `${name}: and it asks before a command as it did`);
		ownFolderForOlderRoom(id);
		assert.equal(read(id)!.commands, commands, `${name}: also when it is opened again`);
	}
	assert.equal(read(create("Made here"))!.commands, "automatic", "a new room starts as it did");
	row("a room from 0.17 without a folder gets one, and its commands stay off until its person says yes");

	// ── The one-time step for rooms from before commands asked ──
	const ranBefore = policies.persistentRoomCommandsOnInOlderApp;
	const mine = create("Mine");
	assert.equal(ranBefore(mine), false, "commands that only start on where something holds them count as an older room's");
	const save = (bashEnabled: boolean) => policies.writePersistentRoomDefaultCapabilityPolicy(policies.updatePersistentRoomCapabilityPolicyWorkspaceSettings(read(mine)!, { workspaceAccessMode: "localFiles", bashEnabled }));
	// The page sends the switch with every save: on as it already was, on a Mac, isn't the person turning it on.
	save(true);
	assert.equal(read(mine)!.commands, process.platform === "darwin" ? "automatic" : "on");
	save(false);
	save(true);
	assert.equal(read(mine)!.commands, "on");
	assert.equal(ranBefore(mine), false, "a room this app turned on counts as an older one");
	const file = policies.persistentRoomWorkspaceDefaultPath(mine);
	const { access: _access, commands: _commands, ...older } = JSON.parse(fs.readFileSync(file, "utf8"));
	fs.writeFileSync(file, JSON.stringify({ ...older, workspaceAccessMode: "localFiles", bashEnabled: true }));
	assert.equal(ranBefore(mine), true, "a room an older app ran commands in isn't known");
	fs.writeFileSync(file, JSON.stringify({ ...older, workspaceAccessMode: "localFiles", bashEnabled: false }));
	assert.equal(ranBefore(mine), false);
	row("only a room an older app saved with commands on may go on without asking");

	// ── The files added in the chat ──
	const shelf = persistentRoomShelfDirPath(first);
	assert.deepEqual(chatFilesForCommands(first), []);
	assert.equal(chatFilesLine(first), "");
	fs.mkdirSync(shelf, { recursive: true });
	fs.writeFileSync(path.join(shelf, "expenses.csv"), "a,b\n");
	assert.deepEqual(chatFilesForCommands(first), [shelf]);
	assert.ok(chatFilesLine(first).includes(shelf));
	row("commands may read the files added in the chat once there are any");

	// ── Deleting ──
	const empty = create("Empty");
	const emptyFolder = folderOf(empty);
	const full = create("Full");
	const fullFolder = folderOf(full);
	fs.writeFileSync(path.join(fullFolder, "report.md"), "# Report\n");
	for (const id of [empty, full]) {
		agents.archivePersistentAgent(id, { confirmation: `DELETE ${id}` });
		await agents.purgePersistentAgent(id, { confirmation: `DELETE ${id} FOREVER` });
	}
	assert.equal(fs.existsSync(emptyFolder), false, "an empty folder stayed");
	assert.equal(fs.readFileSync(path.join(fullFolder, "report.md"), "utf8"), "# Report\n");
	assert.equal(folderOf(create("Full")), path.join(rooms, "Full 2"), "a new room got a deleted one's files");
	row("a deleted room takes its folder along only while it is empty, and nobody inherits it");

	// ── None can be made ──
	fs.renameSync(rooms, `${rooms} aside`);
	fs.writeFileSync(rooms, "a file in the way\n");
	const warn = console.warn;
	const warned: string[] = [];
	console.warn = (...words: unknown[]) => { warned.push(words.join(" ")); };
	const without = create("Without");
	console.warn = warn;
	assert.equal(read(without), null);
	assert.ok(warned.some((line) => line.includes("own folder was not made")), warned.join("\n"));
	fs.rmSync(rooms);
	ownFolderIfNone(without);
	assert.equal(folderOf(without), path.join(rooms, "Without"));
	row("where it can't be made the room is made without one, and gets it later");

	// ── Deleted with its room, once the person says so ──
	const { ownFolderToDelete, filesInFolder, dropDeletedFolders } = await import("../src/room-own-folder.js");
	const purge = (roomId: string, withOwnFolder: boolean) => agents.purgePersistentAgent(roomId, { confirmation: `DELETE ${roomId} FOREVER`, withOwnFolder });
	const withFile = (name: string): [string, string] => {
		const id = create(name), folder = folderOf(id);
		fs.mkdirSync(path.join(folder, "in"));
		fs.writeFileSync(path.join(folder, "in", "made.txt"), `${name}\n`);
		return [id, folder];
	};
	const [gone, goneFolder] = withFile("Gone");
	fs.symlinkSync(theirs, path.join(goneFolder, "to theirs"));
	const untouched = fs.readdirSync(theirs);
	assert.equal(ownFolderToDelete(gone), goneFolder);
	assert.deepEqual(await filesInFolder(goneFolder), { files: 2, more: false }, "a link is one, and what it leads to is not counted");
	assert.equal(purge(gone, true).ownFolder, "deleted");
	assert.equal(fs.existsSync(goneFolder), false);
	assert.equal(fs.readdirSync(rooms).filter((name) => name.startsWith(".deleted-")).length, 1, "out of sight in one step, emptied after");
	fs.mkdirSync(path.join(rooms, ".deleted-mine"));
	assert.equal(await dropDeletedFolders(), 0);
	assert.deepEqual(fs.readdirSync(rooms).filter((name) => name.startsWith(".")), [".deleted-mine"], "only what the app put away goes");
	fs.rmdirSync(path.join(rooms, ".deleted-mine"));
	assert.deepEqual(fs.readdirSync(theirs), untouched, "a link in it leads to nothing that is deleted");
	row("the room's own folder goes with its files once the person says so, and no link leads the delete out of it");

	for (const [how, chosen] of [["itself", (own: string) => own], ["one in it", (own: string) => path.join(own, "in")], ["one around it", () => rooms]] as const) {
		const [id, own] = withFile(`Kept ${how}`), other = create(`Chooser ${how}`);
		choose(other, chosen(own));
		assert.equal(ownFolderToDelete(id), null, `a person chose ${how}`);
		assert.equal(purge(id, true).ownFolder, "kept");
		assert.equal(fs.readFileSync(path.join(own, "in", "made.txt"), "utf8"), `Kept ${how}\n`);
		policies.deletePersistentRoomDefaultCapabilityPolicy(other);
	}
	const [also, alsoFolder] = withFile("Kept allowed"), reader2 = create("Allowed reader");
	const { addAlsoAllowedFolder } = await import("../src/room-box/also-allowed.js");
	addAlsoAllowedFolder(reader2, alsoFolder, "read");
	assert.equal(ownFolderToDelete(also), null, "a folder another room may read too");
	const [elsewhere] = withFile("Elsewhere");
	fs.writeFileSync(path.join(policies.persistentAgentRootPath(elsewhere), "runtime", "own-folder.json"), JSON.stringify({ schemaVersion: 1, path: theirs }));
	assert.equal(ownFolderToDelete(elsewhere), null, "a record that names another place");
	assert.equal(purge(elsewhere, true).ownFolder, "kept");
	assert.deepEqual(fs.readdirSync(theirs), untouched);
	const [unsaid, unsaidFolder] = withFile("Unsaid");
	assert.equal(purge(unsaid, false).ownFolder, undefined);
	assert.ok(fs.existsSync(path.join(unsaidFolder, "in", "made.txt")));
	row("a folder a person chose, one in it or around it, or a place the app didn't make is never deleted, nor any without their word");

	process.env.EXXPERTS_OWN_FOLDERS = "off";
	assert.equal(read(create("Switched off")), null);
	row("switched off, rooms start without one");
	console.log("room own folder smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
