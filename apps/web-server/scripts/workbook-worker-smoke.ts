// Every workbook the server reads is opened in the document worker, never in
// the server's own process. Row 1: the worker's preview gives the runtime's own
// text, details and error codes, so an ordinary workbook reads as it always
// did. Row 2: no file under apps/web-server/src but the worker calls the
// spreadsheet engine, and none imports exceljs. Row 3: the two measured workbooks, through the read tool
// and the chat files' reader, end as too large or as their text while this
// process stays near its idle memory and keeps answering; a heap death is
// kept as too large. Row 4: two workbook reads at once run one after the
// other. Row 5: a refused workbook never starts the worker again, under any
// name or path; an ordinary one is read each time. Row 6: an attached
// workbook renamed reads under its new name. Row 7: a Stop reaches a workbook
// read waiting its turn, which then never starts the worker, and one running,
// whose worker ends; the next read goes on. Row 8: past the reads a workbook
// may have waiting, a new one is refused at once. Row 9: a heap death is too
// large and kept also when the worker's last words come late. Row 10: a read
// the worker gets no time for says it took too long, and keeps nothing. Row
// 11: the side panel's check of such a workbook never calls it too large;
// the panel says it took too long. Row 12: an entry that is empty, though it
// says it is packed, is read as empty: the engine unpacked it without end.
//
// Every row calls the real tools and reader in this process.
// Run: npm run smokes -- workbook-worker
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire, syncBuiltinESMExports } from "node:module";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { renderSpreadsheetPreview, SpreadsheetPreviewError } from "@exxeta/exxperts-runtime";

import { csvNamedXlsx, swellingWorkbook } from "./workbook-probes.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A slow machine (GitHub's) can pause a process longer than a developer's: there SMOKE_SLOW_MACHINE_FACTOR, a whole
// number from 1 to 10, multiplies the pause row 3 allows (ANSWERS_WITHIN_MS). Read before anything is made, so a
// mistyped value stops the smoke at once instead of quietly keeping or changing the pause.
const SLOW_MACHINE_FACTOR = ((value = process.env.SMOKE_SLOW_MACHINE_FACTOR) => {
	if (value === undefined) return 1;
	if (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 10) return Number(value);
	console.error(`SMOKE_SLOW_MACHINE_FACTOR needs a whole number from 1 to 10, got: ${JSON.stringify(value)}`);
	process.exit(1);
})();

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-workbook-worker-")));
const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

// Every workbook job the worker starts, counted as it starts and as it ends,
// with how it was started: a shared server lets the worker start only with
// this stdio, so a workbook job takes its bytes over the IPC channel.
const WORKER_STDIO = JSON.stringify(["ignore", "ignore", "pipe", "ipc"]);
const childProcess = createRequire(import.meta.url)("node:child_process") as Record<string, (...args: unknown[]) => any>;
const realFork = childProcess.fork!;
const workbookJobs = { started: 0, running: 0, mostAtOnce: 0, startedOtherwise: [] as string[] };
// What a busy computer does to the next workbook job, when a row asks: its
// error output reaches this process a second late, or the job gets no time at all,
// held here by never handing it the bytes it waits for, which works on every system.
const busy = { lateErrorOutput: false, stopped: false };
const LATE_MS = 1_000;
childProcess.fork = (...args: unknown[]) => {
	const child = realFork(...args);
	const job = String((args[1] as string[] | undefined)?.[0] ?? "");
	// The side panel's check of an Office file's bytes: a busy computer stops it as it stops a workbook job.
	if (job.includes('"kind":"zip-check"') && busy.stopped) {
		busy.stopped = false;
		child.send = () => true;
	}
	if (job.includes('"kind":"workbook"')) {
		const stdio = JSON.stringify((args[2] as { stdio?: unknown } | undefined)?.stdio);
		if (stdio !== WORKER_STDIO) workbookJobs.startedOtherwise.push(stdio);
		workbookJobs.started += 1;
		workbookJobs.running += 1;
		workbookJobs.mostAtOnce = Math.max(workbookJobs.mostAtOnce, workbookJobs.running);
		child.once("exit", () => { workbookJobs.running -= 1; });
		if (busy.lateErrorOutput) {
			busy.lateErrorOutput = false;
			// Every event of the stream, its end and close too, in order, a second late.
			const emit = child.stderr.emit.bind(child.stderr);
			child.stderr.emit = (...event: unknown[]) => {
				setTimeout(() => emit(...event), LATE_MS);
				return true;
			};
		}
		if (busy.stopped) {
			busy.stopped = false;
			child.send = () => true;
		}
	}
	return child;
};
// What holds this process still without using the processor: a program it waits for on the spot, or a wait on shared memory.
const heldStill: string[] = [];
for (const name of ["spawnSync", "execFileSync", "execSync"]) {
	const real = childProcess[name]!;
	childProcess[name] = (...args: unknown[]) => {
		// Asked once in the server's life, for the system's own folders, and answered within milliseconds.
		if (args[0] !== "/usr/bin/getconf") heldStill.push(`${name} ${String(args[0])}`);
		return real(...args);
	};
}
const realAtomicsWait = Atomics.wait;
Atomics.wait = ((...args: Parameters<typeof realAtomicsWait>) => {
	heldStill.push("Atomics.wait");
	return realAtomicsWait(...args);
}) as typeof Atomics.wait;
syncBuiltinESMExports();

