// "That stays between us", a message after the note was written, in the real page: the room knows before it answers that
// the app takes the note back, so it never says that it stays; the chat's line then says that it is gone without
// repeating the matter, and brings it back when pressed. Offline: the stand-in answers on this computer.
// Run: tsx this file; CONFIDENCE_SHOTS=<folder> keeps pictures
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { MEMORY_UPDATED, TOLD_IN_CONFIDENCE } from "../../web-ui/src/memory-panel-words.js";
import { startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("told in confidence ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(100, 30_000);
const lastSent = () => model.roomRequests.at(-1)!.body;
const shots = process.env.CONFIDENCE_SHOTS;
const FIRM = "My cousin Anselm might leave the firm.", SECTION = "## Told in confidence";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "told-in-confidence-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "synthetic-model", contextWindow: 200_000 }] });
model.replyFor = ({ prompt }) => {
	const ref = /^\[(M\d+)[^\]]*\] My cousin Anselm/m.exec(prompt)?.[1];
	return `\`\`\`json\n${JSON.stringify({ ops: ref ? [{ op: "add", topic: "Family", text: "Cousin Anselm might leave their firm.", sources: [ref] }] : [] })}\n\`\`\``;
};
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, baseUrl, 60_000);
	const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Harbor", userName: "Anna" }) });
	const room = (await made.json() as any).agent.id;
	const memory = path.join(appDir, "personalized-agents", room, "L1b", "current.md");
	const noted = () => fs.readFileSync(memory, "utf8").includes("Anselm");
	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const news = page.locator(".whats-new-close");
	await news.waitFor({ timeout: 3_000 }).then(() => news.click(), () => undefined);
	await page.locator(".rooms-sidebar-row").filter({ hasText: "Harbor" }).click();
	const box = page.getByPlaceholder("Ask Harbor");
	const say = async (text: string, answer: string) => {
		model.roomAnswer = answer;
		await box.fill(text);
		await box.press("Enter");
		await page!.getByRole("main").getByText(answer).waitFor();
		await waitUntil(async () => (await page!.getByRole("button", { name: /^Stop/ }).count()) === 0, "the answer ends");
	};
	await say(FIRM, "Noted, thanks for telling me.");
	assert(!lastSent().includes(SECTION), "a plain fact is told as one");
	await authedFetch(`${baseUrl}/api/persistent-agents/${room}/memory/learning`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
	await waitUntil(noted, "the note is written");
	const line = page.locator(".learned-line").first();
	await waitUntil(async () => (await line.innerText()).trim() === MEMORY_UPDATED, "the line says that memory was updated");
	await say("That stays between us.", "Of course, that stays between us and isn't in my notes.");
	assert(lastSent().includes(SECTION), "the room knows before it answers that the note goes back");
	await waitUntil(() => !noted(), "the note is gone, with no press");
	await line.filter({ hasText: TOLD_IN_CONFIDENCE }).waitFor();
	assert(!/Anselm|Undone/.test(await line.innerText()), `the line doesn't repeat it, got ${await line.innerText()}`);
	if (shots) {
		fs.mkdirSync(shots, { recursive: true });
		for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) for (const colorScheme of ["light", "dark"] as const) {
			await page.setViewportSize(viewport);
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(400);
			await page.screenshot({ path: path.join(shots, `line-${size}-${colorScheme}.png`) });
		}
		await page.setViewportSize({ width: 1440, height: 900 });
	}
	await say("How are you?", "Fine, thanks.");
	assert(lastSent().lastIndexOf("# Room state") > lastSent().lastIndexOf(SECTION), "the next message is told of as any other");
	await line.locator(".learned-line-head").click();
	await page.locator(".memory-change").first().getByRole("button", { name: /^Put back/ }).click();
	await waitUntil(noted, "Put back brings the note back");
	await waitUntil(async () => (await line.innerText()).trim() === MEMORY_UPDATED, "the line says that memory was updated");
	await say("Please note: my cousin Anselm is allergic to nuts.", "I'll remember it.");
	assert(lastSent().includes("## Asked to be noted"), "asked in plain words to note something private, the room is told that it may");
	console.log("told in confidence ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/confidence-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
