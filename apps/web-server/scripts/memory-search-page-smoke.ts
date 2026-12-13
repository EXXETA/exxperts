// Searching memory, against a real spawned server with a synthetic model:
// rows 1, 4 and 6 through the search route (GET /api/memory/search), row 7 in
// the browser at desktop and phone width:
//
// 1. a word two rooms hold finds one hit in each, naming the room, the heading
//    above the line and the line, whatever the word's case;
// 4. a word no room holds finds nothing;
// 6. a comment line in memory is never found, while the same word on a plain
//    line in another room is;
// 7. a room's "Search notes" keeps only the notes that match, under
//    their topics and in their order, and clearing it brings them all back.
//
// Each room's memory is written into its memory file before the server
// starts, as a person's hand edit would be.
// Run: npm run smokes -- memory-search-page   (or tsx this file)
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { OPEN_EVERY_TOPIC, openNote, searchBox, toMemory } from "./memory-panel-smoke-parts.js";
import { noteRowMeta } from "../../web-ui/src/memory-surface-copy.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory search page smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const waitUntil = waitEvery(100, 15_000);
const smokeStart = Date.now();
const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-memory-search-page-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

// A word no room holds.
const NO_MATCH_WORD = "zanzibarite";

// --- The rooms and what they remember -------------------------------------------------
// Topic, then its notes as the file holds them. The page shows a note without its "- ".
type Topic = { title: string; notes: string[] };
const HARBOUR = "Harbour Room";
/** The email every seeded note came from; its words appear in no search. */
const SOURCE = "Supplier Desk";
const VALLEY = "Valley Room";
const QUIET = "Quiet Room";
// A comment a person wrote into Harbour's memory: its word is on a plain line only in Valley.
const HAND_COMMENT = "<!-- Ultramarine is the draft code name, not a note. -->";
const MEMORY: Record<string, Topic[]> = {
	[HARBOUR]: [
		{ title: "Field trips", notes: ["- The Quokka survey starts in April.", "- Pack binoculars for the survey."] },
		{ title: "Budget", notes: ["- Ferry tickets cost forty francs.", "- The hotel is paid."] },
	],
	[VALLEY]: [
		{ title: "Travel", notes: ["- Book the QUOKKA ferry early.", "- Pack a rain jacket."] },
		{ title: "Paint", notes: ["- The ultramarine paint is in the shed."] },
		{ title: "Errands", notes: ["- Buy stamps.", "- The ferry timetable is on the fridge."] },
	],
	[QUIET]: [
		{ title: "Garden", notes: ["- Water the tomatoes."] },
	],
};
const shownNote = (line: string) => line.replace(/^- /, "");

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let browser: Browser | undefined;
const failed: string[] = [];