const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { persistentRoomShelfDirPath, renameShelfFile, resolveShelfFilePath } = await import("../src/persistent-room-shelf.js");
const { previewWorkbook, readShelfFileText, readShelfOfficeFile, shelfViewRefusal, SHELF_PARSE_TIMEOUT_MS, WORKBOOK_READS_WAITING_MAX } = await import("../src/persistent-room-shelf-reading.js");
const { failedLine, TOOK_TOO_LONG } = await import("../../web-ui/src/components/file-previews/file-view-words.js");

/** Runs `run` with the worker's time limit set to `limitMs`: the reader arms it with this process's own setTimeout. */
async function withWorkerTimeLimit<T>(limitMs: number, run: () => Promise<T>): Promise<T> {
	const realSetTimeout = globalThis.setTimeout;
	globalThis.setTimeout = ((callback: () => void, ms?: number, ...rest: unknown[]) => realSetTimeout(callback, ms === SHELF_PARSE_TIMEOUT_MS ? limitMs : ms, ...rest)) as typeof setTimeout;
	try {
		return await run();
	} finally {
		globalThis.setTimeout = realSetTimeout;
	}
}
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { SHELF_UNREADABLE_LINE } = await import("../src/shelf-file-unreadable.js");

const failures: string[] = [];
async function row(name: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

const ROOM_ID = "workbook-worker-room";
fs.mkdirSync(policyStore.persistentAgentRootPath(ROOM_ID), { recursive: true, mode: 0o700 });
const roomFolder = fs.realpathSync(fs.mkdtempSync(path.join(home, "room-folder-")));
const outside = fs.realpathSync(fs.mkdtempSync(path.join(tempRoot, "outside-")));
policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: ROOM_ID, repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", displayLabel: "Room Folder", source: "manual" }));
const policy = policyStore.createPersistentRoomCapabilityPolicy({ agentId: ROOM_ID, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
const readTool = createPersistentRoomWorkspaceTools(policy).find((tool) => tool.name === "read")!;
// The same room asking nothing: a path beyond its folders reads too, through a private copy.
const freeReadTool = createPersistentRoomWorkspaceTools(policy, { asksNothing: () => true }).find((tool) => tool.name === "read")!;
const shelf = persistentRoomShelfDirPath(ROOM_ID);
fs.mkdirSync(shelf, { recursive: true, mode: 0o700 });
// On Windows the first check of a room's folder waits on the main thread for PowerShell's answer, kept after it:
// asked once here, before row 3 measures how long this process stops answering.
if (process.platform === "win32") (await import("../src/room-box/folder-offer.js")).roomFolderGrantable(roomFolder);

type Read = { text: string; details?: Record<string, unknown> } | { code: string; message: string };
async function read(params: Record<string, unknown>, tool = readTool, signal?: AbortSignal): Promise<Read> {
	try {
		const result = await tool.execute("workbook-read", params as any, signal, undefined, undefined as any);
		return { text: (result.content ?? []).map((part: any) => part.text ?? "").join(""), details: result.details };
	} catch (error) {
		return { code: (error as { code?: string }).code ?? "thrown", message: (error as Error).message };
	}
}
const shown = (value: unknown) => JSON.stringify(value).slice(0, 300);
const tooLarge = (got: Read) => "code" in got && got.code === "file_too_large" && got.message === SHELF_UNREADABLE_LINE.too_large;
// Long enough that a measured workbook always ends on the worker's heap, however busy this computer is; the time limit has its own row.
const HEAP_DECIDES_MS = 5 * 60_000;
const runningNow = () => workbookJobs.running;

/** Whether `state` came true within five seconds, looked at every 20 ms. */
async function until(state: () => boolean, giveUpAfterMs = 5_000): Promise<boolean> {
	for (const deadline = Date.now() + giveUpAfterMs; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 20))) if (state()) return true;
	return state();
}

/**
 * This process's memory growth, and the longest its event loop kept everything else waiting, while `run` runs. A wait
 * counts for as long as this process worked in it: on a busy computer the clock also runs while other programs have the
 * processor. What would hold it still without working is counted by itself (`heldStill`).
 */
async function measured<T>(run: () => Promise<T>): Promise<{ value: T; grewMb: number; longestWaitMs: number; held: string[]; tookMs: number }> {
	const idle = process.memoryUsage().rss;
	let peak = idle;
	const heldBefore = heldStill.length;
	const startedAt = performance.now();
	let last = startedAt;
	let lastWorked = process.cpuUsage();
	let longestWaitMs = 0;
	const tick = () => {
		const now = performance.now();
		const worked = process.cpuUsage(lastWorked);
		// The clock too: several threads of this process can work at once, for longer than the wait itself.
		longestWaitMs = Math.max(longestWaitMs, Math.min(now - last, (worked.user + worked.system) / 1_000));
		last = now;
		lastWorked = process.cpuUsage();
		peak = Math.max(peak, process.memoryUsage().rss);
	};
	const timer = setInterval(tick, 10);
	try {
		const value = await run();
		tick();
		return { value, grewMb: (peak - idle) / (1024 * 1024), longestWaitMs, held: heldStill.slice(heldBefore), tookMs: performance.now() - startedAt };
	} finally {
		clearInterval(timer);
	}
}
/** A program that starts can wait long for its turn on a busy computer. */
const STARTS_WITHIN_MS = 30_000;
const NEAR_IDLE_MB = 200;
const ANSWERS_WITHIN_MS = 200 * SLOW_MACHINE_FACTOR;

// ── Workbooks ──────────────────────────────────────────────────────────────

const toBuffer = (book: XLSX.WorkBook) => XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;

/** The workbook the read tool's spreadsheet smoke reads: formulas with cached values, two sheets. */
function salesWorkbook(): Buffer {
	const book = XLSX.utils.book_new();
	const sales = XLSX.utils.aoa_to_sheet([
		["Name", "Revenue", "Double revenue", "Notes"],
		["Alice", 100, null, "North"],
		["Bob", 250, null, "South"],
		["Carla", 325, null, "West"],
	]);
	sales.C2 = { t: "n", f: "B2*2", v: 200, w: "200" } as XLSX.CellObject;
	sales.C3 = { t: "n", f: "B3*2", v: 500, w: "500" } as XLSX.CellObject;
	XLSX.utils.book_append_sheet(book, sales, "Sales");
	const rows: unknown[][] = [["Index", "Value", "Extra"]];
	for (let index = 1; index <= 12; index += 1) rows.push([index, `value-${index}`, `extra-${index}`]);
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), "Large");
	return toBuffer(book);
}

