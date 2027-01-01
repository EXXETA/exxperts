// "When an invoice lands in Downloads": which files start a room, in a made-up home, with the clock in hand.
//
// - what is there already starts nothing, unless the person wants it; only files of the kind and with the words count;
// - a file is taken once it is whole: not while it is empty, while the browser's own file stands beside it, while it grows, or
//   while its end is missing; many at once are one run;
// - each file once: also after a restart, moved away and back, renamed, saved anew, and where the app closed half way;
// - a folder that is gone, a drive taken out and one that can't be opened start nothing, and what was known stays known;
//   one that doesn't answer never takes all the threads the app reads files with;
// - links, second names of other files, keys and hidden files are never taken, and a folder that became a link neither;
// - a whole home, the system's and the app's own folders are refused; a run's own files start nothing;
// - paused, changed or deleted nothing old comes; a failed run is asked once more, and one that failed twice keeps its files for Run again until
//   it ran well; so many runs a day and no more.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-waits-"))), "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd() });
const row = (text: string) => console.log(`✓ ${text}`);

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createBackgroundRun } = await import("../src/background-runs.js");
const { runsNow } = await import("../src/scheduled-runs-now.js");
const { TRY_AGAIN_MS } = await import("../src/asked-by-app.js");
const { listPersistentRoomScheduleJobs } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { listShelfFilesWithOrigin } = await import("../src/persistent-room-shelf.js");
const waits = await import("../src/folder-waits/folder-waits.js");
const { isWanted, readFolderOffer, readFolderWait, wantedWords } = await import("../src/folder-waits/folder-wait-offer.js");
const { isWaitRun } = await import("../src/folder-waits/wait-run.js");

const newRoom = (name: string) => createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
let clock = Date.now();
/** One look, that much later. */
const look = (ms = 11_000) => waits.lookForFiles(clock += ms);
/** Long enough for a file to count as whole, and for others to come with it. */
const settle = async () => { for (let n = 0; n < 4; n += 1) await look(); };
const ends = (roomId: string, jobId: string, status: string, more: object = {}) => createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger: "schedule-due", schedulerJobId: jobId, dueAt: new Date(clock).toISOString() }, status, now: new Date(clock), ...more } as any);
const tasks = (roomId: string) => listPersistentRoomScheduleJobs(roomId);

const PDF = "%PDF-1.4\n1 0 obj\nendobj\ntrailer\n%%EOF\n";
let folders = 0;
/** A room with a folder of its own to watch. */
async function watching(more: { kind?: string; words?: string[]; before?: string[]; start?: boolean } = {}) {
	const folder = path.join(home, `Folder ${folders += 1}`);
	fs.mkdirSync(folder);
	const put = (name: string, text = PDF) => fs.writeFileSync(path.join(folder, name), text);
	for (const name of more.before ?? []) put(name);
	const roomId = newRoom(`Room ${folders}`);
	const ask = readFolderWait({ name: "Invoices", instructions: "Say what is due.", folder, kind: more.kind ?? "pdf", words: more.words ?? [] });
	assert.ok(!("problem" in ask));
	const made = await waits.addFolderWait(roomId, ask, more.start === true, "press-1");
	assert.ok(made && !("trouble" in made), JSON.stringify(made));
	const now = () => waits.readFolderWaits(roomId)[0]!;
	return {
		folder, put, roomId, ask, id: made.id, now,
		rm: (name: string) => fs.rmSync(path.join(folder, name)),
		/** What every run so far was given, one list for each. */
		ran: () => [...now().ran].reverse().map(({ files }) => files),
		done: (status = "succeeded", more: object = {}) => ends(roomId, tasks(roomId).at(-1)!.id, status, more),
		files: () => listShelfFilesWithOrigin(roomId).map((file) => file.name).sort(),
	};
}

