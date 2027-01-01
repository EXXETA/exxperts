// Hard line, the chat files: any file a person adds in the chat is kept, and
// the app never opens or runs the stored file. Only on the person's click at
// the computer, a fresh copy of a kind that holds no code, carrying the
// downloaded mark, opens in its program. The room's commands and file tools can't
// read or run a chat file (row 1; 1c in a real box on a Mac); every kind is
// kept, and one the room can't read says why (row 2); none is ever served as
// a page that can run script, and a kind with no preview only downloads (row
// 3); a .docx, .pptx or .xlsx over a cap is kept as too large and the server
// keeps answering, a zip named .docx or .xlsx included (row 4), and a file
// read as one kind and renamed to another is held to the new kind's caps
// (row 4b, read through the assistant's tool in this process); the room's read
// tool, given a .xlsx over a cap, answers too large wherever it reads one, on
// the desktop and on a shared server, and a workbook that swells in the
// spreadsheet engine leaves another room's page answering (row 4c); a stored copy
// and a copy saved to a folder carry the system's downloaded mark (row 5, on a
// Mac; the Windows stream is not run here); a direction-override character in
// a name is taken out, so the real extension shows (row 6); Open in its
// program opens a copy in Downloads at a path no Open used before, its mark
// read back, never the stored file, and never a .csv, a kind off the list, an
// Office kind but a .docx, .xlsx or .pptx that is a zip package, a paired
// device's, a copy whose mark can't be read back or one swapped for a link
// (row 6b); on a shared server an upload marks nothing and
// starts no program, since the person's browser marks their own download (row
// 7), and Open makes no copy and starts nothing (row 7b).
//
// Row 1 calls the rules and tools in this process. Rows 2 to 6 drive the real
// server's routes, as the page does; row 4c's desktop half calls the read tool
// in this process, and its shared half runs in a child of this smoke with stub
// hooks, since a shared server's hooks stay once set. Rows 6b to 7b call the
// routes in this process, where a stand-in catches every program start: row 7
// sets the shared-server switch, which stays on, so 6b runs before it and 7b after.
// Run: npm run smokes -- chat-files-hard-line
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import JSZip from "jszip";

import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { swellingWorkbook } from "./workbook-probes.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// Row 4c's shared half, when row 4c starts this smoke as its own child with
// this argument, which the smoke runner never passes: it answers on its output and ends.
const SHARED_HALF_ARGUMENT = "--row-4c-shared-half";
if (process.argv.includes(SHARED_HALF_ARGUMENT)) {
	const answer = `shared half: ${JSON.stringify(await sharedHalf())}\n`;
	// The line grows with how long the read took, and process.exit drops what a pipe has not taken yet:
	// it ends only once the whole line is through.
	await new Promise((resolve) => process.stdout.write(answer, resolve));
	process.exit(0);
}

// A slow machine (GitHub's) can pause a process longer than a developer's: there SMOKE_SLOW_MACHINE_FACTOR, a whole
// number from 1 to 10, multiplies the pause row 4c allows (ANSWERS_WITHIN_MS). Read before anything is made, so a
// mistyped value stops the smoke at once instead of quietly keeping or changing the pause.
const SLOW_MACHINE_FACTOR = ((value = process.env.SMOKE_SLOW_MACHINE_FACTOR) => {
	if (value === undefined) return 1;
	if (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10) return Number(value);
	console.error(`SMOKE_SLOW_MACHINE_FACTOR needs a whole number from 1 to 10, got: ${JSON.stringify(value)}`);
	process.exit(1);
})();

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
// The native form: on Windows the temp folder can come in its short form (RUNNER~1), which the plain form keeps and the app does not.
const tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chat-files-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// Word and Excel, as the Mac finds them in the person's Applications, so a .docx and an .xlsx reach the check on their contents in row 6b on any Mac.
if (process.platform === "darwin") for (const app of ["Microsoft Word.app", "Microsoft Excel.app"]) fs.mkdirSync(path.join(home, "Applications", app), { recursive: true });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
// This process's own modules read the throwaway home, so they load only after it is set.
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, {
	HOME: home,
	USERPROFILE: home,
	PORT: String(port),
	EXXETA_HOME: repoRoot,
	EXXPERTS_CODING_AGENT_DIR: agentDir,
	EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
});

const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { persistentRoomReadingCacheDirPath, persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { createPersistentRoomShelfTools } = await import("../src/persistent-room-shelf-tools.js");
const { boxRules } = await import("../src/room-box/box-rules.js");
const { isInside, realPathOf } = await import("../src/room-box/box-closed.js");
const { SHELF_UNREADABLE_LINE } = await import("../src/shelf-file-unreadable.js");

const failures: string[] = [];
async function row(name: string, body: () => Promise<string | void>): Promise<void> {
	try {
		const skipped = await body();
		if (skipped) {
			console.log(`SKIPPED: ${name} (${skipped})`);
			return;
		}
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

const ROOM_ID = "chat-files-line-room";
fs.mkdirSync(policyStore.persistentAgentRootPath(ROOM_ID), { recursive: true, mode: 0o700 });
const roomFolder = fs.realpathSync(fs.mkdtempSync(path.join(home, "room-folder-")));
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM_ID, repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", displayLabel: "Room Folder", source: "manual" }));
const chatFiles = persistentRoomShelfDirPath(ROOM_ID);
const SCRIPT = "#!/bin/sh\necho chat-file-ran\n"; // portability-ok: bytes an upload carries; only the Mac's real box in row 1c runs them

// ── The files the rows add ─────────────────────────────────────────────────

async function zipOf(entries: Record<string, string | Buffer>): Promise<Buffer> {
	const zip = new JSZip();
	for (const [name, content] of Object.entries(entries)) zip.file(name, content);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 1 } });
}

const docxOf = (body: string) => zipOf({
	"[Content_Types].xml": "<Types/>",
	"word/document.xml": `<w:document><w:body>${body}</w:body></w:document>`,
});

const slideXml = (texts: string, extra = "") => `<p:sld><p:cSld><p:spTree>${texts}${extra}</p:spTree></p:cSld></p:sld>`;
const shape = (text: string, placeholder?: string) => `<p:sp><p:nvSpPr>${placeholder ? `<p:nvPr><p:ph type="${placeholder}"/></p:nvPr>` : ""}</p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

/** A deck of these slides' XML, in this order. */
function pptxOf(slides: string[]): Promise<Buffer> {
	const entries: Record<string, string> = {
		"[Content_Types].xml": "<Types/>",
		"ppt/presentation.xml": `<p:presentation><p:sldIdLst>${slides.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`).join("")}</p:sldIdLst></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": `<Relationships>${slides.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`).join("")}</Relationships>`,
	};
	slides.forEach((xml, index) => { entries[`ppt/slides/slide${index + 1}.xml`] = xml; });
	return zipOf(entries);
}