/** What else a preview has to say: a long cell, pipes, a line break, a date, a formula with no value, a wide and long sheet, an empty sheet. */
function oddWorkbook(appointment = false): Buffer {
	const book = XLSX.utils.book_new();
	const odd = XLSX.utils.aoa_to_sheet([
		["Long", "Pipe", "Break", "Date"],
		["x".repeat(700), "a|b", "one\ntwo", new Date(Date.UTC(2026, 0, 31))],
		["Appointment", "", 4006381333931],
	], { cellDates: true });
	odd.E2 = { t: "n", f: "A1+1" } as XLSX.CellObject;
	// An appointment, in a look the engine can't write out: rooms read it as the file shows it, the runtime's own preview as 2026-03-04 14:30.
	if (appointment) odd.B3 = { t: "n", v: 46085 + 14.5 / 24, z: "dd.mm.yyyy hh:mm" };
	XLSX.utils.book_append_sheet(book, odd, "Odd\nName");
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(Array.from({ length: 150 }, (_, r) => Array.from({ length: 40 }, (_, c) => `r${r}c${c}`))), "Wide");
	XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), "Empty");
	return toBuffer(book);
}

async function zipOf(entries: Record<string, string>): Promise<Buffer> {
	const zip = new JSZip();
	for (const [name, content] of Object.entries(entries)) zip.file(name, content);
	return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 1 } });
}

