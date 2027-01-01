// Archived rooms deleted for good from the page, one and several, against a
// real server with a real chat: the question names what goes, starts on the
// answer that keeps the room, and counts the files exxperts keeps for it, which
// go with it. Afterwards no file in the person's home holds a
// word of a deleted room, and no search finds one. A folder the person chose
// stays whole, as does everything of the rooms that stay. A paired phone is
// refused, and shown no such button.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { useScratchHome } from "./size-limit-setup.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("archived delete ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

// The runner keeps rooms' own folders off for every other smoke.
delete process.env.EXXPERTS_OWN_FOLDERS;
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-archived-delete-")));
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(home);
process.env.EXXPERTS_LOGIN_HOME = home;

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;

const ask = async (method: string, pathname: string, body?: unknown) => {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	return { status: response.status, body: (await response.json().catch(() => null)) as any };
};
/** Every file under the home that holds the words, in its name or in what it says. */
function holding(words: string, under = home): string[] {
	const found: string[] = [];
	for (const entry of fs.readdirSync(under, { withFileTypes: true })) {
		const at = path.join(under, entry.name);
		if (entry.name.includes(words)) found.push(path.relative(home, at)); // portability-ok: only shown in a failure
		if (entry.isDirectory()) found.push(...holding(words, at));
		else if (entry.isFile()) {
			// A file the server holds for a moment, as a lock, may go as it is read.
			let held: Buffer | null = null;
			try { held = fs.readFileSync(at); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
			if (held?.includes(words)) found.push(path.relative(home, at)); // portability-ok: only shown in a failure
		}
	}
	return found;
}

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const policies = await import("../src/persistent-room-workspace-policy.js");
	const jobs = await import("../src/room-jobs/jobs-store.js");
	const { addMemoryEntry } = await import("../src/memory-entries-api.js");
	const { REPO_ROOT } = await import("../src/server-install-root.js");
	const rooms = path.join(home, ".exxperts rooms");
	const make = (name: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	const [kestrel, heron, wren, linked, plover, owl] = ["Kestrel", "Heron", "Wren", "Linnet", "Plover", "Owl"].map(make);
	const word = (name: string) => `${name.toUpperCase()}WORD`;
	for (const [id, name] of [[kestrel, "Kestrel"], [heron, "Heron"], [wren, "Wren"], [linked, "Linnet"], [plover, "Plover"], [owl, "Owl"]] as const) {
		addMemoryEntry(id, { kind: "fact", text: `The code is ${word(name)}` });
		fs.writeFileSync(path.join(rooms, name, "plan.md"), `The plan with ${word(name)}\n`);
	}
	fs.mkdirSync(path.join(rooms, "Kestrel", "drafts"));
	fs.writeFileSync(path.join(rooms, "Kestrel", "drafts", "one.md"), `KESTRELWORD\n`);
	const job = jobs.createRoomJob({ roomId: kestrel, name: "Compare the venues", instructions: "Compare KESTRELWORD.", model: { provider: "p", id: "m" } as any });
	jobs.changeRoomJob(kestrel, job.id, (now) => ({ ...now, state: "done", result: "The report on KESTRELWORD.", endedAt: 50 }));
	// Heron works in a folder the person chose, with their files in it.
	const theirs = path.join(home, "Invoices");
	fs.mkdirSync(theirs);
	fs.writeFileSync(path.join(theirs, "mine.txt"), "HERONWORD in the person's own file\n");
	policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: heron, repoRoot: REPO_ROOT, root: theirs, workspaceAccessMode: "localFiles", source: "manual" }));
	// Owl works in Wren's folder: the person chose it there.
	policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: owl, repoRoot: REPO_ROOT, root: path.join(rooms, "Wren"), workspaceAccessMode: "localFiles", source: "manual" }));
	// Linnet's folder was moved by the person, with a link left in its place.
	fs.renameSync(path.join(rooms, "Linnet"), path.join(home, "Moved"));
	fs.symlinkSync(path.join(home, "Moved"), path.join(rooms, "Linnet"));
	const askFolder = path.join(appDir, "ask-your-rooms");
	fs.mkdirSync(askFolder, { recursive: true });
	const exchange = (id: string, words: string, sources: string[]) => ({ id, question: `What about ${id}?`, askedAt: Date.now(), state: "answered" as const, answer: words, sources, provider: "p" });
	fs.writeFileSync(path.join(askFolder, "chat.json"), JSON.stringify({ schemaVersion: 1, chatId: "c1", version: 3, rooms: "all", exchanges: [exchange("one", "It is KESTRELWORD.", [kestrel, owl]), exchange("two", "It is OWLWORD.", [owl])] }));

	// ── An answer on its way as its room is deleted ──
	const { startAskExchange, endAskExchange, dropAnswersCiting, clearAskChat, undoClearAskChat, readAskChat } = await import("../src/ask-chat-store.js");
	const store = path.join(home, "a-chat");
	const begun = [startAskExchange(store, "first", "all", "One?"), startAskExchange(store, "first", "all", "Two?"), startAskExchange(store, "first", "all", "Three?")].map((start) => (start.is === "started" ? start.exchangeId : assert.fail(start.is)));
	const answered = (sources: string[]) => ({ state: "answered" as const, answer: "Yes.", sources, provider: "p" });
	endAskExchange(store, "first", begun[0]!, answered(["a", "b"]));
	assert.equal(dropAnswersCiting(store, "a"), true);
	endAskExchange(store, "first", begun[1]!, answered(["a"]));
	endAskExchange(store, "first", begun[2]!, answered(["b"]));
	const questions = () => { const now = readAskChat(store); return now.state === "kept" ? now.chat.exchanges.map((each) => each.question) : now.state; };
	assert.deepEqual(questions(), ["Three?"]);
	const emptied = clearAskChat(store).chatId;
	dropAnswersCiting(store, "b");
	undoClearAskChat(store, emptied);
	assert.deepEqual(questions(), []);
	fs.rmSync(store, { recursive: true });
	row("an answer that comes after its room is gone isn't kept, and Undo of Clear chat brings none back");

	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", LOG_LEVEL: "warn" }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);

	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		// A real chat in Kestrel, with a file added to it, so that every trace a chat leaves is there.
		await page.goto(`${baseUrl}/#/room/${kestrel}`);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		gateway.words.push("I noted KESTRELWORD.");
		await page.locator("textarea").first().fill("Please keep KESTRELWORD in mind.");
		await sendFromBox(page);
		await waitForTurnSettled((pathname: string) => ask("GET", pathname), kestrel, "the answer has ended");
		assert.equal((await ask("POST", `/api/persistent-agents/${kestrel}/files`, { filename: "KESTRELWORD.txt", contentBase64: Buffer.from("KESTRELWORD").toString("base64") })).status, 200);
		assert.equal((await ask("POST", `/api/persistent-agents/${kestrel}/schedules`, { name: "Look at KESTRELWORD", type: "cron", schedule: "0 30 7 * * *", prompt: "KESTRELWORD", enabled: true })).status < 300, true);
		await page.goto(`${baseUrl}/#/rooms`);
		await waitUntil(async () => !(await ask("GET", "/api/persistent-agents")).body.some((one: any) => one.id === kestrel && one.runtime?.locked), "Kestrel was left");
		const archive = async (id: string) => {
			await waitUntil(async () => (await ask("POST", `/api/persistent-agents/${id}/archive`, { confirmation: `DELETE ${id}` })).status === 200, `${id} is archived`);
		};
		for (const id of [kestrel, heron, wren, linked, plover]) await archive(id);
		assert.ok(holding("KESTRELWORD").length >= 8, `[control] a chat, a note, a file, a job and a task left their words: ${holding("KESTRELWORD").join(", ")}`);
		assert.ok(JSON.stringify((await ask("GET", "/api/find?q=OWLWORD")).body).includes("OWLWORD"), "[control] the search finds a word of a room that stays");

		// ── A phone ──
		await ask("POST", "/api/remote/enable", {});
		const phone = await pairDevice(port, "Phone", "full");
		const refused = await remoteRequest(port, `/api/persistent-agents/${kestrel}/purge`, { method: "POST", headers: { "content-type": "application/json", cookie: phone.cookie }, body: JSON.stringify({ confirmation: `DELETE ${kestrel} FOREVER`, withOwnFolder: true }) });
		assert.equal(refused.status, 403, refused.body);
		const counted = await remoteRequest(port, `/api/persistent-agents/${kestrel}/lifecycle-counts`, { headers: { cookie: phone.cookie } });
		assert.ok(!counted.body.includes("ownFolder"), "a phone is not told of the folder to delete");
		assert.ok(fs.existsSync(path.join(agentsRoot, kestrel)));
		const onPhone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
		await onPhone.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
		const phonePage = await onPhone.newPage();
		await openAppHome(phonePage, baseUrl);
		await phonePage.locator(".archived-rooms-summary").click();
		await phonePage.locator(".archived-room-main").first().click();
		await phonePage.locator(".archived-room-row").getByRole("button", { name: "Restore" }).waitFor();
		assert.equal(await phonePage.getByRole("button", { name: /Delete forever|Select/ }).count(), 0, "a phone is offered no delete");
		await onPhone.close();
		row("a paired phone is refused and offered neither Delete forever nor Select, and still restores");

		// ── One, on All rooms ──
		await page.reload();
		await page.getByRole("heading", { level: 1, name: "All rooms" }).waitFor({ timeout: 30_000 });
		const question = page.getByRole("alertdialog");
		const section = page.getByRole("region", { name: "Archived rooms" });
		await section.locator(".archived-rooms-summary").click();
		const kestrels = section.locator(`.archived-room-row[data-room-id="${kestrel}"]`), one = kestrels.getByRole("button", { name: "Delete forever" });
		await kestrels.locator(".archived-room-main").click();
		await one.click();
		await question.waitFor();
		const said = await question.innerText();
		for (const part of ["Delete Kestrel forever?", /1 note, 1 conversation, 1 job, 1 scheduled task and 3 files are deleted\./, "Answers in Ask your rooms that used its notes go too.", "A folder you chose yourself is not touched.", "This cannot be undone."]) assert.ok(typeof part === "string" ? said.includes(part) : part.test(said), `the question says ${part}: ${said}`);
		assert.equal(await question.getByRole("checkbox").count(), 0, "it asks one thing");
		assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Keep it");
		await page.keyboard.press("Enter");
		await question.waitFor({ state: "detached" });
		assert.ok(fs.existsSync(path.join(agentsRoot, kestrel)), "a second Enter keeps the room");
		await one.click();
		await question.getByRole("button", { name: "Delete forever" }).click();
		await page.getByText("Kestrel was deleted from this machine.").waitFor({ timeout: 15_000 });
		await waitUntil(() => !fs.readdirSync(rooms).some((name) => name.startsWith(".deleted-")), "the folder's files are gone");
		assert.ok(!fs.existsSync(path.join(rooms, "Kestrel")));
		assert.deepEqual(holding("KESTRELWORD"), [], "no file holds a word of the deleted room");
		for (const pathname of ["/api/find?q=KESTRELWORD", "/api/home", "/api/memory/ask/chat"]) {
			const answer = await ask("GET", pathname);
			const { q: _q, query: _query, ...rest } = (answer.body ?? {}) as Record<string, unknown>;
			assert.ok(!JSON.stringify(rest).includes("KESTRELWORD"), `${pathname} still tells of the deleted room`);
		}
		const chat = fs.readFileSync(path.join(askFolder, "chat.json"), "utf8");
		assert.ok(chat.includes("OWLWORD") && !chat.includes("KESTRELWORD"), "only the answer that used the room is gone");
		// What the page itself keeps, over a reload too.
		assert.equal(await page.evaluate(async () => {
			const held = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.body.innerText];
			for (const { name } of await indexedDB.databases()) {
				const db = await new Promise<IDBDatabase>((resolve, reject) => { const open = indexedDB.open(name!); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
				for (const store of db.objectStoreNames) held.push(JSON.stringify(await new Promise((resolve, reject) => { const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => resolve(all.result); all.onerror = () => reject(all.error); })));
				db.close();
			}
			return held.some((words) => words.includes("KESTRELWORD"));
		}), false, "the page keeps no word of the deleted room");
		row("one room, from its row on All rooms: the question says what goes, a second Enter keeps it, and nothing of it is left on the disk or in any search");

		// ── Several, on All rooms ──
		await section.getByRole("button", { name: "Select" }).click();
		const go = section.getByRole("button", { name: "Delete forever" });
		assert.equal(await go.isDisabled(), true, "nothing picked, nothing to delete");
		await page.keyboard.press("Escape");
		await section.getByRole("button", { name: "Select" }).click();
		await section.getByRole("checkbox", { name: "All", exact: true }).check();
		await section.getByText("4 selected").waitFor();
		await section.getByRole("checkbox", { name: /^Plover/ }).uncheck();
		await section.getByText("3 selected").waitFor();
		await go.click();
		const three = await question.innerText();
		assert.ok(three.startsWith("Delete 3 rooms forever?"), three);
		for (const name of ["Heron", "Wren", "Linnet"]) assert.ok(three.includes(name), three);
		assert.ok(three.includes("3 notes") && !three.includes("Plover"), three);
		// Only Heron's goes: Owl works in Wren's, and a link stands in Linnet's place.
		assert.match(three, /\b1 file\b/, three);
		await question.getByRole("button", { name: "Delete forever" }).click();
		await section.getByText("3 rooms were deleted from this machine.").waitFor({ timeout: 15_000 });
		assert.deepEqual(fs.readdirSync(rooms).filter((name) => !name.startsWith(".deleted-")).sort(), ["Linnet", "Owl", "Plover", "Wren"]);
		assert.deepEqual(holding("HERONWORD"), [path.join("Invoices", "mine.txt")], "the person's own folder is whole, and nothing else of Heron is left");
		assert.deepEqual(holding("WRENWORD"), [path.join(".exxperts rooms", "Wren", "plan.md")], "a folder another room was given stays");
		assert.deepEqual(holding("LINNETWORD"), [path.join("Moved", "plan.md")], "a folder the person moved stays");
		row("several rooms at once, with one question; a folder the person chose, one another room works in and one they moved stay whole");

		// ── Its files with it, and nothing of another room ──
		await section.locator(".archived-room-main", { hasText: "Plover" }).click();
		await section.getByRole("button", { name: "Delete forever" }).click();
		await question.getByRole("button", { name: "Delete forever" }).click();
		await section.getByText("Plover was deleted from this machine.").waitFor({ timeout: 15_000 });
		assert.deepEqual(holding("PLOVERWORD"), []);
		assert.ok(holding("OWLWORD").length >= 3 && JSON.stringify((await ask("GET", "/api/find?q=OWLWORD")).body).includes(owl), "the room that stays has everything");
		row("the files exxperts kept for it go with the room, and the room that stays lost nothing");
		// ── From the room's own settings ──
		const sidebar = page.locator(".rooms-sidebar");
		await sidebar.locator(`[data-room="${owl}"]`).hover();
		await sidebar.getByRole("button", { name: "More for Owl" }).click();
		await page.getByRole("menuitem", { name: "Room settings" }).click();
		const settings = page.getByRole("dialog");
		await settings.getByText("Archive or delete").first().click();
		await waitUntil(async () => /1 note/.test(await settings.innerText()), "the settings counted what the room holds");
		await settings.getByRole("button", { name: /^Delete( room)?$/ }).click();
		const own = await question.innerText();
		// Owl works in Wren's folder, which its person chose, and still has what was kept for it.
		for (const part of ["Delete Owl?", "The folder you linked is not touched."]) assert.ok(own.includes(part), own);
		assert.match(own, /\b1 file\b/, own);
		await question.getByRole("button", { name: "Cancel" }).click();
		row("the room's own settings ask the same, and name a linked folder only where there is one");
		await context.close();
	} finally {
		await browser.close();
	}
	console.log("archived delete ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