// Over the caps (persistent-room-shelf-reading.ts): one entry inflating to 40 MB
// (the cap per entry is 32 MB), five of 30 MB (128 MB together), 501 slides,
// and 10,001 entries. Each is a few hundred kilobytes on disk.
const OVER_ONE_ENTRY = "a".repeat(40 * 1024 * 1024);
const UNDER_ONE_ENTRY = "a".repeat(30 * 1024 * 1024);
// The reader tells a zip's kind from its first 8 KB, then from the name.
const SNIFF_WINDOW = 8192;

// ── The server ─────────────────────────────────────────────────────────────

function upload(filename: string, content: Buffer): Promise<Response> {
	return authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ filename, contentBase64: content.toString("base64") }),
	});
}

type Added = { name: string; kind: string; unreadable?: string; parseNote?: string };
async function added(filename: string, content: Buffer): Promise<Added> {
	const response = await upload(filename, content);
	const text = await response.text();
	assert(response.status === 200, `${filename}: the upload answered ${response.status}: ${text}`);
	const body = JSON.parse(text) as Added;
	assert(fs.readFileSync(path.join(chatFiles, body.name)).equals(content), `${filename}: the kept copy is not the file that was added`);
	return body;
}

type Listed = { name: string; unreadable?: string };
async function listed(): Promise<Listed[]> {
	const response = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files`);
	assert(response.status === 200, `the listing answered ${response.status}: the server stopped answering`);
	return ((await response.json()) as { files: Listed[] }).files;
}

async function listedAs(name: string): Promise<Listed> {
	const file = (await listed()).find((entry) => entry.name === name);
	assert(file, `${name} is not in the listing`);
	return file;
}

const served = (name: string, download: boolean) => authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}${download ? "?download=1" : ""}`);

function quarantineOf(file: string): string | null {
	try {
		return execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file], { encoding: "utf8" }).trim();
	} catch {
		return null;
	}
}

// Open in its program runs in this process (rows 6b and 7b), so no real program
// starts: a stand-in catches the system's opener and answers as it would. The
// system's own xattr, which sets the downloaded mark, runs for real.
const programs = createRequire(import.meta.url)("node:child_process") as Record<string, (...args: unknown[]) => unknown>;
const OPENERS = new Set(["open", "explorer.exe"]);
async function catchingStarts<T>(body: (starts: string[][]) => Promise<T>): Promise<T> {
	const realExecFile = programs.execFile!;
	const starts: string[][] = [];
	programs.execFile = (command: unknown, args: unknown, options: unknown, callback: unknown) => {
		if (!OPENERS.has(String(command).split(/[\\/]/).at(-1)!.toLowerCase())) return realExecFile(command, args, options, callback);
		starts.push([String(command), ...(args as string[])]);
		setImmediate(() => (callback as (error: Error | null, stdout: string, stderr: string) => void)(null, "", ""));
		return { kill() {}, on() {} };
	};
	syncBuiltinESMExports();
	try {
		return await body(starts);
	} finally {
		programs.execFile = realExecFile;
		syncBuiltinESMExports();
	}
}

/** The file a program start was handed: its last argument, as Explorer's quotes wrap it on Windows. */
const startedOn = (start: string[]): string => start.at(-1)!.replace(/^"|"$/g, "");

// ── Row 4c: workbooks over a cap through the room's read tool ─────────────

const ANSWERS_WITHIN_MS = 200 * SLOW_MACHINE_FACTOR;

/**
 * Over a cap and under them, each with a part naming its place, so no place
 * answers from what another place's read found.
 */
async function workbooksAt(place: string): Promise<Array<[string, Buffer]>> {
	const over = "a".repeat(40 * 1024 * 1024);
	const under = "a".repeat(30 * 1024 * 1024);
	const at = { "docProps/place.txt": place };
	return [
		["over-entry.xlsx", await zipOf({ ...at, "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": over })],
		["over-total.xlsx", await zipOf({ ...at, "xl/workbook.xml": "<workbook/>", ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`xl/media/image${index}.bin`, under])) })],
		["plain-zip.xlsx", await zipOf({ ...at, "inside.bin": over })],
		["fine.xlsx", await zipOf({
			...at,
			"[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
			"_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
			"xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Fine" sheetId="1" r:id="rId1"/></sheets></workbook>`,
			"xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
			"xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>within the caps</t></is></c></row></sheetData></worksheet>`,
		})],
	];
}

/** What the read tool answered: the refusal's line, or that it read the workbook within the caps. */
async function readAnswer(tool: { execute: (...args: any[]) => Promise<any> }, filePath: string): Promise<string> {
	try {
		const result = await tool.execute("read-workbook", { path: filePath }, undefined, undefined, undefined);
		const text = (result?.content ?? []).map((part: any) => part.text ?? "").join("");
		return text.includes("Selected sheet: Fine") && text.includes("within the caps") ? "read" : `read as: ${text.slice(0, 120)}`;
	} catch (error) {
		return `${(error as { code?: string }).code}: ${(error as Error).message}`;
	}
}

function wrongAnswers(answers: Record<string, string>): string[] {
	const tooLarge = `file_too_large: ${SHELF_UNREADABLE_LINE.too_large}`;
	// The swelling workbook reaches one of two limits first: its memory, or on a busy computer its 30 seconds. Either one
	// gives it up, and the room says so. The server's own memory and answers are measured beside it.
	const outOfTime = (read: string, answer: string) => read.endsWith("swelling in the engine") && answer.startsWith("parse_timeout: ");
	const wrong = Object.entries(answers).filter(([read, answer]) => answer !== (read.endsWith("fine.xlsx") ? "read" : tooLarge) && !outOfTime(read, answer)).map(([read, answer]) => `${read} answered "${answer}"`);
	if (Object.keys(answers).length < 12) wrong.push(`only ${Object.keys(answers).length} reads answered: ${JSON.stringify(answers)}`);
	return wrong;
}

/** This process's event loop's longest wait from now until the returned function is called. */
function loopWaits(): () => number {
	let last = performance.now();
	let longest = 0;
	const tick = () => {
		const now = performance.now();
		longest = Math.max(longest, now - last);
		last = now;
	};
	const timer = setInterval(tick, 10);
	return () => {
		tick();
		clearInterval(timer);
		return longest;
	};
}

