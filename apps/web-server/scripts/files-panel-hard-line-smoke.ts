// The desktop Files panel's routes: the room's folder and its Also allowed
// folders listed one level at a time, a file there handed to a program, and its
// bytes, a Word, Excel or PowerPoint file's once checked, read for the side
// panel to draw.
// Driven as the page drives them, in-process, with every program start caught
// by a stand-in, so nothing really opens. They list only what the room's ls tool
// lists, count what it hides, and refuse a paired device, a shared server, a
// request without the page's mark, a path outside the room's folders, a link, a
// closed name and a folder taken off the list, with no program started. A file
// of a kind that runs is only shown; on a Mac the program is always named, so a
// file's own "Open with" choice is never followed. A file kept only online
// opens on its first click, its contents judged as the read that downloads it
// leaves them. A file's bytes come only as a
// download, with the sandbox headers, and none of them for a refused request, a
// file swapped between the check and the read, or one past the size a chat file
// is read at. While a cloud drive brings a file that was only online, everything
// else in the app goes on, also when it never comes; one it doesn't bring says that
// it is only online, and a search asks for none. Every refused row has an allowed neighbour.
//
// It plants folders in the home it runs under, so it refuses to start anywhere
// but the throwaway home `npm run smokes` makes.
import childProcess from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";

