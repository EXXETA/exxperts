// The folder a room works in, on the server: one at a time, moved by one press, also while the room answers. The ones it
// worked in stay to be read until their person takes them off, and a right to change files somewhere is neither lost nor
// won by a move. No room is given what the app keeps for another. A room's kept files go when the room does, or its whole
// profile. And one a test version made in sight stays its person's.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

delete process.env.EXXPERTS_OWN_FOLDERS;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-chosen-")));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_LOGIN_HOME: home });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME", "EXXETA_PERSISTENT_AGENTS_ROOT"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

// A made-up AI, never asked: a room can only be in the middle of an answer with one.
fs.mkdirSync(path.join(home, ".exxperts/app"), { recursive: true });
fs.writeFileSync(path.join(home, ".exxperts/app/openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Made up", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }));

const agents = await import("../src/persistent-agents.js");
const policies = await import("../src/persistent-room-workspace-policy.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
await import("../src/room-settings-routes.js");
await import("../src/room-routes.js");
await import("../src/room-files-routes.js");
await import("../src/room-computer-routes.js");
await import("../src/state-home-routes.js");
const { endNewNames, isOwnFolder, ownFolderToDelete } = await import("../src/room-own-folder.js");
const { roomFolderPlaces } = await import("../src/room-folder-files.js");
const { whereItIsNow } = await import("../src/own-folder-names.js");
const { REPO_ROOT } = await import("../src/server-install-root.js");
const { readAlsoAllowed, saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
const { AnswerFolders, judgePick, giveFolder } = await import("../src/room-box/folder-question.js");
const { worksThereAfterStop, worksThereNow } = await import("../src/room-works-there.js");
const { roomFolderRefusal } = await import("../src/room-box/folder-offer.js");
const { persistentRoomProtection, writePersistentRoomProtection } = await import("../src/persistent-room-protection.js");
const { buildPersistentRoomCurrentWorkspaceSection } = await import("../src/persistent-agent-boot.js");
const { foldersShown } = await import("../src/room-folders-shown.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
app.log.level = "silent";

const rooms = path.join(home, ".exxperts rooms");
const row = (text: string) => console.log(`✓ ${text}`);
const create = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const read = policies.readPersistentRoomDefaultCapabilityPolicy;
const folderOf = (roomId: string): string => read(roomId)!.roots[0].path;
const list = (roomId: string) => readAlsoAllowed(roomId).folders;
async function call(method: "GET" | "PUT" | "POST" | "DELETE", url: string, body?: object) {
	const answer = await app.inject({ method, url: `/api/${url}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "choose-folder" }, ...(body ? { payload: body } : {}) });
	return { status: answer.statusCode, body: answer.json() };
}
const choose = (roomId: string, root: string) => call("PUT", `persistent-agents/${roomId}/workspace-default`, { root });
const ownAgain = (roomId: string) => call("DELETE", `persistent-agents/${roomId}/workspace-default`);
/** The other folders the room can use now, as Files names them. */
const reads = (roomId: string) => roomFolderPlaces(read(roomId)).alsoAllowed.map(({ path: folder, access, own }) => [folder, access, ...(own ? ["own"] : [])]);
/** The rows of the menu beside the one the room works in, with all it says of each. */
const menu = (roomId: string) => foldersShown(roomId).alsoAllowed.map(({ path: folder, access, name: _name, ...more }) => [folder, access, ...Object.keys(more)]);
function put(folder: string, files: Record<string, string>): string {
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
		fs.writeFileSync(path.join(folder, name), text);
	}
	return folder;
}
const text = (...parts: string[]) => fs.readFileSync(path.join(...parts), "utf8");
const theirs = (name: string, files: Record<string, string> = {}) => { fs.mkdirSync(path.join(home, name), { recursive: true }); return put(path.join(home, name), files); };

try {
	// ── The tick moves, the others stay ──
	const invoices = theirs("Invoices", { "plan.docx": "the person's\n" });
	const room = create("Costs"), own = put(folderOf(room), { "Plan.docx": "the room's\n", "in/list.csv": "a,b\n" });
	let answer = await choose(room, invoices);
	assert.equal(answer.status, 200, JSON.stringify(answer.body));
	assert.equal(folderOf(room), invoices);
	assert.deepEqual(reads(room), [[own, "read", "own"]], "its files are out of its reach");
	assert.deepEqual([fs.readdirSync(invoices), text(own, "Plan.docx")], [["plan.docx"], "the room's\n"], "a file moved");
	const templates = theirs("Templates"), taxes = theirs("Taxes");
	await choose(room, templates);
	await choose(room, taxes);
	assert.deepEqual(reads(room), [[own, "read", "own"], [invoices, "read"], [templates, "read"]]);
	assert.deepEqual([menu(room), foldersShown(room).above], [[[own, "read", "own", "holds"], [invoices, "read"], [templates, "read"]], 3]);
	await choose(room, invoices);
	assert.deepEqual([folderOf(room), reads(room)], [invoices, [[own, "read", "own"], [templates, "read"], [taxes, "read"]]]);
	assert.equal(foldersShown(room).above, 1, "a row changed its place");
	assert.equal((await ownAgain(room)).status, 200);
	assert.ok(isOwnFolder(read(room)) && folderOf(room) === own);
	assert.deepEqual(reads(room), [[invoices, "read"], [templates, "read"], [taxes, "read"]]);
	assert.equal((await call("POST", `persistent-agents/${room}/also-allowed/remove`, { path: templates })).status, 200);
	await choose(room, invoices);
	assert.deepEqual(reads(room), [[own, "read", "own"], [taxes, "read"]], "one the person took off came back");
	const fresh = create("Fresh"), freshOwn = folderOf(fresh);
	await choose(fresh, invoices);
	assert.deepEqual(reads(fresh), [[freshOwn, "read", "own"]]);
	row("one press moves where a room works, no file moves, and it reads on in the folders it worked in until the person takes one off");

	const beside = (roomId: string) => reads(roomId).filter(([, , its]) => !its);
	// ── From 0.17.1: a folder to change files in beside the room's own, and one to read ──
	const older = create("Older"), shared = theirs("Shared"), archive = theirs("Archive"), work1 = theirs("Work");
	await choose(older, work1);
	saveAlsoAllowedFolders(older, [{ path: shared, access: "write" }, { path: archive, access: "read" }]);
	await choose(older, shared);
	assert.deepEqual(beside(older), [[work1, "read"], [archive, "read"]]);
	assert.deepEqual(menu(older).filter(([, , its]) => its !== "own"), [[work1, "read"], [archive, "read", "given"]], "the first press on one it may only read doesn't say that it gives more");
	await choose(older, archive);
	assert.deepEqual(beside(older), [[work1, "read"], [shared, "write"]], "the yes for changes there went without a word");
	await choose(older, work1);
	assert.deepEqual(beside(older), [[shared, "write"], [archive, "read"]], "a folder to read became one to change");
	// One that isn't there for a while, as on a drive, can't be chosen, and one that holds the folder the room works in is no other one: both come back by themselves.
	fs.renameSync(shared, `${shared} away`);
	answer = await choose(older, shared);
	assert.deepEqual([answer.body.code, folderOf(older), beside(older)], ["root_not_found", work1, [[archive, "read"]]]);
	assert.deepEqual(menu(older)[1], [shared, "write", "gone"]);
	fs.renameSync(`${shared} away`, shared);
	assert.deepEqual(beside(older), [[shared, "write"], [archive, "read"]]);
	const inside = path.join(archive, "2026");
	fs.mkdirSync(inside);
	await choose(older, inside);
	assert.deepEqual(beside(older), [[work1, "read"], [shared, "write"]]);
	await choose(older, work1);
	assert.deepEqual(beside(older), [[shared, "write"], [archive, "read"], [inside, "read"]]);
	// One nobody gave it, around the next or inside it, doesn't stay with it.
	const wide = theirs("Clients"), narrow = theirs("Clients/B");
	for (const [from, to] of [[wide, narrow], [narrow, wide]]) {
		await choose(older, from);
		await choose(older, to);
		await choose(older, work1);
		assert.ok(reads(older).some(([folder]) => folder === to) && !reads(older).some(([folder]) => folder === from), `${from} stays open after a move to ${to}`);
	}
	const access = (folder: string, to: string) => call("POST", `persistent-agents/${older}/also-allowed/access`, { path: folder, access: to });
	assert.deepEqual([(await access(shared, "all")).status, (await access(shared, "read")).status, (await access(theirs("Nobody's"), "write")).status], [400, 200, 404]);
	const olderOwn = reads(older).find(([, , its]) => its)![0]!;
	for (const folder of [archive, olderOwn]) assert.equal((await access(folder, "write")).status, 200);
	await choose(older, shared);
	await choose(older, work1);
	const now = Object.fromEntries(reads(older).map(([folder, may]) => [folder, may]));
	assert.deepEqual([now[archive], now[olderOwn], now[shared]], ["write", "write", "read"], "the right the person gave is gone after a move");
	for (const folder of [archive, olderOwn]) assert.equal((await access(folder, "read")).status, 200);
	fs.renameSync(archive, `${archive} away`);
	fs.symlinkSync(own, archive);
	assert.equal((await access(archive, "write")).status, 400, "a link in the folder's place is given to change");
	fs.unlinkSync(archive);
	assert.equal((await access(archive, "write")).status, 400, "a folder that isn't there is given to change");
	fs.renameSync(`${archive} away`, archive);
	const stop = await call("POST", `persistent-agents/${older}/also-allowed/remove`, { path: work1 });
	assert.deepEqual([(await access(work1, "read")).body.code, stop.body.code, folderOf(older)], ["works_here", "works_here", work1], "said to be stopped while the room goes on there");
	assert.deepEqual(menu(older)[1], [shared, "read", "given"], "Only read");
	// The one it works in is gone: nothing is written anywhere, none is made anew, and another is a press away.
	const drive = theirs("Drive");
	await choose(older, drive);
	fs.rmdirSync(drive);
	const [write, look] = ["write", "read"].map((name) => createPersistentRoomWorkspaceTools(read(older)!).find((tool) => tool.name === name)!);
	for (const file of ["note.md", path.join(work1, "note.md")]) await assert.rejects(async () => write.execute("w", { path: file, content: "n" }, undefined, undefined, {} as never));
	await assert.rejects(async () => look.execute("r", { path: path.join(work1, "note.md") }, undefined, undefined, {} as never));
	assert.deepEqual([fs.existsSync(drive), fs.readdirSync(work1), reads(older), foldersShown(older).room.state], [false, [], [], "moved"]);
	assert.deepEqual(menu(older).find(([folder]) => folder === work1), [work1, "read"]);
	assert.match(buildPersistentRoomCurrentWorkspaceSection(policies.resolvePersistentRoomEffectiveWorkspacePolicy(older, "computer")), /This room's folder, Drive, isn't found/, "the room says that it has no folder");
	fs.symlinkSync(own, drive);
	await choose(older, work1);
	assert.ok(!reads(older).some(([folder]) => folder === drive || folder === own), "a link in its place is followed");
	fs.unlinkSync(drive);
	// Windows says only seconds after the start whether its protection works, and the menu names no reach before that.
	if (process.platform === "win32") setRoomBoxForTests({ platform: "win32", windows: "on" });
	// What the menu says of a room whose files aren't changed, and of one whose commands reach every file.
	const quiet = create("Quiet");
	await choose(quiet, work1);
	await choose(quiet, archive);
	saveAlsoAllowedFolders(quiet, [...list(quiet), { path: shared, access: "write" }, { path: invoices, access: "read" }]);
	const settings = (body: object) => call("PUT", `persistent-agents/${quiet}/workspace-default`, body);
	assert.equal((await settings({ workspaceAccessMode: "localFiles", toolSelection: { kind: "standard" }, bashEnabled: true })).status, 200);
	assert.ok(menu(quiet).some(([folder, may]) => folder === shared && may === "write"));
	writePersistentRoomProtection(quiet, "on");
	assert.equal(foldersShown(quiet).everywhere, persistentRoomProtection(quiet).state === "on" ? undefined : true);
	writePersistentRoomProtection(quiet, "off");
	assert.equal(foldersShown(quiet).everywhere, true, "commands reach every file and the menu names three folders");
	await settings({ workspaceAccessMode: "localFiles", toolSelection: { kind: "custom", allowedToolNames: ["read"] } });
	assert.equal(foldersShown(quiet).everywhere, policies.persistentRoomPolicyCommandsRun(read(quiet)!) ? true : undefined);
	const only = await settings({ workspaceAccessMode: "localFiles", bashEnabled: false, toolSelection: { kind: "custom", allowedToolNames: ["read"] } });
	assert.equal(only.status, 200, JSON.stringify(only.body));
	assert.equal(foldersShown(quiet).everywhere, undefined);
	assert.ok(menu(quiet).every(([, may, ...more]) => may === "read" && !more.includes("given")), "a room that changes no files is said to");
	assert.equal((await call("POST", `persistent-agents/${quiet}/also-allowed/access`, { path: invoices, access: "write" })).status, 400, "a room that changes no files is given a folder to change");
	row("a folder given to change files in keeps that, any other is only read, and none is lost that is away for a while");

	// ── Another room's kept folder ──
	const asFresh = { roomId: fresh, room: { folder: invoices, canChangeFiles: true, commands: "unavailable" as const, boxed: false }, access: "read" as const, lasts: "room" as const };
	for (const [what, place] of [["another room's", own], ["one in it", path.join(own, "in")], ["the one that holds all", rooms]] as const) {
		const refused = await choose(fresh, place);
		assert.equal(refused.status, 400, `${what} was given`);
		for (const exact of [true, false]) assert.ok("line" in judgePick(place, { ...asFresh, exact }), `${what} was allowed too`);
	}
	assert.equal(folderOf(fresh), invoices);
	fs.symlinkSync(own, path.join(home, "Shortcut"));
	assert.equal((await choose(fresh, path.join(home, "Shortcut"))).status, 400, "through a link");
	row("no room gets what the app keeps for another, by no way there");

	assert.equal(roomFolderRefusal(path.join(own, "in"), own), null, "a folder in its own can't be watched");

	// ── Chosen while the room answers: the pages name the new folder at once, what the room may reach is still the old ──
	const talk = create("Talk"), thread = "thread_folder_talk", began = theirs("Began"), next = theirs("Next"), other = theirs("Other");
	const talkOwn = folderOf(talk);
	await choose(talk, began);
	const talks = (roomId: string, cwd: string) => agents.writePersistentAgentThread(roomId, thread, { state: "active", origin: "home", model: { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" }, items: [{ kind: "user", id: "u1", text: "Hello" }] }, {
		createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: roomId, threadId: thread, model, cwd }),
	});
	talks(talk, began);
	const local = { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files" };
	/** What each page reads: Files, What it may do and the room's settings, which must never differ. */
	const pages = async () => {
		const running = folderOf(talk), [files, computer] = (await Promise.all(["folder", "computer"].map((what) => app.inject({ method: "GET", url: `/api/persistent-agents/${talk}/${what}`, headers: local })))).map((each) => each.json());
		const settings = (await call("GET", `persistent-agents/${talk}/workspace-default`)).body, others = (folders: { path: string; access: string }[]) => folders.map(({ path: folder, access }) => [folder, access]);
		assert.deepEqual([computer.folder.path, settings.policy.roots[0].basename], [files.room.path, path.basename(files.room.path)], "two pages name two folders");
		const waits = files.room.path !== running, rows = others(files.alsoAllowed);
		assert.deepEqual([files.room.waits === true, rows.filter(([, right]) => right === "write").map(([folder]) => folder)], [waits, waits ? [running] : []], "the one the answer ends in, by its row");
		const asSaved = rows.filter(([folder]) => folder !== running), named = others(computer.allowed.folders).filter(([folder]) => folder !== running);
		assert.deepEqual(named, asSaved);
		return [files.room.path, rows];
	};
	/** "Work here" in the chat. */
	const work = async (folder: string, answers = new AnswerFolders(talk)) => {
		const view = { folder: folderOf(talk), canChangeFiles: true, commands: "unavailable" as const, boxed: false };
		const judge = () => judgePick(folder, { roomId: talk, room: view, access: "write", answer: answers, lasts: "work" });
		const judged = judge();
		return "folder" in judged ? giveFolder({ roomId: talk, judged, judgeAgain: judge, access: "write", lasts: "work", answer: answers, signal: new AbortController().signal }) : judged;
	};
	const answers = (body: () => Promise<void>, roomId = talk) => { agents.beginPersistentAgentTurn(roomId, thread); return body().finally(() => agents.finishPersistentAgentTurn(roomId, thread, { terminalReason: "completed" })); };
	const remove = (folder: string) => call("POST", `persistent-agents/${talk}/also-allowed/remove`, { path: folder });
	await answers(async () => {
		const given = new AnswerFolders(talk);
		assert.ok("done" in await work(next, given));
		assert.deepEqual(await pages(), [next, [[talkOwn, "read"], [began, "write"]]]);
		put(next, { "in.md": "n\n" });
		const seen = await app.inject({ method: "GET", url: `/api/persistent-agents/${talk}/folder?path=${encodeURIComponent(next)}`, headers: local });
		assert.deepEqual([seen.statusCode, seen.json().entries?.map(({ name }: { name: string }) => name)], [200, ["in.md"]], "Files opens it only once the answer is over");
		assert.equal(folderOf(talk), began, "the running answer lost the folder it began in");
		assert.deepEqual([given.over([]), list(talk).some((each) => each.path === next)], [[{ path: next, access: "write" }], false], "the answer's own yes became a lasting one");
		assert.ok("already" in await work(next), "it was asked for once more");
		await choose(talk, next);
		assert.equal(given.over([]).length, 1, "the same press again took the answer's yes");
		// By the menu in the same answer, and back again.
		const waits = await choose(talk, other);
		assert.deepEqual([waits.status, waits.body.waits, folderOf(talk)], [200, true, began]);
		assert.deepEqual(await pages(), [other, [[talkOwn, "read"], [began, "write"]]]);
		assert.deepEqual(given.over([]), [], "the answer keeps what its person turned away from");
		assert.equal((await choose(talk, began)).body.waits, true);
		assert.deepEqual(await pages(), [began, [[talkOwn, "read"]]]);
		assert.equal((await ownAgain(talk)).body.waits, true);
		assert.deepEqual([(await pages())[0], folderOf(talk)], [talkOwn, began]);
		assert.ok("done" in await work(next));
	});
	assert.deepEqual(worksThereNow(talk), { folder: "Next" });
	assert.deepEqual([folderOf(talk), (await pages())[0], worksThereNow(talk)], [next, next, null]);
	await answers(async () => {
		await choose(talk, other);
		assert.equal((await remove(next)).body.ends, true, "it says stopped before it is");
		assert.deepEqual(menu(talk).find(([folder]) => folder === next), [next, "write", "ends"]);
		assert.equal((await call("POST", `persistent-agents/${talk}/also-allowed/restore`, { path: next })).status, 200);
		assert.deepEqual(menu(talk).find(([folder]) => folder === next), [next, "write"], "its Undo while it answers");
		const given = new AnswerFolders(talk);
		given.give(began, "write");
		assert.equal((await remove(began)).body.ends, undefined);
		assert.ok(!menu(talk).some(([folder]) => folder === began) && given.over([]).length === 0, "another one stays with the answer");
		assert.equal((await remove(talkOwn)).body.code, "own_folder");
		await remove(next);
		await choose(talk, theirs("Third"));
		await ownAgain(talk);
	});
	assert.deepEqual([worksThereNow(talk), folderOf(talk), isOwnFolder(read(talk))], [{ folder: "Talk", own: true }, talkOwn, true]);
	assert.ok(!reads(talk).some(([folder]) => folder === next), "another choice brought back what was taken off");
	assert.equal((await call("POST", `persistent-agents/${talk}/also-allowed/restore`, { path: next })).status, 200, "its Undo");
	assert.ok(reads(talk).some(([folder, access]) => folder === next && access === "read"));
	// One that holds the folder it works in is as good a choice as between two answers.
	await choose(talk, theirs("Next/Deep"));
	await answers(async () => { await choose(talk, next); });
	assert.deepEqual([worksThereNow(talk), folderOf(talk)], [{ folder: "Next" }, next]);
	// Chosen, and it was on the list: it can't be stopped under the tick. A link put in its place is no folder of the room's, on no page.
	const secret = theirs("Secret", { "salary.txt": "s\n" }), sub = theirs("Next/Sub");
	await answers(async () => {
		await choose(talk, began);
		assert.equal((await remove(began)).body.code, "works_here");
		await choose(talk, sub);
		assert.equal(foldersShown(talk).room.state === "open" && (await pages())[0], sub);
		fs.rmdirSync(sub);
		fs.symlinkSync(secret, sub);
		assert.equal((await pages())[0], next, "every page shows where the link leads");
		for (const file of [path.join(secret, "salary.txt"), path.join(sub, "salary.txt")]) assert.equal((await app.inject({ method: "GET", url: `/api/persistent-agents/${talk}/folder/file?path=${encodeURIComponent(file)}`, headers: local })).statusCode, 403);
	});
	assert.deepEqual([worksThereNow(talk), folderOf(talk)], [{ folder: "Sub", stays: true }, next]);
	fs.unlinkSync(sub);
	// Gone from the disk by then: the room goes on where it was, and says so.
	await answers(async () => { await choose(talk, theirs("Short")); fs.rmSync(path.join(home, "Short"), { recursive: true }); });
	assert.deepEqual([worksThereNow(talk), folderOf(talk)], [{ folder: "Short", stays: true }, next]);
	// A stop before the answer is over: the next start goes on there.
	await answers(async () => { await choose(talk, other); });
	const heldBefore = list(talk).filter((each) => each.path !== talkOwn);
	saveAlsoAllowedFolders(talk, [...heldBefore, { path: talkOwn, access: "write" }]);
	worksThereAfterStop();
	assert.deepEqual([folderOf(talk), reads(talk).filter(([, , each]) => each)], [other, [[talkOwn, "write", "own"]]], "a start took back the right to its own folder");
	row("chosen while the room answers, by the menu or in the chat, every page names the new folder at once and the answer ends where it began");

	// ── A folder of the menu swapped for a link since it was read ──
	const { folderToWorkIn } = await import("../src/room-folder-chosen.js");
	const asker = create("Asker"), team = theirs("Team"), plans = theirs("Team/Plans"), desk1 = theirs("Desk 1"), hidden = theirs("Hidden", { "salary.txt": "s\n" });
	const press = (folder: string) => call("PUT", `persistent-agents/${asker}/workspace-default`, { root: folder, fromList: true });
	const copyWith = (folder: object, name: string) => call("POST", `persistent-agents/${asker}/new-room`, { name, folder, bring: {} });
	const swap = (folder: string) => { fs.renameSync(folder, `${folder} away`); fs.symlinkSync(hidden, folder); };
	const back = (folder: string) => { fs.unlinkSync(folder); fs.renameSync(`${folder} away`, folder); };
	const refused = async () => { const before = JSON.stringify(list(asker)), { status, body } = await press(plans); return [status, body.code, folderOf(asker), before === JSON.stringify(list(asker))]; };
	await choose(asker, desk1);
	saveAlsoAllowedFolders(asker, [{ path: plans, access: "read" }]);
	assert.deepEqual(menu(asker).find(([folder]) => folder === plans), [plans, "read", "given"]);
	swap(plans);
	assert.deepEqual(await refused(), [400, "root_not_found", desk1, true], "a press on the menu followed a link");
	saveAlsoAllowedFolders(asker, []);
	assert.deepEqual(await refused(), [400, "root_not_found", desk1, true], "off the list by a command, the press followed the link");
	back(plans);
	await choose(asker, team);
	saveAlsoAllowedFolders(asker, [{ path: plans, access: "read" }]);
	talks(asker, team);
	await answers(async () => {
		await choose(asker, desk1);
		assert.ok(menu(asker).some(([folder]) => folder === plans));
		swap(plans);
		assert.deepEqual([await refused(), folderToWorkIn(asker)], [[400, "root_not_found", team, true], { folder: desk1 }], "while the room answers, the press followed the link");
		back(plans);
	}, asker);
	assert.deepEqual([worksThereNow(asker), (await press(plans)).status, folderOf(asker)], [{ folder: "Desk 1" }, 200, plans]);
	swap(plans);
	for (const kind of ["same", "inside"]) assert.equal((await copyWith({ kind }, `Copy ${kind}`)).body.code, "not_made", `a room made from this one, ${kind} folder, followed the link`);
	assert.deepEqual(fs.readdirSync(hidden), ["salary.txt"]);
	back(plans);
	const shortcut = path.join(home, "Short way");
	fs.symlinkSync(team, shortcut);
	await choose(asker, shortcut);
	assert.equal(read(asker)!.roots[0].realpath, team, "a way through the person's own link");
	assert.equal((await press(plans)).status, 200);
	await choose(asker, shortcut);
	const copied = await copyWith({ kind: "same" }, "Copy of a short way");
	assert.equal(read(copied.body.roomId)!.roots[0].realpath, team, JSON.stringify(copied.body));
	row("a folder of the menu that became a link is not found, also for a room made from this one, and the person's own links go on working");

	// ── What the window gave counts as the person's pick for this room, until they take the folder away ──
	const { pickedBefore, windowGaveFolder } = await import("../src/room-box/picked-folders.js");
	const pair = create("Pair"), one = theirs("Picked one"), two = theirs("Picked two");
	const picked = (folder: string, roomId = pair) => { const { dev, ino } = fs.lstatSync(folder, { bigint: true }); return pickedBefore(roomId, { real: folder, dev: String(dev), ino: String(ino) }, "write"); };
	await choose(pair, one);
	assert.ok(!picked(one), "a folder a page only named");
	for (const folder of [one, two]) { windowGaveFolder(folder); await choose(pair, folder); }
	assert.deepEqual([picked(one), picked(two), picked(one, talk)], [true, true, false]);
	assert.equal((await call("POST", `persistent-agents/${pair}/also-allowed/remove`, { path: one })).status, 200);
	assert.deepEqual([picked(one), picked(two)], [false, true], "Remove leaves it picked");
	row("a folder the window gave is the person's pick for this room, until they take it away");

	// ── A file open in Word, Excel, PowerPoint or LibreOffice keeps its folder from another name ──
	const { openFilesIn } = await import("../src/open-files.js");
	const { folderGoesWithName } = await import("../src/room-name-by-ai.js");
	const marks = theirs("Marks", { "Packing list.docx": "", "~$cking list.docx": "", "Memo-26.docx": "", "~$emo-26.docx": "", "Ab.docx": "", "~$Ab.docx": "", "in/Costs.xlsx": "", "in/~$Costs.xlsx": "", "in/XXCosts.xlsx": "", "Talk.pptx": "", "~$Talk.pptx": "", "Song.odt": "", ".~lock.Song.odt#": "", "Closed.docx": "", "~$Gone.docx": "" });
	assert.deepEqual(openFilesIn(marks).map(({ file, program }) => `${file} ${program}`).sort(), ["Ab.docx Word", "Memo-26.docx Word", "Packing list.docx Word", "Song.odt LibreOffice", "Talk.pptx PowerPoint", `${path.join("in", "Costs.xlsx")} Excel`]);
	const typing = create("Typing"), typed = put(folderOf(typing), { "Packing list.docx": "first\n", "~$cking list.docx": "Robin" });
	folderGoesWithName(typing, "Typing", "Beach");
	assert.equal(folderOf(typing), typed, "the folder was renamed under Word");
	row("a file open in another program is known, and the room's folder keeps its name until it is closed");

	// ── Deleted with the room, wherever it works ──
	const mixed = create("Mixed"), mixedOwn = put(folderOf(mixed), { "a.md": "a\n", "in/b.md": "b\n" }), desk = theirs("Desk", { "a.md": "a\n" }), second = theirs("Second");
	await choose(mixed, desk);
	await choose(mixed, second);
	const counts = (await call("GET", `persistent-agents/${mixed}/lifecycle-counts`)).body;
	assert.deepEqual([ownFolderToDelete(mixed), counts.ownFolder.files], [mixedOwn, 2], JSON.stringify(counts));
	const record = path.join(policies.persistentAgentRootPath(mixed), "runtime", "own-folder.json"), as = fs.readFileSync(record);
	fs.rmSync(record);
	fs.mkdirSync(record);
	assert.equal((await call("GET", `persistent-agents/${mixed}/lifecycle-counts`)).body.filesUncounted, true, "a wrong number, or none, where it can't be told");
	fs.rmdirSync(record);
	fs.writeFileSync(record, as);
	const gone = await call("POST", `persistent-agents/${mixed}/purge`, { confirmation: `DELETE ${mixed} FOREVER`, withOwnFolder: true });
	assert.equal(gone.body.ownFolder, "deleted", JSON.stringify(gone.body));
	assert.equal(fs.existsSync(mixedOwn), false);
	assert.deepEqual([fs.readdirSync(desk), fs.readdirSync(second), text(invoices, "plan.docx")], [["a.md"], [], "the person's\n"], "a folder of the person's was touched");
	row("the kept files go with their room, counted before, and no folder the person chose does");

	// ── The one a test version made in sight ──
	const open = path.join(home, "Exxperts rooms");
	const asBefore = (name: string, files: Record<string, string>): [string, string] => {
		const id = create(name), hidden = folderOf(id), folder = put(path.join(open, name), files);
		fs.mkdirSync(folder, { recursive: true });
		policies.writePersistentRoomDefaultCapabilityPolicy({ ...read(id)!, roots: policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: id, repoRoot: REPO_ROOT, root: folder, workspaceAccessMode: "localFiles", source: "own" }).roots });
		fs.writeFileSync(path.join(policies.persistentAgentRootPath(id), "runtime", "own-folder.json"), JSON.stringify({ schemaVersion: 1, path: folder, was: [{ path: path.join(open, `${name} before`), until: 1 }] }));
		fs.rmdirSync(hidden);
		return [id, folder];
	};
	const [used, usedFolder] = asBefore("Used", { "report.md": "r\n" }), [bare, bareFolder] = asBefore("Bare", {}), [seen, seenFolder] = asBefore("Seen", { ".DS_Store": "x" });
	const switches = read(used)!.commands;
	endNewNames();
	assert.deepEqual([folderOf(used), read(used)!.roots[0].source, read(used)!.commands], [usedFolder, "manual", switches]);
	assert.equal(whereItIsNow(used)(path.join(open, "Used before", "report.md")), path.join(usedFolder, "report.md"));
	assert.equal(text(usedFolder, "report.md"), "r\n");
	assert.equal(ownFolderToDelete(used), null, "it would go with the room");
	assert.deepEqual([folderOf(bare), isOwnFolder(read(bare)), fs.existsSync(bareFolder)], [path.join(rooms, "Bare"), true, false]);
	assert.deepEqual([folderOf(seen), fs.existsSync(path.join(seenFolder, ".DS_Store"))], [seenFolder, true], "only an empty one goes");
	const stands = JSON.stringify([used, bare, seen].map((id) => read(id)));
	endNewNames();
	assert.equal(JSON.stringify([used, bare, seen].map((id) => read(id))), stands, "a second start changed something");
	row("one a test version made in sight stays where it is, with its files, as a folder its person chose; an empty one goes");

	// ── A profile goes with what its rooms made ──
	const profile = path.join(home, ".exxperts-Work", ".exxperts", "app", "personalized-agents", "trip", "runtime");
	const kept = put(path.join(rooms, "Trip"), { "a.md": "a\n", "b.md": "b\n" });
	put(profile, { "own-folder.json": JSON.stringify({ schemaVersion: 1, path: kept, was: [] }) });
	put(path.join(home, ".exxperts-Work", ".exxperts", "app", "personalized-agents", "odd", "runtime"), { "own-folder.json": JSON.stringify({ schemaVersion: 1, path: folderOf(bare) }) });
	put(path.join(home, ".exxperts-Work", ".exxperts", "app", "personalized-agents", "sly", "runtime"), { "own-folder.json": JSON.stringify({ schemaVersion: 1, path: invoices }) });
	put(folderOf(bare), { "mine.md": "m\n" });
	assert.deepEqual((await call("GET", "settings/state-profile/files?name=Work")).body, { files: { files: 2, more: false } });
	const deleted = await call("POST", "settings/state-profile/delete", { name: "Work" });
	assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
	assert.equal(fs.existsSync(kept), false, "its files stayed where nobody finds them");
	assert.ok(fs.existsSync(path.join(folderOf(bare), "mine.md")) && fs.existsSync(invoices), "a folder of another profile's room, or of the person's, went");
	row("a deleted profile takes what its rooms made along, counted before, and nothing else");
	console.log("room folder chosen smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