try {
	// ── Which files ──
	assert.equal(isWanted({ kind: "pdf", words: ["invoice", "Rechnung"] }, "RECHNUNG Dezember.PDF"), true);
	assert.equal(isWanted({ kind: "any", words: ["Übersicht"] }, "u\u0308bersicht.txt"), true, "a Mac writes ü as two letters");
	for (const name of ["invoice.pdf.exe", "invoice", "pdf"]) assert.equal(isWanted({ kind: "pdf", words: [] }, name), false, name);
	assert.equal(wantedWords({ kind: "pdf", words: ["invoice", "bill"] }), "PDFs with “invoice” or “bill” in the name");
	assert.deepEqual(readFolderOffer({ repeat: "file", name: "Bills", instructions: "Sum up.", file_kind: "pdf", file_words: ["bill"], folder: "/etc" }), { name: "Bills", instructions: "Sum up.", kind: "pdf", words: ["bill"] }, "a chat's AI names no folder");
	row("the words a person reads and the files that count are the same thing");

	const first = await watching({ words: ["invoice"], before: ["invoice old.pdf"] });
	await settle();
	assert.deepEqual([first.ran(), tasks(first.roomId)], [[], []], "what was there is left alone");
	first.put("holiday.pdf");
	first.put("invoice.txt");
	first.put("Invoice May.pdf");
	await settle();
	assert.deepEqual(first.ran(), [["Invoice May.pdf"]]);
	const [task] = tasks(first.roomId);
	assert.ok(isWaitRun(task!) && task!.memoryOff && task!.tellOnlyNew, "a run of the app's own");
	assert.ok(task!.prompt.includes("Say what is due.") && !/May|holiday|Folder/.test(task!.prompt), `the task's words hold something of the file: ${task!.prompt}`);
	assert.deepEqual(listShelfFilesWithOrigin(first.roomId).map(({ name, from }) => [name, from]), [["Invoice May.pdf", "folder"]], "the room has a copy that says where it is from");
	assert.ok(fs.existsSync(path.join(first.folder, "Invoice May.pdf")), "the person's own stays");
	first.done();
	await settle();
	assert.equal(tasks(first.roomId).length <= 1 && first.ran().length === 1, true, "and it is told once");
	row("only a new file of the kind and with the words starts the room, which gets a copy and never its name in the task");

	const start = await watching({ before: ["a.pdf", "b.pdf"], start: true });
	await settle();
	assert.deepEqual(start.ran(), [["a.pdf", "b.pdf"]], "wanted, those there already are one run");
	assert.equal((await waits.addFolderWait(start.roomId, start.ask, true, "press-1") as { id: string }).id, start.id, "pressed twice it makes one");
	assert.equal(waits.readFolderWaits(start.roomId).length, 1);
	row("files that are there already count only when the person says so");

	// ── Whole ──
	const half = await watching();
	half.put("report.pdf", "");
	await settle();
	await look(60_000);
	assert.deepEqual(half.ran(), [], "nothing in it yet");
	half.put("report.pdf");
	half.put("report.pdf.part", "%PDF");
	await settle();
	assert.deepEqual(half.ran(), [], "the browser still writes beside it");
	half.put("report.pdf", "%PDF-1.4 the first page");
	half.rm("report.pdf.part");
	await settle();
	assert.deepEqual(half.ran(), [], "a PDF without its end isn't whole, however quiet it is");
	for (const pages of ["1", "2", "3"]) { half.put("report.pdf", `${"x".repeat(Number(pages))}${PDF}`); await look(4_000); }
	assert.deepEqual(half.ran(), [], "it grows");
	await settle();
	assert.deepEqual(half.ran(), [["report.pdf"]]);
	half.done();
	half.put("cut.pdf", "%PDF-1.4 cut off for good");
	for (let n = 0; n < 5; n += 1) await look(30_000);
	assert.deepEqual(half.ran(), [["report.pdf"], ["cut.pdf"]], "one that stays without an end is taken after two quiet minutes");
	row("a file is taken once it is whole");

	const many = await watching({ kind: "any" });
	for (let n = 1; n <= 25; n += 1) many.put(`scan ${String(n).padStart(2, "0")}.txt`, `page ${n}`);
	many.put("scan 26.txt", "");
	await look();
	await look();
	assert.deepEqual(many.ran(), [], "the last one is still on its way");
	many.put("scan 26.txt", "page 26");
	await settle();
	assert.deepEqual(many.ran().map((files) => files.length), [20], "many at once are one run, of as many as a chat can hold");
	many.done();
	await settle();
	assert.deepEqual([many.ran().map((files) => files.length), new Set(many.ran().flat()).size], [[20, 6], 26], "and the rest are the next one, each once");
	row("many files at once are one run, and none is left out or taken twice");

	// ── Once ──
	const once = await watching({ before: ["known.pdf"] });
	fs.renameSync(path.join(once.folder, "known.pdf"), path.join(home, "aside.pdf"));
	await look(60_000);
	fs.renameSync(path.join(home, "aside.pdf"), path.join(once.folder, "known.pdf"));
	fs.renameSync(path.join(once.folder, "known.pdf"), path.join(once.folder, "known, new name.pdf"));
	await settle();
	assert.deepEqual(once.ran(), [], "moved away and back under another name it is the same file");
	fs.writeFileSync(path.join(home, "draft.pdf"), `${PDF} changed`);
	fs.renameSync(path.join(home, "draft.pdf"), path.join(once.folder, "known, new name.pdf"));
	await settle();
	await look(11 * 60_000);
	assert.deepEqual(once.ran(), [], "saved anew by a program it is no new file");
	once.rm("known, new name.pdf");
	await look(60_000);
	once.put("known, new name.pdf", `${PDF}another one`);
	await settle();
	assert.equal(once.ran().length, 1, "deleted, and later another of that name: that one is new");
	once.done();
	// Closed between writing down which files it took and noting them as known.
	const kept = path.join(agentsRoot, once.roomId, "runtime", "folder-waits", `${once.id}.json`), before = fs.readFileSync(kept, "utf8");
	once.put("late.pdf");
	await settle();
	fs.writeFileSync(kept, before);
	await look(11 * 60_000);
	once.done();
	await settle();
	await look(11 * 60_000);
	assert.deepEqual(once.ran().flat().filter((name) => name === "late.pdf").length, 1, "closed half way, it is taken once");
	fs.writeFileSync(kept, "{ half");
	await look(11 * 60_000);
	assert.equal(once.ran().length, 2, "where what is known can't be read, nothing old comes as news");
	once.put("after.pdf");
	await settle();
	assert.deepEqual(once.ran().at(-1), ["after.pdf"], "and what comes next does");
	row("each file once, also renamed, saved anew, and where the app closed half way");

	// ── Away ──
	const away = await watching({ before: ["there.pdf"] });
	fs.renameSync(away.folder, `${away.folder} away`);
	await look(60_000);
	assert.equal(waits.folderTrouble(away.id), "gone");
	fs.renameSync(`${away.folder} away`, away.folder);
	away.put("meanwhile.pdf");
	await settle();
	assert.equal(waits.folderTrouble(away.id), undefined);
	assert.deepEqual(away.ran(), [["meanwhile.pdf"]], "back again, only what is new counts");
	away.done();
	const secrets = path.join(home, "Private");
	fs.mkdirSync(secrets);
	fs.writeFileSync(path.join(secrets, "diary.pdf"), PDF);
	fs.renameSync(away.folder, `${away.folder} away`);
	fs.symlinkSync(secrets, away.folder);
	await settle();
	await look(11 * 60_000);
	await settle();
	assert.deepEqual([away.ran().length, away.files().includes("diary.pdf")], [1, false], "a link in the folder's place leads nowhere");
	assert.equal(waits.folderTrouble(away.id), "gone");
	assert.deepEqual([await waits.editFolderWait(away.roomId, away.id, { ...away.ask, words: ["diary"] }), away.now().folder], [{ trouble: "gone" }, away.folder], "other words for its files made it follow the link");
	row("a folder that goes away or becomes a link starts nothing, and what was known stays known");

	// ── What is never taken ──
	const never = await watching({ kind: "any" });
	fs.symlinkSync(path.join(secrets, "diary.pdf"), path.join(never.folder, "link.pdf"));
	fs.linkSync(path.join(secrets, "diary.pdf"), path.join(never.folder, "second name.pdf"));
	for (const name of [".hidden", "~$open.docx", "id_rsa", "server.pem", ".env", "desktop.ini", "Unconfirmed 1.crdownload", "x.download"]) never.put(name, "text");
	fs.mkdirSync(path.join(never.folder, "sub"));
	fs.writeFileSync(path.join(never.folder, "sub", "deep.pdf"), PDF);
	await settle();
	await look(3 * 60_000);
	assert.deepEqual([never.ran(), never.files()], [[], []]);
	never.put("big.txt", "x".repeat(25 * 1024 * 1024 + 1));
	await settle();
	assert.deepEqual([never.ran(), never.now().tooLarge], [[], "big.txt"], "too large is said, and starts nothing");
	never.put("\u202Efdp.exe.txt", "text");
	await settle();
	assert.deepEqual([never.now().ran[0]!.files, never.files()], [["fdp.exe.txt"], ["fdp.exe.txt"]], "a name that would read backwards is shown as it is");
	row("links, keys, hidden files, folders and files that are too large are never taken");

	for (const folder of [home, "/", path.join(home, ".exxperts"), process.platform === "win32" ? process.env.SystemRoot! : "/usr/bin", path.join(home, ".ssh"), path.join(home, "Folder 1", "..")]) {
		fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
		const made = await waits.addFolderWait(first.roomId, { ...first.ask, folder }, false);
		assert.deepEqual(made, { trouble: "refused" }, `${folder} was taken: ${JSON.stringify(made)}`);
	}
	assert.deepEqual(await waits.addFolderWait(first.roomId, { ...first.ask, folder: path.join(home, "nowhere") }, false), { trouble: "gone" });
	assert.deepEqual(await waits.addFolderWait(first.roomId, { ...first.ask, folder: "Downloads" }, false), { trouble: "gone" });
	row("a whole home, the system's folders and the app's own are refused");

	// ── The room's own files ──
	const loop = await watching();
	loop.put("made by the task.pdf");
	await waits.madeByTask(path.join(loop.folder, "made by the task.pdf"));
	await settle();
	assert.deepEqual(loop.ran(), [], "what a task made starts no task");

	// ── Paused, changed, failed, too often ──
	const held = await watching();
	waits.pauseFolderWait(held.roomId, held.id, true);
	held.put("while paused.pdf");
	await settle();
	waits.pauseFolderWait(held.roomId, held.id, false);
	await settle();
	assert.deepEqual(held.ran(), [], "what came while it was paused is no news");
	held.put("one.pdf");
	await settle();
	held.done("failed", { reason: "execution_failed" });
	await look(60_000);
	assert.equal(tasks(held.roomId).length, 1, "not at once");
	await look(TRY_AGAIN_MS);
	await look();
	assert.match(tasks(held.roomId).at(-1)!.prompt, /check before you repeat anything that sends/);
	assert.deepEqual(waits.arrivedFor(held.roomId, tasks(held.roomId).at(-1)!)!.files.map(({ as }) => as), ["one.pdf"]);
	held.done("failed", { reason: "execution_failed" });
	await look(TRY_AGAIN_MS);
	await look();
	assert.equal(held.now().asked, undefined, "never a third time");
	assert.deepEqual([held.ran(), held.files()], [[["one.pdf"]], ["one.pdf"]], "one file, one copy, once in the list");
	await waits.editFolderWait(held.roomId, held.id, { ...held.ask, words: ["bill"] });
	held.put("no.pdf");
	held.put("bill.pdf");
	await settle();
	assert.deepEqual(held.ran().at(-1), ["bill.pdf"], "changed, it goes by the new words");
	const asked = tasks(held.roomId).at(-1)!.id;
	waits.removeFolderWait(held.roomId, held.id);
	assert.equal(tasks(held.roomId).some(({ id }) => id === asked), false, "deleted, its task goes too");
	row("paused, changed or deleted nothing old comes, and a failed run is asked once more");

	const lost = await watching(), given = (id: string) => waits.arrivedFor(lost.roomId, tasks(lost.roomId).find((task) => task.id === id)!)?.files.map(({ as }) => as);
	/** Fails twice, as while the AI is away. */
	const failsTwice = async () => {
		for (let n = 0; n < 2; n += 1) {
			lost.done("failed", { reason: "execution_failed" });
			await look(TRY_AGAIN_MS);
			await look();
		}
		return tasks(lost.roomId).at(-1)!.id;
	};
	lost.put("garage.pdf");
	await settle();
	const garage = await failsTwice();
	assert.deepEqual(given(garage), ["garage.pdf"], "Run again gives the room its file once more");
	lost.put("dentist.pdf");
	await settle();
	assert.deepEqual([given(garage), given(tasks(lost.roomId).at(-1)!.id)], [["garage.pdf"], ["dentist.pdf"]], "the next file has a run of its own, and the line of the failed one stays");
	const dentist = await failsTwice();
	await waits.editFolderWait(lost.roomId, lost.id, { ...lost.ask, name: "Bills" });
	assert.deepEqual(tasks(lost.roomId).map(({ id }) => id), [garage, dentist], "each failed run has one line, also under the old name");
	ends(lost.roomId, garage, "succeeded");
	lost.put("school.pdf");
	await settle();
	assert.deepEqual(tasks(lost.roomId).map(({ id }) => given(id)), [["dentist.pdf"], ["school.pdf"]], "run again and told, its line goes like any other");
	waits.removeFolderWait(lost.roomId, lost.id);
	assert.deepEqual(tasks(lost.roomId), [], "deleted, its failed lines go too");
	row("a file whose run failed twice is there for Run again, until a run of it went well");

	// ── A file of the app's own that can't be read or written just now ──
	const { readFileSync, renameSync } = fs;
	const moved = await watching({ before: ["old 1.pdf", "old 2.pdf"] }), other = path.join(home, "Other folder");
	fs.mkdirSync(other);
	fs.writeFileSync(path.join(other, "older.pdf"), PDF);
	await settle();
	const inRoom = (file: unknown, name: string) => String(file).includes(moved.roomId) && path.basename(String(file)) === name;
	fs.renameSync = (from, to) => {
		if (inRoom(to, "folder-waits.json")) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		renameSync(from, to);
	};
	await assert.rejects(waits.editFolderWait(moved.roomId, moved.id, { ...moved.ask, folder: other }), /no space/);
	fs.renameSync = renameSync;
	await settle();
	assert.deepEqual([moved.now().folder, moved.ran()], [moved.folder, []], "a change that can't be saved leaves the folder as it was, and none of its old files is new");
	fs.readFileSync = ((file: any, ...how: any[]) => {
		if (inRoom(file, "schedules.json")) throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
		return (readFileSync as any)(file, ...how);
	}) as typeof readFileSync;
	try {
		await waits.editFolderWait(moved.roomId, moved.id, { ...moved.ask, folder: other });
	} finally {
		fs.readFileSync = readFileSync;
	}
	await settle();
	assert.deepEqual([moved.now().folder, moved.ran()], [other, []], "tasks that are over can wait to be cleared: the change is saved, and nothing old comes");
	fs.writeFileSync(path.join(other, "new.pdf"), PDF);
	let full = 0;
	fs.renameSync = (from, to) => {
		if (inRoom(to, "folder-waits.json") && (full += 1) <= 2) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		renameSync(from, to);
	};
	await settle();
	fs.renameSync = renameSync;
	await settle();
	assert.ok(full > 2);
	assert.deepEqual([moved.ran(), moved.files()], [[["new.pdf"]], ["new.pdf"]], "a file that couldn't be noted is given once, and the room has one copy of it");
	row("a disk that is full or can't be read for a moment gives a room no old file, and none twice");

	// ── Other files are wanted while a run of the old ones isn't over ──
	for (const how of ["failed once", "under way"] as const) {
		const other = await watching(), given = () => tasks(other.roomId).map((task) => waits.arrivedFor(other.roomId, task)!.files.map(({ as }) => as));
		other.put("holiday.pdf");
		await settle();
		other.done(how === "under way" ? "running" : "failed", how === "under way" ? {} : { reason: "execution_failed" });
		if (how === "under way") runsNow.set("run", { runId: "run", roomId: other.roomId, taskId: tasks(other.roomId)[0]!.id, name: "", startedAt: clock, limit: new AbortController() });
		await look();
		await waits.editFolderWait(other.roomId, other.id, { ...other.ask, words: ["invoice"] });
		runsNow.clear();
		if (how === "under way") other.done("failed", { reason: "execution_failed" });
		await look(TRY_AGAIN_MS);
		await look();
		assert.deepEqual([other.ran(), given()], [[["holiday.pdf"]], [["holiday.pdf"]]], `${how}: the room isn't asked about the old one again, and its line has it for Run again`);
		other.put("invoice.pdf");
		await settle();
		assert.deepEqual(given(), [["holiday.pdf"], ["invoice.pdf"]], how);
	}
	row("where other files are wanted now, a run of the old ones that fails isn't tried again by itself");

	// Whatever the person does while a look is under way counts from then on, at every step of the look: nothing it saw before comes back.
	type Watched = Awaited<ReturnType<typeof watching>>;
	const steps = ["stat", "lstat", "realpath", "readdir", "open"] as const, disk = fs.promises as any;
	for (const [what, change, wanted] of [
		["narrowed", (one: Watched) => waits.editFolderWait(one.roomId, one.id, { ...one.ask, words: ["invoice"] }), "invoice.pdf"],
		["widened", (one: Watched) => waits.editFolderWait(one.roomId, one.id, { ...one.ask, kind: "any" }), "note.txt"],
		["paused and on again", async (one: Watched) => { for (const paused of [true, false]) waits.pauseFolderWait(one.roomId, one.id, paused); }, "new.pdf"],
		["deleted", async (one: Watched) => waits.removeFolderWait(one.roomId, one.id), null],
	] as const) {
		let at = 1, asked = false;
		for (; !asked; at += 1) {
			const one = await watching({ before: ["there.txt"] });
			one.put("holiday.pdf");
			let step = 0, changing: Promise<unknown> | undefined;
			const real = Object.fromEntries(steps.map((name) => [name, disk[name]]));
			for (const name of steps) disk[name] = async (place: unknown, ...more: unknown[]) => {
				if (!changing && String(place).startsWith(one.folder) && (step += 1) === at) {
					asked = one.ran().length > 0;
					changing = change(one);
					await changing;
				}
				return real[name](place, ...more);
			};
			try {
				await settle();
			} finally {
				Object.assign(disk, real);
			}
			// No step of a look is left before the file is given to the room.
			if (!changing || asked) break;
			await settle();
			if (wanted === null) {
				assert.deepEqual([tasks(one.roomId), one.files(), fs.existsSync(path.join(agentsRoot, one.roomId, "runtime", "folder-waits", `${one.id}.json`))], [[], [], false], `${what} at step ${at}`);
				continue;
			}
			assert.deepEqual([one.ran(), one.files()], [[], []], `${what} at step ${at}: nothing from before is given to the room`);
			one.put(wanted);
			await settle();
			assert.deepEqual(one.ran(), [[wanted]], `${what} at step ${at}: what comes then is`);
			waits.removeFolderWait(one.roomId, one.id);
		}
		assert.ok(at > 12, `${what}: a look has more steps than ${at}`);
	}
	row("changed, paused or deleted at any step of a look, nothing it saw before reaches the room");

	// The folder is a room's own and gets another name while the person changes what waits for files in it, or makes that.
	for (const what of ["changed", "made"] as const) {
		let at = 1, renamed = true;
		for (; renamed; at += 1) {
			const one = await watching({ before: ["there.pdf"] }), to = `${one.folder} renamed`, real = Object.fromEntries(steps.map((name) => [name, disk[name]]));
			let step = 0;
			renamed = false;
			for (const name of steps) disk[name] = async (place: unknown, ...more: unknown[]) => {
				if (!renamed && String(place).startsWith(one.folder) && (step += 1) === at) {
					renamed = true;
					fs.renameSync(one.folder, to);
					waits.folderWaitsFollow([one.folder], to);
				}
				return real[name](place, ...more);
			};
			let made: unknown;
			try {
				made = what === "changed" ? await waits.editFolderWait(one.roomId, one.id, { ...one.ask, words: ["invoice"] }) : await waits.addFolderWait(one.roomId, one.ask, false, "press-2");
			} finally {
				Object.assign(disk, real);
			}
			if (!renamed) break;
			assert.equal((made as { folder?: string }).folder, to, `${what}, renamed at step ${at}`);
			assert.ok(waits.readFolderWaits(one.roomId).every(({ folder }) => folder === to));
			fs.writeFileSync(path.join(to, "invoice.pdf"), PDF);
			await settle();
			assert.deepEqual(one.now().ran.map(({ files }) => files), [["invoice.pdf"]], `${what}, renamed at step ${at}: it goes on there`);
			for (const { id } of waits.readFolderWaits(one.roomId)) waits.removeFolderWait(one.roomId, id);
		}
		assert.ok(at > 4, `${what}: more steps than ${at}`);
	}
	row("changed or made while its folder gets another name, it waits at the new one");

	// A run that waits for its second try keeps its files when only what to do is changed during a look.
	const twice = await watching();
	twice.put("one.pdf");
	await settle();
	twice.done("failed", { reason: "execution_failed" });
	await look();
	const { stat: statNow } = fs.promises;
	let changed: Promise<unknown> | undefined;
	fs.promises.stat = (async (place: string, ...more: []) => {
		if (!changed && String(place) === twice.folder) await (changed = waits.editFolderWait(twice.roomId, twice.id, { ...twice.ask, instructions: "Say who sent it." }));
		return statNow(place, ...more);
	}) as typeof statNow;
	await look(TRY_AGAIN_MS);
	fs.promises.stat = statNow;
	await look();
	await look();
	assert.ok(changed);
	assert.match(tasks(twice.roomId).at(-1)!.prompt, /Say who sent it/);
	assert.deepEqual(waits.arrivedFor(twice.roomId, tasks(twice.roomId).at(-1)!)!.files.map(({ as }) => as), ["one.pdf"]);
	waits.removeFolderWait(twice.roomId, twice.id);
	row("a second try has its files and the new words, also when these came during a look");

	const often = await watching();
	for (let n = 1; n <= 14; n += 1) {
		often.put(`${n}.pdf`);
		await settle();
		if (often.now().times === n) often.done();
	}
	assert.equal(often.now().times, 12, "so many a day and no more");
	assert.equal(waits.reachedToday(often.now(), clock), true);
	await look(24 * 3_600_000);
	await settle();
	assert.deepEqual(often.ran().at(-1)?.length, 2, "the rest come the day after, together");
	row("a folder that fills all day starts the room twelve times and no more");
	// ── A drive that stops answering ──
	const dead = [];
	for (let n = 0; n < 5; n += 1) dead.push(await watching());
	const near = await watching(), folders = new Set(dead.map(({ folder }) => folder)), { stat } = fs.promises;
	// As long as it is dead, a look at it never ends; which were reached stands here. Its files lie on a disk of their own.
	let answers = () => {}, reached: string[] = [];
	const answered = new Promise<void>((resolve) => { answers = resolve; });
	for (const { roomId, id } of dead) {
		const known = path.join(agentsRoot, roomId, "runtime", "folder-waits", `${id}.json`);
		fs.writeFileSync(known, JSON.stringify({ ...JSON.parse(fs.readFileSync(known, "utf8")), dev: "a drive on the network" }));
	}
	fs.promises.stat = (async (place: string, ...more: []) => {
		if (folders.has(String(place))) {
			reached.push(String(place));
			await answered;
		}
		return stat(place, ...more);
	}) as typeof stat;
	near.put("near.pdf");
	const rounds: Promise<boolean>[] = [];
	const minute = async () => {
		rounds.push(waits.lookForFiles(clock += 60_000));
		await new Promise((resolve) => setTimeout(resolve, 200));
	};
	for (let n = 0; n < 5; n += 1) await minute();
	assert.ok(reached.length <= 3, `each held look keeps a thread, and the app has four for its files: ${reached.length}`);
	assert.deepEqual(near.ran(), [["near.pdf"]], "a folder on another disk is still looked at");
	answers();
	await Promise.all(rounds);
	fs.promises.stat = stat;
	reached = [];
	dead[4]!.put("late.pdf");
	await settle();
	await settle();
	assert.deepEqual(dead[4]!.ran(), [["late.pdf"]], "once it answers, what came is found");
	row("a drive that doesn't answer holds a few looks and no more, and the other folders are still looked at");
	console.log("folder waits smoke passed");
} finally {
	fs.rmSync(path.dirname(home), { recursive: true, force: true });
}
process.exit(0);