/** A workbook-shaped zip with one entry past the zip check's cap of 32 MB an entry: refused at once, before the engine. */
const overOneEntry = () => zipOf({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": "a".repeat(40 * 1024 * 1024) });

/** The runtime's own preview, or its error as code and line: what the read tool gave before the worker. */
async function runtimePreview(bytes: Buffer, name: string, options: Record<string, unknown>): Promise<unknown> {
	try {
		return await renderSpreadsheetPreview(bytes, name, options);
	} catch (error) {
		return error instanceof SpreadsheetPreviewError ? { code: error.code, message: error.message } : { thrown: (error as Error).message };
	}
}

/** The worker's preview, its unreadable workbook named as the runtime names it. */
async function workerPreview(bytes: Buffer, name: string, options: Record<string, unknown>): Promise<unknown> {
	try {
		return await previewWorkbook(bytes, name, options);
	} catch (error) {
		if ((error as { code?: string }).code === "file_damaged") return { code: "not_readable", message: "Workbook cannot be read." };
		return error instanceof SpreadsheetPreviewError ? { code: error.code, message: error.message } : { thrown: (error as Error).message };
	}
}

// ── The rows ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
	console.log("workbook worker smoke");

	await row("1 the worker's preview gives the runtime's own text, details and error codes, for every window the read tool can ask", async () => {
		const books: Array<[string, Buffer]> = [
			["sales.xlsx", salesWorkbook()],
			["odd.xlsx", oddWorkbook()],
			["small-csv.xlsx", Buffer.from("Name,Revenue\nAlice,100\nBob,250\n")],
			["broken.xlsx", Buffer.from("PK\u0003\u0004 not really a zip")],
		];
		const windows: Array<Record<string, unknown>> = [
			{},
			{ sheet: "Large", maxRows: 3, maxColumns: 2 },
			{ sheet: 2, maxRows: 2, maxColumns: 2 },
			{ sheet: "large" },
			{ sheet: "Sales", startRow: 2, maxRows: 2 },
			{ startRow: 99 },
			{ sheet: 99 },
			{ sheet: "Missing" },
			{ sheet: "Wide", maxRows: 500, maxColumns: 500 },
			{ sheet: "Wide", startRow: 140, maxColumns: 0 },
			{ sheet: "Empty" },
			{ sheet: 1, maxRows: Number.NaN, startRow: -3 },
		];
		const differ: string[] = [];
		let compared = 0;
		for (const [name, bytes] of books) {
			for (const window of windows) {
				const expected = await runtimePreview(bytes, name, window);
				const got = await workerPreview(bytes, name, window);
				compared += 1;
				if (JSON.stringify(got) !== JSON.stringify(expected)) differ.push(`${name} ${JSON.stringify(window)}: the worker gave ${shown(got)}, the runtime ${shown(expected)}`);
			}
		}
		assert(differ.length === 0, differ.join("; "));
		assert(workbookJobs.startedOtherwise.length === 0, `a workbook job started the worker with stdio ${workbookJobs.startedOtherwise[0]}, not ${WORKER_STDIO}`);
		// Each kind of answer was met at least once: a table, a refused sheet and an unreadable workbook.
		const sales = await runtimePreview(books[0]![1], "sales.xlsx", {}) as { text?: string };
		const told = await workerPreview(oddWorkbook(true), "odd.xlsx", {}) as { text?: string };
		assert(told.text?.includes("| 04.03.2026 14:30 |"), `an appointment has its time of day: ${told.text?.slice(-200)}`);
		assert(told.text?.includes("| 4006381333931 |"), `an article's number has all its digits: ${told.text?.slice(-200)}`);
		assert(sales.text?.includes("| Alice | 100 | 200 | North |") && (await runtimePreview(books[0]![1], "sales.xlsx", { sheet: 99 }) as { code?: string }).code === "sheet_not_found" && (await runtimePreview(books[3]![1], "broken.xlsx", {}) as { code?: string }).code === "not_readable", `the fixtures don't reach each answer (${compared} compared)`);
	});

	await row("2 under apps/web-server/src only the worker calls the spreadsheet engine or imports it, and nothing imports exceljs; the check finds the worker's own import", async () => {
		const src = path.join(repoRoot, "apps", "web-server", "src");
		const engine = [/from\s+["'](xlsx|exceljs)["']/, /import\(\s*["'](xlsx|exceljs)["']\s*\)/, /require\(\s*["'](xlsx|exceljs)["']\s*\)/, /\brenderSpreadsheetPreview\b/, /\bXLSX\.read(File)?\s*\(/];
		const found: string[] = [];
		const walk = (dir: string): void => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const file = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(file);
				else if (/\.(c|m)?(t|j)sx?$/.test(entry.name)) {
					const text = fs.readFileSync(file, "utf8");
					if (engine.some((pattern) => pattern.test(text))) found.push(file);
				}
			}
		};
		walk(src);
		const worker = path.join(src, "shelf-parse-worker.mjs");
		assert(found.includes(worker), `the check does not see the worker's own import of the engine: ${JSON.stringify(found)}`);
		const elsewhere = found.filter((file) => file !== worker);
		assert(elsewhere.length === 0, `a spreadsheet engine is reached outside the worker, in ${elsewhere.join(", ")}: send the workbook through previewWorkbook (persistent-room-shelf-reading.ts)`);
	});

	/** How long the swelling workbook takes when nobody stops it, on this computer as busy as it is now. */
	let swellingTakesMs = 0;
	await row("3 the two measured workbooks, through the read tool and the chat files' reader, end as too large or as their text; this process stays near its idle memory and keeps answering, and a heap death is kept as too large", async () => {
		// Each reader gets its own bytes of the swelling workbook, so each runs the worker on it.
		const swelling = await swellingWorkbook();
		const csv = csvNamedXlsx();
		fs.writeFileSync(path.join(roomFolder, "swelling.xlsx"), swelling);
		fs.writeFileSync(path.join(roomFolder, "csv.xlsx"), csv);
		fs.writeFileSync(path.join(shelf, "swelling.xlsx"), await swellingWorkbook("attached"));
		fs.writeFileSync(path.join(shelf, "csv.xlsx"), csv);
		const wrong: string[] = [];
		const reads: Array<[string, () => Promise<unknown>, (got: any) => boolean, number]> = [
			["the read tool, swelling.xlsx", () => read({ path: "swelling.xlsx" }), tooLarge, 1],
			["the read tool, csv.xlsx", () => read({ path: "csv.xlsx" }), tooLarge, 1],
			["the chat files' reader, swelling.xlsx", () => readShelfFileText(ROOM_ID, "swelling.xlsx").then((text) => ({ text }), (error) => ({ code: error.code, message: error.message })), tooLarge, 1],
			// No zip, so the chat files read it as the text it is, with no worker.
			["the chat files' reader, csv.xlsx", () => readShelfFileText(ROOM_ID, "csv.xlsx"), (got) => got.kind === "text" && got.text.length === csv.length, 0],
		];
		for (const [what, run, ends, runs] of reads) {
			const started = workbookJobs.started;
			const { value, grewMb, longestWaitMs, held, tookMs } = await withWorkerTimeLimit(HEAP_DECIDES_MS, () => measured(run));
			const worker = workbookJobs.started - started;
			swellingTakesMs ||= tookMs;
			console.log(`       ${what}: ${Math.round(grewMb)} MB over idle, longest wait ${Math.round(longestWaitMs)} ms, ${worker} worker run${worker === 1 ? "" : "s"}`);
			if (!ends(value)) wrong.push(`${what} ended as ${shown(value)}`);
			if (worker !== runs) wrong.push(`${what} ran the worker ${worker} times`);
			if (grewMb > NEAR_IDLE_MB) wrong.push(`${what}: this process grew ${Math.round(grewMb)} MB`);
			if (longestWaitMs > ANSWERS_WITHIN_MS) wrong.push(`${what}: this process stopped answering for ${Math.round(longestWaitMs)} ms`);
			if (held.length > 0) wrong.push(`${what}: this process stood still for ${held.join(", ")}`);
		}
		// The swelling workbook died on the worker's heap cap once; read again under another name it is refused without a worker.
		fs.writeFileSync(path.join(roomFolder, "again.xlsx"), swelling);
		const started = workbookJobs.started;
		const again = await read({ path: "again.xlsx" });
		if (!tooLarge(again as Read) || workbookJobs.started !== started) wrong.push(`swelling.xlsx read again as again.xlsx: ${shown(again)} after ${workbookJobs.started - started} more worker runs`);
		assert(wrong.length === 0, wrong.join("; "));
	});

	await row("4 two workbook reads at once run one after the other, and both answer", async () => {
		fs.writeFileSync(path.join(roomFolder, "first.xlsx"), salesWorkbook());
		fs.writeFileSync(path.join(roomFolder, "second.xlsx"), oddWorkbook());
		workbookJobs.mostAtOnce = workbookJobs.running;
		const started = workbookJobs.started;
		const [first, second] = await Promise.all([read({ path: "first.xlsx" }), read({ path: "second.xlsx" })]);
		assert("text" in first && first.text.includes("Selected sheet: Sales") && "text" in second && second.text.includes("Selected sheet: Odd Name"), `the two reads: ${shown(first)} and ${shown(second)}`);
		assert(workbookJobs.started - started === 2 && workbookJobs.mostAtOnce === 1, `${workbookJobs.started - started} workbook jobs ran, ${workbookJobs.mostAtOnce} at once`);
	});

	await row("5 a refused workbook never starts the worker again, under another name, beyond the room's folders or in the chat files; an ordinary workbook is read each time", async () => {
		const bytes = await overOneEntry();
		fs.writeFileSync(path.join(roomFolder, "over.xlsx"), bytes);
		fs.writeFileSync(path.join(roomFolder, "over-renamed.xlsx"), bytes);
		fs.writeFileSync(path.join(outside, "over-outside.xlsx"), bytes);
		fs.writeFileSync(path.join(shelf, "over-attached.xlsx"), bytes);
		const started = workbookJobs.started;
		const answers = [
			await read({ path: "over.xlsx" }),
			await read({ path: "over-renamed.xlsx" }),
			// Beyond the folders the bytes are read into a fresh private copy at each call.
			await read({ path: path.join(outside, "over-outside.xlsx") }, freeReadTool),
			await read({ path: path.join(outside, "over-outside.xlsx") }, freeReadTool),
			await readShelfFileText(ROOM_ID, "over-attached.xlsx").then(() => ({ code: "read", message: "" }), (error) => ({ code: error.code, message: error.message })),
		];
		assert(answers.every((answer) => "code" in answer && answer.code === "file_too_large" && answer.message === SHELF_UNREADABLE_LINE.too_large), `the answers: ${shown(answers)}`);
		assert(workbookJobs.started - started === 1, `a refused workbook started the worker ${workbookJobs.started - started} times`);
		const fine = workbookJobs.started;
		for (let time = 0; time < 2; time += 1) assert("text" in (await read({ path: "first.xlsx" })), "the ordinary workbook reads");
		assert(workbookJobs.started - fine === 2, `an ordinary workbook read twice started the worker ${workbookJobs.started - fine} times`);
	});

	await row("6 an attached workbook renamed reads under its new name", async () => {
		fs.writeFileSync(path.join(shelf, "sales-before.xlsx"), salesWorkbook());
		const before = await readShelfFileText(ROOM_ID, "sales-before.xlsx");
		assert(before.text.startsWith("# Spreadsheet preview: sales-before.xlsx"), `before the rename: ${before.text.slice(0, 80)}`);
		renameShelfFile(ROOM_ID, "sales-before.xlsx", "sales-after.xlsx");
		const after = await readShelfFileText(ROOM_ID, "sales-after.xlsx");
		assert(after.text.startsWith("# Spreadsheet preview: sales-after.xlsx"), `after the rename: ${after.text.slice(0, 80)}`);
	});

	await row("7 a Stop reaches a workbook read waiting its turn, from the read tool's own call or the chat files, which never starts the worker, and a running one, whose worker ends at once; the next read goes on", async () => {
		fs.writeFileSync(path.join(roomFolder, "slow.xlsx"), await swellingWorkbook("stopped while running"));
		fs.writeFileSync(path.join(shelf, "waiting-attached.xlsx"), oddWorkbook());
		const started = workbookJobs.started;
		const running = new AbortController();
		const slow = read({ path: "slow.xlsx" }, readTool, running.signal);
		assert(await until(() => runningNow() === 1, STARTS_WITHIN_MS), "the slow read's worker did not start");
		// One waiter is in the queue as this call returns; the chat files' read may stop before or after it reaches it.
		const waitingHere = new AbortController();
		const here = previewWorkbook(oddWorkbook(), "waiting.xlsx", {}, waitingHere.signal).then(() => "read", (error) => error.code as string);
		const waitingChat = new AbortController();
		const chat = readShelfFileText(ROOM_ID, "waiting-attached.xlsx", {}, waitingChat.signal).then(() => "read", (error) => error.code as string);
		const stoppedAt = performance.now();
		waitingHere.abort();
		waitingChat.abort();
		const [hereAnswer, chatAnswer] = await Promise.all([here, chat]);
		// The read they waited for is still running: they didn't wait for their turn to answer.
		const stillRunning = runningNow() === 1;
		running.abort();
		const slowAnswer = await slow;
		const slowMs = performance.now() - stoppedAt;
		// Unstopped the same workbook takes seconds. A tenth of its own time holds on a quick computer and on a busy one.
		const atOnceMs = Math.max(1_000, swellingTakesMs / 10);
		assert(hereAnswer === "aborted" && chatAnswer === "aborted" && stillRunning, `the reads stopped while waiting answered ${hereAnswer} and ${chatAnswer}${stillRunning ? "" : ", only once the read before them had ended"}`);
		assert("code" in slowAnswer && slowAnswer.code === "aborted" && slowMs < atOnceMs, `the read stopped while running: ${shown(slowAnswer)} after ${Math.round(slowMs)} ms`);
		assert(await until(() => runningNow() === 0), "the stopped read's worker is still running");
		// The next read takes the turn after the stopped ones: had either started the worker, the count would show it.
		const next = await read({ path: "first.xlsx" });
		assert("text" in next && next.text.includes("Selected sheet: Sales"), `the next read: ${shown(next)}`);
		assert(workbookJobs.started - started === 2, `${workbookJobs.started - started} workbook jobs started for one stopped while running and one read after`);
	});

	await row("8 past the reads a workbook may have waiting, a new one is refused at once and starts no worker; the last one within the limit waits its turn", async () => {
		fs.writeFileSync(path.join(roomFolder, "slow-again.xlsx"), await swellingWorkbook("holding the turn"));
		const started = workbookJobs.started;
		const running = new AbortController();
		const slow = read({ path: "slow-again.xlsx" }, readTool, running.signal);
		assert(await until(() => runningNow() === 1, STARTS_WITHIN_MS), "the slow read's worker did not start");
		const stop = new AbortController();
		const answers: string[] = [];
		const waiters = Array.from({ length: WORKBOOK_READS_WAITING_MAX }, (_, index) => previewWorkbook(oddWorkbook(), `waiting-${index}.xlsx`, {}, stop.signal).then(() => "read", (error) => error.code as string).then((answer) => { answers[index] = answer; }));
		const overTheLimit = await read({ path: "first.xlsx" });
		const stillWaiting = answers.filter((answer) => answer !== undefined).length === 0;
		stop.abort();
		running.abort();
		await Promise.all([slow, ...waiters]);
		assert(await until(() => runningNow() === 0), "a worker is still running");
		assert("code" in overTheLimit && overTheLimit.code === "busy" && overTheLimit.message === "Too many spreadsheets are being read right now. Try again in a minute.", `the read past the limit: ${shown(overTheLimit)}`);
		assert(stillWaiting && answers.every((answer) => answer === "aborted"), `the ${WORKBOOK_READS_WAITING_MAX} reads within the limit: ${stillWaiting ? "" : "one answered before the Stop, "}${JSON.stringify(answers)}`);
		assert(workbookJobs.started - started === 1, `${workbookJobs.started - started} workbook jobs started`);
		const after = await read({ path: "first.xlsx" });
		assert("text" in after, `a read once the reads waiting are gone: ${shown(after)}`);
	});

	await row("9 a workbook that dies on the worker's heap is too large, and kept, also when the worker's last words reach this process late", async () => {
		fs.writeFileSync(path.join(roomFolder, "late.xlsx"), await swellingWorkbook("late words"));
		const started = workbookJobs.started;
		busy.lateErrorOutput = true;
		const first = await withWorkerTimeLimit(HEAP_DECIDES_MS, () => read({ path: "late.xlsx" }));
		const again = await read({ path: "late.xlsx" });
		assert(tooLarge(first), `the first read, its worker's error output ${LATE_MS} ms late: ${shown(first)}`);
		assert(tooLarge(again) && workbookJobs.started - started === 1, `read again: ${shown(again)} after ${workbookJobs.started - started} worker runs in all`);
	});

	await row("10 a workbook read the worker gets no time for says it took too long, never that the workbook can't be read, and keeps nothing: the same file reads once the computer is free", async () => {
		const gaveUp = `The document could not be processed within ${SHELF_PARSE_TIMEOUT_MS / 1000}s and was given up on.`;
		fs.writeFileSync(path.join(roomFolder, "starved.xlsx"), salesWorkbook());
		fs.writeFileSync(path.join(shelf, "starved-attached.xlsx"), oddWorkbook());
		const chatRead = () => readShelfFileText(ROOM_ID, "starved-attached.xlsx").then((file) => ({ text: file.text }), (error) => ({ code: error.code, message: error.message }));
		busy.stopped = true;
		const starved = await withWorkerTimeLimit(500, () => read({ path: "starved.xlsx" }));
		busy.stopped = true;
		const starvedChat = await withWorkerTimeLimit(500, chatRead);
		for (const [what, got] of [["the read tool", starved], ["the chat files' reader", starvedChat]] as const) {
			assert("code" in got && got.code === "parse_timeout" && got.message === gaveUp, `${what}, its worker stopped: ${shown(got)}`);
		}
		const later = await read({ path: "starved.xlsx" });
		const laterChat = await chatRead();
		assert("text" in later && later.text.includes("Selected sheet: Sales"), `the read tool once the computer is free: ${shown(later)}`);
		assert("text" in laterChat && laterChat.text.includes("Selected sheet: Odd Name"), `the chat files' reader once the computer is free: ${shown(laterChat)}`);
	});

	await row("11 the side panel's check of a workbook the worker gets no time for says it took too long, never too big, and the same file passes once the computer is free", async () => {
		fs.writeFileSync(path.join(shelf, "starved-panel.xlsx"), salesWorkbook());
		const check = () => readShelfOfficeFile(resolveShelfFilePath(ROOM_ID, "starved-panel.xlsx")).then((bytes) => ({ bytes: bytes.length }), (error) => ({ line: failedLine(shelfViewRefusal(error).status) }));
		busy.stopped = true;
		const starved = await withWorkerTimeLimit(500, check);
		assert("line" in starved && starved.line === TOOK_TOO_LONG, `the check, its worker stopped: ${shown(starved)}`);
		const later = await check();
		assert("bytes" in later && later.bytes > 0, `the check once the computer is free: ${shown(later)}`);
	});

	await row("12 a workbook with an empty entry that says it is packed reads as any other, in little memory", async () => {
		const zip = await JSZip.loadAsync(salesWorkbook());
		zip.file("customXml/item1.xml", "", { compression: "STORE" });
		const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", streamFiles: true });
		const name = Buffer.from("customXml/item1.xml");
		for (let at = bytes.indexOf(name); at !== -1; at = bytes.indexOf(name, at + 1)) {
			// How an entry is packed stands 22 bytes before its name in the entry itself, and 36 before it in the list at the end.
			for (const [signature, back, method] of [[0x04034b50, 30, 22], [0x02014b50, 46, 36]] as const) if (bytes.readUInt32LE(at - back) === signature) bytes.writeUInt16LE(8, at - method);
		}
		const preview = await withWorkerTimeLimit(STARTS_WITHIN_MS / 2, () => previewWorkbook(bytes, "empty-entry.xlsx"));
		assert(preview.text.includes("Selected sheet: Sales"), `the preview: ${shown(preview)}`);
	});
}

try {
	await main();
} catch (error) {
	failures.push(`setup: ${(error as Error).message}`);
}
childProcess.fork = realFork;
syncBuiltinESMExports();
if (failures.length > 0) {
	console.error(`workbook worker smoke: FAIL (${failures.length}): ${failures.join("; ")}`);
	console.error(`  temp root kept for inspection: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("workbook worker smoke: PASS");
