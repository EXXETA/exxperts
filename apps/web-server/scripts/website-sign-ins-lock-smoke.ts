// The website sign-ins a room keeps are locked with a key from the computer's
// key store (room-browser/sign-ins.ts), here a played one:
//
// - the file on disk shows no cookie, site or account, and opens only in its own room;
// - a file from before the lock is read as it is and locked, the others' too;
// - a key store that doesn't answer costs nothing kept: nothing is written over
//   or written open, and what was added meanwhile joins the rest once it answers;
// - a locked key store is only asked whether it is locked, as more would open a window;
// - a key that is gone gives a new one, and files of older keys go on opening;
// - without a key store the file is as it was before, for the person's account only.
//
// The room's real browser with a locked file is in room-browser-core-smoke.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-sign-ins-"));
process.env.HOME = process.env.USERPROFILE = home;
delete process.env.EXXPERTS_KEY_STORE;
const rooms = process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, "rooms");
process.once("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { forgetSignIns, keepSignIns, lockOlderSignIns, playKeyStore, readSignIns, signInsClosed, signInsUnwritten, siteOf, writeUnwritten } = await import("../src/room-browser/sign-ins.js");
const { playedKeyStore } = await import("./played-key-store.js");
const { defaultExxetaStateRoot } = await import("../src/persistent-room-workspace-policy.js");
const row = (text: string) => console.log(`✓ ${text}`);

const SECRET = "session-4711-secret";
const cookie = (name: string, domain = "corner.example", value = SECRET) => ({ name, value, domain, path: "/", expires: -1 });
const signIns = (...cookies: ReturnType<typeof cookie>[]) => ({ cookies, origins: [{ origin: "https://corner.example", localStorage: [{ name: "who", value: "Robin" }] }] });
const fileOf = (room: string) => path.join(rooms, room, "browser", "sign-ins.json");
const onDisk = (room: string) => fs.readFileSync(fileOf(room), "utf8");
const keyNote = path.join(defaultExxetaStateRoot(), "browser-sign-ins-key.json");
const makeRoom = (room: string, kept?: unknown) => {
	fs.mkdirSync(path.join(rooms, room, "browser"), { recursive: true });
	if (kept !== undefined) fs.writeFileSync(fileOf(room), JSON.stringify(kept));
};
const names = async (room: string) => {
	const kept = await readSignIns(room);
	return kept === "closed" || !kept ? kept : kept.cookies!.map((each) => each.name).sort();
};
const isLocked = (room: string) => JSON.parse(onDisk(room)).locked === 1 && ![SECRET, "corner.example", "Robin"].some((word) => onDisk(room).includes(word) || onDisk(room).includes(Buffer.from(word).toString("base64").slice(0, 8)));
// A new start of the app, with the same key store.
const restart = (store: ReturnType<typeof playedKeyStore>) => playKeyStore(store.options);

const store = playedKeyStore();
restart(store);
makeRoom("harbour");
await keepSignIns("harbour", signIns(cookie("one")));
assert.ok(isLocked("harbour"), onDisk("harbour"));
assert.deepEqual(await readSignIns("harbour"), signIns(cookie("one")));
if (process.platform !== "win32") for (const file of [fileOf("harbour"), keyNote]) assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
for (const key of store.kept.values()) assert.ok(!onDisk("harbour").includes(key) && !fs.readFileSync(keyNote, "utf8").includes(key), "the key lies in a file");
store.asked.length = 0;
await keepSignIns("harbour", signIns(cookie("one"), cookie("two")));
assert.deepEqual(await names("harbour"), ["one", "two"]);
assert.deepEqual(store.asked, [], "the key store is asked again though the key is known");
restart(store);
assert.deepEqual(await names("harbour"), ["one", "two"]);
assert.equal(store.asked.filter((action) => action === "store").length, 0, "a new start makes a new key");
row("sign-ins are locked, and open after a new start with one question to the key store");

makeRoom("garden");
fs.copyFileSync(fileOf("harbour"), fileOf("garden"));
assert.equal(await readSignIns("garden"), undefined, "another room opens them");
const changed = JSON.parse(onDisk("harbour"));
changed.data = `${changed.data[0] === "A" ? "B" : "A"}${changed.data.slice(1)}`;
fs.writeFileSync(fileOf("garden"), JSON.stringify(changed));
assert.equal(await readSignIns("garden"), undefined);
fs.writeFileSync(fileOf("garden"), "{ cut sh");
assert.equal(await readSignIns("garden"), undefined);
await keepSignIns("garden", signIns(cookie("new")));
assert.deepEqual(await names("garden"), ["new"]);
row("a file of another room, a changed one and a damaged one open nothing, and cost only a new sign-in");

makeRoom("reading", signIns(cookie("older")));
makeRoom("pottery", signIns(cookie("older")));
makeRoom("empty");
assert.deepEqual(await names("reading"), ["older"], "a file from before the lock signs the room out");
assert.equal(await lockOlderSignIns((room) => room === "pottery"), true);
assert.ok(isLocked("reading") && !isLocked("pottery"), "a room at work writes its own");
assert.deepEqual([await names("reading"), await names("pottery")], [["older"], ["older"]]);
assert.equal(fs.existsSync(fileOf("empty")), false);
row("files from before the lock keep every sign-in and are locked");

{
	// Locked, or waiting for an answer in a window of its own.
	restart(store);
	const before = onDisk("harbour");
	store.odd = () => ({ code: 1, out: "" });
	assert.equal(await readSignIns("harbour"), "closed");
	assert.equal(signInsClosed("harbour"), true);
	const asked = store.asked.length;
	assert.equal(await readSignIns("harbour"), "closed");
	assert.equal(store.asked.length, asked, "a silent key store is asked at every look");
	await keepSignIns("harbour", signIns(cookie("meanwhile")), new Set());
	assert.equal(onDisk("harbour"), before, "what couldn't be opened is written over");
	makeRoom("evening");
	await keepSignIns("evening", signIns(cookie("one")));
	assert.equal(fs.existsSync(fileOf("evening")), false, "sign-ins are written open though this computer locks them");
	assert.equal(signInsClosed("evening"), true);
	// It answers again while the browser is still open: that one knows only what was added.
	store.odd = null;
	restart(store);
	await keepSignIns("harbour", signIns(cookie("meanwhile"), cookie("two", "corner.example", "newer")), new Set());
	assert.deepEqual(await names("harbour"), ["meanwhile", "one", "two"]);
	assert.equal(((await readSignIns("harbour")) as any).cookies.find((each: any) => each.name === "two").value, "newer");
	assert.equal(signInsClosed("harbour"), false);
	row("a key store that doesn't answer loses nothing: the old sign-ins and the new ones come together once it does");
}

{
	restart(store);
	store.locked = true;
	store.asked.length = 0;
	const before = onDisk("harbour");
	assert.equal(await readSignIns("harbour"), "closed");
	await keepSignIns("harbour", signIns(cookie("meanwhile")), new Set());
	assert.equal(await lockOlderSignIns(() => false), false);
	assert.equal(onDisk("harbour"), before);
	assert.deepEqual(store.asked, [], "a locked key store is asked for more, which opens its window");
	store.locked = false;
	restart(store);
	assert.deepEqual(await names("harbour"), ["meanwhile", "one", "two"]);
	row("a locked key store is never asked for the key, so no window opens, and the sign-ins wait");
}

{
	// A full disk, played by a file where the folder should be.
	restart(store);
	const folder = path.dirname(fileOf("quay"));
	fs.mkdirSync(path.dirname(folder), { recursive: true });
	fs.writeFileSync(folder, "");
	await assert.rejects(keepSignIns("quay", signIns(cookie("new"))));
	assert.deepEqual([signInsUnwritten("quay"), await names("quay")], [true, ["new"]], "a browser opened now has it");
	await writeUnwritten();
	assert.equal(signInsUnwritten("quay"), true);
	fs.rmSync(folder);
	await writeUnwritten();
	assert.deepEqual([signInsUnwritten("quay"), isLocked("quay"), await names("quay")], [false, true, ["new"]]);
	fs.rmSync(folder, { recursive: true });
	fs.writeFileSync(folder, "");
	await assert.rejects(keepSignIns("quay", signIns(cookie("newer"))));
	fs.rmSync(folder);
	const again = writeUnwritten();
	forgetSignIns("quay");
	await again;
	assert.deepEqual([signInsUnwritten("quay"), await names("quay")], [false, undefined], "signed out, nothing of it is written");
	row("what a full disk refuses stays with the browser and is written once there is room, but not after a sign-out");
}

{
	// Silent for one question only: no new key may take the place of what is still there.
	restart(store);
	let silent = 1;
	store.odd = (action) => (action === "lookup" && silent-- > 0 ? { late: true } : undefined);
	assert.equal(await readSignIns("harbour"), "closed");
	const keys = store.kept.size;
	await keepSignIns("harbour", signIns(cookie("later")), new Set());
	store.odd = null;
	assert.equal(store.kept.size, keys, "a new key was made");
	assert.deepEqual(await names("harbour"), ["later", "meanwhile", "one", "two"]);
	row("a key store that was silent once is asked again before anything is written over");
}

{
	// Signed in anew while the older sign-in was closed, and out again: the older one stays away, and only that site's.
	const older = () => signIns(cookie("session", ".shop.example"), cookie("remember", "accounts.shop.example"), cookie("session", "bank.example"));
	for (const [host, site] of [["www.shop.example", "shop.example"], [".shop.example", "shop.example"], ["a.b.shop.co.uk", "shop.co.uk"], ["www.quorvale.ch", "quorvale.ch"], ["localhost", "localhost"], ["127.0.0.1", "127.0.0.1"]]) assert.equal(siteOf(host!), site);
	const has = async (room: string) => ((await readSignIns(room)) as any).cookies.map((each: any) => each.domain).sort();
	const meanwhile = new Set([siteOf("www.shop.example")]);
	makeRoom("market");
	restart(store);
	await keepSignIns("market", older());
	// The key is back while the browser is still open; signing out comes after a first time of keeping, too.
	await keepSignIns("market", signIns(cookie("session", ".shop.example", "again")), meanwhile);
	assert.deepEqual(await has("market"), [".shop.example", "bank.example"]);
	await keepSignIns("market", { cookies: [], origins: [] }, meanwhile);
	assert.deepEqual(await has("market"), ["bank.example"]);
	// The key is back only for the next browser.
	await keepSignIns("market", older());
	restart(store);
	store.odd = () => ({ code: 1, out: "" });
	assert.equal(await readSignIns("market"), "closed");
	const lay = onDisk("market");
	await keepSignIns("market", { cookies: [], origins: [] }, meanwhile);
	assert.equal(onDisk("market"), lay);
	store.odd = null;
	restart(store);
	assert.deepEqual(await has("market"), ["bank.example"], "a sign-out is undone by the older sign-in");
	const note = path.join(rooms, "market", "browser", "opened-meanwhile.json");
	assert.ok(fs.existsSync(note));
	// From then on the site is like any other.
	await keepSignIns("market", older());
	assert.equal(fs.existsSync(note), false);
	assert.deepEqual(await has("market"), [".shop.example", "accounts.shop.example", "bank.example"]);
	row("signing out of a site while the older sign-ins were closed wins over them, now and after a new start");
}

{
	// Its entry was deleted by hand, or the data came from another computer.
	const [older] = store.kept.keys();
	const key = store.kept.get(older!)!;
	store.kept.clear();
	restart(store);
	assert.equal(await readSignIns("harbour"), "closed");
	await keepSignIns("harbour", signIns(cookie("anew")), new Set());
	assert.deepEqual(await names("harbour"), ["anew"]);
	assert.equal(await readSignIns("reading"), "closed");
	store.kept.set(older!, key);
	restart(store);
	assert.deepEqual([await names("harbour"), await names("reading")], [["anew"], ["older"]], "each file opens with its own key");
	row("a key that is gone gives a new one, and a file of the older key opens again when that is back");
}

forgetSignIns("harbour");
assert.equal(fs.existsSync(fileOf("harbour")), false);
assert.equal(await readSignIns("harbour"), undefined);
fs.rmSync(path.join(rooms, "garden"), { recursive: true });
await keepSignIns("garden", signIns(cookie("one")));
assert.equal(fs.existsSync(path.join(rooms, "garden")), false, "a deleted room is made again");
row("forgotten sign-ins are gone, and a deleted room isn't made again");

{
	fs.rmSync(keyNote);
	const none = playedKeyStore();
	none.odd = () => ({ missing: true });
	restart(none);
	makeRoom("plain");
	await keepSignIns("plain", signIns(cookie("one")));
	assert.deepEqual(JSON.parse(onDisk("plain")), signIns(cookie("one")));
	assert.deepEqual(await names("plain"), ["one"]);
	if (process.platform !== "win32") assert.equal(fs.statSync(fileOf("plain")).mode & 0o777, 0o600);
	assert.equal(await lockOlderSignIns(() => false), false);
	assert.equal(fs.existsSync(keyNote), false);
	restart(store);
	await keepSignIns("plain", signIns(cookie("one")));
	assert.ok(isLocked("plain"), "locked once there is a key store");
	row("without a key store the file is as before, only for the person's account, and is locked once there is one");
}
console.log("Website sign-ins lock smoke passed.");
