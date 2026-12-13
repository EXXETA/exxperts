// Memorize's saved screen, as a person drives it in the page: after a save
// that added notes, the screen lists each note it added with its own Pin, in
// the words memory holds now: a later conversation of the same update that
// reworded one shows the new words, and one it closed is not offered.
// No note the update added is pinned by itself, a must-keep marker included;
// one click on Pin pins that note alone, its file keeping the day, and its row
// then says it is pinned (a shared server, the one place Memorize stays, never
// shows who pinned a note or when); Undo, which would take back only the rest
// of the save, goes.
// The same at desktop width and at phone width.
// Offline: one synthetic provider.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { SAVED_ADDED_NOTES_HEADING } from "../../web-ui/src/memory-v2-copy.js";
import { keptLine } from "../../web-ui/src/memory-surface-copy.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory saved pin smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-pin-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "fake-claude", model: "claude-fake" };
const FIRST_READ = "## Absorb assessment\n\nI found 1 Recent Context entries. Here is the proposed direction.\n\n### What to remember\n\n- The venue plan.\n\n### What to forget\n\n- The small talk.\n\n### What changes in stable memory\n\n- Deep Memory: the venue plan.\n- Active Items: the venue booking.\n\n### Needs your judgment\n\n- None\n";
// The fold adds two notes: one the page marked must-keep, as her remember request would, and one plain.
const KEPT_LINE = "The Lueneburg venue holds two hundred.";
const PLAIN_LINE = "The deposit is paid in June.";
const ITEM_LINE = "Book the Lueneburg venue.";
// The second conversation rewords the deposit note and closes the booking item the first one added.
const REWORDED_LINE = "The deposit is paid in July.";
const fence = (narrative: string, ops: unknown[]) => `${narrative}\n\n\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\`\n`;
const FOLD = fence("Three things to keep.", [{ op: "add", topic: "Venue", kind: "fact", text: `- **must-keep** ${KEPT_LINE}` }, { op: "add", topic: "Venue", kind: "fact", text: `- ${PLAIN_LINE}` }, { op: "add", topic: "Active Items", kind: "item", text: `- ${ITEM_LINE}` }]);
/** The id the fold prompt lists for the note whose line holds `words`. */
function idIn(prompt: string, words: string): string {
	for (const match of prompt.matchAll(/\[(m-\d{4})[^\]]*\]\s*([^\n]*)/g)) if (match[2].includes(words)) return match[1];
	throw new Error(`the fold prompt lists no note with "${words}"`);
}

function replyFor(prompt: string): string {
	if (prompt.includes("## Task: Compact Initial Assessment")) return FIRST_READ;
	if (prompt.includes("## Task: Fold This Session Into Memory") && prompt.includes("Session being folded: RC-0002")) return fence("The deposit moved, and the venue is booked.", [{ op: "update", id: idIn(prompt, PLAIN_LINE), text: `- ${REWORDED_LINE}` }, { op: "close", id: idIn(prompt, ITEM_LINE) }]);
	if (prompt.includes("## Task: Fold This Session Into Memory")) return FOLD;
	if (prompt.includes("Answer with the one title")) return "Venue";
	return "Answer from claude-fake.";
}

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

