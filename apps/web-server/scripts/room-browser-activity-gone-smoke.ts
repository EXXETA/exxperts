// The activity of a room's browser and its page pictures, as they are deleted: a picture that another program holds
// stays named in the list, so that deleting again finds it, and no other picture stays with it.
//
// Throwaway data folder, no browser, no server. Run: npm run smokes -- room-browser-activity-gone
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-activity-"));
Object.assign(process.env, { HOME: root, USERPROFILE: root, EXXPERTS_DATA_DIR: root, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(root, "agents"), EXXPERTS_OWN_FOLDERS: "off" });
const { addReceipt, addReceiptPicture, forgetReceipts, readReceipts } = await import("../src/room-browser/browser-store.js");
const { persistentAgentRootPath } = await import("../src/persistent-room-workspace-policy.js");

const ROOM = "garden";
const pictures = () => (fs.readdirSync(root, { recursive: true }) as string[]).filter((name) => name.endsWith(".jpg")).map((name) => path.basename(name, ".jpg"));
const named = () => readReceipts(ROOM).map(({ id }) => id);
const step = (conversationId: string) => {
	const id = addReceipt(ROOM, { conversationId, did: "Open", url: "https://bank.example.org", title: "Bank" });
	addReceiptPicture(ROOM, id, Buffer.from("picture"));
	return id;
};
const remove = fs.rmSync;
/** While `does` runs, another program holds this step's picture. */
function held(id: string, does: () => void): void {
	fs.rmSync = ((file: fs.PathLike, options?: fs.RmOptions) => {
		if (String(file).endsWith(`${id}.jpg`)) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
		remove(file, options);
	}) as typeof fs.rmSync;
	try { does(); } finally { fs.rmSync = remove; }
}

try {
	fs.mkdirSync(persistentAgentRootPath(ROOM), { recursive: true });
	const other = step("another"), ids = [step("one"), step("one"), step("one")];
	held(ids[1]!, () => assert.throws(() => forgetReceipts(ROOM, "one"), /EBUSY/));
	assert.deepEqual([named(), pictures().sort()], [[other, ids[1]], [other, ids[1]!].sort()]);
	forgetReceipts(ROOM, "one");
	assert.deepEqual([named(), pictures()], [[other], [other]]);
	console.log("ok a conversation's activity: a picture that is held is named until it is gone, the others go");

	held(other, () => assert.throws(() => forgetReceipts(ROOM), /EBUSY/));
	assert.deepEqual([named(), pictures()], [[other], [other]]);
	forgetReceipts(ROOM);
	assert.deepEqual([named(), pictures()], [[], []]);
	console.log("ok all activity: the same");

	const first = step("long");
	held(first, () => { for (let at = 0; at < 460; at += 1) step("long"); });
	assert.ok(named().length < 460 && named()[0] === first && pictures().length === named().length, "the oldest steps go, but for the held one");
	const last = step("long");
	assert.equal(named().at(-1), last);
	console.log("ok a held picture stops no new step");
	console.log("room browser activity gone smoke passed");
} finally {
	fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
