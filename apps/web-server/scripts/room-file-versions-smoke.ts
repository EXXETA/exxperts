// The versions kept of a file the room changed in its folder, and what the person does with a file there: see each
// change, go back and take that back, rename, delete, put back (room-file-versions.ts, room-folder-changes.ts).
// Driven as the page and the room's own tools drive them, in-process.
//
// V1  write and edit keep each version with the one before it; the result names it and the lines it changed
// V2  a file the person saved in between is a version of its own
// V3  going back keeps what stood there, so it can be taken back
// V4  a file only the person touched has none; one over the limit is changed as before
// V5  a rename takes the versions along; a taken, closed or empty name is refused
// V6  delete takes the file out, put back returns it, beside one that took its name; delete for good leaves nothing
// V6b a name that is no deleted file's takes nothing away, neither asked for nor from a list on the disk
// V7  a link, a closed name, a path outside, a folder only read: every one refused, nothing changed
// V8  a paired device, another page and a request without the page's mark reach none of it
// V9  a command's changes are kept too, with what was there before it
// V10 a version is only ever given for its own file, and the bytes come as a download
// V11 a file last saved long ago keeps the version from before a change, whatever wrote it, and a version goes 30 days after it was put aside
// V12 a command that fails, runs out of time or is stopped keeps what was there before it too, and ends as it would
// V21 a file renamed to the name of one that is gone doesn't take over its versions
// V22 a deleted file put back finds its versions again, also where another had its name meanwhile
// V20 a clock that jumped ahead costs no version, and a name used again keeps the first file's versions from no deletion for good
// V19 what is past its days goes in a room nothing changes any more too, never by one look or a clock that jumped
// V16 a folder deleted for good takes the versions of what was in it along, and no others
//
// It plants folders in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`file versions smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-file-versions`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { namingMadeFiles } = await import("../src/command-made-files.js");
const { clearPastDays, deletedPlace, forgetDeleted, heldFolder, keepRemoved, letGo, keepBeforeGoingBack, keepChange, noteDeleted, keepGoneBack, renameWithVersions, VERSION_MAX_BYTES, versionBytes, versionsOf } = await import("../src/room-file-versions.js");
const { saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
const { clearPastDaysEverywhere } = await import("../src/past-days.js");
const { keepDocumentWords, keptDocumentsDir } = await import("../src/kept-document-words.js");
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
const names = () => fs.readdirSync(folder).sort();
/** What a search keeps of a document it read (folder-words.ts), and all that is kept so. */
const wordsDir = (id: string) => keptDocumentsDir(path.join(policyStore.persistentAgentRootPath(id), "runtime", "reading-cache"));
const searched = (id: string, file: string, text: string) => {
	const { size, mtimeMs, ctimeMs } = fs.statSync(file);
	return keepDocumentWords(wordsDir(id), { real: file, size, mtimeMs, ctimeMs }, 1, { text, truncated: false });
};
const readBySearch = (id: string) => (fs.existsSync(wordsDir(id)) ? fs.readdirSync(wordsDir(id)) : []).map((name) => fs.readFileSync(path.join(wordsDir(id), name), "utf-8").split("\n")[1]).sort();

type Answer = { status: number; body: any; raw: Buffer; headers: Record<string, unknown> };
async function ask(method: "GET" | "POST", route: string, sent: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Answer> {
	const query = method === "GET" && Object.keys(sent).length ? `?${new URLSearchParams(sent)}` : "";
	const answer = await app.inject({ method, url: `/api/persistent-agents/${roomId}/folder/${route}${query}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files", ...headers }, ...(method === "POST" ? { payload: sent } : {}) });
	let body: any = null;
	try { body = JSON.parse(answer.body); } catch { /* bytes */ }
	return { status: answer.statusCode, body, raw: answer.rawPayload, headers: answer.headers };
}
const good = async (...asked: Parameters<typeof ask>) => { const answer = await ask(...asked); assert.equal(answer.status, 200, `${asked.slice(0, 2)}: ${answer.raw.toString().slice(0, 300)}`); return answer; };
const versions = async (name: string) => (await good("GET", "versions", { path: at(name) })).body as { versions: { id: string; by: string }[]; compares: boolean };

let calls = 0;
async function tool(name: "write" | "edit", input: Record<string, unknown>): Promise<any> {
	const found = createPersistentRoomWorkspaceTools(policy()).find((each) => each.name === name)!;
	return (await found.execute(`call-${++calls}`, input as never, undefined, undefined, undefined as never)).details;
}

try {
	const made = await tool("write", { path: "plan.md", content: "# Plan\n\nStart at nine\nLunch\n" });
	assert.equal(made.change.lines, undefined, "a new file changed no lines");
	const edited = await tool("edit", { path: "plan.md", edits: [{ oldText: "Start at nine", newText: "Start at ten\nCoffee" }] });
	assert.deepEqual(edited.change.lines, { added: 2, removed: 1 });
	let kept = await versions("plan.md");
	assert.deepEqual([kept.versions.map((each) => each.by), kept.versions.map((each) => each.id), kept.compares], [["room", "room"], [made.change.version, edited.change.version], true]);
	assert.deepEqual((await good("GET", "version", { path: at("plan.md"), version: made.change.version, words: "1" })).body.lines.filter(Boolean), ["# Plan", "Start at nine", "Lunch"]);
	ok("V1 each change of the room keeps a version and says its lines");

	fs.writeFileSync(at("plan.md"), "# Plan\n\nMine\n");
	assert.deepEqual((await versions("plan.md")).versions.map((each) => each.by), ["room", "room", "person"], "what the person saved is the last version, before anything keeps it");
	await tool("edit", { path: "plan.md", edits: [{ oldText: "Mine", newText: "Ours" }] });
	kept = await versions("plan.md");
	assert.deepEqual(kept.versions.map((each) => each.by), ["room", "room", "person", "room"]);
	ok("V2 what the person saved in between is a version too");

	const { from } = (await good("POST", "version", { path: at("plan.md"), version: made.change.version })).body;
	assert.equal(words("plan.md"), "# Plan\n\nStart at nine\nLunch\n");
	assert.equal(from, kept.versions.at(-1)!.id);
	await good("POST", "version", { path: at("plan.md"), version: from });
	assert.equal(words("plan.md"), "# Plan\n\nOurs\n");
	assert.deepEqual((await versions("plan.md")).versions.slice(-2).map((each) => each.by), ["back", "back"]);
	fs.writeFileSync(at("plan.md"), "# Not kept yet\n");
	const mine = (await good("POST", "version", { path: at("plan.md"), version: made.change.version })).body.from;
	await good("POST", "version", { path: at("plan.md"), version: mine });
	assert.equal(words("plan.md"), "# Not kept yet\n", "going back keeps what the person had just saved");
	ok("V3 going back can be taken back");

	fs.writeFileSync(at("mine.txt"), "only mine\n");
	assert.deepEqual(await versions("mine.txt"), { versions: [], compares: false });
	const large = "x".repeat(VERSION_MAX_BYTES + 1);
	assert.equal((await tool("write", { path: "large.txt", content: large })).change, undefined);
	assert.equal(words("large.txt").length, large.length, "it is written all the same");
	fs.rmSync(at("large.txt"));
	ok("V4 no versions of a file only the person touched, nor of one too large");

	const renamed = (await good("POST", "rename", { path: at("plan.md"), newName: "Trip plan.md" })).body;
	assert.deepEqual(names(), ["Trip plan.md", "mine.txt"]);
	assert.equal(renamed.path, fs.realpathSync(at("Trip plan.md")));
	assert((await versions("Trip plan.md")).versions.length > 5, "its versions came along");
	for (const newName of ["mine.txt", "", "id_rsa"]) assert.notEqual((await ask("POST", "rename", { path: at("Trip plan.md"), newName })).status, 200, `${newName} was taken as a name`);
	// A closed or an outside name is made a plain one in the same folder, never what was asked.
	for (const newName of [".env", "../out.md"]) {
		const { path: now } = (await good("POST", "rename", { path: at("Trip plan.md"), newName })).body;
		assert.deepEqual([path.dirname(now), path.basename(now).startsWith("."), fs.existsSync(path.join(home, "out.md"))], [fs.realpathSync(folder), false, false], newName);
		await good("POST", "rename", { path: now, newName: "Trip plan.md" });
	}
	assert.deepEqual([names(), words("mine.txt")], [["Trip plan.md", "mine.txt"], "only mine\n"], "nothing was written over");
	const trip = fs.realpathSync(at("Trip plan.md")), next = path.join(path.dirname(trip), "Next.md"), listed = () => [trip, next].map((file) => versionsOf(roomId, file).length), before = listed();
	renameWithVersions(roomId, trip, trip, () => {});
	assert.deepEqual(listed(), before, "a file that keeps its name keeps its versions");
	assert.throws(() => renameWithVersions(roomId, trip, next, () => { assert.deepEqual(listed(), [before[0], before[0]], "listed under the new name before the file has it"); throw new Error("the disk says no"); }));
	assert.deepEqual([listed(), before[1]], [before, 0], "a rename that can't be done leaves the list as it was");
	ok("V5 a rename takes the versions along and writes over nothing");

	const { token } = (await good("POST", "delete", { path: at("mine.txt") })).body;
	assert.deepEqual(names(), ["Trip plan.md"]);
	assert.deepEqual((await good("GET", "deleted")).body.files.map((each: any) => [each.token, each.name, each.folder]), [[token, "mine.txt", fs.realpathSync(folder)]]);
	fs.writeFileSync(at("mine.txt"), "another\n");
	const back = (await good("POST", "deleted", { token, action: "put back" })).body;
	assert.notEqual(back.name, "mine.txt");
	assert.deepEqual([words("mine.txt"), words(back.name)], ["another\n", "only mine\n"], "put back beside the one that took its name");
	assert.deepEqual((await good("GET", "deleted")).body.files, []);
	assert.equal((await ask("POST", "deleted", { token, action: "put back" })).status === 200, false, "a file is put back once");
	const plan = words("Trip plan.md"), gone = (await good("POST", "delete", { path: at("Trip plan.md") })).body.token;
	const data = path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-versions");
	assert(fs.existsSync(path.join(data, "deleted", gone, "file")));
	await good("POST", "deleted", { token: gone, action: "remove" });
	const left = fs.readdirSync(data, { recursive: true, withFileTypes: true }).filter((each) => each.isFile() && each.name !== "index.json" && path.basename(each.parentPath) !== "steps");
	assert.deepEqual(left.map((each) => each.name), [], "neither the file nor a version of it is left");
	assert(!fs.readFileSync(path.join(data, "index.json"), "utf-8").includes("Trip plan"));
	for (const name of fs.readdirSync(path.join(data, "steps"))) assert(!/"id":"[0-9a-f]{64}"/.test(fs.readFileSync(path.join(data, "steps", name), "utf-8")), "what an answer did is told by names, with nothing left of the file's words");
	ok("V6 delete, put back, and delete for good");

	{
	// Folders that a way out of the room's own would reach: the person's, another room, and what this room keeps itself.
	const photos = path.join(home, "Photos"), other = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId), garden = policyStore.persistentAgentRootPath(other);
	fs.mkdirSync(photos);
	fs.writeFileSync(path.join(photos, "pier.jpg"), "a picture");
	fs.writeFileSync(at("waits.txt"), "deleted, not for good\n");
	const waits = (await good("POST", "delete", { path: at("waits.txt") })).body.token, waiting = path.join(data, "deleted", waits, "file");
	const all = () => assert.deepEqual([photos, path.join(garden, "agent.json"), path.join(data, "index.json"), waiting].map((each) => fs.existsSync(each)), [true, true, true, true]);
	const out = (to: string) => path.relative(path.join(data, "deleted"), to);
	const names = [out(photos), out(garden), `${waits}/../${out(photos)}`, photos, "", ".", "..", "./", `${waits}/`, `${waits}/..`, waits.toUpperCase(), `${waits}\n`, "0".repeat(25)];
	for (const token of names) for (const action of ["remove", "put back"]) {
		assert.equal((await ask("POST", "deleted", { token, action })).status, 404, `${action} ${JSON.stringify(token)}`);
		all();
	}
	for (const token of names) assert.deepEqual(forgetDeleted(roomId, token, true), { files: [], versions: [] });
	all();
	// The same names in the list on the disk, as a damaged or a foreign one has them: the next save and a look at old ones clear by it.
	const index = path.join(data, "index.json"), list = JSON.parse(fs.readFileSync(index, "utf-8"));
	const old = names.map((token) => ({ token, path: at("waits.txt"), bytes: 1, at: 1 }));
	const foreign = { ...list, files: { ...list.files, [at("gone.txt")]: [{ id: out(path.join(photos, "pier.jpg")).replace("../", ""), at: 1, bytes: 1, by: "room" }] }, deleted: [...old, ...list.deleted] };
	fs.writeFileSync(index, JSON.stringify(foreign));
	await clearPastDays(roomId);
	await clearPastDays(roomId, Date.now() + 60_000);
	fs.writeFileSync(index, JSON.stringify(foreign));
	keepChange(roomId, at("sent.txt"), { bytes: Buffer.from("a"), at: Date.now() }, Buffer.from("b"));
	all();
	assert(fs.existsSync(path.join(photos, "pier.jpg")));
	await good("POST", "deleted", { token: waits, action: "remove" });
	assert(!fs.existsSync(waiting), "its own name still takes it away");
	}
	ok("V6b a name that is no deleted file's takes nothing away");

	fs.writeFileSync(at("Trip plan.md"), plan);
	const outside = path.join(home, "outside.txt"), onlyRead = path.join(home, "Archive");
	fs.writeFileSync(outside, "outside\n");
	fs.mkdirSync(onlyRead);
	fs.writeFileSync(path.join(onlyRead, "old.txt"), "old\n");
	fs.writeFileSync(at(".env"), "SECRET=1\n");
	if (process.platform !== "win32") fs.symlinkSync(outside, at("link.txt"));
	saveAlsoAllowedFolders(roomId, [{ path: onlyRead, access: "read" }]);
	for (const file of [outside, at(".env"), path.join(onlyRead, "old.txt"), at("../outside.txt"), folder, ...(process.platform === "win32" ? [] : [at("link.txt")])]) {
		for (const [route, more] of [["rename", { newName: "taken.txt" }], ["delete", {}], ["version", { version: "0".repeat(64) }]] as const) {
			const answer = await ask("POST", route, { path: file, ...more });
			assert(answer.status >= 400 && answer.status < 500, `${route} ${file}: ${answer.status} ${answer.raw}`);
		}
	}
	assert.deepEqual([fs.readFileSync(outside, "utf-8"), fs.readFileSync(path.join(onlyRead, "old.txt"), "utf-8"), words(".env")], ["outside\n", "old\n", "SECRET=1\n"]);
	const list = async (where: string) => (await app.inject({ method: "GET", url: `/api/persistent-agents/${roomId}/folder?path=${encodeURIComponent(where)}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" } })).json();
	assert.deepEqual([(await list(folder)).changes, (await list(onlyRead)).changes], [true, false], "the page offers none of it in a folder that is only read");
	ok("V7 a link, a closed name, a path outside and a folder only read are refused");

	const asked: [("GET" | "POST"), string, Record<string, string>][] = [["GET", "versions", { path: at("Trip plan.md") }], ["GET", "version", { path: at("Trip plan.md"), version: made.change.version }], ["GET", "deleted", {}], ["POST", "version", { path: at("Trip plan.md"), version: made.change.version }], ["POST", "rename", { path: at("Trip plan.md"), newName: "x.md" }], ["POST", "delete", { path: at("Trip plan.md") }], ["POST", "deleted", { token: "x", action: "remove" }]];
	const others: Record<string, string>[] = [{ "x-smoke-device": "full" }, { "x-smoke-device": "read-only" }, { "x-exxperts-local-action": "" }, { origin: "https://evil.example" }];
	for (const headers of others) for (const [method, route, sent] of asked) assert((await ask(method, route, sent, headers)).status === 403, `${method} ${route} with ${JSON.stringify(headers)}`);
	assert.equal(words("Trip plan.md"), plan);
	ok("V8 only the app's own page at the computer");

	fs.writeFileSync(at("sums.csv"), "a,1\nb,2\n");
	const command = namingMadeFiles({ name: "bash", execute: async () => { fs.writeFileSync(at("sums.csv"), "a,1\nb,3\nc,4\n"); fs.writeFileSync(at("fresh.txt"), "fresh\n"); return { content: [], details: {} }; } } as never, folder, { off: () => null, notStarted: () => {} }, { roomId });
	const files = ((await command.execute("c", {} as never, undefined, undefined, undefined as never)).details as any).madeFiles as any[];
	assert.deepEqual(files.map((each) => [each.path, each.created, each.change?.lines]).sort(), [["fresh.txt", true, undefined], ["sums.csv", false, { added: 2, removed: 1 }]]);
	const sums = (await versions("sums.csv")).versions;
	assert.deepEqual(sums.map((each) => each.by), ["person", "room"]);
	await good("POST", "version", { path: at("sums.csv"), version: sums[0]!.id });
	assert.equal(words("sums.csv"), "a,1\nb,2\n");
	ok("V9 what a command changed can be taken back");

	const moving = namingMadeFiles({ name: "bash", execute: async () => { fs.renameSync(at("draft.md"), at("offer.md")); return { content: [], details: {} }; } } as never, folder, { off: () => null, notStarted: () => {} }, { roomId });
	for (const [how, rename] of [["in the app", () => good("POST", "rename", { path: at("draft.md"), newName: "offer.md" })], ["by a command", () => moving.execute("m", {} as never, undefined, undefined, undefined as never)]] as const) {
		await tool("write", { path: "offer.md", content: "# Offer for one\n" });
		await tool("edit", { path: "offer.md", edits: [{ oldText: "one", newText: "the other" }] });
		assert.equal((await versions("offer.md")).versions.length, 2);
		fs.rmSync(at("offer.md"));
		fs.writeFileSync(at("draft.md"), "# Somebody else's\n");
		await rename();
		assert.deepEqual([words("offer.md"), (await versions("offer.md")).versions], ["# Somebody else's\n", []], `renamed ${how}, a file has no versions of the one that had its name`);
		fs.rmSync(at("offer.md"));
	}
	ok("V21 a file that gets a deleted one's name doesn't take over its versions");

	// The one that had the name meanwhile has versions of its own, or none, and is gone by now.
	for (const own of [false, true]) {
		await tool("write", { path: "quote.md", content: "# Quote for one\n" });
		for (const [oldText, newText] of [["one", "two"], ["two", "three"]]) await tool("edit", { path: "quote.md", edits: [{ oldText, newText }] });
		const its = (await versions("quote.md")).versions.map(({ id }: any) => id);
		assert.equal(its.length, 3);
		await good("POST", "delete", { path: at("quote.md") });
		if (own) await tool("write", { path: "draft.md", content: "# Another\n" });
		else fs.writeFileSync(at("draft.md"), "# Another\n");
		await good("POST", "rename", { path: at("draft.md"), newName: "quote.md" });
		assert.equal((await versions("quote.md")).versions.length, own ? 1 : 0);
		fs.rmSync(at("quote.md"));
		const { token } = (await good("GET", "deleted")).body.files.find((each: any) => each.name === "quote.md");
		await good("POST", "deleted", { token, action: "put back" });
		assert.deepEqual([words("quote.md"), (await versions("quote.md")).versions.map(({ id }: any) => id)], ["# Quote for three\n", its], "put back, it has its versions again and no others");
		await good("POST", "delete", { path: at("quote.md") });
		await good("POST", "deleted", { token: (await good("GET", "deleted")).body.files.find((each: any) => each.name === "quote.md").token, action: "remove" });
	}
	ok("V22 a deleted file that is put back has its versions again, also where another had its name meanwhile");

	const bytes = await good("GET", "version", { path: at("sums.csv"), version: sums[1]!.id });
	assert.equal(bytes.raw.toString(), "a,1\nb,3\nc,4\n");
	assert(/^attachment/.test(String(bytes.headers["content-disposition"])) && /sandbox/.test(String(bytes.headers["content-security-policy"])) && bytes.headers["x-content-type-options"] === "nosniff");
	for (const version of [sums[1]!.id, "../index.json", "", "x"]) assert.notEqual((await ask("GET", "version", { path: at("fresh.txt"), version })).status, 200, `fresh.txt has no version ${version}`);
	ok("V10 a version is given only for its own file, as a download");

	const DAY = 24 * 60 * 60 * 1000;
	const savedDaysAgo = (name: string, content: string, days: number) => {
		fs.writeFileSync(at(name), content);
		fs.utimesSync(at(name), new Date(Date.now() - days * DAY), new Date(Date.now() - days * DAY));
	};
	const byOf = async (name: string) => (await versions(name)).versions.map((each) => each.by);
	for (const days of [1, 29, 31, 400]) {
		const name = `letter ${days}.md`;
		savedDaysAgo(name, "As it was\n", days);
		await tool("write", { path: name, content: "By the room\n", overwrite: true });
		assert.deepEqual(await byOf(name), ["person", "room"], `saved ${days} days ago`);
		await good("POST", "version", { path: at(name), version: (await versions(name)).versions[0]!.id });
		assert.equal(words(name), "As it was\n", `the version of ${days} days ago comes back`);
	}
	savedDaysAgo("list.csv", "a\n", 400);
	await namingMadeFiles({ name: "bash", execute: async () => { fs.writeFileSync(at("list.csv"), "b\n"); return { content: [], details: {} }; } } as never, folder, { off: () => null, notStarted: () => {} }, { roomId }).execute("old", {} as never, undefined, undefined, undefined as never);
	assert.deepEqual(await byOf("list.csv"), ["person", "room"], "by a command as well");
	// What stands there as the person goes back may be an old copy they had put in its place.
	savedDaysAgo("list.csv", "from the backup\n", 90);
	const first = (await versions("list.csv")).versions[0]!.id;
	const copy = (await good("POST", "version", { path: at("list.csv"), version: first })).body.from;
	await good("POST", "version", { path: at("list.csv"), version: copy });
	assert.equal(words("list.csv"), "from the backup\n");
	const then = Date.now(), diary = at("diary.md"), text = (words: string) => Buffer.from(words);
	keepChange(roomId, diary, { bytes: text("one"), at: then - 400 * DAY }, text("two"), then - 45 * DAY);
	keepChange(roomId, diary, { bytes: text("two"), at: then - 45 * DAY }, text("three"), then);
	const inDiary = () => versionsOf(roomId, diary).map((each) => String(versionBytes(roomId, diary, each.id)));
	assert.deepEqual(inDiary(), ["one", "two", "three"], "nothing goes by one look at the clock");
	fs.writeFileSync(path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-versions", "past-days"), String(then - 2 * DAY));
	keepChange(roomId, diary, { bytes: text("three"), at: then }, text("three"), then);
	assert.deepEqual(inDiary(), ["two", "three"], "what the room left 45 days ago is there again, what was put aside then is gone");
	keepBeforeGoingBack(roomId, diary, { bytes: text("three"), at: then });
	keepGoneBack(roomId, diary, text("two"));
	assert.equal(versionsOf(roomId, diary).length, 3);
	ok("V11 the 30 days count from when a version was put aside, not from when the file was saved");

	const failing = async (name: string, how: "code" | "stop" | "time") => {
		savedDaysAgo(name, "a,1\n", 2);
		const stopped = new AbortController();
		const { createBashToolDefinition } = await import("@exxeta/exxperts-runtime");
		const run = namingMadeFiles(createBashToolDefinition(folder), folder, { off: () => null, notStarted: () => {} }, { roomId });
		const words = how === "code" ? `echo b,2 > "${name}"; echo half >&2; exit 3` : `echo b,2 > "${name}"; sleep 30`;
		if (how === "stop") setTimeout(() => stopped.abort(), 1_000);
		return run.execute(how, { command: words, ...(how === "time" ? { timeout: 1 } : {}) } as never, stopped.signal, undefined, undefined as never).then(() => "ended well", (error: Error) => error.message);
	};
	if (process.platform !== "win32") {
		for (const [how, said] of [["code", /half[^]*code 3/], ["time", /timed out/], ["stop", /aborted/]] as const) {
			const name = `half ${how}.csv`;
			assert.match(await failing(name, how), said, "the room is told what it was told before");
			assert.deepEqual(await byOf(name), ["person", "room"], how);
			await good("POST", "version", { path: at(name), version: (await versions(name)).versions[0]!.id });
			assert.equal(words(name), "a,1\n");
		}
		ok("V12 a command that fails, runs out of time or is stopped keeps what was there before it");
	}
	// By the room's own list, as the app asks for it: what a command changes there comes back like a file of the room's folder.
	const { otherFoldersToChange } = await import("../src/room-files.js"), { AnswerFolders } = await import("../src/room-box/folder-question.js");
	const clients = path.join(fs.realpathSync(home), "Clients"), kits = path.join(clients, "Kits");
	fs.mkdirSync(kits, { recursive: true });
	fs.writeFileSync(path.join(kits, "offer.csv"), "a,1\n");
	fs.writeFileSync(path.join(clients, "sum.py"), "print(1)\n");
	fs.writeFileSync(path.join(onlyRead, "old.csv"), "old\n");
	saveAlsoAllowedFolders(roomId, [{ path: fs.realpathSync(onlyRead), access: "read" }, { path: clients, access: "write" }]);
	const asTheRoom = (run: () => void, command = "") => namingMadeFiles({ name: "bash", execute: async () => { run(); return { content: [], details: {} }; } } as never, folder, { off: () => null, notStarted: () => {} }, { roomId, otherFolders: () => otherFoldersToChange(policy()) }).execute("other", { command } as never, undefined, undefined, undefined as never).then((result) => ((result.details as any).madeFiles ?? []) as any[]);
	const there = await asTheRoom(() => {
		fs.writeFileSync(path.join(kits, "offer.csv"), "a,2\n");
		fs.writeFileSync(path.join(kits, "new.csv"), "n\n");
		fs.writeFileSync(path.join(clients, "sum.py"), "print(2)\n");
		fs.writeFileSync(path.join(onlyRead, "old.csv"), "changed\n");
	});
	assert.deepEqual(there.map((each) => [each.path, each.created, each.change?.lines]), [[path.join(kits, "new.csv"), true, undefined], [path.join(kits, "offer.csv"), false, { added: 1, removed: 1 }]], "named by the whole path, the program changed beside them not at all");
	for (const [file, was] of [[path.join(kits, "offer.csv"), "a,1\n"], [path.join(clients, "sum.py"), "print(1)\n"]] as const) {
		const kept = (await good("GET", "versions", { path: file })).body.versions;
		assert.deepEqual(kept.map((each: any) => each.by), ["person", "room"], file);
		await good("POST", "version", { path: file, version: kept[0].id });
		assert.equal(fs.readFileSync(file, "utf-8"), was);
	}
	assert.deepEqual(versionsOf(roomId, path.join(fs.realpathSync(onlyRead), "old.csv")), [], "a folder the room only reads isn't followed");
	const answer = new AnswerFolders();
	assert.deepEqual(otherFoldersToChange(policy(), answer), [clients]);
	answer.give(fs.realpathSync(onlyRead), "write");
	assert.deepEqual(otherFoldersToChange(policy(), answer).sort(), [clients, fs.realpathSync(onlyRead)].sort(), "one given for this answer alone is followed as long as it lasts");
	if (process.platform !== "win32") {
		fs.renameSync(clients, `${clients} gone`);
		fs.mkdirSync(path.join(home, "Private"));
		fs.writeFileSync(path.join(home, "Private", "mine.csv"), "mine\n");
		fs.symlinkSync(path.join(home, "Private"), clients);
		assert.deepEqual(await asTheRoom(() => fs.writeFileSync(path.join(home, "Private", "mine.csv"), "still mine\n")), [], "a link put in the folder's place is never followed");
		assert.deepEqual(versionsOf(roomId, path.join(fs.realpathSync(home), "Private", "mine.csv")), []);
		fs.rmSync(clients);
		fs.renameSync(`${clients} gone`, clients);
	}
	ok("V13 what a command changes in another folder the room may change can be taken back too");

	// Too many entries to look at in one go: the far ones aren't seen, those near the top still have a way back, at every command.
	const crowd = path.join(clients, "archive", "crowd");
	fs.mkdirSync(crowd, { recursive: true });
	for (let n = 0; n < 20_001; n += 1) fs.closeSync(fs.openSync(path.join(crowd, `${n}.dat`), "w"));
	for (const turn of ["one", "two"]) {
		fs.writeFileSync(path.join(kits, `turn ${turn}.csv`), "before\n");
		assert.deepEqual(await asTheRoom(() => { fs.writeFileSync(path.join(kits, `turn ${turn}.csv`), `after ${turn}\n`); fs.writeFileSync(path.join(kits, "not said.csv"), turn); }).then((files) => files.map((each) => path.basename(each.path))), turn === "one" ? [`turn ${turn}.csv`] : ["not said.csv", `turn ${turn}.csv`], "nothing is called new where not everything was seen");
		assert.deepEqual(versionsOf(roomId, path.join(kits, `turn ${turn}.csv`)).map((each) => each.by), ["person", "room"], turn);
	}
	fs.rmSync(path.join(clients, "archive"), { recursive: true });
	ok("V14 a folder too large to look through keeps the versions of what was seen of it");

	// More than is read ahead: what the command names comes first, however long ago it was saved.
	const many = path.join(clients, "Many");
	fs.mkdirSync(many);
	const block = "x".repeat(9 * 1024 * 1024);
	for (const n of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(many, `big ${n}.txt`), `${n}${block}`);
	fs.writeFileSync(path.join(many, "budget 2019.csv"), `y${block}`);
	fs.utimesSync(path.join(many, "budget 2019.csv"), new Date(0), new Date(1_000_000));
	const changed = await asTheRoom(() => { for (const name of ["budget 2019.csv", "big 1.txt"]) fs.writeFileSync(path.join(many, name), "short\n"); }, `python3 tidy.py "Many/budget 2019.csv"`);
	assert.deepEqual(changed.map((each) => [path.basename(each.path), each.change !== undefined]), [["big 1.txt", false], ["budget 2019.csv", true]]);
	ok("V15 what a command names is read ahead first");

	{
	// A folder the room deleted takes the versions of what was in it along, and only those.
	const clinic = path.join(clients, "Clinic"), onDisk = () => fs.readdirSync(data, { recursive: true, withFileTypes: true }).map((each) => path.join(each.parentPath, each.name)).filter((file) => fs.statSync(file).isFile() && fs.statSync(file).size < 10_000).map((file) => fs.readFileSync(file, "utf-8")).join("\n");
	fs.mkdirSync(path.join(clinic, "2027"), { recursive: true });
	const change = (file: string, was: string, now: string) => keepChange(roomId, file, { bytes: Buffer.from(was), at: Date.now() - 1000 }, Buffer.from(now));
	const letter = path.join(clinic, "2027", "letter.txt"), before = path.join(clinic, "before.txt"), beside = path.join(clients, "Clinic notes.txt");
	fs.writeFileSync(letter, "the second wording\n");
	change(letter, "the first wording\n", "the second wording\n");
	change(before, "deleted before, once\n", "deleted before, twice\n");
	change(beside, "beside it, once\n", "beside it, twice\n");
	const lone = deletedPlace(roomId);
	fs.writeFileSync(lone.place, "deleted before, twice\n");
	noteDeleted(roomId, { token: lone.token, path: before, bytes: 22 });
	const large = deletedPlace(roomId);
	fs.writeFileSync(large.place, "too large for a version");
	noteDeleted(roomId, { token: large.token, path: path.join(clinic, "large.csv"), bytes: 23, hidden: true });
	// What a search read of the PDFs there, of one beside it, and of one that goes by itself.
	const report = path.join(clinic, "2027", "report.pdf"), stays = path.join(clients, "Clinic.pdf"), single = path.join(clients, "single.pdf");
	for (const file of [report, stays, single]) {
		fs.writeFileSync(file, "a report");
		await searched(roomId, file, `words of ${path.basename(file)}`);
	}
	const lonePdf = (await good("POST", "delete", { path: single })).body.token;
	assert.deepEqual(readBySearch(roomId), ["words of Clinic.pdf", "words of report.pdf", "words of single.pdf"]);
	await good("POST", "deleted", { token: lonePdf, action: "remove" });
	assert.deepEqual(readBySearch(roomId), ["words of Clinic.pdf", "words of report.pdf"], "one file's words go with it");
	const holds = heldFolder(roomId)!;
	fs.renameSync(clinic, path.join(holds, "0"));
	const [token] = await keepRemoved(roomId, [{ path: clinic, size: 19, saved: Date.now(), held: path.join(holds, "0"), files: 1 }]);
	await good("POST", "deleted", { token: token!, action: "remove" });
	assert.doesNotMatch(onDisk(), /wording|too large for a version/);
	assert.deepEqual(readBySearch(roomId), ["words of Clinic.pdf"], "and a folder's with the folder");
	assert.deepEqual([versionsOf(roomId, letter).length, versionsOf(roomId, before).length, versionsOf(roomId, beside).length], [0, 2, 2], "one deleted by itself keeps its own way back");
	}
	ok("V16 a folder deleted for good takes the earlier versions of its files along, and what a search read of them");

	// Files changed once each fill the room's space as well: then the oldest go, whole.
	const full = Array.from({ length: 60 }, (_, n) => path.join(many, `once ${n}.txt`)), started = Date.now();
	full.forEach((file, n) => keepChange(roomId, file, { bytes: Buffer.alloc(9 * 1024 * 1024, `b${n}`), at: started }, Buffer.alloc(9 * 1024 * 1024, `a${n}`), started + n));
	const alone = Array.from({ length: 60 }, (_, n) => path.join(many, `made ${n}.txt`));
	alone.forEach((file, n) => keepChange(roomId, file, null, Buffer.alloc(9 * 1024 * 1024, `m${n}`), started + 100 + n));
	const held = fs.readdirSync(path.join(data, "bytes")).reduce((sum, name) => sum + fs.statSync(path.join(data, "bytes", name)).size, 0);
	assert(held <= 1024 * 1024 * 1024, `the room's versions take ${Math.round(held / 1024 / 1024)} MB`);
	assert.equal(versionsOf(roomId, alone.at(-1)!).length, 1, "the newest is there");
	ok("V17 a room's versions never take more than their 1 GB");

	{
	// Read-protected by another program for a moment, or damaged by a disk: neither may cost what is kept.
	const index = path.join(data, "index.json"), file18 = path.join(clients, "Many", "kept.txt"), bytesOn = () => fs.readdirSync(path.join(data, "bytes")).length;
	keepChange(roomId, file18, { bytes: Buffer.from("first"), at: Date.now() - 1000 }, Buffer.from("second"));
	const [before, words] = [versionsOf(roomId, file18).length, fs.readFileSync(index, "utf-8")], many2 = bytesOn();
	fs.renameSync(index, `${index}.away`);
	// A folder in its place can't be read as a file, whoever runs this.
	fs.mkdirSync(index);
	assert.equal(keepChange(roomId, file18, { bytes: Buffer.from("second"), at: Date.now() }, Buffer.from("third")), null);
	assert.throws(() => keepBeforeGoingBack(roomId, file18, { bytes: Buffer.from("third"), at: Date.now() }), "nothing is written back while what stands there can't be kept");
	assert.throws(() => versionsOf(roomId, file18), "it doesn't say that there are none");
	fs.rmdirSync(index);
	fs.renameSync(`${index}.away`, index);
	assert.deepEqual([versionsOf(roomId, file18).length, bytesOn()], [before, many2]);
	fs.writeFileSync(index, words.slice(0, words.length / 2));
	assert(keepChange(roomId, file18, { bytes: Buffer.from("third"), at: Date.now() }, Buffer.from("fourth")), "versions are kept again");
	assert(bytesOn() >= many2, "and those of the damaged list are still on the disk");
	const away = path.join(clients, "Many", "away.txt"), { token, place } = deletedPlace(roomId);
	keepChange(roomId, away, null, Buffer.from("private words"));
	noteDeleted(roomId, { token, path: away, bytes: 13 });
	fs.writeFileSync(place, "private words");
	const [version] = versionsOf(roomId, away);
	forgetDeleted(roomId, token, true);
	assert.deepEqual([fs.existsSync(place), fs.existsSync(path.join(data, "bytes", version!.id))], [false, false], "deleted for good is gone at once all the same");
	const aside = fs.readdirSync(data).filter((name) => name.startsWith("index.damaged-"));
	assert.equal(aside.length, 1);
	fs.renameSync(path.join(data, aside[0]!), path.join(data, "index.damaged-1000.json"));
	keepChange(roomId, file18, { bytes: Buffer.from("fourth"), at: Date.now() }, Buffer.from("fifth"));
	assert.equal(fs.readdirSync(data).some((name) => name.startsWith("index.damaged-")), true, "not at the first look");
	fs.writeFileSync(path.join(data, "past-days"), String(Date.now() - 2 * 24 * 60 * 60 * 1000));
	keepChange(roomId, file18, { bytes: Buffer.from("fifth"), at: Date.now() }, Buffer.from("fourth"));
	assert.deepEqual([fs.readdirSync(data).some((name) => name.startsWith("index.damaged-")), bytesOn()], [false, 3], "after 30 days they go");
	}
	ok("V18 an index that can't be read, or is damaged, costs no version");

	{
	// A room at rest, with something from forty days ago and something from today.
	const resting = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Resting", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId), DAY = 24 * 60 * 60 * 1000, now = Date.now(), clock = Date.now;
	const its = path.join(policyStore.persistentAgentRootPath(resting), "runtime", "file-versions"), all = () => fs.readdirSync(its, { recursive: true, withFileTypes: true }).filter((each) => each.isFile() && ["bytes", "deleted"].includes(path.relative(its, each.parentPath).split(path.sep)[0]!)).map((each) => fs.readFileSync(path.join(each.parentPath, each.name), "utf-8")).join("\n");
	const holds = (...wanted: string[]) => assert.deepEqual(["old version", "old deleted", "new version", "new deleted"].filter((words) => all().includes(words)), wanted);
	for (const [when, at] of [["old", now - 40 * DAY], ["new", now]] as const) {
		Date.now = () => at;
		try {
			keepChange(resting, path.join(clients, `${when}.txt`), { bytes: Buffer.from(`${when} version`), at: at - 1000 }, Buffer.from(`${when} version, changed`), at);
			const { token, place } = deletedPlace(resting);
			fs.writeFileSync(place, `${when} deleted`);
			noteDeleted(resting, { token, path: path.join(clients, `${when} gone.txt`), bytes: 11 });
		} finally {
			Date.now = clock;
		}
		// The save of today would clear away what is old, as if nothing were saved since it is put back.
		if (when === "old") fs.cpSync(its, `${its} old`, { recursive: true });
	}
	const [then, today] = [path.join(`${its} old`, "index.json"), path.join(its, "index.json")].map((file) => JSON.parse(fs.readFileSync(file, "utf-8")));
	fs.cpSync(`${its} old`, its, { recursive: true });
	fs.rmSync(`${its} old`, { recursive: true });
	fs.writeFileSync(path.join(its, "index.json"), JSON.stringify({ ...then, files: { ...then.files, ...today.files }, deleted: [...then.deleted, ...today.deleted] }));
	const everything = ["old version", "old deleted", "new version", "new deleted"];
	holds(...everything);
	fs.rmSync(path.join(its, "past-days"), { force: true });
	const list = path.join(its, "index.json"), command = heldFolder(resting)!;
	await clearPastDays(resting, now);
	await clearPastDays(resting, now + DAY);
	holds(...everything);
	assert.equal(fs.existsSync(path.join(its, "past-days")), false, "while a command holds files nothing is even looked at");
	await letGo(command);
	fs.renameSync(list, `${list}.away`);
	fs.mkdirSync(list);
	for (const days of [0, 1, 2]) await assert.rejects(clearPastDays(resting, now + days * DAY));
	fs.rmdirSync(list);
	fs.renameSync(`${list}.away`, list);
	holds(...everything);
	await clearPastDaysEverywhere(() => true, 0);
	await clearPastDays(resting, now + 60_000);
	holds(...everything);
	assert.ok(fs.existsSync(path.join(its, "past-days")), "the round looks at every room, and the first look takes nothing");
	await clearPastDays(resting, now + 400 * DAY);
	holds("new version", "new deleted");
	await clearPastDays(resting, now + 2 * DAY);
	await clearPastDays(resting, now + 35 * DAY);
	holds("new version", "new deleted");
	await clearPastDays(resting, now + 36 * DAY);
	holds();
	const pdf = path.join(clients, "Clinic.pdf"), late = deletedPlace(resting);
	await searched(resting, pdf, "words of an old report");
	fs.writeFileSync(late.place, "a report");
	Date.now = () => now - 40 * DAY;
	try {
		noteDeleted(resting, { token: late.token, path: pdf, bytes: 8 });
	} finally {
		Date.now = clock;
	}
	fs.writeFileSync(path.join(its, "past-days"), String(now - 2 * DAY));
	await clearPastDaysEverywhere(() => true, 0);
	holds();
	assert.deepEqual(readBySearch(resting), [], "nor what a search read of it");
	}
	ok("V19 what is past its days goes in a room at rest too, never by one look, a clock that jumped, a list that can't be read or beside a command");

	{
	// The clock a month ahead for a while, and the room at work meanwhile.
	const its = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Clock ahead", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId), now = Date.now(), DAY = 24 * 60 * 60 * 1000;
	const plan = path.join(clients, "Plan ahead.txt"), other = path.join(clients, "Other ahead.txt"), said = (file: string) => versionsOf(its, file).map((each) => String(versionBytes(its, file, each.id)));
	keepChange(its, plan, { bytes: Buffer.from("mine"), at: now - 1000 }, Buffer.from("the room's"), now);
	const { token, place } = deletedPlace(its);
	fs.writeFileSync(place, "deleted lately");
	noteDeleted(its, { token, path: path.join(clients, "Lately.txt"), bytes: 14 });
	for (const ahead of [31 * DAY, 31 * DAY + 60_000]) keepChange(its, other, { bytes: Buffer.from("a"), at: now }, Buffer.from(`b ${ahead}`), now + ahead);
	keepChange(its, other, { bytes: Buffer.from("a"), at: now }, Buffer.from("c"), now + 1000);
	assert.deepEqual([said(plan), fs.existsSync(place)], [["mine", "the room's"], true], "a clock that jumped takes nothing");

	// Two files that had the same name one after the other, the second made outside the app.
	const same = path.join(clients, "Letter again.txt"), wait = () => new Promise((resolve) => setTimeout(resolve, 5));
	keepChange(its, same, { bytes: Buffer.from("private, first"), at: Date.now() }, Buffer.from("private, changed"));
	const gone = deletedPlace(its);
	fs.writeFileSync(gone.place, "private, changed");
	await wait();
	noteDeleted(its, { token: gone.token, path: same, bytes: 16 });
	await wait();
	fs.writeFileSync(same, "another letter");
	keepChange(its, same, { bytes: Buffer.from("another letter"), at: Date.now() }, Buffer.from("another letter, changed"));
	forgetDeleted(its, gone.token, true);
	assert.deepEqual(said(same), ["another letter", "another letter, changed"], "the first one's go, the second one keeps its own");
	fs.rmSync(same);
	}
	ok("V20 a clock that jumped ahead takes nothing by a save either, and deleting for good takes the versions of the very file");
	console.log("room-file-versions smoke: ok");
	process.exit(0);
} catch (error) {
	console.error(error);
	process.exit(1);
}