const providers = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const words = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(words).join("\n") : value && typeof value === "object" ? words((value as { text?: unknown; content?: unknown }).text ?? (value as { content?: unknown }).content) : "";
		const text = replyFor(`${words(body.system)}\n${words(body.messages)}`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: String(body.model), content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
		sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
		sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
	const providerPort = (providers.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const { parseMemoryDocument } = await import("../src/memory-entries.js");
	/** A room with one remembered conversation waiting for Memorize. */
	const createRoom = (name: string) => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: MODEL, memory: MODEL });
		const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
		const text = fs.readFileSync(l1bPath, "utf-8");
		const recent = /^##\s+Recent Context\s*$/m.exec(text)!;
		const page = ["### RC-0001 | CLOSED | 2026-09-11 | The venue plan", "", "**Session arc:** We settled the venue.", "", "**Body:**", `- **must-keep** ${KEPT_LINE}`, `- ${PLAIN_LINE}`, `- ${ITEM_LINE}`, "", "**Parked:**", "None", ""].join("\n");
		const later = ["### RC-0002 | CLOSED | 2026-09-12 | The deposit moved", "", "**Session arc:** The deposit moved and the venue is booked.", "", "**Body:**", `- ${REWORDED_LINE}`, "- The venue is booked.", "", "**Parked:**", "None", ""].join("\n");
		fs.writeFileSync(l1bPath, `${text.slice(0, recent.index + recent[0].length)}\n\n${page}\n${later}\n`, "utf-8");
		return { agentId, l1bPath };
	};
	const rooms = { desktop: createRoom("Desk Pin Room"), phone: createRoom("Phone Pin Room") };
	const noteOf = (l1bPath: string, words: string) => parseMemoryDocument(fs.readFileSync(l1bPath, "utf-8")).topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes(words));

	// A shared server, the one place Memorize stays (the desktop learns from the chat).
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	}, { shared: true });
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = await chromium.launch();
	try {
		for (const [width, room, name] of [[1280, rooms.desktop, "Desk Pin Room"], [390, rooms.phone, "Phone Pin Room"]] as const) {
			const page: Page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.waitForLoadState("networkidle");
			const dismiss = page.locator(".whats-new-close");
			if (await dismiss.count()) await dismiss.click();
			await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("button", { name: "Maintain", exact: true }).click({ timeout: 20_000 });
			await page.locator(".maintain-action").filter({ hasText: "Memorize" }).first().click();
			const memorize = page.locator('[aria-label="Memory absorption workflow"]');
			await memorize.getByRole("button", { name: "Continue →" }).click({ timeout: 30_000 });
			const save = memorize.getByRole("button", { name: /^Save (to memory|over the budget)$/ });
			await waitUntil(async () => (await save.count()) === 1 && (await save.isEnabled()), `${width}: the update reaches its card`, 90_000);
			await save.click();
			await page.getByRole("dialog").filter({ hasText: `Save these notes to ${name}'s memory?` }).getByRole("button", { name: "Save", exact: true }).click({ timeout: 10_000 });

			// The saved screen lists the two notes it added that memory still holds, each with Pin, in their words now; neither is
			// pinned by itself, the must-keep one included, and the item the later conversation closed is not offered.
			const added = memorize.getByRole("region", { name: SAVED_ADDED_NOTES_HEADING });
			await added.getByRole("heading", { name: SAVED_ADDED_NOTES_HEADING }).waitFor({ timeout: 30_000 });
			const rowOf = (words: string) => added.getByRole("listitem").filter({ hasText: words });
			const rows = await added.getByRole("listitem").allInnerTexts();
			assert(rows.length === 2, `${width}: the saved screen lists the two notes it added that memory holds, got ${JSON.stringify(rows)}`);
			assert(!rows.some((row) => row.includes(PLAIN_LINE)) && !rows.some((row) => row.includes(ITEM_LINE)), `${width}: no row shows words memory no longer holds, got ${JSON.stringify(rows)}`);
			const undo = memorize.getByRole("button", { name: "Undo", exact: true });
			assert(await undo.count() === 1, `${width}: before a Pin, Undo is offered`);
			for (const words of [KEPT_LINE, REWORDED_LINE]) {
				assert(await rowOf(words).getByRole("button", { name: "Pin", exact: true }).count() === 1, `${width}: "${words}" has its own Pin`);
				const note = noteOf(room.l1bPath, words);
				assert(note && !note.pinned && note.pinnedOn === undefined && note.origin !== "you", `${width}: "${words}" is saved unpinned and not hers, got ${JSON.stringify(note)}`);
			}

			// Pin is a finger's height at a phone's width, and where the rows sit is measured before the Pin, to show nothing moves.
			const pinHeight = (await rowOf(KEPT_LINE).getByRole("button", { name: "Pin", exact: true }).boundingBox())!.height;
			assert(width > 760 || pinHeight >= 44, `${width}: Pin is a finger's height, got ${pinHeight}px`);
			const rowBoxes = async () => Promise.all([KEPT_LINE, REWORDED_LINE].map(async (words) => (await rowOf(words).boundingBox())!));
			const boxesBefore = await rowBoxes();

			// Pin on one row pins that note alone, and the row says it is pinned: a shared server never shows a page who
			// pinned a note or when (memory-entries-api.ts), though the file keeps the day.
			await rowOf(KEPT_LINE).getByRole("button", { name: "Pin", exact: true }).click();
			// The day her Pin is kept on, as the server stamps it.
			const day = new Date().toISOString().slice(0, 10);
			const kept = keptLine({});
			await rowOf(KEPT_LINE).getByText(kept, { exact: false }).waitFor({ timeout: 10_000 });
			assert(await rowOf(KEPT_LINE).getByRole("button", { name: "Pin", exact: true }).count() === 0, `${width}: a pinned row offers no Pin`);
			const pinned = noteOf(room.l1bPath, KEPT_LINE);
			assert(pinned?.pinned && pinned.pinnedOn === day, `${width}: Pin pins that note, on today's day, got ${JSON.stringify(pinned)}`);
			const other = noteOf(room.l1bPath, REWORDED_LINE);
			assert(other && !other.pinned && await rowOf(REWORDED_LINE).getByRole("button", { name: "Pin", exact: true }).count() === 1, `${width}: the other note stays unpinned, its Pin still offered, got ${JSON.stringify(other)}`);
			assert(await undo.count() === 0, `${width}: after a Pin, Undo, which would take back only the rest of the save, is not offered`);
			const boxesAfter = await rowBoxes();
			assert(boxesAfter.every((box, i) => Math.abs(box.x - boxesBefore[i].x) < 1 && Math.abs(box.y - boxesBefore[i].y) < 1 && Math.abs(box.height - boxesBefore[i].height) < 1), `${width}: pinning a row moves no row, got ${JSON.stringify([boxesBefore, boxesAfter])}`);
			// Nothing around the rows has scrolled sideways, or could: no box is wider inside than it shows.
			const sideways = await added.evaluate((el) => { const moved: string[] = []; for (let n: Element | null = el; n; n = n.parentElement) if (n.scrollLeft !== 0 || n.scrollWidth > n.clientWidth) moved.push(`${n.tagName}.${n.className}: ${n.scrollLeft}, ${n.scrollWidth}/${n.clientWidth}`); return moved; });
			assert(sideways.length === 0, `${width}: after a Pin nothing has scrolled sideways, or can, got ${JSON.stringify(sideways)}`);
			const keptLines = await rowOf(KEPT_LINE).getByText(kept, { exact: true }).evaluate((el) => el.getClientRects().length);
			assert(keptLines === 1, `${width}: "${kept}" stays on one line, got ${keptLines} lines`);
			const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
			assert(overflow <= 0, `${width}: the saved screen does not scroll sideways, got ${overflow}px`);
			console.log(`  ok  at ${width}px, Memorize's saved screen lists the notes it added in their words now, none pinned by itself, and Pin pins one, which then reads "${kept}"`);
			await page.context().close();
		}
	} finally {
		await browser.close();
	}
	console.log("memory saved pin smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-4000));
	throw error;
} finally {
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
