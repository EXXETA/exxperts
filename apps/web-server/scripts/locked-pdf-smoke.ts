// A PDF with a password, as the room sees it: shut, with a reason and a line that sends nobody to type the password in the
// chat; a wrong password leaves it shut; the right one opens its words, or a scan's pages, for the room alone, also in the
// room's folder and under another name. The password stands in no file, no program's arguments and no answer. What was opened
// goes with the file, with a change to it, and after a month unread.
// Run: npm run smokes -- locked-pdf-smoke

import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { lockedPdf } from "./locked-pdf-file.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-locked-pdf-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;

// Every program the app starts, with what it was started with.
const started: string[] = [];
const fork = childProcess.fork;
childProcess.fork = ((file: string, args: string[], options: object) => {
	started.push(JSON.stringify([file, args, options]));
	return fork(file, args, options);
}) as typeof fork;
syncBuiltinESMExports();

const { commitShelfFileDelete, persistentRoomReadingCacheDirPath, persistentRoomShelfDirPath, renameShelfFile, stageShelfFileDelete, listShelfFilesWithOrigin } = await import("../src/persistent-room-shelf.js");
const { shelfFileReading } = await import("../src/persistent-room-shelf-reading.js");
const { createPersistentRoomShelfTools } = await import("../src/persistent-room-shelf-tools.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { createPersistentRoomCapabilityPolicy } = await import("../src/persistent-room-workspace-policy.js");
const { UNLOCKED_SCAN_MOST_PAGES, unlockPdf } = await import("../src/unlock-pdf.js");
const { sweepUnlockedPdfs } = await import("../src/unlocked-pdfs.js");
const { deleteFolderFile, removeDeletedFile } = await import("../src/room-folder-changes.js");
const { heldFolder, keepRemoved } = await import("../src/room-file-versions.js");
const { clearPastDaysEverywhere } = await import("../src/past-days.js");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const PASSWORD = "kelp-Ünder-the-9-moons";
const ROOM = "locked-room";
const shelf = persistentRoomShelfDirPath(ROOM);
const cache = persistentRoomReadingCacheDirPath(ROOM);
const opened = path.join(cache, "unlocked");
const folder = path.join(tempHome, "Harbour papers");
for (const dir of [shelf, folder]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const write = (name: string, bytes: Buffer) => fs.writeFileSync(path.join(shelf, name), bytes, { mode: 0o600 });
const unlock = (name: string, password: unknown, inChat = true) => unlockPdf(ROOM, { name, bytes: fs.readFileSync(path.join(inChat ? shelf : folder, name)), inChat }, password);

type Content = { type: string; text?: string };
const answers: string[] = [];
/** What a tool hands the AI, or the error it reads instead. */
async function asked(tool: { execute: (...args: any[]) => Promise<any> }, params: object): Promise<{ words: string; pictures: number }> {
	let content: Content[];
	try {
		content = (await tool.execute("call", params, undefined, undefined, { model: { input: ["text", "image"] } })).content;
	} catch (error) {
		content = [{ type: "text", text: (error as Error).message }];
	}
	answers.push(JSON.stringify(content));
	return { words: content.map((part) => part.text ?? "").join("\n"), pictures: content.filter((part) => part.type === "image").length };
}
const readFile = createPersistentRoomShelfTools({ roomId: ROOM }).find((tool) => tool.name === "read_file")!;
const read = (name: string, offset?: number) => asked(readFile, { name, ...(offset ? { offset } : {}) });
const stateOf = (name: string) => shelfFileReading(ROOM, listShelfFilesWithOrigin(ROOM).find((file) => file.name === name)!);
const refusal = (work: Promise<unknown>) => work.then(() => "opened", (error) => String(error.code));

try {
	write("lease.pdf", lockedPdf([["The lease ends in October."], ["The deposit is 1,200."]], PASSWORD));
	const shut = await read("lease.pdf");
	assert(/has a password/.test(shut.words) && /Never ask for the password in the chat/.test(shut.words) && !shut.words.includes("October"), `a locked PDF is shut for the room, and says why: ${shut.words}`);
	assert(stateOf("lease.pdf").unreadable === "locked", "the list says that it is locked");
	console.log("ok a locked PDF is shut, with its reason");

	for (const wrong of ["kelp", "", " ", null, 7, "x".repeat(2_000)]) assert(await refusal(unlock("lease.pdf", wrong)) === "wrong_password", `a wrong password (${String(wrong).slice(0, 10)}) opens nothing`);
	assert(!fs.existsSync(opened) && /has a password/.test((await read("lease.pdf")).words), "and leaves nothing behind");
	console.log("ok a wrong password leaves it shut");

	assert((await unlock("lease.pdf", PASSWORD)).pages === 2, "the right one opens it");
	const words = (await read("lease.pdf")).words;
	assert(words.includes("[page 1]") && words.includes("October") && words.includes("1,200"), `the room reads its words: ${words}`);
	assert(stateOf("lease.pdf").unreadable === null && stateOf("lease.pdf").pages === 2, "the list has its pages and no reason");
	renameShelfFile(ROOM, "lease.pdf", "flat lease.pdf");
	assert(stateOf("flat lease.pdf").pages === 2, "another name keeps what the list says");
	assert((await read("flat lease.pdf")).words.includes("October"), "under another name it stays open");
	console.log("ok the right password opens its words for the room");

	const most = UNLOCKED_SCAN_MOST_PAGES;
	write("scan.pdf", lockedPdf(Array.from({ length: most + 1 }, () => []), PASSWORD));
	await unlock("scan.pdf", PASSWORD);
	const scan = await read("scan.pdf"), last = await read("scan.pdf", most), past = await read("scan.pdf", most + 1);
	assert(scan.pictures === 8 && scan.words.includes(String(most + 1)), `a scan's pages come as pictures: ${scan.pictures}, ${scan.words}`);
	assert(last.pictures === 1 && past.pictures === 0 && /first pages/.test(past.words), `past the kept pages it says so: ${last.pictures}, ${past.words}`);
	console.log("ok a scan's pages open too");

	fs.writeFileSync(path.join(folder, "survey.pdf"), lockedPdf([["The pier needs new decking."]], PASSWORD));
	const policy = createPersistentRoomCapabilityPolicy({ agentId: ROOM, conversationId: "c_locked", repoRoot: path.join(tempHome, "repo"), root: folder, workspaceAccessMode: "bounded", source: "manual" });
	const tools = createPersistentRoomWorkspaceTools(policy);
	const folderRead = tools.find((tool) => tool.name === "read")!;
	const folderShut = await asked(folderRead, { path: "survey.pdf" });
	assert(/has a password/.test(folderShut.words), `one in the room's folder is shut too: ${folderShut.words}`);
	await unlock("survey.pdf", PASSWORD, false);
	assert((await asked(folderRead, { path: "survey.pdf" })).words.includes("decking"), "and opens the same way");
	console.log("ok one in the room's folder");

	const everything = fs.readdirSync(tempHome, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
	for (const form of [PASSWORD, JSON.stringify(PASSWORD).slice(1, -1), encodeURIComponent(PASSWORD), Buffer.from(PASSWORD).toString("base64")]) {
		assert(started.length > 5 && !started.some((each) => each.includes(form)), "the password stands among no program's arguments");
		assert(!answers.some((each) => each.includes(form)), "nor in what the AI reads");
		for (const file of everything) assert(!fs.readFileSync(file).includes(form), `nor in ${path.relative(tempHome, file)}`);
	}
	if (process.platform !== "win32") for (const file of everything.filter((each) => each.startsWith(opened))) assert((fs.statSync(file).mode & 0o077) === 0, `${file} is the person's alone`);
	console.log("ok the password is kept nowhere");

	const held = () => fs.readdirSync(opened).length;
	assert(held() === 3, `three files are open: ${held()}`);
	commitShelfFileDelete(ROOM, stageShelfFileDelete(ROOM, "flat lease.pdf"));
	assert(held() === 2, "what was opened goes with its file");
	write("scan.pdf", lockedPdf([["Another file under its name."]], PASSWORD));
	assert(/has a password/.test((await read("scan.pdf")).words), "a changed file asks again");
	const old = new Date(Date.now() - 31 * 86_400_000);
	for (const name of fs.readdirSync(opened)) fs.utimesSync(path.join(opened, name), old, old);
	assert(/has a password/.test((await asked(folderRead, { path: "survey.pdf" })).words), "unread for a month, it asks again");
	sweepUnlockedPdfs(cache);
	assert(held() === 0, "and nothing of it is left");
	console.log("ok what was opened goes with the file, a change, or a month");

	// Deleted, nothing of it stays, however it goes: under a name another file has by now, never read, in a folder, or with its folder.
	const secret = (words: string) => lockedPdf([[words]], PASSWORD), inFolder = (name: string) => path.join(folder, name);
	write("pay.pdf", secret("Never read."));
	await unlock("pay.pdf", PASSWORD);
	const token = stageShelfFileDelete(ROOM, "pay.pdf");
	write("pay.pdf", secret("The copy under its name."));
	await unlock("pay.pdf", PASSWORD);
	assert((await read("pay.pdf")).words.includes("under its name"), "the new one is open");
	commitShelfFileDelete(ROOM, token);
	assert(held() === 1 && (await read("pay.pdf")).words.includes("under its name"), "the first one's words go, the new one's stay");
	commitShelfFileDelete(ROOM, stageShelfFileDelete(ROOM, "pay.pdf"));
	assert(held() === 0, "and go with it");
	fs.writeFileSync(inFolder("pay.pdf"), secret("In a folder."));
	fs.writeFileSync(inFolder("other.pdf"), secret("Another one."));
	for (const name of ["pay.pdf", "other.pdf"]) await unlock(name, PASSWORD, false);
	await deleteFolderFile(policy, inFolder("pay.pdf"));
	assert(held() === 1, "of one in a folder too, and only of that one");
	const holds = heldFolder(ROOM)!;
	fs.mkdirSync(path.join(holds, "0", "2027"), { recursive: true });
	fs.renameSync(inFolder("other.pdf"), path.join(holds, "0", "2027", "other.pdf"));
	const [gone] = await keepRemoved(ROOM, [{ path: inFolder("Letters"), size: 1, saved: Date.now(), held: path.join(holds, "0"), files: 1 }]);
	await removeDeletedFile(policy, gone!);
	assert(held() === 0, "a folder deleted for good takes the words of those in it along");
	write("rest.pdf", secret("In a room at rest."));
	await unlock("rest.pdf", PASSWORD);
	for (const name of fs.readdirSync(opened)) fs.utimesSync(path.join(opened, name), old, old);
	fs.writeFileSync(path.join(path.dirname(shelf), "agent.json"), "{}");
	await clearPastDaysEverywhere(() => true, 0);
	assert(held() === 0, "unread for a month it goes in a room nobody opens too");
	console.log("ok deleted, nothing of it stays, however it goes");
	console.log("locked-pdf smoke passed");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
