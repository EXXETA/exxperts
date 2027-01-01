// "Note sensitive topics without being asked" (src/sensitive-notes-routes.ts, sensitive-notes-row.tsx), in the real page:
// off in a new room, and what someone believes is then no note unless asked for; switched on in Room settings, Memory it is
// one from the next message on, in that room only, also after the page opens again; a room made from it keeps the choice.
// Offline: the stand-in answers on this computer, and notes all it reads.
// Run: tsx this file; SENSITIVE_NOTES_SHOTS=<folder> keeps pictures
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { openRoomSettings } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("sensitive notes ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(100, 30_000);
const shots = process.env.SENSITIVE_NOTES_SHOTS;
const LABEL = "Note sensitive topics without being asked", TOPICS = "religion, politics, sexuality";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "sensitive-notes-ui-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "synthetic-model", contextWindow: 200_000 }] });
model.replyFor = ({ prompt }) => `\`\`\`json\n${JSON.stringify({ ops: [...prompt.matchAll(/^\[(M\d+) · [^\]]*\] (.+)$/gm)].filter(([, , said]) => /aunt/.test(said)).map(([, ref, said]) => ({ op: "add", topic: "Family", text: said, sources: [ref] })) })}\n\`\`\``;
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const ask = async (method: string, url: string, body?: unknown) => {
	const response = await authedFetch(`${baseUrl}${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as any };
};

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, baseUrl, 60_000);
	const make = async (displayName: string): Promise<string> => (await ask("POST", "/api/persistent-agents", { displayName, userName: "Anna" })).body.agent.id;
	const room = await make("Parish"), other = await make("Garden");
	const url = (id: string) => `/api/persistent-agents/${id}/memory/sensitive-topics`;
	const isOn = async (id: string) => (await ask("GET", url(id))).body.on;
	const notes = () => fs.readFileSync(path.join(appDir, "personalized-agents", room, "L1b", "current.md"), "utf8");
	const learn = () => ask("POST", `/api/persistent-agents/${room}/memory/learning`, {});
	assert(await isOn(room) === false, "off in a new room");
	assert((await ask("PUT", url(room), { on: "yes" })).status === 400 && (await ask("PUT", url("no-such-room"), { on: true })).status === 404, "only on or off is taken, for a room that is there");

	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	const news = page.locator(".whats-new-close");
	await news.waitFor({ timeout: 3_000 }).then(() => news.click(), () => undefined);
	const say = async (text: string, answer: string) => {
		await page!.locator(".rooms-sidebar-row").filter({ hasText: "Parish" }).click();
		const box = page!.getByPlaceholder("Ask Parish");
		model.roomAnswer = answer;
		await box.fill(text);
		await box.press("Enter");
		await page!.getByRole("main").getByText(answer).waitFor();
		await waitUntil(async () => (await page!.getByRole("button", { name: /^Stop/ }).count()) === 0, "the answer ends");
	};
	const toolTold = () => {
		const tools = JSON.parse(model.roomRequests.at(-1)!.body).tools as Array<{ function?: { name: string; description: string } }>;
		return tools.find((tool) => tool.function?.name === "memory_learn_now")!.function!.description;
	};
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		for (const [size, viewport] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1440, height: 900 }]] as const) for (const colorScheme of ["dark", "light"] as const) {
			await page!.setViewportSize(viewport);
			await page!.emulateMedia({ colorScheme });
			await page!.getByRole("switch", { name: LABEL }).scrollIntoViewIfNeeded();
			await page!.waitForTimeout(400);
			await page!.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
		}
	};
	const openMemory = async (name: string) => {
		await openRoomSettings(page!.locator(".persistent-agent-card").filter({ hasText: name }).first());
		await page!.locator(".settings-dialog-nav button").filter({ hasText: "Memory" }).first().click();
		const toggle = page!.getByRole("switch", { name: LABEL });
		await toggle.waitFor();
		return toggle;
	};

	await say("My aunt Vera is Catholic.", "I see.");
	assert(toolTold().includes(TOPICS), "the room itself is told which topics wait for an ask");
	await say("Please note that my aunt Odile is Catholic.", "I will.");
	await learn();
	await waitUntil(() => notes().includes("Odile"), "asked for, it is noted");
	assert(!notes().includes("Vera"), "told in passing, it is not");

	const toggle = await openMemory("Parish");
	assert(!(await toggle.isChecked()), "the row shows it off");
	await shot("off");
	await toggle.click();
	await waitUntil(() => isOn(room), "the switch is saved");
	await waitUntil(() => toggle.isChecked(), "the row shows it on");
	assert(await isOn(other) === false, "for this room only");
	await page.reload();
	assert(await (await openMemory("Parish")).isChecked(), "and stands after the page opens again");
	await page.keyboard.press("Escape");
	await say("My aunt Berta is Catholic.", "Good to know.");
	assert(!toolTold().includes(TOPICS), "from the next message on the room is told so");
	await learn();
	await waitUntil(() => notes().includes("Berta"), "and it is noted in passing");

	const made = await ask("POST", `/api/persistent-agents/${room}/new-room`, { name: "Parish choir", folder: { kind: "later" }, bring: { files: false, notes: false, instructions: false, skills: false, connectors: false, quote: false, items: false, tasks: false } });
	assert(made.status === 201, `a room from this one: ${made.status} ${JSON.stringify(made.body)}`);
	assert(await isOn(made.body.roomId) === true, `a room made from it keeps the choice, got ${JSON.stringify(made.body).slice(0, 300)}`);
	console.log("sensitive notes ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/sensitive-notes-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
