// A room's command can't give a file outside the room's folder a second name
// inside it, by any program or an unpacked archive, on a Mac and on Linux; the
// room's own files link among themselves, as git and npm link them. A hard link
// is the file itself, so what sends the room's files would take one for its own.
// Every file here is made up and lies in a throwaway home. The room's own Linux
// computer runs the same rows in room-linux-machine-smoke.ts.
// Run: npm run smokes -- room-hard-links
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { addAlsoAllowedFolder } from "../src/room-box/also-allowed.js";
import { roomBoxAvailable } from "../src/room-box/box-available.js";
import { RoomBox } from "../src/room-box/box-session.js";
import { createPersistentRoomDefaultCapabilityPolicy, persistentAgentRootPath, writePersistentRoomDefaultCapabilityPolicy } from "../src/persistent-room-workspace-policy.js";
import { hardLinksInto, ownHardLinksWork } from "./smoke-hard-links.js";

const home = fs.realpathSync(os.homedir());
if (!path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`hard links smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-hard-links`);
	process.exit(1);
}
if (process.platform === "win32") {
	console.log("  skip every row (its commands are written for bash)");
	process.exit(0);
}
// The runner keeps Linux's box off for every other smoke.
delete process.env.EXXPERTS_LINUX_BOX;
// On Linux a home below /tmp is a room no person has: the rows run in one beside it.
if (process.platform === "linux" && home.startsWith("/tmp/")) {
	const own = fs.mkdtempSync("/var/tmp/exxperts-smoke-home-");
	const { status } = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, HOME: own, USERPROFILE: own, EXXPERTS_LOGIN_HOME: own, NODE_OPTIONS: "" } });
	fs.rmSync(own, { recursive: true, force: true });
	process.exit(status ?? 1);
}
if (!roomBoxAvailable()) {
	console.log("  skip every row (nothing holds commands on this computer)");
	process.exit(0);
}

let failed = 0;
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

const ROOM = "hard-links-room";
fs.mkdirSync(persistentAgentRootPath(ROOM), { recursive: true });
const made = (name: string, file: string): string => {
	const folder = path.join(home, name);
	fs.mkdirSync(folder, { mode: 0o700 });
	fs.writeFileSync(path.join(folder, file), "made up for this check\n", { mode: 0o600 });
	return path.join(folder, file);
};
const folder = path.dirname(made("room", "notes.txt"));
const closed = { "a file elsewhere": made("else", "a.txt"), "a key": made(".ssh", "id_ed25519"), "a file it may only read": made("read", "book.txt") };
writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Room folder", source: "manual" }));
addAlsoAllowedFolder(ROOM, path.dirname(closed["a file it may only read"]), "read");

const room = new RoomBox({
	roomId: ROOM,
	conversationId: () => "c1",
	questions: { canAsk: () => false, askSite: async () => ({ choice: "decline", answeredBy: "computer" }), closeSiteCards: () => {} },
	rights: () => ({ canChangeFiles: true, skillFolders: [] }),
	warn: (detail, message) => console.log(`  warn ${message} ${JSON.stringify(detail)}`),
});
const run = async (command: string): Promise<{ text: string }> => {
	let text = "";
	await room.operations().exec(command, folder, { onData: (data: Buffer) => { text += data; }, timeout: 60 });
	return { text };
};
try {
	await row("the room's own files link among themselves, by ln and from an archive", async () => {
		const wrong = await ownHardLinksWork(run, folder);
		if (wrong !== null) throw new Error(wrong);
	});
	await row("it reads the one file it may, and neither of the others", async () => {
		for (const [what, file] of Object.entries(closed)) {
			const { text } = await run(`cat '${file}'`);
			if (text.includes("made up for this check") !== (what === "a file it may only read")) throw new Error(`${what}: ${text}`);
		}
	});
	for (const [what, file] of Object.entries(closed)) {
		await row(`${what} gets no second name in the room's folder`, async () => {
			const worked = await hardLinksInto(run, folder, file);
			if (worked.length > 0) throw new Error(`it did by ${worked.join(", ")}`);
		});
	}
} finally {
	await room.endTurn();
}
console.log(failed === 0 ? "hard links smoke passed" : `hard links smoke: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