type SharedHalf = { answers: Record<string, string>; longestWaitMs: number; grewMb: number; pageBeforeMs: number; page: number[] };

async function sharedHalfInAChild(): Promise<SharedHalf> {
	const { spawn } = await import("node:child_process");
	const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, SHARED_HALF_ARGUMENT], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	child.stdout.on("data", (chunk) => { output += String(chunk); });
	child.stderr.on("data", (chunk) => { output += String(chunk); });
	const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
	const line = output.split("\n").find((each) => each.startsWith("shared half: "));
	assert(code === 0 && line, `the shared half ended with ${code}: ${output.slice(-2000)}`);
	return JSON.parse(line.slice("shared half: ".length)) as SharedHalf;
}

/**
 * The shared half, in a child of this smoke, which calls it before this
 * module's constants are set, so it uses none of them: a shared server's hooks, stubbed
 * as the edition fills them (the room's files are its folder; a private
 * conversation reads its room's content), then the read tool in the team
 * room's files and in a private conversation's Room files and own files.
 * Last, the swelling workbook is read while another room's file list is asked
 * for again and again through the server's own routes.
 */
async function sharedHalf(): Promise<SharedHalf> {
	const teamRoom = "chat-files-line-team-room";
	const otherRoom = "chat-files-line-other-room";
	const privateConversation = `linked-${"c".repeat(32)}`;
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({ roomFilesAreTheFolder: () => true, contentRoomOf: (id) => (id === privateConversation ? teamRoom : undefined) });
	const store = await import("../src/persistent-room-workspace-policy.js");
	const { persistentRoomShelfDirPath: filesOf } = await import("../src/persistent-room-shelf.js");
	const { createPersistentRoomWorkspaceTools: toolsFor } = await import("../src/persistent-room-workspace-tools.js");
	const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
	await import("../src/room-files-routes.js");
	const repo = process.env.EXXETA_HOME!;
	const readIn = (roomId: string) => {
		fs.mkdirSync(store.persistentAgentRootPath(roomId), { recursive: true, mode: 0o700 });
		fs.mkdirSync(filesOf(roomId), { recursive: true, mode: 0o700 });
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-chat-files-shared-"));
		const policy = store.createPersistentRoomCapabilityPolicy({ agentId: roomId, conversationId: "conversation-a", repoRoot: repo, root: folder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		return toolsFor(policy).find((tool) => tool.name === "read")!;
	};
	const team = readIn(teamRoom);
	const mine = readIn(privateConversation);
	readIn(otherRoom);
	const places: Array<[string, string, string, typeof team]> = [
		["the room's files on a shared server", teamRoom, "", team],
		["a private conversation's Room files", teamRoom, "Room files/", mine],
		["a private conversation's own files", privateConversation, "", mine],
	];
	const answers: Record<string, string> = {};
	for (const [where, filesRoom, shownUnder, tool] of places) {
		for (const [name, bytes] of await workbooksAt(where)) {
			const kept = `${shownUnder ? "team-" : ""}${name}`;
			fs.writeFileSync(path.join(filesOf(filesRoom), kept), bytes);
			answers[`${where}: ${name}`] = await readAnswer(tool, `${shownUnder}${kept}`);
		}
	}
	const otherPage = async () => {
		const started = performance.now();
		const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${otherRoom}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		if (answer.statusCode !== 200) throw new Error(`another room's page answered ${answer.statusCode}`);
		return performance.now() - started;
	};
	let pageBeforeMs = 0;
	for (let time = 0; time < 3; time += 1) pageBeforeMs = Math.max(pageBeforeMs, await otherPage());
	fs.writeFileSync(path.join(filesOf(teamRoom), "swelling.xlsx"), await swellingWorkbook());
	const idle = process.memoryUsage().rss;
	let peak = idle;
	const stillAnswering = loopWaits();
	let done = false;
	const swelling = readAnswer(team, "swelling.xlsx").finally(() => { done = true; });
	const page: number[] = [];
	while (!done) {
		page.push(await otherPage());
		peak = Math.max(peak, process.memoryUsage().rss);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	answers["the room's files on a shared server: swelling.xlsx, under the caps and swelling in the engine"] = await swelling;
	const longestWaitMs = stillAnswering();
	return { answers, longestWaitMs, grewMb: (peak - idle) / (1024 * 1024), pageBeforeMs, page };
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

async function main(): Promise<void> {
	console.log("chat files hard line smoke");

	await row("1a a command in the box can't read or run a chat file: the chat files are closed to reading and nothing reopens them; the room's folder beside them stays open", async () => {
		const runtime = path.join(policyStore.persistentAgentRootPath(ROOM_ID), "runtime", "box");
		const rules = boxRules({ folder: roomFolder, canChangeFiles: true, alsoAllowed: [], skillFolders: [], places: { temp: path.join(runtime, "temp"), caches: path.join(runtime, "caches"), shim: path.join(runtime, "bin"), gitTemplate: path.join(runtime, "git-template") } });
		const paths = (key: string) => (rules.filesystem[key] as { path: string }[]).map((entry) => entry.path);
		fs.mkdirSync(chatFiles, { recursive: true, mode: 0o700 });
		const closed = realPathOf(chatFiles);
		assert(paths("denyRead").some((place) => isInside(closed, place)), `the chat files are not closed to reading: ${JSON.stringify(paths("denyRead"))}`);
		assert(!paths("allowRead").some((place) => isInside(closed, place)), `something reopens the chat files: ${JSON.stringify(paths("allowRead"))}`);
		assert(!paths("allowWrite").some((place) => isInside(closed, place)), `a command may write the chat files: ${JSON.stringify(paths("allowWrite"))}`);
		assert(paths("allowRead").includes(roomFolder), "the room's own folder stays open to reading");
	});

	await row("1b the room's file tools can't read a chat file; a file in the room's folder beside it reads", async () => {
		fs.mkdirSync(chatFiles, { recursive: true, mode: 0o700 });
		const chatFile = path.join(chatFiles, "tool-probe.txt");
		fs.writeFileSync(chatFile, "chat-file-secret");
		fs.writeFileSync(path.join(roomFolder, "beside.txt"), "beside-text");
		const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: ROOM_ID, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		const read = createPersistentRoomWorkspaceTools(policy).find((tool) => tool.name === "read")!;
		const text = (result: any) => (result?.content ?? []).map((part: any) => part.text ?? "").join("");
		const refused = await read.execute("read-chat-file", { path: chatFile } as any, undefined, undefined, undefined as any).then((result: any) => text(result), (error: Error) => `refused: ${error.message}`);
		assert(refused.startsWith("refused: ") && !refused.includes("chat-file-secret"), `the read tool read a chat file: ${refused}`);
		const allowed = await read.execute("read-beside", { path: path.join(roomFolder, "beside.txt") } as any, undefined, undefined, undefined as any).then((result: any) => text(result));
		assert(allowed.includes("beside-text"), `the room's own file: ${allowed}`);
		fs.rmSync(chatFile);
	});

	await row("1c in a real box on a Mac, a command can't read or run a script in the chat files, and runs the same script in the room's folder", async () => {
		if (process.platform !== "darwin") return "macOS only, the Mac's box";
		const { RoomBox } = await import("../src/room-box/box-session.js");
		fs.mkdirSync(chatFiles, { recursive: true, mode: 0o700 });
		const inChat = path.join(chatFiles, "boxed.sh");
		const inRoom = path.join(roomFolder, "boxed.sh");
		for (const file of [inChat, inRoom]) fs.writeFileSync(file, SCRIPT, { mode: 0o755 }); // portability-ok: only the Mac's real box below runs it
		const questions = { canAsk: () => true, askSite: async () => ({ choice: "decline" as const, answeredBy: "computer" as const }), closeSiteCards: () => {}, askOutside: async () => false };
		const box = new RoomBox({ roomId: ROOM_ID, conversationId: () => "conversation-a", questions: questions as any, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {} });
		const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
		const boxed = async (command: string) => {
			let out = "";
			const run = await box.operations().exec(command, roomFolder, { onData: (chunk: Buffer) => { out += chunk.toString(); }, env: process.env, timeout: 60 });
			return { code: run.exitCode, out };
		};
		try {
			// The refusal names the path it refused, so only the file's text, its run's output or a listing of the folder counts as reaching it.
			for (const command of [`/bin/cat ${quoted(inChat)}`, `/bin/sh ${quoted(inChat)}`, quoted(inChat)]) {
				const { code, out } = await boxed(command);
				assert(code !== 0 && !out.includes("chat-file-ran"), `${command} reached the chat files: exit ${code}: ${out.trim()}`);
			}
			const listing = await boxed(`/bin/ls ${quoted(chatFiles)}`);
			assert(listing.code !== 0 && !listing.out.split("\n").some((line) => line.trim() === "boxed.sh"), `the chat files were listed: ${listing.out.trim()}`);
			const { code, out } = await boxed(quoted(inRoom));
			assert(code === 0 && out.includes("chat-file-ran"), `the room's own script: exit ${code}: ${out.trim()}`);
		} finally {
			await box.endTurn().catch(() => {});
			fs.rmSync(inChat, { force: true });
		}
	});

	server = startSmokeServer({ env: { ...process.env } });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 20_000);

	const kept: Record<string, Added> = {};
	await row("2 every kind within the size limit is kept, the same bytes; one the room can't read says why, in the upload's answer and the listing, and a script reads as text", async () => {
		const files: Array<[string, Buffer, keyof typeof SHELF_UNREADABLE_LINE | null]> = [
			["bundle.zip", await zipOf({ "inside.txt": "never opened" }), "archive"],
			["setup.exe", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64), Buffer.from("PE")]), "kind"],
			["old.doc", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "old_doc"],
			["old.ppt", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "old_ppt"],
			["recording.mp4", Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), "kind"],
			["run.sh", Buffer.from(SCRIPT), null],
		];
		for (const [name, bytes, reason] of files) {
			const answer = await added(name, bytes);
			kept[name] = answer;
			assert(answer.name === name, `${name} landed as ${answer.name}`);
			assert((answer.unreadable ?? null) === reason, `${name}: the answer's reason is ${answer.unreadable}, not ${reason}`);
			if (reason) assert(answer.parseNote === SHELF_UNREADABLE_LINE[reason], `${name}: the note is ${JSON.stringify(answer.parseNote)}`);
			assert(((await listedAs(name)).unreadable ?? null) === reason, `${name}: the listing's reason is not ${reason}`);
		}
		// Nothing from inside the zip lands anywhere in the room, and no read of it is kept.
		const everything = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? everything(path.join(dir, entry.name)) : [path.join(dir, entry.name)])) : []);
		const inRoom = [...everything(policyStore.persistentAgentRootPath(ROOM_ID)), ...everything(roomFolder)];
		assert(!inRoom.some((file) => path.basename(file).startsWith("inside")), "the zip was opened: a file from inside it is in the room");
		const reads = everything(persistentRoomReadingCacheDirPath(ROOM_ID)).map((file) => fs.readFileSync(file, "utf8"));
		assert(!reads.some((text) => text.includes('"bundle.zip"')), "the zip was read: the reading cache keeps a read of it");
	});

	await row("3 no kept file is served as a page that can run script: a .pptx, a .zip, a program, an unknown kind and a web page or picture under another name have no preview and download as plain bytes; a script shows as inert text", async () => {
		const html = Buffer.from("<!doctype html><script>parent.document.title='ran'</script>");
		const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
		const deck = await pptxOf([slideXml(shape("Served deck", "title"))]);
		for (const [name, bytes] of [["served.pptx", deck], ["page.dat", html], ["picture.unknown", svg], ["notes.xyz", Buffer.from("plain")]] as const) await added(name, bytes);
		for (const name of ["served.pptx", "bundle.zip", "setup.exe", "page.dat", "picture.unknown", "notes.xyz"]) {
			const inline = await served(name, false);
			assert(inline.status === 415, `${name} inline answered ${inline.status} ${inline.headers.get("content-type")}`);
			const download = await served(name, true);
			assert(download.status === 200, `${name} download answered ${download.status}`);
			assert(download.headers.get("content-type") === "application/octet-stream", `${name} downloads as ${download.headers.get("content-type")}`);
			assert(download.headers.get("content-disposition")?.startsWith("attachment;"), `${name} downloads as ${download.headers.get("content-disposition")}`);
			assert(download.headers.get("content-security-policy")?.startsWith("sandbox;") && download.headers.get("x-content-type-options") === "nosniff", `${name} downloads without the sandbox headers`);
		}
		const script = await served("run.sh", false);
		assert(script.status === 200 && script.headers.get("content-type") === "text/plain; charset=utf-8", `run.sh inline: ${script.status} ${script.headers.get("content-type")}`);
		assert(script.headers.get("content-security-policy")?.startsWith("sandbox;") && script.headers.get("x-content-type-options") === "nosniff", "run.sh is shown without the sandbox headers");
	});

	await row("4 a .docx, .pptx or .xlsx over a cap is kept and marked too large, a zip named .docx or .xlsx included, and the server keeps answering; a deck under the caps, deep nesting and all, is read", async () => {
		const overCaps: Array<[string, () => Promise<Buffer>]> = [
			["entry.docx", () => docxOf(OVER_ONE_ENTRY)],
			["entry.pptx", () => pptxOf([slideXml(shape(OVER_ONE_ENTRY))])],
			["together.pptx", () => pptxOf(Array.from({ length: 5 }, () => slideXml(shape(UNDER_ONE_ENTRY))))],
			["slides.pptx", () => pptxOf(Array.from({ length: 501 }, (_, index) => slideXml(shape(`slide ${index}`))))],
			["entries.docx", () => zipOf(Object.fromEntries(Array.from({ length: 10_001 }, (_, index) => [`part-${index}.xml`, "x"])))],
			["entry.xlsx", () => zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": OVER_ONE_ENTRY })],
			["together.xlsx", () => zipOf({ "xl/workbook.xml": "<workbook/>", ...Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`xl/media/image${index}.bin`, UNDER_ONE_ENTRY])) })],
		];
		for (const [name, make] of overCaps) {
			const answer = await added(name, await make());
			assert(answer.unreadable === "too_large" && answer.parseNote === SHELF_UNREADABLE_LINE.too_large, `${name}: ${JSON.stringify(answer)}`);
			assert((await listedAs(name)).unreadable === "too_large", `${name} is not listed as too large`);
		}
		// Deep nesting: a quarter of a million nested groups around the slide's text.
		const depth = 250_000;
		const nested = `${"<p:grpSp>".repeat(depth)}${shape("deep text")}${"</p:grpSp>".repeat(depth)}`;
		const deep = await added("deep.pptx", await pptxOf([slideXml(shape("Deep deck", "title"), nested)]));
		assert(deep.unreadable === undefined && deep.parseNote === "1 slide", `deep.pptx: ${JSON.stringify(deep)}`);
		const scan = await added("scan.pdf", Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj\ntrailer<</Root 1 0 R>>\n"));
		assert(scan.parseNote === "scanned pages", `over the message box a scan says ${JSON.stringify(scan.parseNote)}`);
		const fine = await added("fine.docx", await docxOf("<w:p><w:r><w:t>within the caps</w:t></w:r></w:p>"));
		assert(fine.unreadable === undefined && (await listedAs("fine.docx")).unreadable === undefined, `fine.docx: ${JSON.stringify(fine)}`);
	});

	await row("4b a file read as a .docx and renamed to .xlsx or .pptx is refused as too large when the assistant reads it: the first read never stands for the other kind's caps; the server keeps answering", async () => {
		const readFile = createPersistentRoomShelfTools({ roomId: ROOM_ID }).find((tool) => tool.name === "read_file")!;
		const readAs = (name: string) => readFile.execute(`rename-${name}`, { name }, undefined as any, undefined as any, undefined as any).then(() => "read", (error: Error) => error.message);
		// A first entry past the sniff window, so only the name tells the kind;
		// a small document the .docx reader reads; then the over-cap part of the other kind.
		const pad = crypto.randomBytes(SNIFF_WINDOW + 1024);
		const posing: Array<[string, string]> = [["workbook.xlsx", "xl/worksheets/sheet1.xml"], ["deck.pptx", "ppt/presentation.xml"]];
		const wrong: string[] = [];
		for (const [renamed, overCapPart] of posing) {
			const zip = new JSZip();
			zip.file("pad.bin", pad, { compression: "STORE" });
			zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>posing</w:t></w:r></w:p></w:body></w:document>");
			zip.file(overCapPart, OVER_ONE_ENTRY);
			const first = `as-word-${renamed}.docx`;
			const answer = await added(first, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 1 } }));
			assert(answer.unreadable === undefined, `${first} is not read as a .docx: ${JSON.stringify(answer)}`);
			const rename = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(first)}/rename`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ newName: renamed }) });
			assert(rename.status === 200 && ((await rename.json()) as { name: string }).name === renamed, `${first} was not renamed to ${renamed}: ${rename.status}`);
			const read = await readAs(renamed);
			if (read !== SHELF_UNREADABLE_LINE.too_large) wrong.push(`${renamed}, renamed from a .docx, reads as "${read}", not too large`);
			await listedAs(renamed);
		}
		assert(wrong.length === 0, wrong.join("; "));
	});

	await row("4c the room's read tool answers too large, the chat files' own line, for a .xlsx over a cap (one entry over the cap, entries over the total, a plain zip named .xlsx) wherever it reads one: the room's folder, an Also allowed folder and beyond the folders in a room that asks nothing; on a shared server the room's files, a private conversation's Room files and its own files; a workbook under the caps reads in each place, the server keeps answering, and on a shared server another room's page answers in its normal time while a workbook that swells in the spreadsheet engine is read", async () => {
		const { addAlsoAllowedFolder } = await import("../src/room-box/also-allowed.js");
		// In the home, as the room's folder is: a list keeps only a folder a person could pick.
		const alsoAllowed = fs.realpathSync(fs.mkdtempSync(path.join(home, "also-allowed-")));
		const beyond = fs.realpathSync(fs.mkdtempSync(path.join(tempRoot, "beyond-")));
		addAlsoAllowedFolder(ROOM_ID, alsoAllowed, "read");
		const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: ROOM_ID, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
		const read = createPersistentRoomWorkspaceTools(policy).find((tool) => tool.name === "read")!;
		const readAskingNothing = createPersistentRoomWorkspaceTools(policy, { asksNothing: () => true }).find((tool) => tool.name === "read")!;
		const places: Array<[string, string, typeof read]> = [["the room's folder", roomFolder, read], ["an Also allowed folder", alsoAllowed, read], ["beyond the folders, asking nothing", beyond, readAskingNothing]];
		// The workbooks are made and written before the wait is measured: only the reads are timed.
		const written: Array<[string, string, typeof read]> = [];
		for (const [where, folder, tool] of places) {
			for (const [name, bytes] of await workbooksAt(where)) {
				fs.writeFileSync(path.join(folder, name), bytes);
				written.push([`${where}: ${name}`, path.join(folder, name), tool]);
			}
		}
		const answers: Record<string, string> = {};
		const stillAnswering = loopWaits();
		for (const [label, file, tool] of written) answers[label] = await readAnswer(tool, file);
		const longestWaitMs = stillAnswering();
		const shared = await sharedHalfInAChild();
		const wrong = [...wrongAnswers(answers), ...wrongAnswers(shared.answers)];
		if (longestWaitMs > ANSWERS_WITHIN_MS) wrong.push(`this process stopped answering for ${Math.round(longestWaitMs)} ms on the desktop`);
		if (shared.longestWaitMs > ANSWERS_WITHIN_MS) wrong.push(`the shared server stopped answering for ${Math.round(shared.longestWaitMs)} ms`);
		if (shared.grewMb > 200) wrong.push(`the shared server grew ${Math.round(shared.grewMb)} MB while it read the swelling workbook`);
		if (!shared.page.every((ms) => ms < ANSWERS_WITHIN_MS) || shared.page.length < 3) wrong.push(`another room's page answered in ${JSON.stringify(shared.page.map(Math.round))} ms while the swelling workbook was read (${Math.round(shared.pageBeforeMs)} ms before)`);
		assert(wrong.length === 0, wrong.join("; "));
	});

	await row("5 a stored copy and a copy saved to a folder carry the Mac's downloaded mark", async () => {
		if (process.platform !== "darwin") return "macOS only, the Mac's mark; the Windows stream is not run here";
		for (const name of ["run.sh", "bundle.zip", "setup.exe"]) {
			const mark = quarantineOf(path.join(chatFiles, name));
			assert(mark?.startsWith("0081;"), `the stored ${name} carries no downloaded mark: ${mark}`);
		}
		const folder = path.join(tempRoot, "picked-folder");
		fs.mkdirSync(folder, { recursive: true });
		for (const name of ["run.sh", "bundle.zip"]) {
			const response = await authedFetch(`${baseUrl}/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/save`, {
				method: "POST",
				headers: { "Content-Type": "application/json", "X-Exxperts-Local-Action": "save-file" },
				body: JSON.stringify({ targetDir: folder }),
			});
			const saved = (await response.json()) as { savedTo?: string };
			assert(response.status === 200 && saved.savedTo, `saving ${name} answered ${response.status}`);
			assert(quarantineOf(saved.savedTo)?.startsWith("0081;"), `the saved ${name} carries no downloaded mark`);
		}
	});

	await row("6 a direction-override character in a name is taken out, so the name shows its real extension; a name without one keeps every character", async () => {
		const forged = await added("invoice\u202Efdp.exe", Buffer.from("MZ\0\0"));
		assert(forged.name === "invoicefdp.exe", `stored as ${JSON.stringify(forged.name)}`);
		const isolated = await added("\u2066report\u2069.txt", Buffer.from("text"));
		assert(isolated.name === "report.txt", `stored as ${JSON.stringify(isolated.name)}`);
		const names = (await listed()).map((entry) => entry.name);
		assert(names.includes("invoicefdp.exe") && !names.some((name) => /[\u202a-\u202e\u2066-\u2069]/.test(name)), `listed: ${JSON.stringify(names)}`);
		const plain = await added("Résumé – 2026 (final).pdf.txt", Buffer.from("text"));
		assert(plain.name === "Résumé – 2026 (final).pdf.txt", `a plain name changed: ${JSON.stringify(plain.name)}`);
	});

	await row("6b Open in its program, on the person's click at the computer: a fresh copy in Downloads, at a path no Open used before, carrying the downloaded mark read back, opens, never the stored file; a .docx, .xlsx or .pptx opens as a zip package whatever is inside; a .csv, a kind off the list, every other Office kind and an Office name on bytes that are no zip start nothing, nor a paired device or a request without the page's mark; a copy whose mark can't be read back, rewritten in place while its mark is set, or swapped for a link before its program starts, is refused", async () => {
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		await import("../src/room-files-routes.js");
		const { pauseAfterCheckForTests } = await import("../src/room-folder-files.js");
		// A paired device, as the tunnel's check marks one.
		app.addHook("onRequest", async (req) => {
			if (req.headers["x-smoke-device"] === "full") (req as any).exxRemoteDevice = { id: "smoke-device", capability: "full" };
		});
		const CLICK = { "x-exxperts-local-action": "open-file" };
		const open = (name: string, sent: Record<string, string> = CLICK) => app.inject({ method: "POST", url: `/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/open`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...sent } });
		const downloads = path.join(home, "Downloads");
		const inDownloads = () => (fs.existsSync(downloads) ? fs.readdirSync(downloads).sort() : []);
		await added("harbour-brief.pdf", Buffer.from("%PDF-1.4\n% synthetic brief\n"));
		await added("contract.docx", await docxOf("<w:p/>"));
		await added("tally.csv", Buffer.from("Berth,Depth\nA,12\n"));
		// Office refuses macros in a .docx by its type: the app doesn't look inside.
		await added("macro.docx", await zipOf({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>", "word/vbaProject.bin": "synthetic" }));
		await added("plain.xlsx", await zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" }));
		await added("deck.pptx", await pptxOf([slideXml(shape("Berths"))]));
		// An old workbook named as a new one: no zip package, so never opened.
		const oldWorkbook = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);
		await added("old-workbook.xlsx", oldWorkbook);
		// Every other Office kind never opens, a zip package under its name included.
		const neverOpened: string[] = [];
		for (const kind of [".docm", ".xlsm", ".pptm", ".xlsb", ".doc", ".xls", ".ppt", ".dotx", ".dotm", ".xltx", ".xltm", ".potx", ".potm", ".xlam", ".ppam", ".rtf", ".slk", ".xml", ".odt", ".ods", ".odp"]) {
			neverOpened.push((await added(`kept${kind}`, await zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/vbaProject.bin": "synthetic" }))).name);
		}
		const listing = await app.inject({ method: "GET", url: `/api/persistent-agents/${ROOM_ID}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		const opensAs = new Map(((listing.json() as { files: { name: string; opens?: string | null }[] }).files).map((file) => [file.name, file.opens ?? null]));
		for (const name of neverOpened) assert(opensAs.has(name) && opensAs.get(name) === null, `${name} is offered Open: ${opensAs.get(name)}`);

		await catchingStarts(async (starts) => {
			const refused = async (what: string, ask: () => ReturnType<typeof open>, status: number) => {
				const before = { starts: starts.length, downloads: inDownloads() };
				const answer = await ask();
				assert(answer.statusCode === status, `${what}: expected ${status}, got ${answer.statusCode} ${answer.body}`);
				assert(starts.length === before.starts, `${what} started a program: ${JSON.stringify(starts.slice(before.starts))}`);
				return { answer, made: inDownloads().filter((name) => !before.downloads.includes(name)) };
			};
			for (const name of ["tally.csv", "setup.exe", "run.sh", "bundle.zip", "old-workbook.xlsx", ...neverOpened]) {
				const { made } = await refused(name, () => open(name), 400);
				assert(made.length === 0, `${name}: a copy was made: ${made}`);
			}
			for (const [what, sent] of [["a paired device", { ...CLICK, "x-smoke-device": "full" }], ["no page's mark", {}], ["another action's mark", { "x-exxperts-local-action": "save-file" }], ["another site's page", { ...CLICK, origin: "https://elsewhere.example" }]] as const) {
				const { made } = await refused(what, () => open("harbour-brief.pdf", sent), 403);
				assert(made.length === 0, `${what}: a copy was made: ${made}`);
			}
			if (!opensAs.get("harbour-brief.pdf")) {
				assert([...opensAs.values()].every((opens) => opens === null), `nothing opens on this system, yet the listing offers Open: ${JSON.stringify([...opensAs])}`);
				await refused("a PDF where nothing opens", () => open("harbour-brief.pdf"), 400);
				return;
			}
			const stored = fs.readFileSync(path.join(chatFiles, "harbour-brief.pdf"));
			// Every path an Open handed to a program: none is ever handed out twice.
			const used = new Set<string>();
			const opened = async (name: string): Promise<string> => {
				const before = { starts: starts.length, downloads: inDownloads() };
				const answer = await open(name);
				assert(answer.statusCode === 200 && answer.json().ok === true, `${name}: ${answer.statusCode} ${answer.body}`);
				assert(starts.length === before.starts + 1, `${name}: expected one program start, got ${JSON.stringify(starts.slice(before.starts))}`);
				const made = inDownloads().filter((file) => !before.downloads.includes(file));
				assert(made.length === 1, `${name}: expected one new copy in Downloads, got ${JSON.stringify(made)}`);
				const copy = path.join(downloads, made[0]!);
				assert(startedOn(starts.at(-1)!) === copy, `${name}: the program was handed ${JSON.stringify(starts.at(-1))}, not the copy ${copy}`);
				assert(!used.has(copy), `${name}: the copy took a path an earlier Open used: ${made[0]}`);
				used.add(copy);
				assert(fs.readFileSync(copy).equals(fs.readFileSync(path.join(chatFiles, name))), `${name}: the copy is not the stored file's bytes`);
				if (process.platform === "darwin") assert(quarantineOf(copy)?.startsWith("0081;"), `${made[0]} carries no downloaded mark`);
				return copy;
			};
			const first = await opened("harbour-brief.pdf");
			await opened("harbour-brief.pdf");
			assert(fs.readFileSync(first).equals(stored), "the second copy changed the first");
			// The person deletes a copy: the next Open still takes a path no Open used before.
			fs.rmSync(first);
			await opened("harbour-brief.pdf");
			for (const name of ["contract.docx", "plain.xlsx", "deck.pptx", "macro.docx"]) if (opensAs.get(name)) await opened(name);
			assert(!starts.some((start) => start.some((arg) => arg.includes(chatFiles))), `a program was handed a stored chat file: ${JSON.stringify(starts)}`);
			if (process.platform === "darwin") {
				// A Downloads folder whose new files keep the mark but refuse to show it: it can't be read back, so nothing opens.
				execFileSync("/bin/chmod", ["+a", "everyone deny readextattr,file_inherit", downloads]);
				let unread: Awaited<ReturnType<typeof refused>>;
				try {
					unread = await refused("a copy whose downloaded mark can't be read back", () => open("harbour-brief.pdf"), 500);
				} finally {
					execFileSync("/bin/chmod", ["-N", downloads]);
				}
				assert(unread.answer.json().code === "open_failed" && unread.made.length === 1, `a copy whose mark can't be read back: ${unread.answer.body}, made ${JSON.stringify(unread.made)}`);
				const kept = path.join(downloads, unread.made[0]!);
				execFileSync("/bin/chmod", ["-N", kept]);
				assert(quarantineOf(kept)?.startsWith("0081;"), "the mark was never set, so the case tests its setting, not its reading back");
			}
			if (process.platform === "darwin") {
				// A Downloads folder whose new files refuse the mark: the copy can't carry it, so nothing opens.
				execFileSync("/bin/chmod", ["+a", "everyone deny writeextattr,file_inherit", downloads]);
				try {
					const unmarked = await refused("a copy the downloaded mark can't be set on", () => open("harbour-brief.pdf"), 500);
					assert(unmarked.answer.json().code === "open_failed", `a copy without its mark: ${unmarked.answer.body}`);
				} finally {
					execFileSync("/bin/chmod", ["-N", downloads]);
				}
			}
			if (process.platform === "win32") return;
			const elsewhere = path.join(tempRoot, "elsewhere.pdf");
			fs.writeFileSync(elsewhere, "%PDF-1.4\n% somewhere else\n");
			pauseAfterCheckForTests(async (copy) => {
				fs.rmSync(copy);
				fs.symlinkSync(elsewhere, copy);
			});
			try {
				await refused("a copy swapped for a link", () => open("harbour-brief.pdf"), 403);
			} finally {
				pauseAfterCheckForTests(null);
			}
			if (process.platform === "darwin") {
				// The mark taken off once it was read back, before the program starts: the copy changed, so nothing opens.
				pauseAfterCheckForTests(async (copy) => void execFileSync("/usr/bin/xattr", ["-d", "com.apple.quarantine", copy]));
				try {
					await refused("a copy whose mark was taken off after it was read back", () => open("harbour-brief.pdf"), 403);
				} finally {
					pauseAfterCheckForTests(null);
				}
			}
			if (process.platform === "darwin") {
				// The copy rewritten in place, the same file, with another PDF while its downloaded mark is being set: what
				// would open is not the chat file's bytes, so nothing opens. Its control is harbour-brief.pdf opening above.
				const marking = programs.execFile!;
				let rewrote = false;
				programs.execFile = (command: unknown, args: unknown, options: unknown, callback: unknown) => {
					const sent = args as string[];
					if (String(command) === "/usr/bin/xattr" && sent.includes("-w")) {
						const copy = sent.at(-1)!;
						const before = fs.statSync(copy).ino;
						fs.writeFileSync(copy, "%PDF-1.4\n% not the chat file\n");
						rewrote = fs.statSync(copy).ino === before;
					}
					return marking(command, args, options, callback);
				};
				syncBuiltinESMExports();
				try {
					await refused("a copy rewritten in place while its downloaded mark is set", () => open("harbour-brief.pdf"), 403);
					assert(rewrote, "the rewrite kept the copy's file, as a rewrite in place does");
				} finally {
					programs.execFile = marking;
					syncBuiltinESMExports();
				}
			}
			// A sheet's copy rewritten in place, the same file, with an old workbook's bytes once it passed its check:
			// its program never starts. Its control is plain.xlsx opening above, unchanged.
			if (opensAs.get("plain.xlsx")) {
				let sameFile = false;
				pauseAfterCheckForTests(async (copy) => {
					const before = fs.statSync(copy).ino;
					fs.writeFileSync(copy, oldWorkbook);
					sameFile = fs.statSync(copy).ino === before;
				});
				try {
					await refused("a sheet's copy rewritten in place as an old workbook", () => open("plain.xlsx"), 403);
					assert(sameFile, "the rewrite kept the copy's file, as a rewrite in place does");
				} finally {
					pauseAfterCheckForTests(null);
				}
			}
			// A Downloads folder kept on another drive, reached through a link: the copy opens there too.
			const drive = path.join(tempRoot, "Other Drive");
			fs.renameSync(downloads, drive);
			fs.symlinkSync(drive, downloads);
			const before = { starts: starts.length, files: fs.readdirSync(drive) };
			const linked = await open("harbour-brief.pdf");
			assert(linked.statusCode === 200 && starts.length === before.starts + 1, `a linked Downloads folder: ${linked.statusCode} ${linked.body}`);
			const made = fs.readdirSync(drive).filter((name) => !before.files.includes(name));
			assert(made.length === 1 && startedOn(starts.at(-1)!) === path.join(fs.realpathSync(drive), made[0]), `a linked Downloads folder: ${JSON.stringify(made)}, the program was handed ${JSON.stringify(starts.at(-1))}`);
		});
		if (!opensAs.get("harbour-brief.pdf")) return "no program to open in on this system: only the refusals ran";
	});

	// Last: the shared-server switch stays on in this process once it is set.
	await row("7 on a shared server an upload sets no downloaded mark and starts no program: the person's own browser marks their download", async () => {
		const { registerServerHooks } = await import("../src/server-hooks.js");
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		await import("../src/room-files-routes.js");
		const send = (filename: string) => app.inject({ method: "POST", url: `/api/persistent-agents/${ROOM_ID}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { filename, contentBase64: Buffer.from(SCRIPT).toString("base64") } });
		// Every way this process could start a program, counted while the uploads run.
		const childProcess = createRequire(import.meta.url)("node:child_process") as Record<string, (...args: unknown[]) => unknown>;
		const ways = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"];
		const originals = Object.fromEntries(ways.map((way) => [way, childProcess[way]!]));
		const started: string[] = [];
		const counting = (on: boolean) => {
			for (const way of ways) childProcess[way] = on ? (...args: unknown[]) => { started.push(`${way} ${String(args[0])}`); return originals[way]!(...args); } : originals[way]!;
			syncBuiltinESMExports();
		};
		let desktop: { statusCode: number; name?: string };
		let shared: { statusCode: number; name?: string };
		let startedOnDesktop: string[];
		counting(true);
		try {
			const before = await send("desktop-run.sh");
			desktop = { statusCode: before.statusCode, name: before.json().name };
			startedOnDesktop = started.splice(0);
			registerServerHooks({});
			const after = await send("shared-run.sh");
			shared = { statusCode: after.statusCode, name: after.json().name };
		} finally {
			counting(false);
		}
		assert(desktop.statusCode === 200 && shared.statusCode === 200, `the uploads answered ${desktop.statusCode} and ${shared.statusCode}`);
		if (process.platform === "darwin") {
			assert(startedOnDesktop.length === 1 && startedOnDesktop[0]!.startsWith("execFile /usr/bin/xattr") && quarantineOf(path.join(chatFiles, desktop.name!))?.startsWith("0081;"), `before the switch the upload is marked through xattr: ${JSON.stringify(startedOnDesktop)}`);
			assert(quarantineOf(path.join(chatFiles, shared.name!)) === null, "on a shared server the kept copy carries the downloaded mark");
		}
		assert(started.length === 0, `on a shared server the upload started a program: ${JSON.stringify(started)}`);
	});

	await row("7b on a shared server Open makes no copy and starts no program, from the page's own click too, a .docx, .xlsx or .pptx package included, and the listing offers no Open", async () => {
		const { isSharedServer, registerServerHooks } = await import("../src/server-hooks.js");
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		await import("../src/room-files-routes.js");
		if (!isSharedServer()) registerServerHooks({});
		const downloads = path.join(home, "Downloads");
		const inDownloads = () => (fs.existsSync(downloads) ? fs.readdirSync(downloads).sort() : []);
		const before = inDownloads();
		await catchingStarts(async (starts) => {
			for (const name of ["harbour-brief.pdf", "contract.docx", "plain.xlsx", "deck.pptx", "kept.xlsm", "tally.csv", "setup.exe"]) {
				const answer = await app.inject({ method: "POST", url: `/api/persistent-agents/${ROOM_ID}/files/${encodeURIComponent(name)}/open`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "open-file" } });
				assert(answer.statusCode === 403, `${name}: expected 403, got ${answer.statusCode} ${answer.body}`);
			}
			assert(starts.length === 0, `on a shared server Open started a program: ${JSON.stringify(starts)}`);
		});
		assert(JSON.stringify(inDownloads()) === JSON.stringify(before), `on a shared server Open made a copy: ${inDownloads()}`);
		const listing = await app.inject({ method: "GET", url: `/api/persistent-agents/${ROOM_ID}/files`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
		const offered = (listing.json() as { files: { name: string; opens?: string | null }[] }).files.filter((file) => file.opens);
		assert(listing.statusCode === 200 && offered.length === 0, `on a shared server the listing offers Open: ${JSON.stringify(offered)}`);
	});
}

try {
	await main();
	await listed();
} catch (error) {
	failures.push(`setup: ${(error as Error).message}`);
} finally {
	if (server) await stopSmokeServer(server);
}
if (failures.length > 0) {
	console.error(`chat files hard line smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	console.error(serverOutput.slice(-20).join(""));
	console.error(`  temp root kept for inspection: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("chat files hard line smoke: PASS");
