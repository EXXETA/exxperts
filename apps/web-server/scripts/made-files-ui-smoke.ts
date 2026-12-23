// The files an answer made or changed.
//
// What a command made, as its result names it: the real command tool over a
// temp folder. A new file and a changed one are named; a file it only read, a
// program's code and a package's files are not, a command that changed nothing
// names nothing, and what it prints stays as it was. A folder, or the room's folder
// itself, swapped for a link to one outside while the look reads it names nothing
// from there.
//
// On the page, against a real server whose synthetic model writes and then
// edits a file: one card under the answer, New, that opens the file beside the
// chat, whose Back to Files shows the files even with the Memory tab chosen
// before, and says so when the file has gone; on another device the card stands
// there without a way to open it.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createBashToolDefinition } from "@exxeta/exxperts-runtime";
import { chromium, type Page, type Request } from "playwright";
import { looksBelow, namingMadeFiles } from "../src/command-made-files.js";
import { MEMORY_TAB_LABEL } from "../../web-ui/src/memory-surface-copy.js";
import { agentsRoot, assert, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";
import { keepARoute } from "./smoke-keep-route.js";

const waitUntil = waitEvery(50);
const ROOM = "Harbour Plans";
let failure: unknown;

try {
	// Below a folder is looked at, unless the folder holds the person's home: a folder on another drive than the home is outside it.
	for (const [folder, home, rules, below] of [
		["D:\\Work", "C:\\Users\\ana", path.win32, true],
		["C:\\Users\\ana\\Work", "C:\\Users\\ana", path.win32, true],
		["C:\\Users", "C:\\Users\\ana", path.win32, false],
		["C:\\Users\\ana", "C:\\Users\\ana", path.win32, false],
		["/Users/ana/Work", "/Users/ana", path.posix, true],
		["/Volumes/Shared", "/Users/ana", path.posix, true],
		["/Users", "/Users/ana", path.posix, false],
		["/Users/..ana", "/Users/..ana/home", path.posix, false],
	] as const) assert(looksBelow(folder, home, rules) === below, `below ${folder} with the home at ${home} is ${below ? "" : "not "}looked at`);
	console.log("  ok  the folders below are looked at, unless the folder holds the person's home");
	if (process.platform !== "win32") {
		const folder = path.join(tempHome, "Commands");
		for (const sub of ["", "node_modules", "reports"]) fs.mkdirSync(path.join(folder, sub), { recursive: true });
		for (const name of ["kept.md", "changed.md"]) fs.writeFileSync(path.join(folder, name), "as it was");
		const bash = namingMadeFiles(createBashToolDefinition(folder) as any, folder, { off: () => null, notStarted: () => {} });
		const run = (command: string) => bash.execute("call", { command }, undefined, undefined, undefined as any) as Promise<{ content: { text: string }[]; details?: { madeFiles?: unknown } }>;
		const made = await run("cat kept.md; echo more >> changed.md; echo a > reports/plan.csv; echo b > script.py; echo c > node_modules/readme.md");
		assert(JSON.stringify(made.details?.madeFiles) === JSON.stringify([{ path: "changed.md", created: false }, { path: "reports/plan.csv", created: true }]), `a command's files are named, got ${JSON.stringify(made.details)}`);
		assert(made.content[0]!.text.trim() === "as it was", `its output stays as it was, got ${JSON.stringify(made.content)}`);
		const read = await run("cat kept.md changed.md");
		assert(read.details?.madeFiles === undefined, `a command that only reads names nothing, got ${JSON.stringify(read.details)}`);
		console.log("  ok  a command's result names the documents it made and changed, and nothing else");

		// Stop or Turn off while the folder is looked at before the command: the command never starts, and the record says
		// it never did, as for a Stop or a Turn off before it; a command nobody stopped or turned off still starts.
		const starts = { n: 0 };
		let off: string | null = null;
		const notStarted: string[] = [];
		const stand = namingMadeFiles({ ...(createBashToolDefinition(folder) as any), execute: async () => { starts.n += 1; return { content: [{ type: "text", text: "ran" }] }; } }, folder, { off: () => off, notStarted: (id) => notStarted.push(id) });
		const stop = new AbortController();
		const stopped = stand.execute("stopped", { command: "touch started.flag" }, stop.signal, undefined, undefined as any).then(() => "ran", (error: Error) => error.message);
		stop.abort();
		const said = await stopped;
		assert(starts.n === 0, `a command stopped during the look before it is never started, got ${starts.n} start(s)`);
		assert(said !== "ran" && notStarted.includes("stopped"), `the stopped command's result says it did not run, and its record too, got ${JSON.stringify({ said, notStarted })}`);
		const turnedOff = stand.execute("turned off", { command: "touch started.flag" }, new AbortController().signal, undefined, undefined as any).then(() => "ran", (error: Error) => error.message);
		off = "Commands are off in this room.";
		const saidOff = await turnedOff;
		assert(starts.n === 0, `a command turned off during the look before it is never started, got ${starts.n} start(s)`);
		assert(saidOff === off && notStarted.includes("turned off"), `the turned-off command says why, and its record that it never ran, got ${JSON.stringify({ saidOff, notStarted })}`);
		off = null;
		const runs = await stand.execute("not stopped", { command: "true" }, new AbortController().signal, undefined, undefined as any);
		assert(Number(starts.n) === 1 && (runs as { content: { text: string }[] }).content[0]!.text === "ran" && !notStarted.includes("not stopped"), "a command nobody stopped or turned off still starts");
		console.log("  ok  a Stop or a Turn off during the look before a command keeps the command from starting, and its record says so");

		// The look after a command lists a folder it found there; just then the folder is swapped for a link to one outside
		// the room's folder. What was read through the link names nothing; a file the command really made still is.
		const swapped = path.join(tempHome, "Swapped");
		const outside = path.join(tempHome, "Not granted");
		for (const sub of ["reports", "notes"]) fs.mkdirSync(path.join(swapped, sub), { recursive: true });
		fs.mkdirSync(outside, { recursive: true });
		fs.writeFileSync(path.join(outside, "payroll.csv"), "secret");
		const reports = path.join(swapped, "reports");
		let commandRan = false;
		const readdir = fsp.readdir;
		fsp.readdir = (async (at: string, options: unknown) => {
			if (commandRan && at === reports && !fs.lstatSync(reports).isSymbolicLink()) {
				fs.renameSync(reports, path.join(swapped, ".reports-before"));
				fs.symlinkSync(outside, reports);
			}
			return (readdir as (at: string, options: unknown) => Promise<unknown>)(at, options);
		}) as typeof fsp.readdir;
		try {
			const swapping = namingMadeFiles({ ...(createBashToolDefinition(swapped) as any), execute: async () => {
				fs.writeFileSync(path.join(swapped, "notes", "minutes.md"), "made");
				commandRan = true;
				return { content: [{ type: "text", text: "ran" }] };
			} }, swapped, { off: () => null, notStarted: () => {} });
			const named = (await swapping.execute("swap", { command: "true" }, new AbortController().signal, undefined, undefined as any)) as { details?: { madeFiles?: { path: string }[] } };
			assert(fs.lstatSync(reports).isSymbolicLink(), "the folder was swapped for a link while the look read it");
			const names = (named.details?.madeFiles ?? []).map((file) => file.path);
			assert(!names.some((name) => name.includes("payroll")), `nothing read through the link is named, got ${JSON.stringify(names)}`);
			assert(JSON.stringify(names) === JSON.stringify(["notes/minutes.md"]), `the file the command made is named, got ${JSON.stringify(names)}`);
		} finally {
			fsp.readdir = readdir;
		}
		console.log("  ok  a folder swapped for a link to one outside while the look reads it names nothing from there, and a made file still is");

		// The room's folder itself swapped for a link to one outside, just as the look after the command starts to read it.
		const root = path.join(tempHome, "Root swapped");
		fs.mkdirSync(root, { recursive: true });
		let rootCommandRan = false;
		fsp.readdir = (async (at: string, options: unknown) => {
			if (rootCommandRan && at === root && !fs.lstatSync(root).isSymbolicLink()) {
				fs.renameSync(root, path.join(tempHome, "Root before"));
				fs.symlinkSync(outside, root);
			}
			return (readdir as (at: string, options: unknown) => Promise<unknown>)(at, options);
		}) as typeof fsp.readdir;
		try {
			const swappingRoot = namingMadeFiles({ ...(createBashToolDefinition(root) as any), execute: async () => {
				rootCommandRan = true;
				return { content: [{ type: "text", text: "ran" }] };
			} }, root, { off: () => null, notStarted: () => {} });
			const named = (await swappingRoot.execute("swap root", { command: "true" }, new AbortController().signal, undefined, undefined as any)) as { details?: { madeFiles?: { path: string }[] } };
			assert(fs.lstatSync(root).isSymbolicLink(), "the room's folder was swapped for a link while the look read it");
			const names = (named.details?.madeFiles ?? []).map((file) => file.path);
			assert(names.length === 0, `nothing read through the swapped room folder is named, got ${JSON.stringify(names)}`);
		} finally {
			fsp.readdir = readdir;
		}
		console.log("  ok  the room's folder swapped for a link to one outside while the look reads it names nothing from there");
	}

	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("made files ui smoke: the page's part skipped (Chromium not installed)");
	} else {
		await startRoomStateServer();
		const folder = path.join(tempHome, "Harbour");
		fs.mkdirSync(folder);
		const { roomId } = await openRoom(ROOM, async (id) => {
			const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
			assert(saved.status === 200, `the room takes its folder, got ${saved.status}: ${JSON.stringify(saved.body)}`);
		});
		assert(fs.existsSync(path.join(agentsRoot, roomId)), "the room is on disk");
		const browser = await chromium.launch();
		try {
			const enter = async (page: Page) => {
				await page.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
				await page.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
			};
			const send = async (page: Page, text: string, answers: number) => {
				await page.locator(".composer-box textarea").first().fill(text);
				await page.locator("button.send-btn:not([disabled])").click({ timeout: 15_000 });
				await waitUntil(async () => (await page.getByText("Noted.", { exact: true }).count()) === answers && (await page.locator("button.send-btn").count()) === 1, `"${text}" is answered`, 30_000);
			};
			const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
			await keepARoute(page.context());
			await openAppHome(page, baseUrl);
			await enter(page);
			await send(page, 'CALL write {"path":"Opening plan.md","content":"Doors open at nine."}', 1);
			const cards = page.locator(".made-file");
			await cards.first().waitFor({ timeout: 10_000 });
			assert(JSON.stringify((await cards.allInnerTexts()).map((words) => words.split(/\s*\n\s*/))) === JSON.stringify([["Opening plan.md", "New"]]), `the written file has one card, New, got ${JSON.stringify(await cards.allInnerTexts())}`);
			await send(page, "Thanks.", 2);
			assert((await cards.count()) === 1, "an answer that made nothing has no card");
			// The panel left on its Memory tab: Back to Files from a file a card opened goes to the Files tab all the same.
			await page.locator(".attachments-entry").click();
			await page.locator(".attachments-browser .panel-tabs").getByRole("tab", { name: MEMORY_TAB_LABEL, exact: true }).click();
			await page.locator(".memory-panel").waitFor({ timeout: 10_000 });
			await cards.first().click();
			const panel = page.locator(".artifact-viewer");
			await panel.getByText("Doors open at nine.").waitFor({ timeout: 15_000 });
			assert((await panel.innerText()).includes("Opening plan.md"), "the file beside the chat carries its name");
			await panel.getByRole("button", { name: "Back to Files", exact: true }).click();
			await page.locator(".attachments-browser:not(.memory-panel)").waitFor({ timeout: 10_000 }).catch(() => { throw new Error("Back to Files, with the Memory tab chosen before, shows the Files tab"); });
			assert(await page.locator(".memory-panel").count() === 0, "Back to Files shows the files, not Memory");
			// A card's file found late never takes the panel from a file the person chose since.
			await send(page, 'CALL write {"path":"Seating.md","content":"Tables of ten."}', 3);
			let release = () => {};
			const releasing = new Promise<void>((resolve) => (release = resolve));
			let held: Request | null = null;
			const lookUp = (url: URL) => url.pathname.endsWith("/folder") && url.searchParams.has("path");
			await page.route(lookUp, async (route) => {
				if (held) return route.continue();
				held = route.request();
				await releasing;
				await route.continue();
			});
			await cards.nth(0).click();
			await waitUntil(async () => held !== null, "the first card's look-up is held", 10_000);
			await cards.nth(1).click();
			await panel.getByText("Tables of ten.").waitFor({ timeout: 15_000 });
			const finished = page.waitForEvent("requestfinished", (request) => request === held);
			release();
			await finished;
			await page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(done), 50)));
			assert(await panel.getByText("Tables of ten.").count() === 1 && await panel.getByText("Doors open at nine.").count() === 0, "the file chosen second stays, though the first card's look-up ended after it");
			await page.unroute(lookUp);
			// Two cards clicked before either file is found: the one clicked last opens, whichever is found first.
			const heldBoth: Array<{ request: Request; go: () => void }> = [];
			await page.route(lookUp, async (route) => {
				await new Promise<void>((go) => heldBoth.push({ request: route.request(), go }));
				await route.continue();
			});
			await cards.nth(1).click();
			await waitUntil(async () => heldBoth.length === 1, "the look-up of the card clicked first is held", 10_000);
			await cards.nth(0).click();
			await waitUntil(async () => heldBoth.length === 2, "the look-up of the card clicked last is held", 10_000);
			const foundFirst = page.waitForEvent("requestfinished", (request) => request === heldBoth[0]!.request);
			heldBoth[0]!.go();
			await foundFirst;
			heldBoth[1]!.go();
			await panel.getByText("Doors open at nine.").waitFor({ timeout: 15_000 }).catch(() => { throw new Error("the card clicked last opens, though the other card's file was found first"); });
			assert(await panel.getByText("Tables of ten.").count() === 0, "the file of the card clicked first is not shown");
			await page.unroute(lookUp);
			// A card clicked with the panel closed, the Files panel opened and closed while its file is looked up: the panel stays closed.
			await panel.getByRole("button", { name: "Back to Files", exact: true }).click();
			const files = page.locator(".attachments-browser:not(.memory-panel)");
			await files.getByRole("button", { name: "Close files", exact: true }).click();
			await files.waitFor({ state: "detached", timeout: 10_000 });
			let heldClosed: { request: Request; go: () => void } | null = null;
			// Only the card's look-up is held: the Files panel's own look-ups go on.
			await page.route(lookUp, async (route) => {
				if (heldClosed) return route.continue();
				await new Promise<void>((go) => (heldClosed = { request: route.request(), go }));
				await route.continue();
			});
			await cards.nth(1).click();
			await waitUntil(async () => heldClosed !== null, "the card's look-up is held", 10_000);
			await page.locator(".attachments-entry").click();
			await files.waitFor({ timeout: 10_000 });
			await files.getByRole("button", { name: "Close files", exact: true }).click();
			await files.waitFor({ state: "detached", timeout: 10_000 });
			const foundLate = page.waitForEvent("requestfinished", (request) => request === heldClosed!.request);
			heldClosed!.go();
			await foundLate;
			// Watched for three seconds after the look-up ends: well past the moment the page puts a found file on screen.
			const reopened = await page.locator(".artifact-viewer, .attachments-browser").first().waitFor({ timeout: 3_000 }).then(() => true, () => false);
			assert(!reopened, "the panel she closed stays closed when the card's file is found late");
			await page.unroute(lookUp);
			fs.renameSync(path.join(folder, "Opening plan.md"), path.join(folder, "Moved.md"));
			await cards.first().click();
			await page.getByText("That file couldn't be opened.", { exact: true }).waitFor({ timeout: 10_000 });
			console.log("  ok  a written file is a card under its answer, and a click opens it beside the chat, with Back to Files to the files, or says it can't be opened");

			const away = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
			await away.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
			await openAppHome(away, baseUrl);
			await page.context().close();
			await enter(away);
			await away.locator(".made-file").first().waitFor({ timeout: 15_000 });
			assert(await away.locator(".made-file").first().isDisabled(), "on another device the card offers no way to open the file");
			console.log("  ok  on another device the card stands there, without a way to open the file");
		} finally {
			await closeBrowser(browser);
		}
	}
	console.log("made-files-ui-smoke: OK");
} catch (error) {
	failure = error;
	console.error(`made-files-ui-smoke FAILED: ${(error as Error).message}`);
} finally {
	await stopRoomStateServer(failure);
}
process.exit(failure ? 1 : 0);
