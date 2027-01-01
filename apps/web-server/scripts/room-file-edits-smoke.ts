// A text of a room's folders that the person changes themselves beside the chat (room-file-edits.ts), driven through its
// routes, in-process.
//
// E1  the text comes with its version, a save over that version is in the file, and nothing else about the file changed
// E2  the room or another program saved meanwhile: nothing is written, and the answer holds the text as it is now
// E3  the saves of one go are one earlier version, the next go is another, and a text let go for the file's own is kept
// E4  a save cut off in the middle, wherever the cut is, is finished when the file is next opened; one saved since
//     by another program or on purpose stays, also an empty one; a note is kept until the file is whole or needs nothing
// E5  a kind that is no text, a text in another alphabet's old code and one too long are refused with words for the person
// E6  a link, a closed name, a path outside and a folder only read are refused, for reading and for saving
// E7  a paired device, another page and a request without the page's mark reach none of it
// E8  a save sent twice is one save, a save with no room on the disk or torn on its way changes nothing
// E9  a chat file is changed the same way, keeps what it was, goes back, and takes its versions along to another name and out
// E10 a phone with full access may change a chat file, one that only looks may not even read it so, and a shared server has none of it
// E11 another program saves while the note is on its way to the disk, in place or by renaming, also as the last byte is written: its file stays, and nothing says "saved"
// E12 going back names the newest version the person saw, and is refused once the file is another; a page that names none goes on
// E13 a save that kept no earlier version says so
// E15 chosen over what somebody else saved, a text is written only once that is kept, or the person knows that it can't be
// E16 a save that couldn't be written stands among the versions no more
// E17 the room's write tool makes no document and no picture out of words, puts none over one, and writes over what the
//     person changed only once it has read that; a write that fails leaves the file as it was
// E14 at a person's computer the room's own tools never change a chat file, so none is changed without a version
//
// It plants folders in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`file edits smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-file-edits`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { versionBytes, versionsOf } = await import("../src/room-file-versions.js");
const { finishCutSave, savedInPart } = await import("../src/room-file-edits.js");
const { TEXT_EDITED_MAX_CHARS } = await import("../src/room-folder-shapes.js");
const { settleRoom } = await import("../src/room-settle.js");
const { createPersistentRoomWorkspaceTools, openedWithoutAsking } = await import("../src/persistent-room-workspace-tools.js");
const shelfModule = await import("../src/persistent-room-shelf.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
await import("../src/room-files-routes.js");
await import("../src/remote-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
app.addHook("onRequest", async (req) => {
	const device = req.headers["x-smoke-device"];
	if (device === "full" || device === "read-only") (req as any).exxRemoteDevice = { id: "smoke-device", capability: device };
});

const ok = (what: string) => console.log(`  ok   ${what}`);
const folder = path.join(home, "Harbour Survey");
fs.mkdirSync(folder, { recursive: true });
const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Harbour", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: path.resolve(import.meta.dirname, "../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Harbour", source: "manual" }));
const policy = () => policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)!;
const at = (name: string) => path.join(folder, name);
const words = (name: string) => fs.readFileSync(at(name), "utf-8");
const idOf = (text: string | Buffer) => crypto.createHash("sha256").update(text).digest("hex");
const real = (name: string) => fs.realpathSync(at(name));

const PAGE = { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" };
const url = `/api/persistent-agents/${roomId}/folder/text`;
const read = (file: string, headers: Record<string, string> = {}) => app.inject({ method: "GET", url: `${url}?${new URLSearchParams({ path: file })}`, headers: { ...PAGE, ...headers } });
const save = (file: string, body: Record<string, unknown>, headers: Record<string, string> = {}) => app.inject({ method: "POST", url, headers: { ...PAGE, ...headers }, payload: { path: file, ...body } });
const ONE = "0123456789abcdef", TWO = "fedcba9876543210";
const byOf = (name: string) => versionsOf(roomId, real(name)).map((each) => each.by);

try {
	const first = "# Plan\r\n\r\nStart at nine\r\n";
	fs.writeFileSync(at("plan.md"), first, { mode: 0o640 });
	const inode = fs.statSync(at("plan.md")).ino;
	const opened = await read(at("plan.md"));
	assert.deepEqual([opened.statusCode, opened.json(), opened.headers["cache-control"]], [200, { version: idOf(first), text: first }, "no-store"]);
	const second = first.replace("nine", "ten");
	const saved = await save(at("plan.md"), { from: idOf(first), text: second, editing: ONE });
	assert.deepEqual([saved.statusCode, saved.json().version, words("plan.md")], [200, idOf(second), second]);
	const stat = fs.statSync(at("plan.md"));
	assert.equal(stat.ino, inode, "the same file, not another in its place");
	if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o640);
	assert(!savedInPart(roomId), "no note is left of a save that ended");
	ok("E1 a save over the version the page had");

	fs.writeFileSync(at("plan.md"), "# Plan of the room\n");
	const late = await save(at("plan.md"), { from: idOf(second), text: "# Mine\n", editing: ONE });
	assert.deepEqual([late.statusCode, late.json().code, late.json().now, words("plan.md")], [409, "changed_meanwhile", { version: idOf("# Plan of the room\n"), text: "# Plan of the room\n" }, "# Plan of the room\n"]);
	ok("E2 a file that is another by now is never written over");

	fs.writeFileSync(at("notes.txt"), "one\n");
	let from = idOf("one\n");
	for (const text of ["one t\n", "one tw\n", "one two\n"]) from = (await save(at("notes.txt"), { from, text, editing: ONE })).json().version;
	const kept = versionsOf(roomId, real("notes.txt"));
	assert.deepEqual(kept.map((each) => String(versionBytes(roomId, real("notes.txt"), each.id))), ["one\n", "one two\n"], "one go is one change");
	from = (await save(at("notes.txt"), { from, text: "one two three\n", editing: TWO })).json().version;
	assert.deepEqual(byOf("notes.txt"), ["person", "person", "person"], "the next go is a change of its own");
	const aside = await save(at("notes.txt"), { from: idOf("one two\n"), text: "let go\n", editing: TWO, aside: true });
	assert.deepEqual([aside.statusCode, words("notes.txt")], [200, "one two three\n"], "the file keeps its own text");
	assert(versionsOf(roomId, real("notes.txt")).some((each) => String(versionBytes(roomId, real("notes.txt"), each.id)) === "let go\n"), "and the other one is among its versions");
	const stands = versionsOf(roomId, real("notes.txt")).at(-1)!;
	assert.deepEqual([stands.id, stands.by, stands.stayed?.by], [idOf("one two three\n"), "back", "person"], "the list still tells whose the file's own text is");
	ok("E3 one go at a file is one earlier version, and a text let go is kept");

	const notes = path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-saving"), note = path.join(notes, `${idOf(path.join(fs.realpathSync(folder), "long.txt")).slice(0, 32)}.json`);
	const cut = (was: string, will: string, now: string | null, since = 0) => {
		if (now === null) fs.rmSync(at("long.txt"), { force: true });
		else fs.writeFileSync(at("long.txt"), now);
		fs.mkdirSync(notes, { recursive: true });
		fs.writeFileSync(note, JSON.stringify({ path: path.join(fs.realpathSync(folder), "long.txt"), at: Date.now(), before: Buffer.from(was).toString("base64"), after: Buffer.from(will).toString("base64") }));
		if (since) fs.utimesSync(at("long.txt"), new Date(Date.now() + since), new Date(Date.now() + since));
	};
	const short = `${"a".repeat(6_000)}\nend\n`, long = `${"b".repeat(9_000)}\nnew end\n`;
	for (const [was, will] of [[short, long], [long, short], [short, short.replaceAll("a", "c")]] as const) {
		const upTo = (at: number) => will.slice(0, at) + was.slice(at);
		const size = Math.max(was.length, will.length);
		for (const now of [was, upTo(4_096), upTo(4_099), upTo(1), upTo(will.length - 1), upTo(will.length), will, was.slice(0, 512) + upTo(size).slice(512, 1_024) + was.slice(1_024), ...(will.length > was.length ? [`${was}${"\0".repeat(will.length - was.length)}`, upTo(7_777)] : [])]) {
			cut(was, will, now);
			assert.equal((await read(at("long.txt"))).json().text, will, `the save is finished (${was.length} to ${will.length}, ${now.length} there)`);
			assert.deepEqual([words("long.txt") === will, savedInPart(roomId)], [true, false]);
		}
		for (const now of ["", "saved by another program since\n", will.slice(0, 4_096), upTo(4_096).replace("end", "End"), `${was}more`]) {
			cut(was, will, now);
			assert.equal((await read(at("long.txt"))).json().text, now, "what no cut save leaves stays");
			assert.deepEqual([words("long.txt") === now, savedInPart(roomId)], [true, false]);
		}
	}
	for (const [was, will, now] of [["", long, ""], [short, long, short]] as const) {
		cut(was, will, now, 10 * 60_000);
		assert.equal((await read(at("long.txt"))).json().text, now, "made so again on purpose long after the cut, it stays");
	}
	cut(short, long, short);
	fs.writeFileSync(note, '{"path":"');
	finishCutSave(policy());
	assert.deepEqual([words("long.txt"), savedInPart(roomId)], [short, false], "a torn note changes nothing");

	const halfway = long.slice(0, 5_000) + short.slice(5_000), disk = fs.statfsSync, write = fs.writeSync;
	const full = () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); };
	for (const [fail, mend] of [[() => { fs.statfsSync = ((..._: unknown[]) => ({ bavail: 1, bsize: 4096 })) as never; }, () => { fs.statfsSync = disk; }], [() => { fs.writeSync = full as never; }, () => { fs.writeSync = write; }]] as const) {
		cut(short, long, halfway);
		fail();
		try {
			const answer = await read(at("long.txt"));
			assert.deepEqual([answer.statusCode, answer.json().code, words("long.txt") === halfway, savedInPart(roomId)], [409, "no_space", true, true], "without room the damaged file isn't shown as somebody's text, and its note stays");
		} finally {
			mend();
		}
		assert.deepEqual([(await read(at("long.txt"))).json().text === long, savedInPart(roomId)], [true, false], "finished once there is room");
	}
	cut(short, long, halfway);
	fs.writeFileSync(at("other.txt"), "one\n");
	const open = fs.openSync;
	fs.openSync = ((file: string, ...more: unknown[]) => { if (String(file).endsWith("long.txt")) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return (open as any)(file, ...more); }) as never;
	try {
		assert.equal((await save(at("other.txt"), { from: idOf("one\n"), text: "two\n", editing: ONE })).statusCode, 200);
	} finally {
		fs.openSync = open;
	}
	assert.deepEqual([fs.readdirSync(notes), (await read(at("long.txt"))).json().text === long], [[path.basename(note)], true], "another file's save leaves the note alone");

	fs.writeFileSync(at("long.txt"), short);
	let bytesLeft = 3_000;
	const its = fs.statSync(at("long.txt")).ino;
	fs.writeSync = ((fd: number, bytes: Buffer, from: number, length: number, to: number) => {
		if (fs.fstatSync(fd).ino !== its) return write(fd, bytes, from, length, to);
		if (bytesLeft === 0) return full();
		const some = Math.min(bytesLeft, length);
		bytesLeft -= some;
		return write(fd, bytes, from, some, to);
	}) as never;
	try {
		const answer = await save(at("long.txt"), { from: idOf(short), text: long, editing: ONE });
		assert.deepEqual([answer.statusCode, answer.json().error], [409, "There isn't enough space on this disk."]);
	} finally {
		fs.writeSync = write;
	}
	assert.deepEqual([words("long.txt") === long.slice(0, 3_000) + short.slice(3_000), savedInPart(roomId)], [true, true]);
	settleRoom(roomId);
	assert.deepEqual([words("long.txt") === long, savedInPart(roomId)], [true, false], "a save that failed halfway is finished by the room's next look");

	cut(short, long, halfway);
	fs.renameSync(folder, `${folder} away`);
	finishCutSave(policy());
	assert(savedInPart(roomId), "its disk is away: the note waits");
	fs.renameSync(`${folder} away`, folder);
	finishCutSave(policy());
	assert.deepEqual([words("long.txt") === long, savedInPart(roomId)], [true, false]);
	cut(short, long, null);
	finishCutSave(policy());
	assert.deepEqual([fs.existsSync(at("long.txt")), savedInPart(roomId)], [false, false], "a deleted file is not made again, and its words don't stay in the note");
	ok("E4 a save that was cut off is finished, and nobody else's is touched");

	fs.writeFileSync(at("table.xlsx"), "no table");
	fs.writeFileSync(at("page.rtf"), "{\\rtf1 hi}");
	fs.writeFileSync(at("sums.csv"), "Boat;50\n");
	fs.writeFileSync(at("page.html"), "<p>hi</p>");
	fs.writeFileSync(at("quay.json"), "{}");
	fs.writeFileSync(at("old.txt"), Buffer.from([0x47, 0x72, 0xfc, 0xdf, 0x65]));
	fs.writeFileSync(at("large.txt"), "x".repeat(TEXT_EDITED_MAX_CHARS + 1));
	fs.writeFileSync(at("photo.png"), "no picture");
	for (const name of ["table.xlsx", "page.rtf", "sums.csv", "page.html", "quay.json", "old.txt", "large.txt", "photo.png"]) {
		const bytes = fs.readFileSync(at(name));
		for (const answer of [await read(at(name)), await save(at(name), { from: idOf(bytes), text: "x".repeat(TEXT_EDITED_MAX_CHARS + 1), editing: ONE })]) {
			assert.deepEqual([answer.statusCode < 500 && answer.statusCode >= 400, answer.json().code, answer.json().error], [true, "not_editable", "This file can't be changed here. Open it in its own program."], name);
		}
		assert(fs.readFileSync(at(name)).equals(bytes), name);
	}
	assert.equal((await save(at("notes.txt"), { from, text: "a\0b", editing: ONE })).json().code, "not_editable");
	ok("E5 what can't come back the same is not opened for writing");

	const outside = path.join(home, "outside.txt"), onlyRead = path.join(home, "Archive");
	fs.writeFileSync(outside, "outside\n");
	fs.mkdirSync(onlyRead);
	fs.writeFileSync(path.join(onlyRead, "old.txt"), "old\n");
	fs.writeFileSync(at(".env"), "SECRET=1\n");
	if (process.platform !== "win32") fs.symlinkSync(outside, at("link.txt"));
	saveAlsoAllowedFolders(roomId, [{ path: onlyRead, access: "read" }]);
	for (const file of [outside, at(".env"), path.join(onlyRead, "old.txt"), at("../outside.txt"), at("not there.txt"), folder, ...(process.platform === "win32" ? [] : [at("link.txt")])]) {
		for (const answer of [await read(file), await save(file, { from: idOf("outside\n"), text: "taken\n", editing: ONE }), await save(file, { from: idOf("old\n"), text: "taken\n", editing: ONE, aside: true })]) {
			assert(answer.statusCode >= 400 && answer.statusCode < 500, `${file}: ${answer.statusCode} ${answer.body}`);
			assert(!/SECRET|"text"/.test(answer.body), `${file} says nothing of what is in it`);
		}
	}
	assert.deepEqual([fs.readFileSync(outside, "utf-8"), fs.readFileSync(path.join(onlyRead, "old.txt"), "utf-8"), words(".env"), fs.existsSync(at("not there.txt"))], ["outside\n", "old\n", "SECRET=1\n", false]);
	ok("E6 nothing outside what the room may change is opened or written");

	const now = words("notes.txt");
	for (const headers of <Record<string, string>[]>[{ "x-smoke-device": "full" }, { "x-smoke-device": "read-only" }, { "x-exxperts-local-action": "" }, { origin: "https://evil.example" }]) {
		assert.equal((await read(at("notes.txt"), headers)).statusCode, 403, JSON.stringify(headers));
		assert.equal((await save(at("notes.txt"), { from: idOf(now), text: "taken\n", editing: ONE }, headers)).statusCode, 403, JSON.stringify(headers));
	}
	assert.equal(words("notes.txt"), now);
	ok("E7 only the app's own page at the computer");

	const mtime = fs.statSync(at("notes.txt")).mtimeMs, count = byOf("notes.txt").length;
	const again = await save(at("notes.txt"), { from: idOf("long gone"), text: now, editing: TWO });
	assert.deepEqual([again.statusCode, again.json().version, fs.statSync(at("notes.txt")).mtimeMs, byOf("notes.txt").length], [200, idOf(now), mtime, count], "what is there already isn't written again");
	for (const body of [{ text: "x", editing: ONE }, { from: idOf(now), editing: ONE }, { from: idOf(now), text: "x", editing: "../x" }, { from: idOf(now), text: 5, editing: ONE }]) assert.equal((await save(at("notes.txt"), body)).statusCode, 400);
	const statfs = fs.statfsSync;
	fs.statfsSync = ((..._: unknown[]) => ({ bavail: 1, bsize: 4096 })) as never;
	try {
		const full = await save(at("notes.txt"), { from: idOf(now), text: "more\n", editing: TWO });
		assert.deepEqual([full.statusCode >= 400, full.json().error], [true, "There isn't enough space on this disk."]);
	} finally {
		fs.statfsSync = statfs;
	}
	assert.deepEqual([words("notes.txt"), savedInPart(roomId)], [now, false]);
	ok("E8 a save sent twice, a torn one and a full disk change nothing");

	const chatUrl = (name: string, what: string) => `/api/persistent-agents/${roomId}/files/${encodeURIComponent(name)}/${what}`;
	const chat = (method: "GET" | "POST", name: string, what: string, payload?: Record<string, unknown>, headers: Record<string, string> = {}) => app.inject({ method, url: chatUrl(name, what), headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...headers }, ...(payload ? { payload } : {}) });
	const upload = (filename: string, text: string) => app.inject({ method: "POST", url: `/api/persistent-agents/${roomId}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { filename, contentBase64: Buffer.from(text).toString("base64") } });
	const shelf = shelfModule.persistentRoomShelfDirPath(roomId);
	const inChat = (name: string) => fs.readFileSync(path.join(shelf, name), "utf-8");
	const LIST = "Lista 1.md", was = "* bread\r\n* milk\r\n", is = "* bread\r\n* oat milk\r\n";
	assert.equal((await upload(LIST, was)).statusCode, 200);
	const looked = await chat("GET", LIST, "text");
	assert.deepEqual([looked.statusCode, looked.json()], [200, { version: idOf(was), text: was }]);
	assert.deepEqual((await chat("GET", LIST, "versions")).json().versions, [], "a file nobody changed has no versions");
	const wrote = await chat("POST", LIST, "text", { from: idOf(was), text: is, editing: ONE });
	assert.deepEqual([wrote.statusCode, wrote.json().version, inChat(LIST)], [200, idOf(is), is]);
	assert.deepEqual(fs.readdirSync(shelf).filter((name) => name !== LIST), [], "nothing else lies beside it");
	const tooLate = await chat("POST", LIST, "text", { from: idOf(was), text: "* nothing\r\n", editing: TWO });
	assert.deepEqual([tooLate.statusCode, tooLate.json().now, inChat(LIST)], [409, { version: idOf(is), text: is }, is]);
	const listKept = (await chat("GET", LIST, "versions")).json().versions as { id: string; by: string }[];
	assert.deepEqual(listKept.map((each) => [each.id, each.by]), [[idOf(was), "person"], [idOf(is), "person"]]);
	assert.deepEqual((await chat("GET", LIST, `version?version=${idOf(was)}&words=1`)).json().lines, was.split(/\r?\n/));
	const bytes = await chat("GET", LIST, `version?version=${idOf(was)}`);
	assert.deepEqual([bytes.body, bytes.headers["content-disposition"], /sandbox/.test(String(bytes.headers["content-security-policy"]))], [was, "attachment", true]);
	assert.equal((await chat("POST", LIST, "version", { version: idOf("never") })).statusCode, 404);
	const back = await chat("POST", LIST, "version", { version: idOf(was) });
	assert.deepEqual([back.statusCode, back.json(), inChat(LIST)], [200, { from: idOf(is) }, was]);
	assert.equal((await chat("POST", LIST, "rename", { newName: "Shopping.md" })).statusCode, 200);
	assert.equal((await chat("GET", "Shopping.md", "versions")).json().versions.length, 3, "another name keeps them");
	assert.equal((await chat("GET", LIST, "text")).statusCode, 404);
	const gone = (await chat("POST", "Shopping.md", "delete")).json();
	assert.equal((await app.inject({ method: "POST", url: chatUrl(gone.token, "delete/commit"), headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: gone })).statusCode, 200);
	assert.equal(versionsOf(roomId, path.join(shelf, "Shopping.md")).length, 0, "deleted for good, nothing of it is kept");
	for (const name of ["page.rtf"]) {
		await upload(name, "a,1\n");
		const refused = await chat("GET", name, "text");
		assert.deepEqual([refused.statusCode, refused.json().code], [409, "not_editable"]);
		assert.equal((await chat("POST", name, "text", { from: idOf("a,1\n"), text: "b", editing: ONE })).statusCode, 409);
	}
	for (const name of ["..%2F..%2Fmemory.md", ".hidden.md", "../notes.md", "not there.md"]) assert.equal((await chat("GET", name, "text")).statusCode, 404, name);
	if (process.platform !== "win32") {
		fs.symlinkSync(outside, path.join(shelf, "linked.txt"));
		assert.deepEqual([(await chat("GET", "linked.txt", "text")).statusCode, (await chat("POST", "linked.txt", "text", { from: idOf("outside\n"), text: "taken\n", editing: ONE })).statusCode, fs.readFileSync(outside, "utf-8")], [404, 404, "outside\n"]);
	}
	ok("E9 a chat file goes the same way, with its versions");

	/** Another program's save, made as the first call of `name` that `when` picks returns. */
	const during = async <T>(name: "renameSync" | "fsyncSync" | "writeFileSync", when: (...args: any[]) => boolean, act: () => void, run: () => Promise<T>): Promise<T> => {
		const real = (fs as any)[name];
		let done = false;
		(fs as any)[name] = (...args: any[]) => {
			const answer = real(...args);
			if (!done && when(...args)) { done = true; act(); }
			return answer;
		};
		try {
			return await run();
		} finally {
			(fs as any)[name] = real;
			assert(done, `nothing happened at ${name}`);
		}
	};
	const noteLands = (_: string, to: string) => String(to).startsWith(notes), beside = at("beside.tmp");
	const meet = "we meet at 9\n", mineIs = "we meet at 8\n", theirs = "we meet at 7\n";
	const byRenaming = () => { fs.renameSync(at("meet.txt"), at("meet.txt~")); fs.writeFileSync(beside, theirs); fs.renameSync(beside, at("meet.txt")); };
	const inPlace = () => {
		const { atime, mtime } = fs.statSync(at("meet.txt"));
		fs.writeFileSync(at("meet.txt"), theirs);
		fs.utimesSync(at("meet.txt"), atime, mtime);
	};
	const renames: [string, () => void][] = [["in place", () => fs.writeFileSync(at("meet.txt"), theirs)], ["in place, in the same moment", inPlace], ["by renaming", byRenaming]];
	for (const [how, act] of renames) {
		fs.writeFileSync(at("meet.txt"), meet);
		fs.utimesSync(at("meet.txt"), 1_700_000_000, 1_700_000_000);
		const answer = await during("renameSync", noteLands, act, () => save(at("meet.txt"), { from: idOf(meet), text: mineIs, editing: ONE }));
		assert.deepEqual([answer.statusCode, answer.json().code, words("meet.txt"), savedInPart(roomId)], [409, "file_changed", theirs, false], how);
		if (act === byRenaming) assert.equal(words("meet.txt~"), meet, "what it put aside is not written into");
		const next = await save(at("meet.txt"), { from: idOf(meet), text: mineIs, editing: ONE });
		assert.deepEqual([next.statusCode, next.json().now?.text], [409, theirs], "the page's next try gets the other text");
	}
	for (const [how, act, said] of [["another by its name", byRenaming, "This file was just saved again. Try once more."], ["gone", () => fs.rmSync(at("meet.txt")), "This file isn't there any more."]] as const) {
		fs.writeFileSync(at("meet.txt"), meet);
		let flushed = 0;
		const isTheFile = (fd: number) => { try { return fs.fstatSync(fd).ino === fs.statSync(at("meet.txt")).ino && (flushed += 1) === 1; } catch { return false; } };
		const answer = await during("fsyncSync", isTheFile, act, () => save(at("meet.txt"), { from: idOf(meet), text: mineIs, editing: ONE }));
		assert.deepEqual([answer.statusCode, answer.json().error, savedInPart(roomId)], [409, said, false], how);
	}
	await upload("race.md", meet);
	const chatRace = await during("writeFileSync", (_, bytes) => String(bytes) === mineIs, () => { fs.writeFileSync(path.join(shelf, "race.md"), "longer than before\n"); }, () => chat("POST", "race.md", "text", { from: idOf(meet), text: mineIs, editing: ONE }));
	assert.deepEqual([chatRace.statusCode, chatRace.json().code, inChat("race.md"), fs.readdirSync(shelf).filter((name) => name.startsWith("."))], [409, "file_changed", "longer than before\n", []]);
	ok("E11 another program's save in the last moment stays, and nothing says saved");

	const versionUrl = `/api/persistent-agents/${roomId}/folder/version`;
	const goBack = (file: string, body: Record<string, unknown>) => app.inject({ method: "POST", url: versionUrl, headers: PAGE, payload: { path: file, ...body } });
	fs.writeFileSync(at("trip.md"), "one\n");
	await save(at("trip.md"), { from: idOf("one\n"), text: "two\n", editing: ONE });
	fs.writeFileSync(at("trip.md"), "three\n");
	const old = await goBack(at("trip.md"), { version: idOf("one\n"), seen: idOf("two\n") });
	assert.deepEqual([old.statusCode, old.json(), words("trip.md")], [409, { error: "This file was changed again after this list was made. Look at the newest change, then try once more.", code: "file_changed" }, "three\n"]);
	assert.deepEqual([(await goBack(at("trip.md"), { version: idOf("one\n"), seen: idOf("three\n") })).statusCode, words("trip.md")], [200, "one\n"]);
	assert.deepEqual([(await goBack(at("trip.md"), { version: idOf("three\n") })).statusCode, words("trip.md")], [200, "three\n"], "a page from before it was sent");
	await upload("trip.md", "one\n");
	await chat("POST", "trip.md", "text", { from: idOf("one\n"), text: "two\n", editing: ONE });
	await chat("POST", "trip.md", "text", { from: idOf("two\n"), text: "three\n", editing: TWO });
	const oldChat = await chat("POST", "trip.md", "version", { version: idOf("one\n"), seen: idOf("two\n") });
	assert.deepEqual([oldChat.statusCode, oldChat.json().code, inChat("trip.md")], [409, "file_changed", "three\n"]);
	assert.deepEqual([(await chat("POST", "trip.md", "version", { version: idOf("one\n"), seen: idOf("three\n") })).statusCode, inChat("trip.md")], [200, "one\n"]);
	ok("E12 a list out of date takes no newer change away");

	assert.equal("kept" in (await save(at("trip.md"), { from: idOf("three\n"), text: "four\n", editing: ONE })).json(), false, "a save with its version says nothing of it");
	const index = path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-versions", "index.json");
	fs.renameSync(index, `${index}.away`);
	fs.mkdirSync(index);
	const bare = await save(at("trip.md"), { from: idOf("four\n"), text: "five\n", editing: ONE });
	const bareChat = await chat("POST", "trip.md", "text", { from: idOf("one\n"), text: "five\n", editing: ONE });
	fs.rmdirSync(index);
	fs.renameSync(`${index}.away`, index);
	assert.deepEqual([bare.statusCode, bare.json().kept, words("trip.md"), bareChat.statusCode, bareChat.json().kept, inChat("trip.md")], [200, false, "five\n", 200, false, "five\n"]);
	ok("E13 a save without an earlier version says so");

	fs.renameSync(index, `${index}.away`);
	fs.mkdirSync(index);
	const over = await save(at("trip.md"), { from: idOf("five\n"), text: "mine\n", editing: TWO, over: true });
	const overChat = await chat("POST", "trip.md", "text", { from: idOf("five\n"), text: "mine\n", editing: TWO, over: true });
	assert.deepEqual([over.statusCode, over.json().code, words("trip.md"), overChat.statusCode, overChat.json().code, inChat("trip.md")], [409, "not_kept", "five\n", 409, "not_kept", "five\n"], "nothing is written while the other one would be lost");
	const anyway = await save(at("trip.md"), { from: idOf("five\n"), text: "mine\n", editing: TWO, over: "anyway" });
	fs.rmdirSync(index);
	fs.renameSync(`${index}.away`, index);
	assert.deepEqual([anyway.statusCode, anyway.json().kept, words("trip.md")], [200, false, "mine\n"]);
	const keptNow = await save(at("trip.md"), { from: idOf("mine\n"), text: "mine again\n", editing: ONE, over: true });
	assert.deepEqual([keptNow.statusCode, versionsOf(roomId, real("trip.md")).slice(-2).map((each) => each.id)], [200, [idOf("mine\n"), idOf("mine again\n")]], "where it can be kept, it is");
	ok("E15 the other text is never lost without a word");

	const listed = JSON.stringify(versionsOf(roomId, real("trip.md")));
	fs.statfsSync = ((..._: unknown[]) => ({ bavail: 1, bsize: 4096 })) as never;
	try {
		// The same go once more, whose last version is taken out as the next is noted, and another one.
		for (const editing of [ONE, TWO]) assert.equal((await save(at("trip.md"), { from: idOf("mine again\n"), text: "never written\n", editing })).statusCode, 409);
	} finally {
		fs.statfsSync = statfs;
	}
	assert.deepEqual([JSON.stringify(versionsOf(roomId, real("trip.md"))), words("trip.md")], [listed, "mine again\n"]);
	for (const each of versionsOf(roomId, real("trip.md"))) assert(versionBytes(roomId, real("trip.md"), each.id), "and each of them still opens");
	ok("E16 a save that failed is no version");

	const tool = (name: string, input: Record<string, unknown>) => createPersistentRoomWorkspaceTools(policy()).find((each) => each.name === name)!.execute(`${name}-own`, input as never, undefined, undefined, undefined as never);
	const letter = Buffer.from("PK\u0003\u0004 a letter\0", "latin1");
	fs.writeFileSync(at("Letter.docx"), letter);
	fs.writeFileSync(at("scan"), letter);
	for (const [file, overwrite] of [["Letter.docx", true], ["New letter.docx", false], ["bill.PDF", false], ["scan", true]] as const) await assert.rejects(tool("write", { path: file, content: "Dear all\n", overwrite }), /not a plain text file/, file);
	// A server's key has the ending of a Keynote deck, and is a text.
	const { refuseNoTextName } = await import("../src/room-overwrites.js");
	fs.writeFileSync(at("old.key"), "synthetic\n");
	fs.writeFileSync(at("talk.key"), letter);
	assert.doesNotThrow(() => { refuseNoTextName(at("new.key"), "new.key", "-----BEGIN PRIVATE KEY-----\n"); refuseNoTextName(at("old.key"), "old.key", "synthetic 2\n"); });
	for (const deck of ["talk.key", "new talk.key"]) assert.throws(() => refuseNoTextName(at(deck), deck, "Slide 1\n"), /not a plain text file/, deck);
	for (const name of ["old.key", "talk.key"]) fs.rmSync(at(name));
	assert.deepEqual([fs.readFileSync(at("Letter.docx")).equals(letter), fs.readFileSync(at("scan")).equals(letter), fs.existsSync(at("New letter.docx")), fs.existsSync(at("bill.PDF"))], [true, true, false, false]);
	await assert.rejects(tool("write", { path: "trip.md", content: "from an old text\n", overwrite: true }), /changed trip\.md themselves/);
	assert.equal(words("trip.md"), "mine again\n");
	await tool("read", { path: "trip.md" });
	const openFile = fs.promises.open;
	fs.promises.open = (async (...args: Parameters<typeof openFile>) => {
		const handle = await openFile(...args);
		let writes = 0;
		if (args[0] === real("trip.md") && args[1] !== undefined && (Number(args[1]) & fs.constants.O_WRONLY)) {
			const writeOf = handle.write.bind(handle) as (...given: unknown[]) => Promise<unknown>;
			handle.write = (async (bytes: Buffer, from: number, length: number, place: number) => {
				if (++writes === 1) return writeOf(bytes, from, 4, place);
				if (writes === 2) throw Object.assign(new Error("full"), { code: "EIO" });
				return writeOf(bytes, from, length, place);
			}) as never;
		}
		return handle;
	}) as never;
	try {
		await assert.rejects(tool("write", { path: "trip.md", content: "a new plan\n", overwrite: true }), /can't be written/);
	} finally {
		fs.promises.open = openFile;
	}
	assert.equal(words("trip.md"), "mine again\n", "what was there is there again");
	await tool("write", { path: "trip.md", content: "a new plan\n", overwrite: true });
	assert.equal(words("trip.md"), "a new plan\n", "once read, it may");
	ok("E17 the write tool writes only text, and never over what it hasn't read");

	for (const [name, input] of [["write", { content: "taken\n", overwrite: true }], ["edit", { edits: [{ oldText: "five", newText: "taken" }] }]] as const) {
		const tool = createPersistentRoomWorkspaceTools(policy()).find((each) => each.name === name)!;
		await assert.rejects(async () => tool.execute(`${name}-chat`, { path: path.join(shelf, "trip.md"), ...input } as never, undefined, undefined, undefined as never), name);
	}
	assert.throws(() => openedWithoutAsking(policy(), path.join(shelf, "trip.md"), "write"), "nor in a room that asks nothing");
	assert.equal(inChat("trip.md"), "five\n");
	ok("E14 the room's tools leave the chat files alone");

	await upload("shared.md", "one\n");
	const change = { from: idOf("one\n"), text: "two\n", editing: ONE };
	for (const [method, what, body] of [["GET", "text"], ["GET", "versions"], ["GET", `version?version=${idOf("one\n")}`], ["POST", "text", change], ["POST", "version", { version: idOf("one\n") }]] as const) {
		assert.equal((await chat(method, "shared.md", what, body, { "x-smoke-device": "read-only" })).statusCode, 403, `only looking: ${method} ${what}`);
	}
	assert.equal(inChat("shared.md"), "one\n");
	assert.deepEqual([(await chat("POST", "shared.md", "text", change, { "x-smoke-device": "full" })).statusCode, inChat("shared.md")], [200, "two\n"]);
	registerServerHooks({});
	for (const [method, what, body] of [["GET", "text"], ["GET", "versions"], ["POST", "text", { ...change, from: idOf("two\n"), text: "three\n" }], ["POST", "version", { version: idOf("one\n") }]] as const) {
		const answer = await chat(method, "shared.md", what, body);
		assert(answer.statusCode >= 400 && answer.statusCode < 500, `a shared server: ${method} ${what} ${answer.statusCode}`);
	}
	assert.equal(inChat("shared.md"), "two\n");
	ok("E10 only a phone with full access, and never on a shared server");
	console.log("room-file-edits smoke: ok");
	process.exit(0);
} catch (error) {
	console.error(error);
	process.exit(1);
}