import { CANT_SHOW, failedLine, ONLY_ONLINE } from "../../web-ui/src/components/file-previews/file-view-words.js";
import { sheetCell, workbookFile } from "./office-fixtures.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
const sharedTemp = fs.realpathSync(os.tmpdir());
if (path.dirname(home) !== sharedTemp || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`files panel smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- files-panel-hard-line`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

// Every program the routes start, caught before it runs: the stand-in answers as the program would.
type Start = { program: string; args: string[]; verbatim: boolean; hidden: boolean };
const starts: Start[] = [];
const realExecFile = childProcess.execFile;
const CAUGHT = new Set(["open", "explorer.exe"]);
// The listing's own reader, Node from inside the folder, runs for real and is counted apart.
const readers: string[] = [];
// Runs once the reader has started, when it is already inside its folder.
let afterReaderStarts: (() => void) | null = null;
(childProcess as any).execFile = (command: string, args: readonly string[], options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
	const program = command.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
	if (command === process.execPath) {
		readers.push(String((options as { cwd?: string } | undefined)?.cwd));
		const child = (realExecFile as any)(command, args, options, callback);
		afterReaderStarts?.();
		return child;
	}
	if (!CAUGHT.has(program)) return (realExecFile as any)(command, args, options, callback);
	const given = options as { windowsVerbatimArguments?: boolean; windowsHide?: boolean } | undefined;
	starts.push({ program: command, args: [...args], verbatim: given?.windowsVerbatimArguments === true, hidden: given?.windowsHide === true });
	setImmediate(() => callback(null, "", ""));
	return { kill() {}, on() {} } as any;
};
syncBuiltinESMExports();

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { saveAlsoAllowedFolders } = await import("../src/room-box/also-allowed.js");
const { realPathOf } = await import("../src/room-box/box-closed.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
const { afterJudgedReadForTests, aroundWorkerForTests, driveWaitForTests, fileOpens, folderFileCommand, listRoomFolderLevel, pauseAfterCheckForTests, takeFolderFileAction } = await import("../src/room-folder-files.js");
const { findFilesOf, readFindFiles } = await import("../src/find-files.js");
const { FOLDER_LEVEL_LIMIT } = await import("../src/room-folder-shapes.js");
const { SHELF_READ_MAX_FILE_BYTES } = await import("../src/persistent-room-shelf-reading.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { enablePersistentRoomSkill } = await import("../src/persistent-room-skill-settings.js");
const { agentSkillsDir, sha256, writeSkillProvenance } = await import("../src/skills-store.js");
const { readLibrarySkill, roomSkillFolders } = await import("../src/skills-executable.js");
await import("../src/room-files-routes.js");
await import("../src/remote-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
// A paired device, as the tunnel's check marks one: the remote gate and the routes read this mark.
app.addHook("onRequest", async (req) => {
	const device = req.headers["x-smoke-device"];
	if (device === "full" || device === "read-only") (req as any).exxRemoteDevice = { id: "smoke-device", capability: device };
});

let passed = 0;
const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const made = (...parts: string[]) => {
	const folder = path.join(home, ...parts);
	fs.mkdirSync(folder, { recursive: true });
	return realPathOf(folder);
};
const plant = (folder: string, name: string, text: string | Buffer = "words\n") => fs.writeFileSync(path.join(folder, name), text);
/** An Office file as Word and Excel write one: a zip of parts, with `extra` parts beside the document. */
const officeFile = (main: string, extra: string[] = []): Promise<Buffer> => {
	const zip = new JSZip().file("[Content_Types].xml", "<Types/>").file(main, "<doc/>");
	for (const part of extra) zip.file(part, "synthetic");
	return zip.generateAsync({ type: "nodebuffer" });
};
const WORD_FILE = await officeFile("word/document.xml");
const EXCEL_FILE = await officeFile("xl/workbook.xml");
const mac = process.platform === "darwin";
const windows = process.platform === "win32";

/** A room with its folder chosen, as the pane saves it. */
function roomWith(label: string, folder: string): string {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: label, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: label, source: "manual" }));
	return roomId;
}

type Answer = { status: number; body: any };
type Sent = { device?: "full" | "read-only"; mark?: string | null; origin?: string };
const PAGE_MARK = "folder-files";
function headers(sent: Sent): Record<string, string> {
	const mark = sent.mark === undefined ? PAGE_MARK : sent.mark;
	return { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(mark === null ? {} : { "x-exxperts-local-action": mark }), ...(sent.device ? { "x-smoke-device": sent.device } : {}), ...(sent.origin ? { origin: sent.origin } : {}) };
}
async function places(roomId: string, sent: Sent = {}): Promise<Answer> {
	const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${roomId}/folder`, headers: headers(sent) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
async function level(roomId: string, folder: string, sent: Sent = {}): Promise<Answer> {
	const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${roomId}/folder?path=${encodeURIComponent(folder)}`, headers: headers(sent) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
async function act(roomId: string, file: string, action: "open" | "show", sent: Sent = {}): Promise<Answer> {
	const answer = await app.inject({ method: "POST", url: `/api/persistent-agents/${roomId}/folder/open`, headers: headers(sent), payload: { path: file, action } });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}

type Read = { status: number; headers: Record<string, unknown>; raw: Buffer; body: any };
/** A folder file's bytes, or an Office file's once checked, as the side panel asks for them. */
async function readFolderFile(roomId: string, file: string, route: "file" | "view", sent: Sent = {}): Promise<Read> {
	const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${roomId}/folder/${route}?path=${encodeURIComponent(file)}`, headers: headers(sent) });
	let body: any = null;
	try {
		body = JSON.parse(answer.body);
	} catch {
		// Bytes, not JSON.
	}
	return { status: answer.statusCode, headers: answer.headers, raw: answer.rawPayload, body };
}
/** A refused read: the status, and none of the file's bytes in the answer. */
async function readRefused(what: string, ask: () => Promise<Read>, secret: string, status: number | readonly number[] = 403): Promise<void> {
	const answer = await ask();
	assert(([] as number[]).concat(status).includes(answer.status), `${what}: expected ${status}, got ${answer.status} ${answer.raw.toString("utf8").slice(0, 200)}`);
	assert(!answer.raw.includes(secret), `${what}: the file's bytes reached the answer`);
}
/** A served read: a download with the sandbox headers, byte for byte the file. */
function servedAsDownload(what: string, answer: Read, file: string): void {
	assert(answer.status === 200, `${what}: ${answer.status} ${answer.raw.toString("utf8").slice(0, 200)}`);
	assert(String(answer.headers["content-type"]).startsWith("application/octet-stream"), `${what}: served as ${answer.headers["content-type"]}`);
	assert(/^attachment(;|$)/.test(String(answer.headers["content-disposition"])), `${what}: not a download: ${answer.headers["content-disposition"]}`);
	assert(/(^|;\s*)sandbox(;|$)/.test(String(answer.headers["content-security-policy"])) && answer.headers["x-content-type-options"] === "nosniff", `${what}: no sandbox headers: ${JSON.stringify(answer.headers)}`);
	assert(answer.raw.equals(fs.readFileSync(file)), `${what}: not byte for byte the file`);
}

/** Runs a request that must be refused and must start no program; nor the listing's reader, unless the refusal is the reader's own. */
async function refusedWithNoStart(what: string, ask: () => Promise<Answer>, status: number | readonly number[] = 403, byTheReader = false): Promise<Answer> {
	const before = starts.length;
	const readersBefore = readers.length;
	const answer = await ask();
	assert(([] as number[]).concat(status).includes(answer.status), `${what}: expected ${status}, got ${answer.status} ${JSON.stringify(answer.body)}`);
	assert(starts.length === before, `${what} started a program: ${JSON.stringify(starts.slice(before))}`);
	assert(byTheReader || readers.length === readersBefore, `${what} started the listing's reader: ${JSON.stringify(readers.slice(readersBefore))}`);
	return answer;
}

/** Runs an action that must start exactly one program, and gives it. */
async function oneStart(what: string, ask: () => Promise<Answer>): Promise<Start> {
	const before = starts.length;
	const answer = await ask();
	assert(answer.status === 200 && answer.body?.ok === true, `${what}: ${answer.status} ${JSON.stringify(answer.body)}`);
	assert(starts.length === before + 1, `${what}: expected one program start, got ${JSON.stringify(starts.slice(before))}`);
	return starts.at(-1)!;
}

// The room's folder: a subfolder, documents, kinds that run, secrets and links.
const survey = made("Harbour Survey");
const reports = made("Harbour Survey", "Reports");
plant(reports, "q3.docx", WORD_FILE);
plant(survey, "contract.docx", WORD_FILE);
plant(survey, "budget.xlsx", EXCEL_FILE);
// Office files under the three names that open, judged by their first bytes alone: a zip package opens whatever its
// parts are, as Office refuses macros in these kinds by their type; an old file or a password-protected one is no zip.
const received = made("Harbour Survey", "Received");
const OLD_OFFICE_FILE = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);
plant(received, "disguised.xlsx", await officeFile("xl/workbook.xml", ["xl/vbaProject.bin"]));
plant(received, "controls.docx", await officeFile("word/document.xml", ["word/activeX/activeX1.xml"]));
plant(received, "macro-sheet.xlsx", await officeFile("xl/workbook.xml", ["xl/macrosheets/sheet1.xml"]));
plant(received, "deck.pptx", await officeFile("ppt/presentation.xml"));
plant(received, "old-format.docx", OLD_OFFICE_FILE);
plant(received, "old-workbook.xlsx", OLD_OFFICE_FILE);
plant(received, "not-a-zip.pptx");
// Every other Office kind never opens, a zip package under its name included.
const OTHER_OFFICE_KINDS = [".docm", ".xlsm", ".pptm", ".xlsb", ".doc", ".xls", ".ppt", ".dotx", ".dotm", ".xltx", ".xltm", ".potx", ".potm", ".xlam", ".ppam", ".rtf", ".slk", ".xml", ".odt", ".ods", ".odp"];
for (const kind of OTHER_OFFICE_KINDS) plant(received, `kept${kind}`, EXCEL_FILE);
// Excel reads a .csv by what is inside too: one starting "ID" as a SYLK sheet, which can hold macros, an old workbook or a zip as itself.
plant(received, "sylk.csv", "ID;P\r\nC;Y1;X1;EAUTO\r\nE\r\n");
plant(received, "old-workbook.csv", OLD_OFFICE_FILE);
plant(received, "zipped.csv", EXCEL_FILE);
// A SYLK sheet's first record can be "ID" alone on its line; only a heading row that starts "ID," or "PK," is plain columns.
plant(received, "sylk-bare.csv", "ID\r\nC;Y1;X1;EAUTO\r\nE\r\n");
plant(received, "customers.csv", "ID,Name\r\n1,Ana\r\n");
plant(received, "keys.csv", "PK,Name\r\n1,Ana\r\n");
for (const name of ["soundings.csv", "notes.md", "chart.pdf", "run.sh", "Installer.pkg", "macro.docm", "page.html", "shortcut.lnk"]) plant(survey, name);
const fakeApp = made("Harbour Survey", "Helper.app");
plant(fakeApp, "Info.plist");
// A folder whose own name has a comma, which Explorer splits at.
const commaFolder = made("Harbour Survey", "Received", "Acme, Inc");
plant(commaFolder, "notes.docx", WORD_FILE);
// A folder with a document's name: only a plain file opens.
made("Harbour Survey", "Scans.pdf");
// What the ls tool hides: a secret file and the app's own data.
plant(survey, ".env", "TOKEN=synthetic\n");
plant(survey, "id_rsa", "synthetic key\n");
made("Harbour Survey", ".pi");
// Links, which the room never follows: to a file and to a folder outside its folders.
const outside = made("Elsewhere");
plant(outside, "private.docx");
fs.symlinkSync(path.join(outside, "private.docx"), path.join(survey, "linked.docx"));
fs.symlinkSync(outside, path.join(survey, "Linked Folder"));
// Two Also allowed folders, and one folder that will be taken off the list.
const finance = made("Finance");
plant(finance, "ledger.xlsx", EXCEL_FILE);
const archive = made("Archive 2025");
plant(archive, "old-plan.docx");
// Word, Excel and PowerPoint where macOS installs the person's own apps, so the menu offers them on any Mac.
made("Applications", "Microsoft Word.app");
made("Applications", "Microsoft Excel.app");
made("Applications", "Microsoft PowerPoint.app");

const room = roomWith("Harbour Survey", survey);
saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: archive, access: "write" }]);
// A skill on in the room: its tools may read its folder, which is not one of the person's folders to browse here.
const skillDir = path.join(agentSkillsDir(), "survey-guide");
fs.mkdirSync(skillDir, { recursive: true });
const skillManifest = "---\nname: survey-guide\ndescription: a test skill\n---\n\nRead guide.pdf.\n";
fs.writeFileSync(path.join(skillDir, "SKILL.md"), skillManifest);
plant(skillDir, "guide.pdf");
writeSkillProvenance(skillDir, { source: "local", importedAt: new Date().toISOString(), license: null, sha256: sha256(skillManifest), identity: crypto.randomUUID() });
assert(enablePersistentRoomSkill(room, "survey-guide", readLibrarySkill).ok, "the skill was not switched on");
const noFolderRoom = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Bare Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
const big = made("Big Folder");
for (let index = 0; index < FOLDER_LEVEL_LIMIT + 5; index += 1) plant(big, `item-${String(index).padStart(5, "0")}.txt`, "");
plant(big, ".env", "TOKEN=synthetic\n");
// A secret sorted after every shown name: past the limit it is still counted.
plant(big, "zz-server.pem", "synthetic\n");
const bigRoom = roomWith("Big Folder", big);
// What the side panel draws, in a folder no other row lists: kinds a chat file shows, a workbook made as Excel makes one,
// a secret outside the room's folders and a link to it, and the secret's words to look for in every refusal.
const drawn = made("Harbour Survey", "Received", "Drawn");
const SECRET = "SECRET-OUTSIDE-WORDS";
plant(outside, "secret.txt", SECRET);
fs.symlinkSync(path.join(outside, "secret.txt"), path.join(drawn, "linked-secret.txt"));
plant(drawn, "page.html", "<p>Harbour page</p><script>parent.postMessage('ran', '*')</script>");
plant(drawn, "chart.svg", `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="4" height="4"/></svg>`);
plant(drawn, "notes.md", "# Harbour notes\n");
plant(drawn, "Übersicht – Q3 見積.md", "# Übersicht\n");
plant(drawn, "contract.docx", WORD_FILE);
plant(drawn, "not-a-workbook.xlsx", "Depth,12\n");
plant(drawn, ".env", "TOKEN=synthetic\n");
plant(drawn, "soundings.xlsx", await workbookFile([{ name: "Soundings", rows: [sheetCell("A1", { text: "Depth" })] }]));
// A packed file's part names stand in its bytes as they are: what to look for in a refused view.
const BOOK_PART = "xl/workbook.xml";
plant(archive, "forecast.md", "# Forecast\n");
plant(skillDir, "notes.md", SECRET);

