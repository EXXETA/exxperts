// All files an answer changed, made, moved or deleted, how each stands now, and the way back for one or all
// (room-file-steps.ts, room-file-undo.ts), driven as the page and the room's own tools and commands drive them.
//
// C1  a command's changes come with one step that names every file: changed, new, moved, deleted
// C2  undoing all puts the folder back byte for byte, redoing all brings the command's state again
// C3  a file changed again since: other lines are kept by themselves, the same lines are asked about, and a yes counts only for what was seen
// C4  what is neither text nor small comes back too: a picture, a program, a file too large for a version
// C5  names that were taken since, two files that swapped names, a folder that went: nothing is written over
// C6  a command that fails or is stopped has its step as well
// C7  the file tools' changes, and several steps told as one change each
// C8  what the room deleted stands under the deleted files too, but never its own drafts
// C9  a paired device, another page, a path outside, a folder only read now: refused, nothing changed
// C10 many random answers, each taken back and brought again
// C11 a file the room changed, deleted and made anew, or whose name another file got: how it was at first comes back, and the new one doesn't list it as its own
// C12 a file moved over another or out of the folder, and changed there: what is kept of it stays as it was
// C13 a file replaced by another of the same size, saved at the same time
// C14 a file whose contents can't be read just then: a write keeps it whole, or doesn't happen
// C15 an Excel file whose results the app adds after the command is the command's own still, and goes back with it
// C16 a second name a command gave a file: going back under one name leaves the other, on the file's own page and after several commands
// C17 Delete for good on one file leaves the way back of another that began with the same words
// C18 files of the same size and time over several answers
// C19 a hidden file comes back from the deleted files hidden
// C21 what a person saves while such results are worked out is theirs
// C20 what was held as a second name of a moved file, for want of room, comes back from the deleted files as a file of its own
// C21 what the person saves while the app calculates a command's Excel file is theirs: Undo asks before it goes
// C22 a file undone and brought again stands no longer among the deleted files, and keeps its versions and its rights
// C23 deleted in one command, made anew in the next: Undo and Redo work again and again
// C24 many files taken back at once: the closed places aren't read a dozen times for each
//
// It plants folders in the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FileChanged, FilesChanged, FileStep, FilesUndone } from "../src/room-folder-shapes.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import { madeWorkbook } from "./workbook-made-here.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`file changes smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-file-changes`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { namingMadeFiles } = await import("../src/command-made-files.js");
const { createBashToolDefinition } = await import("@exxeta/exxperts-runtime");
const { failedStep } = await import("../src/room-file-steps.js");
const { foldFiles } = await import("../src/folded-files.js");
const { mergeTexts } = await import("../src/merge-texts.js");
const { VERSION_MAX_BYTES } = await import("../src/room-file-versions.js");
const { saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
const { otherFoldersToChange } = await import("../src/room-files.js");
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
const at = (name: string) => path.join(folder, ...name.split("/"));
const put = (name: string, content: string | Buffer, daysAgo = 0) => {
	fs.mkdirSync(path.dirname(at(name)), { recursive: true });
	fs.writeFileSync(at(name), content);
	if (daysAgo) fs.utimesSync(at(name), new Date(Date.now() - daysAgo * 86_400_000), new Date(Date.now() - daysAgo * 86_400_000));
};
const words = (name: string) => fs.readFileSync(at(name), "utf-8");
/** Everything in the folder: each file's bytes and rights, and the folders. */
const standing = (): Record<string, string> => Object.fromEntries(fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map((each) => {
	const place = path.join(each.parentPath, each.name), name = path.relative(folder, place).split(path.sep).join("/");
	return [name, each.isDirectory() ? "folder" : `${crypto.createHash("sha1").update(fs.readFileSync(place)).digest("hex")} ${fs.statSync(place).mode & 0o777}`]; // portability-ok: compared only with itself from before, on the same system
}).sort(([a], [b]) => a!.localeCompare(b!)));
const empty = () => { for (const name of fs.readdirSync(folder)) fs.rmSync(at(name), { recursive: true, force: true }); };

async function ask(method: "GET" | "POST", route: string, sent: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
	const query = method === "GET" && Object.keys(sent).length ? `?${new URLSearchParams(sent as Record<string, string>)}` : "";
	const answer = await app.inject({ method, url: `/api/persistent-agents/${roomId}/folder/${route}${query}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files", ...headers }, ...(method === "POST" ? { payload: sent } : {}) });
	return { status: answer.statusCode, body: answer.json() };
}
const good = async <T>(...asked: Parameters<typeof ask>): Promise<T> => {
	const answer = await ask(...asked);
	assert.equal(answer.status, 200, `${asked.slice(0, 2)}: ${JSON.stringify(answer.body)}`);
	return answer.body as T;
};
const shown = (steps: string[]) => good<FilesChanged>("GET", "changes", { steps: steps.join(",") });
const go = (steps: string[], to: "before" | "after", more: { paths?: string[]; anyway?: Record<string, string> } = {}) => good<FilesUndone>("POST", "changes", { steps, to, ...more });
const told = ({ files }: { files: FileChanged[] }) => files.map((file) => `${file.did}${file.changed ? "+changed" : ""} ${file.from ? `${file.from} > ` : ""}${file.path}: ${file.stands}${file.undo ? " undo" : ""}${file.redo ? " redo" : ""}${file.keeps ? " keeps" : ""}${file.lost ? ` lost ${file.lost}` : ""}`).sort();

let calls = 0;
/** One command of the room's, run as the app runs it. */
async function run(act: string | (() => void), command = typeof act === "string" ? act : ""): Promise<FileStep> {
	const inner = typeof act === "string" ? createBashToolDefinition(folder) : { name: "bash", execute: async () => { act(); return { content: [], details: {} }; } };
	const tool = namingMadeFiles(inner as never, folder, { off: () => null, notStarted: () => {} }, { roomId, otherFolders: () => otherFoldersToChange(policy()) });
	const result = await tool.execute(`run-${++calls}`, { command } as never, undefined, undefined, undefined as never);
	return (result.details as { fileStep: FileStep }).fileStep;
}
async function tool(name: "write" | "edit", input: Record<string, unknown>): Promise<FileStep> {
	const found = createPersistentRoomWorkspaceTools(policy()).find((each) => each.name === name)!;
	return ((await found.execute(`call-${++calls}`, input as never, undefined, undefined, undefined as never)).details as { fileStep: FileStep }).fileStep;
}

try {
	const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff]), crypto.randomBytes(400_000)]);
	const letter = crypto.randomBytes(5_000);
	const plant = () => {
		empty();
		put("plan.md", "# Plan\n\nStart at nine\nLunch\nHome\n", 40);
		put("notes.txt", "one\ntwo\n", 3);
		put("photos/pier.png", picture, 200);
		put("old/offer.csv", "a,1\nb,2\n", 90);
		put("old/letter.docx", letter, 90);
		put("left alone.txt", "mine\n", 5);
		put("run.sh", "#!/bin/sh\necho hi\n", 5); // portability-ok: never run: a file whose mode has to come back
		fs.chmodSync(at("run.sh"), 0o755);
	};
	plant();
	const before = standing();
	const many = `sed -i.bak 's/nine/ten/' plan.md && rm plan.md.bak && mv notes.txt "my notes.txt" && mkdir -p out/deep && mv photos/pier.png out/deep/harbour.png && rm -r old && rm run.sh && printf 'sum,3\\n' > out/sum.csv`;
	const step = await run(many);
	assert.deepEqual(step.files.map((file) => [file.did, file.from ?? "", file.path, file.lines?.added ?? 0]).sort(), [
		["changed", "", "plan.md", 1], ["deleted", "", "old/letter.docx", 0], ["deleted", "", "old/offer.csv", 0], ["deleted", "", "run.sh", 0],
		["moved", "notes.txt", "my notes.txt", 0], ["moved", "photos/pier.png", "out/deep/harbour.png", 0], ["new", "", "out/sum.csv", 0],
	]);
	const after = standing();
	assert.deepEqual(told(await shown([step.id])), [
		"changed plan.md: done undo", "deleted old/letter.docx: done undo", "deleted old/offer.csv: done undo", "deleted run.sh: done undo",
		"moved notes.txt > my notes.txt: done undo", "moved photos/pier.png > out/deep/harbour.png: done undo", "new out/sum.csv: done undo",
	]);
	ok("C1 one step names everything a command did to the files");

	const saved = fs.statSync(at("plan.md")).mtimeMs;
	const undone = await go([step.id], "before");
	assert.deepEqual([undone.left, undone.beside], [[], []]);
	assert.deepEqual(standing(), before, "the folder is as it was, folders and rights too");
	assert(undone.files.every((file) => file.stands === "undone" && file.redo && !file.undo), JSON.stringify(told(undone)));
	assert(Math.abs(fs.statSync(at("old/offer.csv")).mtimeMs - (Date.now() - 90 * 86_400_000)) < 60_000, "a deleted file comes back with the time it was saved");
	assert.notEqual(saved, 0);
	const redone = await go([step.id], "after");
	assert.deepEqual([redone.left, redone.beside], [[], []]);
	assert.deepEqual(standing(), after, "and as the command left it again");
	await go([step.id], "before");
	assert.deepEqual(standing(), before, "as often as they like");
	const one = await go([step.id], "after", { paths: [fs.realpathSync(folder) + path.sep + "plan.md"] });
	assert.deepEqual([one.files.filter((file) => file.stands === "done").map((file) => file.path), words("notes.txt")], [["plan.md"], "one\ntwo\n"], "one alone");
	ok("C2 undo and redo, all or one, leave the folder byte for byte as it was");

	plant();
	const real = (name: string) => path.join(fs.realpathSync(folder), ...name.split("/"));
	const edit = await tool("edit", { path: "plan.md", edits: [{ oldText: "Start at nine", newText: "Start at ten" }] });
	fs.writeFileSync(at("plan.md"), words("plan.md").replace("Home", "Home by train"));
	assert.deepEqual(told(await shown([edit.id])), ["changed plan.md: later undo keeps"]);
	const both = await go([edit.id], "before");
	assert.deepEqual([both.left, words("plan.md")], [[], "# Plan\n\nStart at nine\nLunch\nHome by train\n"], "only the room's line went back");
	assert.deepEqual(told(both), ["changed plan.md: undone redo keeps"], "what was changed since doesn't hide that it is undone");
	assert.deepEqual([(await go([edit.id], "after")).left, words("plan.md")], [[], "# Plan\n\nStart at ten\nLunch\nHome by train\n"], "and brought again beside it");
	await go([edit.id], "before");
	const versions = async (name: string) => (await good<{ versions: { id: string; by: string }[] }>("GET", "versions", { path: at(name) })).versions;
	assert((await versions("plan.md")).length >= 3, "what stood there is an earlier version");
	const again = await tool("edit", { path: "plan.md", edits: [{ oldText: "Start at nine", newText: "Start at ten" }] });
	fs.writeFileSync(at("plan.md"), words("plan.md").replace("Start at ten", "Start at ten sharp"));
	const [asked] = (await shown([again.id])).files;
	assert.deepEqual([asked!.stands, asked!.keeps, asked!.since], ["later", undefined, "other"]);
	const refused = await go([again.id], "before");
	assert.deepEqual([refused.left.map((each) => each.why), words("plan.md").includes("ten sharp")], [["later"], true], "it is left and said");
	fs.writeFileSync(at("plan.md"), words("plan.md").replace("ten sharp", "ten thirty"));
	const old = await go([again.id], "before", { paths: [real("plan.md")], anyway: { [real("plan.md")]: asked!.now! } });
	assert.deepEqual([old.left.map((each) => each.why), words("plan.md").includes("ten thirty")], [["later"], true], "a yes given for another state counts for nothing");
	const seen = old.files[0]!.now!;
	assert.deepEqual((await go([again.id], "before", { paths: [real("plan.md")], anyway: { [real("plan.md")]: seen } })).left, []);
	assert.equal(words("plan.md"), "# Plan\n\nStart at nine\nLunch\nHome by train\n");
	const kept = await versions("plan.md");
	const bodies = await Promise.all(kept.map(async ({ id }) => (await good<{ lines: string[] }>("GET", "version", { path: at("plan.md"), version: id, words: "1" })).lines.join("\n")));
	assert(bodies.some((body) => body.includes("ten thirty")), "what the person gave up is still an earlier version");
	const later = await tool("edit", { path: "plan.md", edits: [{ oldText: "Start at nine", newText: "Start at eight" }] });
	await tool("edit", { path: "plan.md", edits: [{ oldText: "Start at eight", newText: "Start at seven" }] });
	assert.equal((await shown([later.id])).files[0]!.since, "room", "a later answer of the room's");

	// A program that gives a file its old time back, or a disk that keeps times roughly: other words of the same length.
	plant();
	const priced = await tool("edit", { path: "old/offer.csv", edits: [{ oldText: "a,1", newText: "a,7" }] }), priceAt = fs.statSync(at("old/offer.csv"));
	put("old/offer.csv", "a,9\nb,2\n");
	fs.utimesSync(at("old/offer.csv"), priceAt.atime, priceAt.mtime);
	const unseen = await go([priced.id], "before");
	assert.deepEqual([unseen.left.map(({ why }) => why), words("old/offer.csv"), told(unseen)], [["later"], "a,9\nb,2\n", ["changed old/offer.csv: later undo"]]);
	const price = unseen.files[0]!;
	assert.deepEqual((await go([priced.id], "before", { paths: [price.real], anyway: { [price.real]: price.now! } })).left, []);
	assert.equal(words("old/offer.csv"), "a,1\nb,2\n");
	const list = await tool("write", { path: "list.txt", content: "milk\n" }), listAt = fs.statSync(at("list.txt"));
	put("list.txt", "eggs\n");
	fs.utimesSync(at("list.txt"), listAt.atime, listAt.mtime);
	assert.deepEqual([(await go([list.id], "before")).left.map(({ why }) => why), words("list.txt")], [["later"], "eggs\n"], "a new file somebody wrote over is asked about too");
	ok("C3 undo never loses what was changed since");

	plant();
	const film = Buffer.concat([Buffer.from("film"), crypto.randomBytes(VERSION_MAX_BYTES + 1000)]);
	put("film.mp4", film, 10);
	put("take.mp4", film, 11);
	const heavy = await run(`rm film.mp4 && printf 'x' > photos/pier.png && printf cut > take.mp4`);
	assert.deepEqual(told(await shown([heavy.id])), ["changed photos/pier.png: done undo", "changed take.mp4: done undo", "deleted film.mp4: done undo"]);
	assert.deepEqual((await shown([heavy.id])).files.map((file) => file.compares), [undefined, undefined, undefined], "nothing is said to be readable that isn't");
	await go([heavy.id], "before");
	assert(fs.readFileSync(at("film.mp4")).equals(film) && fs.readFileSync(at("take.mp4")).equals(film) && fs.readFileSync(at("photos/pier.png")).equals(picture));
	assert.deepEqual((await go([heavy.id], "after")).left, []);
	assert.deepEqual([fs.existsSync(at("film.mp4")), words("take.mp4"), words("photos/pier.png")], [false, "cut", "x"]);
	await go([heavy.id], "before");
	assert(fs.readFileSync(at("take.mp4")).equals(film));
	const long = `${"line\n".repeat(VERSION_MAX_BYTES / 5 + 10)}`;
	put("log.txt", long, 2);
	const cut = await tool("write", { path: "log.txt", content: "short\n", overwrite: true });
	assert.deepEqual((await go([cut.id], "before")).left, []);
	assert.equal(words("log.txt").length, long.length, "a file tool wrote over a text too large for a version");
	ok("C4 large files and files that aren't text come back too");

	plant();
	const swap = await run(() => { fs.renameSync(at("plan.md"), at("x")); fs.renameSync(at("notes.txt"), at("plan.md")); fs.renameSync(at("x"), at("notes.txt")); fs.rmSync(at("old"), { recursive: true }); fs.renameSync(at("left alone.txt"), at("moved.txt")); }, "mv rm");
	put("left alone.txt", "somebody else's\n");
	put("old/offer.csv", "a newer one\n");
	const back = await go([swap.id], "before");
	assert.deepEqual([words("plan.md").startsWith("# Plan"), words("notes.txt"), words("left alone.txt"), words("old/offer.csv")], [true, "one\ntwo\n", "somebody else's\n", "a newer one\n"], "what took a name stays");
	assert.deepEqual(back.left, []);
	assert.equal(back.beside.length, 2);
	assert.deepEqual(back.beside.map(({ name }) => fs.readdirSync(folder, { recursive: true }).some((each) => path.basename(String(each)) === name)), [true, true]);
	ok("C5 a name that was taken meanwhile is never written over");

	const book = path.join(home, "sums.xlsx"), sums = await madeWorkbook({ Costs: { A1: 1200, A2: 450, A3: { f: "SUM(A1:A2)" } } });
	fs.writeFileSync(book, sums);
	put("costs.xlsx", await madeWorkbook({ Costs: { A1: 1, A2: 2, A3: { f: "SUM(A1:A2)", v: "3" } } }), 5);
	const costs = fs.readFileSync(at("costs.xlsx")), made = await run(`cp ../sums.xlsx new.xlsx && cat ../sums.xlsx > costs.xlsx`);
	assert(!fs.readFileSync(at("new.xlsx")).equals(sums), "the results are added");
	assert.deepEqual(told(await shown([made.id])), ["changed costs.xlsx: done undo", "new new.xlsx: done undo"]);
	assert.deepEqual((await go([made.id], "before")).left, []);
	assert.deepEqual([fs.existsSync(at("new.xlsx")), fs.readFileSync(at("costs.xlsx")).equals(costs)], [false, true]);
	ok("C15 an Excel file the app adds results to is no change of somebody else's");

	for (const saved of ["notes.txt", "costs.xlsx"]) {
		empty();
		put("notes.txt", "one\n", 3);
		put("costs.xlsx", costs, 5);
		const theirs = saved === "notes.txt" ? Buffer.from("the person's\n") : await madeWorkbook({ Costs: { A1: 7, A2: 8, A3: { f: "SUM(A1:A2)" } } }), { open: opened } = fs.promises;
		// The command is over once the app opens its workbook to calculate it.
		fs.promises.open = (async (place: string, flags: number, ...rest: never[]) => {
			if (path.basename(String(place)) === "costs.xlsx" && (Number(flags) & 3) === fs.constants.O_RDWR) {
				fs.promises.open = opened;
				fs.writeFileSync(at(saved), theirs);
				fs.utimesSync(at(saved), new Date(Date.now() + 5_000), new Date(Date.now() + 5_000));
			}
			return opened(place, flags, ...rest);
		}) as typeof opened;
		const both = await run("echo two > notes.txt && cat ../sums.xlsx > costs.xlsx").finally(() => { fs.promises.open = opened; });
		const [stands] = (await shown([both.id])).files.filter((file) => file.path === saved), saving = fs.readFileSync(at(saved));
		assert.equal(stands!.stands, "later", `${saved} was saved by somebody else since`);
		assert.deepEqual((await go([both.id], "before")).left.map(({ real: place, why }) => [path.basename(place), why]), [[saved, "later"]]);
		assert(fs.readFileSync(at(saved)).equals(saving), `${saved} stays as the person saved it`);
		if (saved === "notes.txt") assert(saving.equals(theirs));
	}
	ok("C21 what the person saves while a workbook is calculated is no change of the command's");

	plant();
	// They save while the results are worked out: as the app opens the Excel file to write into it.
	const opens = fs.promises.open;
	let saves = 0;
	fs.promises.open = ((place: never, flags: never, ...rest: never[]) => {
		if (path.basename(String(place)) === "new.xlsx" && (Number(flags) & 3) === fs.constants.O_RDWR && saves++ === 0) for (const name of ["plan.md", "made.md"]) put(name, "what they wrote\n");
		return opens(place, flags, ...rest);
	}) as typeof opens;
	const during = await run(`printf 'by the command\\n' | tee plan.md > made.md && cp ../sums.xlsx new.xlsx`).finally(() => { fs.promises.open = opens; });
	assert.equal(saves > 0, true);
	const asks = await go([during.id], "before");
	assert.deepEqual([asks.left.map(({ real }) => path.basename(real)).sort(), words("plan.md"), words("made.md"), fs.existsSync(at("new.xlsx"))], [["made.md", "plan.md"], "what they wrote\n", "what they wrote\n", false]);
	ok("C21 what a person saves while an Excel file's results are worked out is theirs: Undo asks first");

	plant();
	await assert.rejects(run(`rm notes.txt && echo more >> plan.md && exit 3`));
	const failed = failedStep(`run-${calls}`).fileStep!;
	assert.deepEqual(failed.files.map((file) => `${file.did} ${file.path}`).sort(), ["changed plan.md", "deleted notes.txt"]);
	assert.deepEqual(failedStep(`run-${calls}`), {}, "told once");
	await go([failed.id], "before");
	assert.deepEqual(standing(), before);
	ok("C6 a command that failed can be taken back");

	plant();
	const steps = [
		await tool("write", { path: "report.md", content: "# Report\n" }),
		await tool("edit", { path: "report.md", edits: [{ oldText: "# Report", newText: "# Report\n\nMore" }] }),
		await tool("write", { path: "draft.txt", content: "draft\n" }),
		await run("rm draft.txt && mv plan.md trip.md"),
		await tool("edit", { path: "trip.md", edits: [{ oldText: "Lunch", newText: "Lunch at noon" }] }),
		await tool("edit", { path: "notes.txt", edits: [{ oldText: "two", newText: "three" }] }),
		await tool("edit", { path: "notes.txt", edits: [{ oldText: "three", newText: "two" }] }),
	];
	const ids = steps.map(({ id }) => id);
	assert.deepEqual(foldFiles(steps.map(({ files }) => files)).map((file) => `${file.did} ${file.path}`).sort(), ["changed notes.txt", "moved trip.md", "new report.md"], "the page counts them so");
	assert.deepEqual(told(await shown(ids)), ["changed notes.txt: same", "moved+changed plan.md > trip.md: done undo", "new report.md: done undo"]);
	const { before: was, after: is } = await good<{ before: string[]; after: string[] }>("GET", "changes/words", { steps: ids.join(","), path: real("trip.md") });
	assert.deepEqual([was.includes("Lunch"), is.includes("Lunch at noon")], [true, true]);
	const all = standing();
	assert.deepEqual((await go(ids, "before")).left, []);
	assert.deepEqual(standing(), before);
	assert.deepEqual((await go(ids, "after")).left, []);
	assert.deepEqual(standing(), all);
	assert.equal((await shown([...ids, "abcdefgh-000000000000"])).past, true, "a step that isn't kept any more is said");
	ok("C7 the steps of an answer count as one change for each file");

	await run("rm old/offer.csv");
	const { files: listed } = await good<{ files: { name: string }[] }>("GET", "deleted");
	assert(listed.some((file) => file.name === "offer.csv") && !listed.some((file) => ["draft.txt", "plan.md.bak", "x"].includes(file.name)), JSON.stringify(listed));
	const thrown = await run("rm notes.txt"), waits = (await good<{ files: { token: string; name: string }[] }>("GET", "deleted")).files.find((file) => file.name === "notes.txt")!;
	await good("POST", "deleted", { token: waits.token, action: "remove" });
	assert.deepEqual(told(await shown([thrown.id])), ["deleted notes.txt: done lost past"], "deleted for good by the person, it is told and has no way back");
	assert(!fs.readFileSync(path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-versions", "steps", `${thrown.id}.json`), "utf-8").includes(crypto.createHash("sha256").update("one\ntwo\n").digest("hex")));
	ok("C8 a file the room deleted stands under the deleted files, its own drafts don't");

	const twice = "one,1\n";
	const parted: [string, (string | (() => Promise<FileStep>))[]][] = [
		["three commands", ["echo first > report.csv", "rm report.csv", "echo second > report.csv"]],
		["the room's own tools", [() => tool("write", { path: "report.csv", content: "first\n", overwrite: true }), "rm report.csv", () => tool("write", { path: "report.csv", content: "second\n" })]],
		["made anew twice", ["echo first > report.csv", "rm report.csv", "echo second > report.csv", "rm report.csv", "echo third > report.csv"]],
		["another file with versions takes the name", ["echo first > report.csv", "rm report.csv", "echo more >> other.csv", "mv other.csv report.csv"]],
	];
	for (const [how, parts] of parted) {
		empty();
		put("report.csv", twice, 3);
		put("other.csv", "o\n", 3);
		const start = standing(), taken: string[] = [];
		for (const part of parts) taken.push((typeof part === "string" ? await run(part) : await part()).id);
		const end = standing(), seen = await shown(taken);
		assert.deepEqual(seen.files.filter((file) => file.lost || !file.undo), [], `${how}: ${told(seen)}`);
		const undone = await go(taken, "before");
		assert.deepEqual([undone.left, undone.beside, standing()], [[], [], start], how);
		// Brought again, one that took the name stays under its old one.
		if (!how.startsWith("another file")) assert.deepEqual([(await go(taken, "after")).left, standing()], [[], end], `${how}, again`);
	}
	empty();
	put("prices.csv", "one,2\n", 3);
	await run("echo first > prices.csv");
	await run("rm prices.csv");
	await run("echo second > prices.csv");
	const newest = await good<{ versions: { id: string; bytes: number }[] }>("GET", "versions", { path: at("prices.csv") });
	assert.deepEqual(newest.versions.map(({ bytes }) => bytes), ["second\n".length], "the new file has only versions of its own");
	const first = (await good<{ files: { token: string; name: string }[] }>("GET", "deleted")).files.filter(({ name }) => name === "prices.csv")[0]!, sha = (words: string) => crypto.createHash("sha256").update(words).digest("hex");
	const lying = () => fs.readdirSync(path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "file-versions", "bytes"));
	assert(lying().includes(sha("one,2\n")));
	await good("POST", "deleted", { token: first.token, action: "remove" });
	assert.deepEqual([lying().includes(sha("one,2\n")), lying().includes(sha("second\n"))], [false, true], "Delete for good takes what the first one was, and leaves the new one's");
	ok("C11 a file made anew under the same name costs nothing of the first one");

	const away = path.join(home, "Elsewhere");
	fs.mkdirSync(away);
	for (const size of [10, VERSION_MAX_BYTES + 1_000]) {
		empty();
		put("a.csv", "a,1\n", 3);
		put("b.csv", "b".repeat(size), 4);
		const apart = standing(), took = await run("mv b.csv a.csv");
		fs.appendFileSync(at("a.csv"), "more\n");
		const asked = (await shown([took.id])).files.find(({ path: name }) => name === "a.csv")!;
		assert.deepEqual([(await go([took.id], "before", { paths: [real("a.csv"), real("b.csv")], anyway: { [real("a.csv")]: asked.now! } })).left, standing()], [[], apart], `${size} bytes that took another file's place`);
		const gone = await run(`mv b.csv "${away}"`);
		fs.appendFileSync(path.join(away, "b.csv"), "changed there\n");
		assert.deepEqual([(await go([gone.id], "before")).left, standing()], [[], apart], `${size} bytes that went to another folder`);
		fs.appendFileSync(path.join(away, "b.csv"), "and again\n");
		assert.deepEqual(standing(), apart, "each is a file of its own");
		fs.rmSync(path.join(away, "b.csv"));
	}
	const linksAlone = (name: string) => assert.equal(fs.statSync(at(name)).nlink, 1, `${name} shares its bytes with no other file`);
	const big = VERSION_MAX_BYTES + 50, texts: [string, string][] = [["Dentist at 9", "1"], ["Dentist at 9\n".repeat(900), "Hairdresser\n".repeat(758)], ["d".repeat(big), "1"], ["Dentist at 9", "h".repeat(big)], ["d".repeat(big), "h".repeat(big + 1)]];
	const moves: [string, string[]][] = [
		["mv", ["mv -f a.txt b.txt"]],
		["mv, then a command that writes into it", ["mv -f a.txt b.txt", "echo more >> b.txt"]],
		["mv and a write in one command", ["mv -f a.txt b.txt && echo more >> b.txt"]],
		["a rename, then a command that writes into it", ["mv a.txt c.txt", "echo more >> c.txt", "mv -f c.txt b.txt"]],
		["a second name over it", ["ln -f a.txt b.txt"]],
		["a second name over it, then the first one deleted", ["ln -f a.txt b.txt", "rm a.txt"]],
		...(process.platform === "win32" ? [["Move-Item", [`powershell -NoProfile -Command "Move-Item a.txt b.txt -Force"`]], ["move", ["cmd //d //c 'move /y a.txt b.txt'"]]] as [string, string[]][] : []),
	];
	for (const [how, commands] of moves) for (const [mine, theirs] of texts) {
		// Large and written into in the very command that moved it: nothing holds how it was.
		if (how.includes("in one command") && mine.length === big) continue;
		const what = `${how}, ${mine.length} over ${theirs.length}`;
		empty();
		put("a.txt", mine, 3);
		put("b.txt", theirs, 4);
		const start = standing(), taken: string[] = [];
		for (const command of commands) taken.push((await run(command)).id);
		const end = standing();
		for (let turn = 0; turn < 2; turn += 1) {
			const undone = await go(taken, "before");
			assert.deepEqual([undone.left, undone.files.filter(({ lost }) => lost), standing()], [[], [], start], `${what}: undone`);
			linksAlone("a.txt");
			linksAlone("b.txt");
			const again = await go(taken, "after");
			assert.deepEqual([again.left, standing()], [[], end], `${what}: brought again`);
		}
		const [last] = (await shown(taken)).files.filter(({ path: name }) => name === "b.txt");
		assert.deepEqual([(await go(taken, "before", { paths: [last!.real] })).left, words("b.txt") === theirs], [[], true], `${what}: b.txt alone`);
		assert.deepEqual([(await go(taken, "before")).left, standing()], [[], start], `${what}: then the rest`);
	}
	empty();
	put("a.txt", "Dentist at 9", 3);
	put("b.txt", "1", 4);
	const untouched = standing(), over = [(await run("mv -f a.txt b.txt")).id, (await tool("edit", { path: "b.txt", edits: [{ oldText: "Dentist", newText: "Doctor" }] })).id, (await tool("write", { path: "b.txt", content: "gone", overwrite: true })).id];
	assert.deepEqual([(await go(over, "before")).left, standing()], [[], untouched], "the room's own tools write into the moved file");
	fs.linkSync(at("a.txt"), path.join(away, "the person's own link.txt"));
	const linked = await run("rm a.txt");
	fs.writeFileSync(path.join(away, "the person's own link.txt"), "written there");
	assert.deepEqual([(await go([linked.id], "before")).left, standing()], [[], untouched], "a file the person gave a second name themselves");
	// A disk with no room for a copy: as long as nothing was written into the moved file it comes back, after that the list says that it can't.
	const { statfs } = fs.promises;
	for (const writtenInto of [false, true]) {
		empty();
		put("a.txt", "d".repeat(big), 3);
		put("b.txt", "1", 4);
		const roomy = standing();
		fs.promises.statfs = (async (place: string) => Object.assign(await statfs(place), { bavail: 0 })) as unknown as typeof statfs;
		const full = await run("mv -f a.txt b.txt");
		fs.promises.statfs = statfs;
		if (writtenInto) fs.appendFileSync(at("b.txt"), "more");
		const { files } = await shown([full.id]);
		assert.deepEqual(files.map(({ path: name, lost }) => [name, lost]).sort(), [["a.txt", writtenInto ? "past" : undefined], ["b.txt", undefined]]);
		const undone = await go([full.id], "before");
		if (writtenInto) assert.deepEqual([fs.existsSync(at("a.txt")), words("b.txt").length], [false, big + 4], "nothing wrong is put there, and what is there stays");
		else assert.deepEqual([undone.left, standing()], [[], roomy]);
	}
	ok("C12 a deleted file whose bytes live on under another name is kept as it was");
	for (const kind of ["csv", "bin"]) {
		empty();
		put(`a.${kind}`, "a,1\n");
		put(`b.${kind}`, "b,2\n");
		put(`c.${kind}`, "c,3\n");
		for (const name of ["a", "b", "c"]) fs.utimesSync(at(`${name}.${kind}`), 1_750_000_000, 1_750_000_000);
		const alike = standing(), took = await run(`mv b.${kind} a.${kind}`);
		assert.deepEqual(took.files.map(({ did, path: name }) => `${did} ${name}`).sort(), [`changed a.${kind}`, `deleted b.${kind}`]);
		assert.deepEqual([(await go([took.id], "before")).left, standing()], [[], alike]);
		if (kind === "csv") assert.deepEqual(told(await shown([took.id])), ["changed a.csv: undone redo", "deleted b.csv: undone redo"]);
	}
	empty();
	for (const [name, content] of [["a.csv", "a,1\n"], ["b.csv", "b,2\n"]] as const) {
		put(name, content);
		fs.utimesSync(at(name), 1_750_000_000, 1_750_000_000);
	}
	const twins = standing(), around = [(await run("mv -f a.csv b.csv")).id, (await run("mv -f b.csv a.csv && echo z >> a.csv")).id];
	assert.deepEqual([(await go(around, "before")).left, standing()], [[], twins], "the right one of two that were alike in all but their words");
	ok("C13 a file replaced by another of the same size and time is seen as changed");

	const goBack = async (name: string) => good("POST", "version", { path: at(name), version: (await good<{ versions: { id: string }[] }>("GET", "versions", { path: at(name) })).versions.at(-2)!.id });
	const secondName: [string, string[], string, string | null][] = [
		["the change on the file's own page", ["ln -f a.txt b.txt"], "b.txt", "b.txt"],
		["the same after it got another name", ["ln -f a.txt b.txt", "mv b.txt c.txt"], "c.txt", "c.txt"],
		["a second name, then another name", ["ln -f a.txt b.txt", "mv b.txt c.txt"], "c.txt", null],
		["a second name, then a write by the room's own tool", ["ln -f a.txt b.txt", "edit"], "b.txt", null],
		["deleted by one command, a second name by the next", ["rm b.txt", "ln a.txt b.txt"], "b.txt", null],
		["a second name under a new name, which then takes the file's", ["ln a.txt c.txt", "mv -f c.txt b.txt"], "b.txt", null],
	];
	for (const [how, commands, name, page] of secondName) {
		empty();
		put("a.txt", "Dentist at 9", 3);
		put("b.txt", "Other words", 4);
		const taken: string[] = [];
		for (const command of commands) taken.push((await (command === "edit" ? tool("edit", { path: "b.txt", edits: [{ oldText: "Dentist", newText: "Doctor" }] }) : run(command))).id);
		const first = words("a.txt");
		if (page) await goBack(page);
		else assert.deepEqual((await go(taken, "before", { paths: [real(name)] })).left, [], how);
		assert.deepEqual([words("a.txt"), words(page ?? "b.txt")], [first, "Other words"], how);
		assert.notEqual(fs.statSync(at("a.txt")).ino, fs.statSync(at(page ?? "b.txt")).ino, `${how}: two files`);
	}
	empty();
	put("a.txt", "Dentist at 9", 3);
	fs.linkSync(at("a.txt"), at("mine.txt"));
	await run("echo more >> a.txt");
	await goBack("a.txt");
	assert.deepEqual([words("mine.txt"), fs.statSync(at("a.txt")).nlink], ["Dentist at 9", 2], "a second name the person gave themselves stays one, as with every save");
	ok("C16 going back in a file a command gave a second name leaves the other one's words");

	empty();
	put("x.txt", "Template\n", 3);
	put("y.txt", "Template\n", 3);
	await run("echo x >> x.txt");
	await run("rm x.txt");
	await run("echo new > x.txt");
	const other = await run("echo y >> y.txt"), its = (await good<{ files: { token: string; name: string }[] }>("GET", "deleted")).files.find((file) => file.name === "x.txt")!;
	await good("POST", "deleted", { token: its.token, action: "remove" });
	assert.deepEqual([(await go([other.id], "before")).left, words("y.txt")], [[], "Template\n"]);
	ok("C17 Delete for good leaves the way back of another file that began with the same words");

	for (const kind of ["csv", "bin"]) {
		empty();
		const one = 1_750_000_000;
		put(`a.${kind}`, "a,1\n");
		put(`b.${kind}`, "b,2\n");
		for (const name of ["a", "b"]) fs.utimesSync(at(`${name}.${kind}`), one, one);
		const alike = standing();
		// One tool for both, as in a room: it reads a file again only where it isn't as it was.
		const same = namingMadeFiles(createBashToolDefinition(folder) as never, folder, { off: () => null, notStarted: () => {} }, { roomId });
		const inRoom = async (command: string) => ((await same.execute(`run-${++calls}`, { command } as never, undefined, undefined, undefined as never)).details as { fileStep: FileStep }).fileStep;
		await inRoom(`mv b.${kind} a.${kind}`);
		const between = standing(), next = await inRoom(`echo more >> a.${kind}`);
		assert.deepEqual([(await go([next.id], "before")).left, standing()], [[], between], "the next answer goes back to what the first one left");
		empty();
		put(`a.${kind}`, "a,1\n");
		put(`b.${kind}`, "b,2\n");
		for (const name of ["a", "b"]) fs.utimesSync(at(`${name}.${kind}`), one, one);
		const steps = [(await run(`mv b.${kind} a.${kind}`)).id, (await run(`rm a.${kind}`)).id, (await run(`echo anew > a.${kind}`)).id];
		assert.deepEqual([(await go(steps, "before")).left, standing()], [[], alike], "each with its own words");
	}
	ok("C18 nor does the next answer, or a deleted one, mix up files of the same size and time");

	empty();
	put(".settings", "mine\n", 3);
	await run("rm .settings");
	const hidden = async () => (await good<{ files: { token: string; name: string }[] }>("GET", "deleted")).files.find((file) => file.name === ".settings")!.token;
	await good("POST", "deleted", { token: await hidden(), action: "put back" });
	assert.deepEqual(fs.readdirSync(folder), [".settings"]);
	await run("rm .settings");
	put(".settings", "newer\n");
	await good("POST", "deleted", { token: await hidden(), action: "put back" });
	assert.deepEqual(fs.readdirSync(folder).sort(), [".settings", ".settings (2)"].sort());
	ok("C19 a hidden file comes back hidden");

	empty();
	const answer = [(await tool("write", { path: "a.md", content: "first\n" })).id, (await tool("edit", { path: "a.md", edits: [{ oldText: "first", newText: "second" }] })).id, (await run("printf 'echo hi\\n' > go.sh && chmod 755 go.sh")).id]; // portability-ok: never run: a file whose mode has to come back
	const brought = standing(), versionsNow = async () => (await good<{ versions: unknown[] }>("GET", "versions", { path: at("a.md") })).versions.length, versionsThen = await versionsNow();
	const amongDeleted = async () => (await good<{ files: { name: string }[] }>("GET", "deleted")).files.filter(({ name }) => name === "a.md" || name === "go.sh").length;
	for (const _ of [1, 2]) {
		assert.deepEqual([(await go(answer, "before")).left, standing(), await amongDeleted()], [[], {}, 2]);
		assert.deepEqual([(await go(answer, "after")).left, standing(), await amongDeleted()], [[], brought, 0], "there again, and no longer among the deleted files");
	}
	assert.ok(versionsThen >= 2 && await versionsNow() >= versionsThen, `${versionsThen} versions, then ${await versionsNow()}`);
	ok("C22 a file brought again leaves the deleted files, with its versions and its rights");

	for (const [kind, first] of [["txt", "Dentist at 9\n"], ["bin", crypto.randomBytes(3_000)], ["md", ""], ["large.csv", "d".repeat(big)]] as const) {
		empty();
		put(`anew.${kind}`, first, 3);
		const wasThere = standing(), both = [(await run(`rm anew.${kind}`)).id, (await run(`printf anew > anew.${kind}`)).id], anew = standing();
		for (const round of [1, 2, 3]) {
			assert.deepEqual([(await go(both, "before")).left, standing()], [[], wasThere], `anew.${kind}: taken back, time ${round}`);
			assert.deepEqual([(await go(both, "after")).left, standing()], [[], anew], `anew.${kind}: brought again, time ${round}`);
		}
	}
	ok("C23 a file deleted in one command and made anew in the next is taken back as often as one likes");

	// How often the disk is asked where a place really lies: on Windows each question is slow, and nothing else is answered meanwhile.
	{
		const { roomFolderGrantable } = await import("../src/room-box/folder-offer.js");
		const real = fs.realpathSync.native, asked: string[] = [];
		const counted = async (act: () => unknown): Promise<number> => { asked.length = 0; await act(); return asked.length; };
		(fs.realpathSync as { native: unknown }).native = (place: string) => { asked.push(place); return real(place); };
		try {
			const one = await counted(() => roomFolderGrantable(folder));
			assert(one - new Set(asked).size <= 5, `one look at a folder asks for each place once: ${one} questions for ${new Set(asked).size} places`);
			empty();
			for (let n = 0; n < 40; n += 1) put(`beds/bed ${n}.txt`, `made-up bed ${n}`);
			const beds = await run(() => fs.rmSync(at("beds"), { recursive: true }));
			const back = await counted(() => go([beds.id], "before"));
			assert.equal(fs.readdirSync(at("beds")).length, 40);
			assert(back <= 40 * 5 * one, `undoing forty files reads the closed places a few times a file, not a dozen: ${back} questions, ${one} for one look`);
		} finally {
			(fs.realpathSync as { native: unknown }).native = real;
		}
	}
	ok("C24 an undo of many files doesn't look at every closed place a dozen times for each");

	const { statfs: roomOn } = fs.promises, freeAtOnce = fs.statfsSync;
	for (const [what, taken, command] of [["a file", "a.txt", "mv -f a.txt b.txt"], ["a folder", "old/a.txt", "mv -f old/a.txt b.txt && rm -r old"]] as const) {
		empty();
		put(taken, "d".repeat(big), 3);
		// So many that they wait as one folder.
		if (taken !== "a.txt") for (let one = 0; one < 205; one++) put(`old/${one}.txt`, `${one}\n`, 3);
		put("b.txt", "1", 4);
		fs.promises.statfs = (async (place: string) => Object.assign(await roomOn(place), { bavail: 0 })) as unknown as typeof roomOn;
		await run(command);
		fs.promises.statfs = roomOn;
		const mine = (await good<{ files: { token: string; name: string }[] }>("GET", "deleted")).files.find((file) => file.name === taken.split("/")[0]);
		assert.ok(mine, `${what} is among the deleted files`);
		fs.statfsSync = ((place: string) => Object.assign(freeAtOnce(place), { bavail: 0 })) as unknown as typeof freeAtOnce;
		const full = await ask("POST", "deleted", { token: mine.token, action: "put back" });
		fs.statfsSync = freeAtOnce;
		assert.deepEqual([full.status === 200, fs.existsSync(at(taken))], [false, false], `${what}: still no room, so it waits on`);
		await good("POST", "deleted", { token: mine.token, action: "put back" });
		fs.appendFileSync(at("b.txt"), "more");
		assert.deepEqual([words(taken).length, words("b.txt").length], [big, big + 4], `${what}: written into the moved file, the one put back stays as it was`);
	}
	ok("C20 what comes back from the deleted files is a file of its own, also where it was held without room for a copy");

	plant();
	const { open, copyFile } = fs.promises, refuses = (place: unknown) => String(place) === real("notes.txt"), broken = async (): Promise<never> => { throw Object.assign(new Error("read error"), { code: "EIO" }); };
	const unread = standing(), write = { path: "notes.txt", content: "new\n", overwrite: true };
	fs.promises.open = ((place: never, flags: never, ...rest: never[]) => refuses(place) && (Number(flags) & 3) === fs.constants.O_RDONLY ? broken() : open(place, flags, ...rest)) as typeof open;
	const wrote = await tool("write", write);
	fs.promises.copyFile = ((place: never, ...rest: [never]) => refuses(place) ? broken() : copyFile(place, ...rest)) as typeof copyFile;
	await assert.rejects(tool("write", { ...write, content: "newer\n" }), /can't be read, so no copy of it could be kept/);
	Object.assign(fs.promises, { open, copyFile });
	assert.equal(words("notes.txt"), "new\n", "without a copy nothing is written");
	assert.deepEqual([(await go([wrote.id], "before")).left, standing()], [[], unread]);
	ok("C14 a file that couldn't be read is kept whole before it is written over, or left as it is");

	plant();
	const outside = path.join(home, "Clients");
	fs.mkdirSync(outside);
	fs.writeFileSync(path.join(outside, "offer.txt"), "ours\n");
	saveAlsoAllowedFolders(roomId, [{ path: outside, access: "write" }]);
	const far = await run(() => fs.writeFileSync(path.join(outside, "offer.txt"), "changed\n"));
	assert.deepEqual(far.files.map((file) => file.path), [path.join(outside, "offer.txt")], "another folder by its whole path");
	for (const headers of [{ "x-smoke-device": "full" }, { "x-smoke-device": "read-only" }, { "x-exxperts-local-action": "" }, { origin: "https://evil.example" }] as Record<string, string>[]) {
		for (const [method, route, sent] of [["GET", "changes", { steps: far.id }], ["GET", "changes/words", { steps: far.id, path: path.join(outside, "offer.txt") }], ["POST", "changes", { steps: [far.id], to: "before" }]] as const) {
			assert.equal((await ask(method, route, sent, headers)).status, 403, `${method} ${route} ${JSON.stringify(headers)}`);
		}
	}
	saveAlsoAllowedFolders(roomId, [{ path: outside, access: "read" }]);
	assert.deepEqual(told(await shown([far.id])).map((line) => line.split(": ")[1]), ["gone"], "nothing to press where the room only reads now");
	await go([far.id], "before", { paths: [path.join(outside, "offer.txt")] });
	assert.equal(fs.readFileSync(path.join(outside, "offer.txt"), "utf-8"), "changed\n");
	saveAlsoAllowedFolders(roomId, []);
	for (const steps of ["../index", "..%2f", "", "x".repeat(5000)]) assert.deepEqual((await shown([steps])).files, []);
	assert.equal((await ask("GET", "changes/words", { steps: far.id, path: path.join(home, "outside.txt") })).status, 404);
	if (process.platform !== "win32") {
		const planned = await run("printf other > plan.md");
		fs.writeFileSync(path.join(home, "secret.txt"), "secret\n");
		fs.rmSync(at("plan.md"));
		fs.symlinkSync(path.join(home, "secret.txt"), at("plan.md"));
		await go([planned.id], "before", { paths: [real("plan.md")] });
		assert.equal(fs.readFileSync(path.join(home, "secret.txt"), "utf-8"), "secret\n", "a link put there is never written through");
		const deep = await run(() => { fs.rmSync(at("old"), { recursive: true }); }, "rm");
		fs.symlinkSync(outside, at("old"));
		await go([deep.id], "before");
		assert.deepEqual(fs.readdirSync(outside), ["offer.txt"], "nor does anything come back through one");
		fs.rmSync(at("old"));
	}
	ok("C9 only at the computer, only where the room may write");

	// The same numbers every time, so that a red run can be looked at.
	let seed = 7;
	const random = (below: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % below;
	const places = ["a.txt", "b.txt", "c.md", "in/d.txt", "in/e.bin", "in/deep/f.csv"];
	for (let round = 0; round < 60; round += 1) {
		empty();
		for (const name of places) if (random(3) > 0) put(name, `${name}\n${round}\n${random(1000)}\n`, 1 + random(50));
		const start = standing(), taken: string[] = [];
		for (let turn = 1 + random(4); turn > 0; turn -= 1) {
			const step = await run(() => {
				for (let act = 1 + random(4); act > 0; act -= 1) {
					const name = places[random(places.length)]!, other = places[random(places.length)]!;
					const there = fs.existsSync(at(name));
					if (random(4) === 0 && there) fs.rmSync(at(name));
					else if (random(3) === 0 && there && name !== other) { fs.mkdirSync(path.dirname(at(other)), { recursive: true }); fs.renameSync(at(name), at(other)); }
					else put(name, `${there ? words(name) : ""}more ${random(1000)}\n`);
				}
			}, "mv rm");
			if (step) taken.push(step.id);
		}
		const end = standing(), files = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).filter(([, what]) => what !== "folder"));
		const first = await go(taken, "before");
		assert.deepEqual([first.left, first.beside, files(standing())], [[], [], files(start)], `round ${round}`);
		const second = await go(taken, "after");
		assert.deepEqual([second.left, second.beside, files(standing())], [[], [], files(end)], `round ${round}, again`);
		const third = await go(taken, "before");
		assert.deepEqual([third.left, third.beside, files(standing())], [[], [], files(start)], `round ${round}, taken back once more`);
	}
	for (let round = 0; round < 2_000; round += 1) {
		const text = () => Array.from({ length: 1 + random(6) }, () => `${"abc"[random(3)]}\n`).join("");
		const [base, mine, theirs] = [text(), text(), text()];
		assert.deepEqual([mergeTexts(base, mine, base), mergeTexts(base, base, theirs)], [{ text: mine }, { text: theirs }]);
		assert.deepEqual(mergeTexts(base, mine, theirs), mergeTexts(base, theirs, mine), "whoever is named first");
	}
	assert.deepEqual(mergeTexts("a\nb\nc\nd\n", "a\nB\nc\nd\n", "a\nb\nc\nD\n"), { text: "a\nB\nc\nD\n" });
	assert.deepEqual(mergeTexts("a\nb\n", "a\nx\n", "a\ny\n"), { clash: true });
	ok("C10 sixty random answers, taken back, brought again and taken back once more");
	console.log("room-file-changes smoke: ok");
	process.exit(0);
} catch (error) {
	console.error(error);
	process.exit(1);
}
