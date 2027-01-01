// A file of a temporary chat that is still open in Word or Excel keeps the chat's own folder on Windows. The chat ends all
// the same and says where its files are, and the next start deletes them once nothing is in the way: that very folder, and
// only while no room has it and nobody saved anything in it since. The disk's refusal is played here.
// Run: npm run smokes -- temporary-chat-folder-left
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The runner keeps them off for every other smoke.
delete process.env.EXXPERTS_OWN_FOLDERS;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-left-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_LOGIN_HOME: home });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXETA_PERSISTENT_AGENTS_ROOT"]) delete process.env[name];
if (process.platform === "win32") fs.mkdirSync(path.join(home, "AppData", "Local"), { recursive: true });

const { createTemporaryRoom, endTemporaryRoom } = await import("../src/temporary-chats.js");
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { dropDeletedFolders, putLeftFoldersAway } = await import("../src/room-own-folder.js");
const row = (text: string) => console.log(`✓ ${text}`);
const rooms = path.join(home, ".exxperts rooms"), folder = path.join(rooms, "Temporary chat"), file = path.join(folder, "salary.xlsx");
const later = () => fs.existsSync(path.join(home, ".exxperts", "app", "folders-to-delete.json"));

let open = false;
const rename = fs.renameSync;
fs.renameSync = ((from, to) => {
	if (open && String(from) === folder) throw Object.assign(new Error("open in another program"), { code: "EBUSY" });
	return rename(from, to);
}) as typeof fs.renameSync;
const start = async () => { await putLeftFoldersAway(); await dropDeletedFolders(); };
/** Ends a chat whose file is open in another program. */
async function left(): Promise<void> {
	const { agentId } = createTemporaryRoom({ userName: "Robin", preferredUserAddress: "Robin" } as never).agent;
	fs.writeFileSync(file, "made up");
	// Written before the end, on a disk that counts in seconds too.
	const before = new Date(Date.now() - 5_000);
	fs.utimesSync(file, before, before);
	open = true;
	assert.deepEqual(await endTemporaryRoom(agentId), { folderLeft: folder });
	open = false;
	assert.equal(fs.existsSync(file), true);
}

try {
	await left();
	open = true;
	await start();
	assert.equal(fs.existsSync(file), true, "still open at the next start");
	open = false;
	await start();
	assert.equal(fs.existsSync(folder), false, "and gone with the first start that nothing hinders");
	assert.equal(later(), false);
	row("the files of an ended chat that were open go at a later start");

	await left();
	fs.writeFileSync(file, "a last change, saved as the program was closed");
	fs.utimesSync(file, new Date(Date.now() + 5_000), new Date(Date.now() + 5_000));
	await start();
	assert.equal(fs.existsSync(file), true);
	assert.equal(later(), false);
	row("what somebody saved there since stays, and is not asked about again");
	fs.rmSync(folder, { recursive: true });

	await left();
	fs.rmSync(folder, { recursive: true });
	createPersistentAgentFromScaffoldInput({ displayName: "Temporary chat", userName: "Robin", preferredUserAddress: "Robin" });
	fs.writeFileSync(path.join(folder, "plan.md"), "a room's own");
	fs.utimesSync(path.join(folder, "plan.md"), new Date(0), new Date(0));
	await start();
	assert.equal(fs.readFileSync(path.join(folder, "plan.md"), "utf8"), "a room's own");
	assert.equal(later(), false);
	row("another room's folder of the same name is never taken for it");

	fs.rmSync(folder, { recursive: true });
	fs.mkdirSync(folder);
	fs.writeFileSync(path.join(folder, "notes.md"), "the person's");
	fs.utimesSync(path.join(folder, "notes.md"), new Date(0), new Date(0));
	const { ino, birthtimeNs } = fs.lstatSync(folder, { bigint: true });
	fs.rmSync(path.join(home, ".exxperts", "app", "personalized-agents"), { recursive: true });
	fs.mkdirSync(path.join(home, ".exxperts", "app", "personalized-agents"));
	fs.writeFileSync(path.join(home, ".exxperts", "app", "folders-to-delete.json"), JSON.stringify([{ path: folder, ino: String(ino), born: String(birthtimeNs + 1n), at: Date.now() }, { path: home, ino: "1", born: "1", at: Date.now() }, { path: 7 }]));
	await start();
	assert.equal(fs.existsSync(path.join(folder, "notes.md")), true, "nor one the person made there, which can get the old one's number");
	row("nor is a folder the person made there");
} finally {
	fs.renameSync = rename;
	fs.rmSync(home, { recursive: true, force: true });
}
console.log("temporary chat folder left smoke passed");
process.exit(0);