try {
	await row("both routes are the computer's alone: local for a paired device", () => {
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/folder") === "local", "the listing");
		assert(classifyRemoteRoute("POST", "/api/persistent-agents/:id/folder/open") === "local", "the opening");
	});

	await row("the places: the room's folder by its name, then each Also allowed folder by its own", async () => {
		const answer = await places(room);
		assert(answer.status === 200, `places: ${answer.status} ${JSON.stringify(answer.body)}`);
		assert(same(answer.body.room, { state: "open", name: "Harbour Survey", path: survey }), `the room's folder: ${JSON.stringify(answer.body.room)}`);
		assert(same(answer.body.alsoAllowed, [{ name: "Finance", path: finance, access: "read", given: true }, { name: "Archive 2025", path: archive, access: "write" }]), `Also allowed: ${JSON.stringify(answer.body.alsoAllowed)}`);
		assert(answer.body.system === (mac ? "mac" : windows ? "windows" : null), `system: ${answer.body.system}`);
	});

	await row("a room with no folder has no places, and no Also allowed folder opens without the room's own", async () => {
		const bare = await places(noFolderRoom);
		assert(bare.status === 200 && same(bare.body.room, { state: "none" }) && same(bare.body.alsoAllowed, []), `no folder: ${JSON.stringify(bare.body)}`);
		await refusedWithNoStart("a level of a room with no folder", () => level(noFolderRoom, finance), 400);
	});

	await row("one level of the room's folder: links left out, secrets and the app's data hidden and counted", async () => {
		const answer = await level(room, survey);
		assert(answer.status === 200, `level: ${answer.status} ${JSON.stringify(answer.body)}`);
		const names = answer.body.entries.map((entry: any) => `${entry.kind === "folder" ? "/" : ""}${entry.name}`);
		assert(same(names.sort(), ["/Helper.app", "/Received", "/Reports", "/Scans.pdf", "Installer.pkg", "budget.xlsx", "chart.pdf", "contract.docx", "macro.docm", "notes.md", "page.html", "run.sh", "shortcut.lnk", "soundings.csv"]), `names: ${JSON.stringify(names)}`);
		assert(answer.body.hidden === 3 && answer.body.more === false, `hidden ${answer.body.hidden}, more ${answer.body.more}`);
		assert(!JSON.stringify(answer.body).includes("linked") && !JSON.stringify(answer.body).includes("Linked Folder"), "a link was listed");
		const contract = answer.body.entries.find((entry: any) => entry.name === "contract.docx");
		assert(contract.path === path.join(survey, "contract.docx"), `a file's path: ${contract.path}`);
	});

	await row("what each file offers, by its kind: Word, Excel or Open, and Show alone for a kind that runs", async () => {
		const answer = await level(room, survey);
		const byName = (all: Record<string, string | null>) => Object.fromEntries(Object.entries(all).sort(([one], [other]) => (one < other ? -1 : 1)));
		const opens = byName(Object.fromEntries(answer.body.entries.map((entry: any) => [entry.name, entry.opens])));
		const expected = mac
			? { "Helper.app": null, Received: null, Reports: null, "Scans.pdf": null, "budget.xlsx": "excel", "chart.pdf": "open", "contract.docx": "word", "Installer.pkg": null, "macro.docm": null, "notes.md": "open", "page.html": null, "run.sh": null, "shortcut.lnk": null, "soundings.csv": "excel" }
			: windows
				? { "Helper.app": null, Received: null, Reports: null, "Scans.pdf": null, "budget.xlsx": "open", "chart.pdf": "open", "contract.docx": "open", "Installer.pkg": null, "macro.docm": null, "notes.md": "open", "page.html": null, "run.sh": null, "shortcut.lnk": null, "soundings.csv": "open" }
				: Object.fromEntries(Object.keys(opens).map((name) => [name, null]));
		assert(same(opens, byName(expected)), `opens: ${JSON.stringify(opens)}`);
	});

	await row("a subfolder opens on request, and an Also allowed folder lists as the room's own does", async () => {
		const sub = await level(room, reports);
		assert(sub.status === 200 && same(sub.body.entries.map((entry: any) => entry.name), ["q3.docx"]), `Reports: ${JSON.stringify(sub.body)}`);
		const listed = await level(room, finance);
		assert(listed.status === 200 && same(listed.body.entries.map((entry: any) => entry.name), ["ledger.xlsx"]), `Finance: ${JSON.stringify(listed.body)}`);
	});

	await row(`at most ${FOLDER_LEVEL_LIMIT} entries a level, the newest, the rest said to be there, the hidden still counted`, async () => {
		const later = new Date(Date.now() + 60_000), newest = `item-${String(FOLDER_LEVEL_LIMIT + 4).padStart(5, "0")}.txt`;
		fs.utimesSync(path.join(big, newest), later, later);
		const answer = await level(bigRoom, big);
		assert(answer.status === 200 && answer.body.entries.length === FOLDER_LEVEL_LIMIT && answer.body.more === true, `${answer.body.entries?.length} entries, more ${answer.body.more}`);
		assert(answer.body.entries[0].name === newest, `the newest, last by name, is there: ${answer.body.entries[0].name}`);
		assert(answer.body.hidden === 2, `hidden, the secret sorted last included: ${answer.body.hidden}`);
		const small = await level(room, reports);
		assert(small.body.more === false, "a small folder says there is more");
	});

	await row("a file added in the chat stays the room's own: the folder on disk is unchanged, and the listing too", async () => {
		const tree = (folder: string): string[] => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map((entry) => `${path.relative(folder, path.join(entry.parentPath, entry.name))}:${entry.isFile() ? fs.statSync(path.join(entry.parentPath, entry.name)).size : "-"}`).sort();
		const before = tree(survey);
		const listed = (await level(room, survey)).body;
		const added = await app.inject({ method: "POST", url: `/api/persistent-agents/${room}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { filename: "tide-notes.md", contentBase64: Buffer.from("# Tide notes\n").toString("base64") } });
		assert(added.statusCode === 200 && JSON.parse(added.body).name === "tide-notes.md", `the chat's upload: ${added.statusCode} ${added.body}`);
		const shelf = await app.inject({ method: "GET", url: `/api/persistent-agents/${room}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		assert(JSON.parse(shelf.body).files.some((file: any) => file.name === "tide-notes.md"), `the chat's files: ${shelf.body}`);
		assert(same(tree(survey), before), `the folder changed: ${JSON.stringify(tree(survey).filter((entry) => !before.includes(entry)))}`);
		assert(same((await level(room, survey)).body, listed), "the folder's listing changed");
	});

	await row("a paired device, full rights or view-only, is refused both routes, and nothing starts", async () => {
		for (const device of ["full", "read-only"] as const) {
			await refusedWithNoStart(`${device}: places`, () => places(room, { device }));
			await refusedWithNoStart(`${device}: a level`, () => level(room, survey, { device }));
			await refusedWithNoStart(`${device}: open`, () => act(room, path.join(survey, "contract.docx"), "open", { device }));
			await refusedWithNoStart(`${device}: show`, () => act(room, path.join(survey, "contract.docx"), "show", { device }));
		}
	});

	await row("a request without the page's mark, with another action's mark, or from another site's page is refused, and nothing starts", async () => {
		for (const [what, sent] of [["no mark", { mark: null }], ["Save's mark", { mark: "save-file" }], ["an empty mark", { mark: "" }], ["another site", { origin: "https://example.com" }]] as const) {
			await refusedWithNoStart(`${what}: places`, () => places(room, sent));
			await refusedWithNoStart(`${what}: a level`, () => level(room, survey, sent));
			await refusedWithNoStart(`${what}: open`, () => act(room, path.join(survey, "contract.docx"), "open", sent));
		}
	});

	await row("a path outside the room's folders, through a link, or with a closed name is refused, and nothing starts", async () => {
		const refusedPaths = [
			outside, path.join(outside, "private.docx"), path.join(survey, "..", "Elsewhere", "private.docx"), home,
			path.join(survey, "linked.docx"), path.join(survey, "Linked Folder"), path.join(survey, "Linked Folder", "private.docx"),
			path.join(survey, ".env"), path.join(survey, "id_rsa"), path.join(survey, ".pi"),
		];
		for (const refused of refusedPaths) {
			const shown = path.relative(home, refused);
			await refusedWithNoStart(`${shown}: open`, () => act(room, refused, "open"));
			await refusedWithNoStart(`${shown}: show`, () => act(room, refused, "show"));
			if (!path.extname(refused)) await refusedWithNoStart(`${shown}: a level`, () => level(room, refused));
		}
	});

	await row("a folder or file swapped for a link, or a sheet rewritten in place as an old workbook, after the check is refused, and nothing starts", async () => {
		// Between the check and the read or the program's start: `target` swapped for a link to `to`, put back after.
		const swappedOnce = async (target: string, to: string, ask: () => Promise<Answer>, byTheReader = false, status: number | readonly number[] = 403): Promise<Answer> => {
			const aside = `${target}.aside`;
			let swapped = false;
			pauseAfterCheckForTests(async (real) => {
				if (real !== target || swapped) return;
				fs.renameSync(target, aside);
				fs.symlinkSync(to, target);
				swapped = true;
			});
			try {
				const answer = await refusedWithNoStart(`${path.basename(target)} swapped for a link`, ask, status, byTheReader);
				assert(swapped, `${path.basename(target)}: the swap never happened, so the row tests nothing`);
				return answer;
			} finally {
				pauseAfterCheckForTests(null);
				if (swapped && fs.existsSync(aside)) {
					fs.unlinkSync(target);
					fs.renameSync(aside, target);
				}
			}
		};
		const before = await level(room, reports);
		assert(before.status === 200 && same(before.body.entries.map((each: any) => each.name), ["q3.docx"]), `before: Reports lists, got ${before.status} ${JSON.stringify(before.body)}`);
		const listed = await swappedOnce(reports, outside, () => level(room, reports), true);
		assert(!JSON.stringify(listed.body).includes("private.docx"), `the outside folder's names reached the page: ${JSON.stringify(listed.body)}`);
		// Swapped, then put back as soon as the reader has started inside the link's folder: the look after the read finds Reports as it was, so the reader's own check must refuse.
		let putBackDone = false;
		afterReaderStarts = () => {
			if (!fs.existsSync(`${reports}.aside`)) return;
			fs.unlinkSync(reports);
			fs.renameSync(`${reports}.aside`, reports);
			putBackDone = true;
		};
		try {
			// On Windows Node looks "." up by name, so the reader finds Reports put back and lists it: refused or Reports itself, never the outside folder.
			const putBack = await swappedOnce(reports, outside, () => level(room, reports), true, windows ? [403, 200] : 403);
			assert(putBackDone, "Reports was not put back while the reader ran, so the case tests nothing");
			assert(!JSON.stringify(putBack.body).includes("private.docx"), `swapped and put back: the outside folder's names reached the page: ${JSON.stringify(putBack.body)}`);
			if (putBack.status === 200) assert(same(putBack.body.entries.map((each: any) => each.name), ["q3.docx"]), `swapped and put back: never an outside name; a Mac and Linux refuse (403); Windows refuses or lists only the real Reports (q3.docx), got ${JSON.stringify(putBack.body)}`);
		} finally {
			afterReaderStarts = null;
		}
		if (!mac && !windows) return;
		const q3 = path.join(reports, "q3.docx");
		await swappedOnce(q3, path.join(outside, "private.docx"), () => act(room, q3, "open"));
		await swappedOnce(q3, path.join(outside, "private.docx"), () => act(room, q3, "show"));
		await oneStart("after: q3.docx shows", () => act(room, q3, "show"));
		// A sheet rewritten in place, the same file, with an old workbook's bytes once it passed its check: Excel never
		// starts. Put back after, it opens: the control differs only in the rewrite.
		const budget = path.join(survey, "budget.xlsx");
		const clean = fs.readFileSync(budget);
		let sameFile = false;
		pauseAfterCheckForTests(async (real) => {
			if (real !== budget) return;
			const before = fs.statSync(budget).ino;
			fs.writeFileSync(budget, OLD_OFFICE_FILE);
			sameFile = fs.statSync(budget).ino === before;
		});
		try {
			await refusedWithNoStart("budget.xlsx rewritten in place as an old workbook", () => act(room, budget, "open"));
			assert(sameFile, "budget.xlsx: the rewrite kept the file, as a rewrite in place does");
		} finally {
			pauseAfterCheckForTests(null);
			fs.writeFileSync(budget, clean);
		}
		await oneStart("after: budget.xlsx opens", () => act(room, budget, "open"));
	});

	await row("a file kept only online opens on its first click, its change time moved by the read that downloads it; rewritten as an old workbook while its first bytes are read, it is refused, and nothing starts", async () => {
		if (!mac && !windows) return;
		const budget = path.join(survey, "budget.xlsx");
		const clean = fs.readFileSync(budget);
		// Once, right after the check's read: `during` does to the file what that read did.
		const duringFirstRead = (during: () => void): (() => boolean) => {
			let done = false;
			afterJudgedReadForTests((real) => {
				if (real !== budget || done) return;
				during();
				done = true;
			});
			return () => done;
		};
		// The system's download clears the file's online-only mark: the same bytes, its change time moved. On Windows a
		// chmod to the same mode moves no time, so a later modified time stands in there, which the open's stamp also holds.
		let moved = false;
		const downloaded = duringFirstRead(() => {
			const before = fs.statSync(budget, { bigint: true });
			if (windows) {
				const s = fs.statSync(budget);
				fs.utimesSync(budget, s.atime, new Date(s.mtimeMs + 1000));
			} else fs.chmodSync(budget, fs.statSync(budget).mode);
			const after = fs.statSync(budget, { bigint: true });
			moved = windows ? after.ctimeNs !== before.ctimeNs || after.mtimeNs !== before.mtimeNs : after.ctimeNs !== before.ctimeNs;
		});
		try {
			await oneStart("budget.xlsx downloaded by its first read", () => act(room, budget, "open"));
			assert(downloaded() && moved, `budget.xlsx: ${windows ? "its stamp" : "its change time"} never moved during the read, so the row tests nothing`);
		} finally {
			afterJudgedReadForTests(null);
		}
		const rewritten = duringFirstRead(() => fs.writeFileSync(budget, OLD_OFFICE_FILE));
		try {
			await refusedWithNoStart("budget.xlsx rewritten as an old workbook while its first bytes are read", () => act(room, budget, "open"), [400, 403]);
			assert(rewritten(), "budget.xlsx: the rewrite never happened, so the row tests nothing");
		} finally {
			afterJudgedReadForTests(null);
			fs.writeFileSync(budget, clean);
		}
		await oneStart("after: budget.xlsx opens", () => act(room, budget, "open"));
	});

	await row("the listing's reader loads nothing from the folder it reads, even with a preload in the server's environment", async () => {
		const planted = made("Harbour Survey", "Planted");
		const marker = path.join(home, "preload-ran.txt");
		fs.mkdirSync(path.join(planted, "node_modules", "evil"), { recursive: true });
		fs.writeFileSync(path.join(planted, "node_modules", "evil", "index.js"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
		plant(planted, "brief.docx");
		// A preload by a path relative to where Node starts, as a server's own trusted one could be.
		plant(planted, "preload.cjs", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
		const before = process.env.NODE_OPTIONS;
		process.env.NODE_OPTIONS = "--require evil --require ./preload.cjs";
		try {
			const listed = await level(room, planted);
			assert(listed.status === 200 && same(listed.body.entries.map((each: any) => each.name).sort(), ["brief.docx", "node_modules", "preload.cjs"]), `the folder lists: ${listed.status} ${JSON.stringify(listed.body)}`);
			assert(!fs.existsSync(marker), "the planted preload ran when the folder was listed");
		} finally {
			if (before === undefined) delete process.env.NODE_OPTIONS;
			else process.env.NODE_OPTIONS = before;
			fs.rmSync(planted, { recursive: true, force: true });
			fs.rmSync(marker, { force: true });
		}
	});

	await row("a skill's folder the room may read is not the person's to browse or open here, and nothing starts", async () => {
		const skillReal = realPathOf(skillDir);
		assert(roomSkillFolders(room).some((skill) => realPathOf(skill.skillDir) === skillReal), "the skill's folder is not open to the room: the row tests nothing");
		await refusedWithNoStart("the skill's folder: a level", () => level(room, skillReal));
		await refusedWithNoStart("the skill's PDF: open", () => act(room, path.join(skillReal, "guide.pdf"), "open"));
		await refusedWithNoStart("the skill's PDF: show", () => act(room, path.join(skillReal, "guide.pdf"), "show"));
	});

	await row("a folder taken off the room's list is refused at the next request, and nothing starts", async () => {
		const ledger = path.join(finance, "ledger.xlsx");
		const before = await level(room, finance);
		assert(before.status === 200 && same(before.body.entries.map((each: any) => each.name), ["ledger.xlsx"]), `before: Finance lists, got ${before.status} ${JSON.stringify(before.body)}`);
		if (mac || windows) await oneStart("before: Finance's ledger shows", () => act(room, ledger, "show"));
		saveAlsoAllowedFolders(room, [{ path: archive, access: "write" }]);
		try {
			await refusedWithNoStart("Finance's level", () => level(room, finance));
			await refusedWithNoStart("Finance's ledger: open", () => act(room, ledger, "open"));
			await refusedWithNoStart("Finance's ledger: show", () => act(room, ledger, "show"));
			const left = await places(room);
			assert(same(left.body.alsoAllowed.map((each: any) => each.name), ["Archive 2025"]), `places after: ${JSON.stringify(left.body.alsoAllowed)}`);
		} finally {
			saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: archive, access: "write" }]);
		}
	});

	await row("a file of a kind that runs never reaches a program; Show still shows it", async () => {
		for (const name of ["run.sh", "Installer.pkg", "macro.docm", "page.html", "shortcut.lnk", "Helper.app"]) {
			await refusedWithNoStart(`${name}: open`, () => act(room, path.join(survey, name), "open"), 400);
		}
		await refusedWithNoStart("a folder: open", () => act(room, reports, "open"), 400);
		await refusedWithNoStart("a folder named as a document: open", () => act(room, path.join(survey, "Scans.pdf"), "open"), 400);
		if (!mac && !windows) return;
		const shown = await oneStart("run.sh: show", () => act(room, path.join(survey, "run.sh"), "show"));
		// On Windows the hand-quoted path goes as written: Node would quote it again.
		assert(mac ? same(shown.args, ["-R", path.join(survey, "run.sh")]) && !shown.verbatim : same(shown.args, [`/select,"${path.join(survey, "run.sh")}"`]) && shown.verbatim, `show: ${JSON.stringify(shown)}`);
	});

	await row("an Office file opens only as a .docx, .xlsx or .pptx that is a zip package, its insides unread; one that is no zip, and every other Office kind, never reaches its program; Show still shows them", async () => {
		const offered = await level(room, received);
		const opensOf = new Map(offered.body.entries.map((entry: any) => [entry.name, entry.opens]));
		for (const kind of OTHER_OFFICE_KINDS) assert(opensOf.get(`kept${kind}`) === null, `kept${kind} is offered Open: ${opensOf.get(`kept${kind}`)}`);
		for (const name of ["old-format.docx", "old-workbook.xlsx", "not-a-zip.pptx", ...OTHER_OFFICE_KINDS.map((kind) => `kept${kind}`), "sylk.csv", "sylk-bare.csv", "old-workbook.csv", "zipped.csv"]) {
			await refusedWithNoStart(`${name}: open`, () => act(room, path.join(received, name), "open"), 400);
		}
		if (!mac && !windows) return;
		for (const name of ["disguised.xlsx", "controls.docx", "macro-sheet.xlsx", "deck.pptx"]) await oneStart(`${name}, a zip package`, () => act(room, path.join(received, name), "open"));
		await oneStart("contract.docx beside them", () => act(room, path.join(survey, "contract.docx"), "open"));
		await oneStart("soundings.csv beside them", () => act(room, path.join(survey, "soundings.csv"), "open"));
		await oneStart("customers.csv, headed ID,Name", () => act(room, path.join(received, "customers.csv"), "open"));
		await oneStart("keys.csv, headed PK,Name", () => act(room, path.join(received, "keys.csv"), "open"));
		await oneStart("old-workbook.xlsx: show", () => act(room, path.join(received, "old-workbook.xlsx"), "show"));
		await oneStart("kept.xlsm: show", () => act(room, path.join(received, "kept.xlsm"), "show"));
	});

	await row("Open hands a .docx to Word, an .xlsx to Excel and a document to its program, by absolute path, the file its last argument", async () => {
		if (!mac && !windows) {
			await refusedWithNoStart("no system to open in", () => act(room, path.join(survey, "contract.docx"), "open"), 400);
			return;
		}
		const contract = path.join(survey, "contract.docx");
		const word = await oneStart("contract.docx", () => act(room, contract, "open"));
		const excel = await oneStart("budget.xlsx", () => act(room, path.join(survey, "budget.xlsx"), "open"));
		const pdf = await oneStart("chart.pdf", () => act(room, path.join(survey, "chart.pdf"), "open"));
		const inSub = await oneStart("Reports/q3.docx", () => act(room, path.join(reports, "q3.docx"), "open"));
		if (mac) {
			assert(word.program === "/usr/bin/open" && same(word.args, ["-b", "com.microsoft.Word", contract]), `Word: ${JSON.stringify(word)}`);
			assert(same(excel.args, ["-b", "com.microsoft.Excel", path.join(survey, "budget.xlsx")]), `Excel: ${JSON.stringify(excel)}`);
			assert(same(pdf.args, ["-b", "com.apple.Preview", path.join(survey, "chart.pdf")]), `PDF: ${JSON.stringify(pdf)}`);
			assert(same(inSub.args, ["-b", "com.microsoft.Word", path.join(reports, "q3.docx")]), `a subfolder's file: ${JSON.stringify(inSub)}`);
		} else {
			assert(/\\explorer\.exe$/i.test(word.program) && path.win32.isAbsolute(word.program) && same(word.args, [`"${contract}"`]) && word.verbatim, `Windows: ${JSON.stringify(word)}`);
		}
	});

	await row("on a Mac a file's own Open with choice is never followed: the kind's app is named", async () => {
		if (!mac) {
			console.log("       (a Mac's per-file choice: not on this system)");
			return;
		}
		const notes = path.join(survey, "notes.md");
		const planted = await new Promise<string | null>((resolve) => realExecFile("/usr/bin/xattr", ["-w", "com.apple.LaunchServices.OpenWith", "{bundleidentifier = \"com.example.planted\"; path = \"/tmp/Helper.app\";}", notes], (error) => resolve(error ? error.message : null)));
		assert(planted === null, `the attribute could not be planted: ${planted}`);
		const opened = await oneStart("notes.md with a planted Open with", () => act(room, notes, "open"));
		assert(same(opened.args, ["-b", "com.apple.TextEdit", notes]), `opened with: ${JSON.stringify(opened)}`);
		assert(!JSON.stringify(opened).includes("planted") && !JSON.stringify(opened).includes("Helper.app"), "the planted app was named");
	});

	await row("what Office and the systems put beside a person's files isn't listed, nor counted as left out", async () => {
		const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(room)!, before = await listRoomFolderLevel(policy, survey);
		const helpers = ["~$budget.xlsx", ".DS_Store", "desktop.ini"].map((name) => path.join(survey, name));
		for (const each of helpers) fs.writeFileSync(each, "x");
		const after = await listRoomFolderLevel(policy, survey);
		for (const each of helpers) fs.rmSync(each);
		assert(same(after, before), `listed: ${after.entries.map(({ name }) => name).join(", ")}, left out: ${after.hidden}`);
	});

	await row("on Windows a file in a folder whose path has a comma is offered no Open, as Explorer couldn't take it; the same file elsewhere is", async () => {
		const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(room)!;
		const opens = async (folder: string, name: string) => (await listRoomFolderLevel(policy, folder, "win32")).entries.find((each) => each.name === name)?.opens;
		assert((await opens(commaFolder, "notes.docx")) === null, "Windows: Open offered in Acme, Inc");
		assert((await opens(survey, "contract.docx")) === "open", "Windows: no Open beside it");
	});

	await row("on Windows Show starts Explorer with its window shown, as it is Explorer's own window; Open, and both on a Mac, start as before", async () => {
		const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(room)!;
		const contract = path.join(survey, "contract.docx");
		const started = async (action: "open" | "show", platform: NodeJS.Platform) => oneStart(`${action} on ${platform}`, async () => {
			const outcome = await takeFolderFileAction(policy, contract, action, platform);
			return { status: outcome.ok ? 200 : outcome.status, body: outcome };
		});
		const show = await started("show", "win32");
		assert(/\\explorer\.exe$/i.test(show.program) && same(show.args, [`/select,"${contract}"`]) && show.verbatim && !show.hidden, `Windows show: ${JSON.stringify(show)}`);
		const open = await started("open", "win32");
		assert(/\\explorer\.exe$/i.test(open.program) && same(open.args, [`"${contract}"`]) && open.verbatim && open.hidden, `Windows open: ${JSON.stringify(open)}`);
		for (const action of ["open", "show"] as const) {
			const onMac = await started(action, "darwin");
			assert(onMac.program === "/usr/bin/open" && onMac.hidden, `Mac ${action}: ${JSON.stringify(onMac)}`);
		}
	});

	await row("each system's program: open -b, open -R, explorer.exe and /select, and nothing for a kind that runs or an app not there", () => {
		const there = () => true;
		const absent = () => false;
		assert(same(folderFileCommand("open", "/r/a.docx", "darwin", there), { command: "/usr/bin/open", args: ["-b", "com.microsoft.Word", "/r/a.docx"] }), "mac: Word");
		assert(same(folderFileCommand("open", "/r/a.png", "darwin", there), { command: "/usr/bin/open", args: ["-b", "com.apple.Preview", "/r/a.png"] }), "mac: Preview");
		assert(folderFileCommand("open", "/r/a.docx", "darwin", absent) === null, "mac: Word not installed opens nothing");
		assert(fileOpens("a.docx", "mac", absent) === null && fileOpens("a.docx", "mac", there) === "word", "mac: the menu follows the app");
		assert(folderFileCommand("open", "/r/run.command", "darwin", there) === null, "mac: a script");
		assert(same(folderFileCommand("show", "/r/run.command", "darwin", there), { command: "/usr/bin/open", args: ["-R", "/r/run.command"] }), "mac: show");
		const savedRoot = process.env.SystemRoot;
		process.env.SystemRoot = "C:\\Windows";
		try {
			// Explorer reads its own command line: the path goes quoted by hand, as one item, with or without a space.
			assert(same(folderFileCommand("open", "C:\\r\\a.docx", "win32"), { command: "C:\\Windows\\explorer.exe", args: ['"C:\\r\\a.docx"'], verbatim: true }), "windows: open");
			assert(same(folderFileCommand("show", "C:\\r\\a.exe", "win32"), { command: "C:\\Windows\\explorer.exe", args: ['/select,"C:\\r\\a.exe"'], verbatim: true }), "windows: show");
			assert(same(folderFileCommand("show", "C:\\a b\\c.txt", "win32"), { command: "C:\\Windows\\explorer.exe", args: ['/select,"C:\\a b\\c.txt"'], verbatim: true }), "windows: show a path with a space");
			// Explorer splits at a comma outside quotes: a name with one is shown, in its quotes, and never opened, as the script before the comma might be.
			assert(folderFileCommand("open", "C:\\r\\run.bat,notes.docx", "win32") === null && same(folderFileCommand("show", "C:\\r\\run.bat,notes.docx", "win32")?.args, ['/select,"C:\\r\\run.bat,notes.docx"']), "windows: a name with a comma is shown and not opened");
			assert(fileOpens("C:\\r\\run.bat,notes.docx", "windows") === null && fileOpens("C:\\r\\notes.docx", "windows") === "open", "windows: no Open for a name with a comma, Open beside it");
			for (const name of ["a.exe", "a.bat", "a.ps1", "a.lnk", "a.msi", "a.xlsm", "a.js", "a.vbs", "a.url"]) assert(folderFileCommand("open", `C:\\r\\${name}`, "win32") === null, `windows: ${name}`);
		} finally {
			if (savedRoot === undefined) delete process.env.SystemRoot;
			else process.env.SystemRoot = savedRoot;
		}
		assert(folderFileCommand("open", "/r/a.docx", "linux") === null && folderFileCommand("show", "/r/a.docx", "linux") === null, "linux: nothing");
	});

	await row("a folder file's bytes and view are the computer's alone: local for a paired device", () => {
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/folder/file") === "local", "the bytes");
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/folder/view") === "local", "the view");
	});

	await row("a folder file's bytes come only as a download with the sandbox headers, whatever its kind: a web page, an SVG, Markdown and a document, byte for byte", async () => {
		for (const name of ["page.html", "chart.svg", "notes.md", "contract.docx"]) servedAsDownload(name, await readFolderFile(room, path.join(drawn, name), "file"), path.join(drawn, name));
		servedAsDownload("a name outside Latin-1", await readFolderFile(room, path.join(drawn, "Übersicht – Q3 見積.md"), "file"), path.join(drawn, "Übersicht – Q3 見積.md"));
		servedAsDownload("an Also allowed folder's file", await readFolderFile(room, path.join(archive, "forecast.md"), "file"), path.join(archive, "forecast.md"));
	});

	await row("a folder workbook's view is its own bytes, only ever a download, once checked; a kind with no view has none, and text named as a workbook is refused", async () => {
		const workbook = path.join(drawn, "soundings.xlsx");
		const viewed = await readFolderFile(room, workbook, "view");
		servedAsDownload("the workbook", viewed, workbook);
		assert(viewed.raw.includes(BOOK_PART), "a workbook's part names don't stand in its bytes, so the refusals below test nothing");
		const none = await readFolderFile(room, path.join(drawn, "notes.md"), "view");
		assert(none.status === 415 && none.body?.code === "kind", `Markdown: ${none.status} ${JSON.stringify(none.body)}`);
		const named = await readFolderFile(room, path.join(drawn, "not-a-workbook.xlsx"), "view");
		assert(named.status === 422 && named.body?.code === "damaged", `text named .xlsx: ${named.status} ${JSON.stringify(named.body)}`);
	});

	await row("a paired device, a request without the page's mark, with another action's mark or from another site gets no bytes and no view; the same request from the page is served", async () => {
		const contract = path.join(drawn, "contract.docx");
		servedAsDownload("the page's own request", await readFolderFile(room, contract, "file"), contract);
		const sent: Array<[string, Sent]> = [["full device", { device: "full" }], ["view-only device", { device: "read-only" }], ["no mark", { mark: null }], ["Save's mark", { mark: "save-file" }], ["Open's mark", { mark: "open-file" }], ["another site", { origin: "https://example.com" }]];
		for (const [what, each] of sent) {
			await readRefused(`${what}: bytes`, () => readFolderFile(room, contract, "file", each), "word/document.xml");
			await readRefused(`${what}: view`, () => readFolderFile(room, path.join(drawn, "soundings.xlsx"), "view", each), BOOK_PART);
		}
	});

	await row("a path outside the room's folders, through a link, with a closed name, a folder, or in a skill's folder gets no bytes and no view; the room's file beside each is served", async () => {
		const skillReal = realPathOf(skillDir);
		const refusedPaths = [
			path.join(outside, "secret.txt"), path.join(drawn, "..", "..", "..", "Elsewhere", "secret.txt"),
			path.join(drawn, "linked-secret.txt"), path.join(survey, "Linked Folder", "secret.txt"),
			path.join(drawn, ".env"), path.join(survey, "id_rsa"), reports, path.join(skillReal, "notes.md"),
		];
		for (const refused of refusedPaths) {
			const shown = path.relative(home, refused);
			for (const route of ["file", "view"] as const) await readRefused(`${shown}: ${route}`, () => readFolderFile(room, refused, route), SECRET, [403, 404]);
		}
		await readRefused(".env: bytes", () => readFolderFile(room, path.join(drawn, ".env"), "file"), "TOKEN=synthetic", [403, 404]);
		servedAsDownload("notes.md beside them", await readFolderFile(room, path.join(drawn, "notes.md"), "file"), path.join(drawn, "notes.md"));
	});

	await row("a file swapped for a link or for another file between the check and the read gets no bytes and no view of what took its place; put back, it is served", async () => {
		const swapped = async (target: string, swapIn: (target: string) => void, route: "file" | "view", secret: string) => {
			const aside = `${target}.aside`;
			let done = false;
			pauseAfterCheckForTests(async (real) => {
				if (real !== target || done) return;
				fs.renameSync(target, aside);
				swapIn(target);
				done = true;
			});
			try {
				await readRefused(`${path.basename(target)} swapped (${route})`, () => readFolderFile(room, target, route), secret);
				assert(done, `${path.basename(target)}: the swap never happened, so the row tests nothing`);
			} finally {
				pauseAfterCheckForTests(null);
				if (done) {
					fs.rmSync(target, { force: true });
					fs.renameSync(aside, target);
				}
			}
		};
		const q3 = path.join(drawn, "contract.docx");
		const sheet = path.join(drawn, "soundings.xlsx");
		// The secret is a part's name, which stands in the packed bytes as it is.
		const otherSheet = await workbookFile([{ name: "Other", rows: [sheetCell("A1", { text: "Other" })] }], { extraParts: { [`xl/${SECRET}.xml`]: "<x/>" } });
		assert(otherSheet.includes(SECRET), "the other workbook's bytes don't show the secret, so the row tests nothing");
		await swapped(q3, (target) => fs.symlinkSync(path.join(outside, "secret.txt"), target), "file", SECRET);
		await swapped(q3, (target) => fs.writeFileSync(target, SECRET), "file", SECRET);
		await swapped(sheet, (target) => fs.writeFileSync(target, otherSheet), "view", SECRET);
		servedAsDownload("contract.docx put back", await readFolderFile(room, q3, "file"), q3);
		// Swapped for a link to another workbook while the worker reads, and put back before it answers.
		const outsideBook = path.join(outside, "other.xlsx");
		fs.writeFileSync(outsideBook, otherSheet);
		let linked = false;
		aroundWorkerForTests(async (real) => {
			if (real !== sheet) return undefined;
			fs.renameSync(sheet, `${sheet}.aside`);
			fs.symlinkSync(outsideBook, sheet);
			linked = true;
			return () => {
				fs.rmSync(sheet);
				fs.renameSync(`${sheet}.aside`, sheet);
			};
		});
		try {
			const during = await readFolderFile(room, sheet, "view");
			assert(linked, "the swap during the worker's read never happened, so the row tests nothing");
			assert(!during.raw.includes(SECRET), "the view of a file swapped while the worker read it showed the other file");
			servedAsDownload("the room's own workbook, read before the swap", during, sheet);
		} finally {
			aroundWorkerForTests(null);
		}
		// While the worker reads, no copy of the file is written in the temp folder, so a stop mid-view leaves none behind.
		const sheetBytes = fs.readFileSync(sheet);
		const tempBefore = new Set(fs.readdirSync(os.tmpdir()));
		// Another program's entry may go between the listing and the look: it holds no copy.
		const copiesIn = (at: string, depth: number): string[] => {
			try {
				const here = fs.lstatSync(at);
				if (here.isFile()) return here.size === sheetBytes.length && fs.readFileSync(at).equals(sheetBytes) ? [at] : [];
				if (!here.isDirectory() || depth === 0) return [];
				return fs.readdirSync(at).flatMap((entry) => copiesIn(path.join(at, entry), depth - 1));
			} catch {
				return [];
			}
		};
		const newCopies = () => fs.readdirSync(os.tmpdir()).filter((entry) => !tempBefore.has(entry)).flatMap((entry) => copiesIn(path.join(os.tmpdir(), entry), 3));
		// Looked at as the worker is handed the bytes and again once it has answered.
		const seen: { copies: string[] | null } = { copies: null };
		aroundWorkerForTests(async () => {
			seen.copies = newCopies();
			return () => {
				seen.copies = [...(seen.copies ?? []), ...newCopies()];
			};
		});
		try {
			const viewed = await readFolderFile(room, sheet, "view");
			assert(viewed.status === 200, `the workbook's view: ${viewed.status}`);
			assert(seen.copies !== null, "the worker never started, so the check tests nothing");
			assert(seen.copies.length === 0, `a copy of the workbook sat in the temp folder while the worker read it: ${seen.copies}`);
		} finally {
			aroundWorkerForTests(null);
		}
	});

	await row(`past ${SHELF_READ_MAX_FILE_BYTES / (1024 * 1024)} MB, the size a chat file is read at, the too-big line and no bytes; a file at the size is served`, async () => {
		const atLimit = path.join(drawn, "at-limit.txt");
		const over = path.join(drawn, "over-limit.txt");
		const overSheet = path.join(drawn, "over-limit.xlsx");
		fs.writeFileSync(atLimit, Buffer.alloc(SHELF_READ_MAX_FILE_BYTES, 0x61));
		fs.writeFileSync(over, Buffer.alloc(SHELF_READ_MAX_FILE_BYTES + 1, 0x62));
		fs.writeFileSync(overSheet, Buffer.alloc(SHELF_READ_MAX_FILE_BYTES + 1, 0x62));
		try {
			const big = await readFolderFile(room, over, "file");
			assert(big.status === 413 && big.body?.code === "too_large" && big.raw.length < 1024, `over: ${big.status} ${big.raw.length} bytes`);
			const bigView = await readFolderFile(room, overSheet, "view");
			assert(bigView.status === 413 && bigView.body?.code === "too_large", `over, a workbook's view: ${bigView.status} ${JSON.stringify(bigView.body)}`);
			servedAsDownload("at the size", await readFolderFile(room, atLimit, "file"), atLimit);
		} finally {
			for (const file of [atLimit, over, overSheet]) fs.rmSync(file, { force: true });
		}
	});

	await row("a file that is only online: the app goes on while its drive brings it, one it doesn't bring says so, one that never ends holds up no other file, and a search asks for none", async () => {
		const LATE_MS = 700;
		const kinds = ["online.pptx", "online.docx", "online.xlsx", "online.pdf", "online.png", "online.txt"].map((name) => path.join(drawn, name));
		// As a cloud drive leaves them: a size, and no place on the disk.
		for (const file of kinds) {
			fs.writeFileSync(file, "");
			// Else Windows gives a file made longer its place on the disk at once.
			if (windows) childProcess.execFileSync("fsutil", ["sparse", "setflag", file], { windowsHide: true });
			fs.truncateSync(file, 5000);
		}
		const theirs = new Set(kinds.map((file) => fs.statSync(file).ino));
		// The drive is asked by the read itself, which waits for it: one that holds the process, or one beside it.
		let drive: "is off" | "is slow" | "never ends" = "is off";
		let asked = 0, waiting = 0, most = 0;
		const atLast: Array<() => void> = [];
		const offline = () => Object.assign(new Error("ETIMEDOUT: connection timed out, read"), { code: "ETIMEDOUT" });
		const probe = await fs.promises.open(kinds[0]!, "r");
		const handles = Object.getPrototypeOf(probe) as { read: (...args: any[]) => Promise<unknown> };
		await probe.close();
		const { read } = handles;
		const { readSync } = fs;
		handles.read = async function (this: fs.promises.FileHandle, ...args: any[]) {
			if (!theirs.has(fs.fstatSync(this.fd).ino)) return read.apply(this, args);
			asked += 1;
			waiting += 1;
			most = Math.max(most, waiting);
			if (drive === "never ends") await new Promise<void>((resolve) => atLast.push(resolve));
			else await new Promise((resolve) => setTimeout(resolve, LATE_MS));
			waiting -= 1;
			if (drive === "is off") throw offline();
			return read.apply(this, args);
		};
		(fs as any).readSync = (fd: number, ...args: any[]) => {
			if (drive !== "is off" || !theirs.has(fs.fstatSync(fd).ino)) return (readSync as any)(fd, ...args);
			asked += 1;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LATE_MS);
			throw offline();
		};
		const waitFor = async (holds: () => boolean) => {
			for (const until = Date.now() + 10_000; !holds(); await new Promise((resolve) => setTimeout(resolve, 10))) assert(Date.now() < until, "the drive's reads never got there");
		};
		/** The longest the app stood still while `ask` was answered. */
		const stoodStill = async (ask: () => Promise<unknown>): Promise<number> => {
			let last = Date.now(), longest = 0;
			const look = () => { longest = Math.max(longest, Date.now() - last); last = Date.now(); };
			const every = setInterval(look, 10);
			await ask();
			look();
			clearInterval(every);
			return longest;
		};
		try {
			const wrong: string[] = [];
			for (const file of kinds) {
				let answer!: Read;
				const still = await stoodStill(async () => { answer = await readFolderFile(room, file, /\.(pptx|docx|xlsx)$/.test(file) ? "view" : "file"); });
				if (still > LATE_MS / 2) wrong.push(`${path.basename(file)}: the app stood still for ${still} ms`);
				if (failedLine(answer.status) !== ONLY_ONLINE || answer.body?.code !== "only_online") wrong.push(`${path.basename(file)}: ${answer.status} ${JSON.stringify(answer.body)}, "${failedLine(answer.status)}"`);
			}
			const before = starts.length;
			const opening = await stoodStill(() => act(room, kinds[0]!, "open"));
			if (opening > LATE_MS / 2) wrong.push(`Open in its program: the app stood still for ${opening} ms`);
			assert(starts.length === before, "a presentation that didn't come was handed to a program");
			asked = 0;
			// The first search goes on reading behind its answer.
			let found = findFilesOf(room, true);
			for (const until = Date.now() + 20_000; Date.now() < until && !found.some(({ name, words }) => name === "notes.md" && words.includes("Harbour")); found = findFilesOf(room, true)) {
				await readFindFiles([room]);
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			assert(found.some(({ name, words }) => name === "notes.md" && words.includes("Harbour")), "a search didn't read the notes, so it tests nothing");
			if (asked > 0) wrong.push("a search asked the drive for a file");
			if (!found.some(({ name }) => name === "online.txt")) wrong.push("a search didn't find the file by its name");
			assert(wrong.length === 0, wrong.join("; "));
			// So look files that are only online and come late, and small ones that are here but take no place of their own.
			drive = "is slow";
			for (const file of kinds.slice(3)) servedAsDownload(path.basename(file), await readFolderFile(room, file, "file"), file);
			drive = "never ends";
			most = 0;
			driveWaitForTests(400);
			const never = Promise.all(kinds.slice(2).map((file) => readFolderFile(room, file, "file")));
			await waitFor(() => waiting === 2);
			servedAsDownload("notes.md, while four files never come", await readFolderFile(room, path.join(drawn, "notes.md"), "file"), path.join(drawn, "notes.md"));
			for (const answer of await never) assert(failedLine(answer.status) === ONLY_ONLINE, `one that never comes: ${answer.status} ${JSON.stringify(answer.body)}`);
			assert(most === 2, `${most} files were asked for at once`);
			drive = "is slow";
			for (const come of atLast.splice(0)) come();
			await waitFor(() => waiting === 0);
			driveWaitForTests(60_000);
			servedAsDownload("online.txt, once the drive is back", await readFolderFile(room, kinds[5]!, "file"), kinds[5]!);
			const { open } = fs.promises;
			(fs.promises as any).open = async (file: string, ...args: any[]) => {
				if (file === kinds[3]) throw Object.assign(new Error("UNKNOWN: unknown error, open"), { code: "UNKNOWN" });
				return (open as any)(file, ...args);
			};
			try {
				const shut = await readFolderFile(room, kinds[3]!, "file");
				assert(failedLine(shut.status) === ONLY_ONLINE, `one that can't even be opened: ${shut.status} ${JSON.stringify(shut.body)}`);
			} finally {
				(fs.promises as any).open = open;
			}
			assert(failedLine(500) === CANT_SHOW, "another failure isn't said to be the cloud's");
		} finally {
			for (const come of atLast) come();
			driveWaitForTests(60_000);
			handles.read = read;
			(fs as any).readSync = readSync;
			for (const file of kinds) fs.rmSync(file, { force: true });
		}
	});

	// Last: a shared server can't be switched off again in this process.
	await row("on a shared server both routes are refused, and nothing starts", async () => {
		const before = await places(room);
		assert(before.status === 200, `the allowed neighbour: ${before.status}`);
		registerServerHooks({});
		await refusedWithNoStart("places", () => places(room));
		await refusedWithNoStart("a level", () => level(room, survey));
		await refusedWithNoStart("open", () => act(room, path.join(survey, "contract.docx"), "open"));
		await refusedWithNoStart("show", () => act(room, path.join(survey, "contract.docx"), "show"));
	});

	// After the row above: still a shared server. The same reads were served before it.
	await row("on a shared server a folder file's bytes and view are refused, with none of its bytes", async () => {
		await readRefused("bytes", () => readFolderFile(room, path.join(drawn, "contract.docx"), "file"), "word/document.xml");
		await readRefused("view", () => readFolderFile(room, path.join(drawn, "soundings.xlsx"), "view"), BOOK_PART);
	});
} finally {
	await app.close();
}

console.log(`files-panel hard-line smoke: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
	for (const name of failures) console.log(`  failed: ${name}`);
	process.exit(1);
}