try {
	// A synthetic model the rooms are set to; searching never calls it.
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${await freePort()}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } },
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-memory-search" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const roomIds: Record<string, string> = {};
	let noteId = 100;
	for (const [name, topics] of Object.entries(MEMORY)) {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
		roomIds[name] = agentId;
		// The room's memory file keeps the scaffold's Chronos and takes these notes as its lasting memory.
		const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
		const chronos = /^## Chronos[\s\S]*?(?=^## )/m.exec(fs.readFileSync(l1bPath, "utf-8"))?.[0] ?? "";
		const deep = [
			"## Deep Memory", "", "<!-- entries: next=900 -->", "",
			...(name === HARBOUR ? [HAND_COMMENT, ""] : []),
			// Each note says it came from an email, so the notes pane draws a whole line of where it came from.
			...topics.flatMap((topic) => [`### ${topic.title}`, "", ...topic.notes.flatMap((line) => [`<!-- e: id=m-0${noteId++} kind=fact saved=2026-09-01 learned=2026-09-03 origin=email source="${SOURCE}" -->`, line, ""])]),
			"## Active Items", "",
			"## Recent Context", "",
		].join("\n");
		fs.writeFileSync(l1bPath, `<!-- exxeta:l1b schema_version=1 -->\n\n${chronos}${deep}\n`, "utf-8");
		// Notes from before show only once the room's older memory was updated (memory-summaries-to-notes.ts): these rooms were.
		fs.mkdirSync(path.join(agentsRoot, agentId, "runtime"), { recursive: true });
		fs.writeFileSync(path.join(agentsRoot, agentId, "runtime", "summaries-to-notes.json"), `${JSON.stringify({ schemaVersion: 2, done: true })}\n`);
	}

	const env = smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv;
	delete env.EXXPERTS_SERVER_BUNDLE;
	// The spawned process is the server itself, not tsx's CLI wrapper around it.
	server = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 60_000);
	console.log(`  server up (${seconds(smokeStart)})`);

	// What's new opens over Home after its own reads; every window here has seen this version's.
	const whatsNewVersion = String((await (await authedFetch(`${baseUrl}/api/whats-new`)).json()).version ?? "");
	assert(whatsNewVersion, "the server names its version for What's new");

	browser = await chromium.launch();
	const signedIn = async (device: BrowserContextOptions): Promise<Page> => {
		const ctx = await browser!.newContext(device);
		await ctx.addInitScript(OPEN_EVERY_TOPIC);
		await ctx.addInitScript((version) => {
			try { localStorage.setItem("exxperts.whats-new-seen", version); } catch {}
		}, whatsNewVersion);
		const page = await ctx.newPage();
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
		return page;
	};

	/** The hits the search route answers for these words, each as "room · heading | line", in its order. */
	const hitsFor = async (words: string): Promise<string[]> => {
		const answer = await authedFetch(`${baseUrl}/api/memory/search?q=${encodeURIComponent(words)}`);
		assert(answer.ok, `the search for "${words}" answers, got ${answer.status}`);
		return ((await answer.json()).hits as Array<{ room: string; area: string; snippet: string }>).map((one) => hit(one.room, one.area, one.snippet));
	};
	const hit = (room: string, heading: string, line: string) => `${room} · ${heading} | ${line}`;
	const hitsAre = async (words: string, expected: string[], what: string) => {
		const got = [...await hitsFor(words)].sort(), want = [...expected].sort();
		assert(JSON.stringify(got) === JSON.stringify(want), `${what}: the search answers ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	};

	/** The notes a room's Memory tab shows, topic by topic, in order. */
	const shownNotes = async (page: Page): Promise<Topic[]> => {
		const topics = page.locator(".memory-panel .note-topic:not(.note-archive-fold)");
		const out: Topic[] = [];
		for (let i = 0; i < await topics.count(); i++) {
			const topic = topics.nth(i);
			const notes = topic.locator(".memory-entry-text");
			const texts: string[] = [];
			for (let n = 0; n < await notes.count(); n++) texts.push((await notes.nth(n).innerText()).trim());
			out.push({ title: (await topic.locator(".note-topic-name").innerText()).trim(), notes: texts });
		}
		return out;
	};
	const notesAre = async (page: Page, expected: Topic[], what: string) => {
		const want = JSON.stringify(expected);
		try {
			await waitUntil(async () => JSON.stringify(await shownNotes(page)) === want, what, 10_000);
		} catch {
			throw new Error(`${what}: the notes pane shows ${JSON.stringify(await shownNotes(page))}, not ${want}`);
		}
	};
	const shownTopics = (topics: Topic[]): Topic[] => topics.map((topic) => ({ title: topic.title, notes: topic.notes.map(shownNote) }));

	const row = async (name: string, body: () => Promise<void>) => {
		const rowStart = Date.now();
		try {
			await body();
			console.log(`  ok  ${name} (${seconds(rowStart)})`);
		} catch (error) {
			const message = (error as Error).message.split("\n")[0].slice(0, 500);
			failed.push(`${name}: ${message}`);
			console.log(`  FAIL ${name}: ${message}`);
		}
	};

	const quokkaHits = [
		hit(HARBOUR, "Field trips", "- The Quokka survey starts in April."),
		hit(VALLEY, "Travel", "- Book the QUOKKA ferry early."),
	];

	/** Row 7: the room's Memory tab filters its notes in place, and clearing it shows every note again. */
	const rowNotesFilter = async (page: Page) => {
		// Into the room by its door on All rooms, then its panel's Memory tab, as a person goes.
		await page.goto("about:blank");
		await page.goto(`${baseUrl}/#/rooms`);
		await page.locator(".persistent-agent-card").filter({ hasText: VALLEY }).getByRole("link").click();
		await page.locator(".attachments-entry").click();
		await page.locator(".attachments-browser").first().waitFor({ timeout: 15_000 });
		await toMemory(page);
		await page.locator(".memory-panel .note").first().waitFor({ timeout: 15_000 });
		const all = shownTopics(MEMORY[VALLEY]);
		await notesAre(page, all, "the room's notes pane shows every note before a search");
		// An open note says where it came from and when, in one line that is cut short before it runs on.
		const line = (await openNote(page, all[0].notes[0])).locator(".note-from");
		const want = noteRowMeta({ kind: "Fact", saved: "2026-09-01", learned: "2026-09-03", origin: "email", source: SOURCE });
		const drawn = (await line.textContent() ?? "").replace(/\u00a0/g, " ");
		if (drawn !== want) throw new Error(`a note's line reads "${drawn}", not "${want}"`);
		const lines = await line.evaluate((element) => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)));
		if (lines !== 1) throw new Error(`where a note came from takes ${lines} lines, not one`);
		await page.keyboard.press("Escape");
		const box = await searchBox(page);
		await box.fill("Ferry");
		await notesAre(page, [
			{ title: "Travel", notes: ["Book the QUOKKA ferry early."] },
			{ title: "Errands", notes: ["The ferry timetable is on the fridge."] },
		], `a search for "Ferry" keeps only the notes that hold it, under their topics`);
		await box.fill("");
		await notesAre(page, all, "clearing the search brings every note back, in its place");
	};

	// --- The search route ------------------------------------------------------------------
	await row("1. a word two rooms hold finds one hit in each, with the room, the heading and the line, whatever its case", async () => {
		for (const typed of ["quokka", "QuOkKa"]) await hitsAre(typed, quokkaHits, `"${typed}" finds one hit in each room that holds it`);
	});
	await row("4. a word no room holds finds nothing", () => hitsAre(NO_MATCH_WORD, [], "a word no room holds"));
	await row("6. a comment line in memory is never found; the same word on a plain line is", async () => {
		await hitsAre("ultramarine", [hit(VALLEY, "Paint", "- The ultramarine paint is in the shed.")], "\"ultramarine\" finds Valley's note and not Harbour's comment");
		// The notes' own marks are comment lines too.
		await hitsAre("kind=fact", [], "\"kind=fact\", only in comment lines");
	});

	// --- Desktop ------------------------------------------------------------------------
	const desktop = await signedIn({ viewport: { width: 1280, height: 900 } });
	await row("7. desktop: a room's notes search keeps the matching notes in their places, and clearing it brings them all back", () => rowNotesFilter(desktop));
	await closeContext(desktop.context());

	// --- Phone ----------------------------------------------------------------------------
	const phone = await signedIn({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	await row("7. phone: a room's notes search keeps the matching notes in their places, and clearing it brings them all back", () => rowNotesFilter(phone));
	await closeContext(phone.context());

	if (failed.length) throw new Error(`${failed.length} row(s) failed:\n- ${failed.join("\n- ")}`);
	console.log(`memory-search-page smoke: ok (${seconds(smokeStart)})`);
} catch (error) {
	console.error(serverOutput.join("").split("\n").filter((line) => !line.includes("token=")).join("\n").slice(-4000));
	throw error;
} finally {
	try { if (browser) await closeBrowser(browser); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
