// "Stop remembering things." said in the chat, in the real page: Learning goes off before the room answers, nothing said
// from that message on becomes a note, the Memory tab's switch shows it, and "You can remember again" turns it back on.
// Offline: the stand-in answers on this computer.
// Run: tsx this file; LEARNING_ASK_SHOTS=<folder> keeps pictures
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { learningShown, memoryPanel } from "./memory-panel-smoke-parts.js";
import { MEMORY_OFF_LINE, MEMORY_ON_AGAIN_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { openRoomPanel } from "./smoke-open-app.js";
import { startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("learning ask ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(100, 30_000);
const lastSent = () => model.roomRequests.at(-1)!.body;
const shots = process.env.LEARNING_ASK_SHOTS;
const OFF = "## Learning is off, as they asked", ON = "## Learning is on, as they asked";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "learning-ask-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "synthetic-model", contextWindow: 200_000 }] });
const NAMES = ["Anselm", "Berta", "Cosmo", "Dora"];
model.replyFor = ({ prompt }) => {
	const ops = NAMES.flatMap((name) => {
		const ref = new RegExp(`^\\[(M\\d+)[^\\]]*\\] [^\\n]*${name}`, "m").exec(prompt)?.[1];
		return ref ? [{ op: "add", topic: "People", text: `${name} plays the cello.`, sources: [ref] }] : [];
	});
	return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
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
	const noted = (name: string) => fs.readFileSync(memory, "utf8").includes(name);
	const isOn = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${room}/memory-switch`)).json()) as any).on as boolean;
	const learn = () => authedFetch(`${baseUrl}/api/persistent-agents/${room}/memory/learning`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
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
	const chat = () => page!.locator(".messages").innerText();
	const shot = async (name: string) => {
		if (!shots) return;
		fs.mkdirSync(shots, { recursive: true });
		for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) for (const colorScheme of ["light", "dark"] as const) {
			await page!.setViewportSize(viewport);
			await page!.emulateMedia({ colorScheme });
			await page!.waitForTimeout(400);
			await page!.screenshot({ path: path.join(shots, `${name}-${size}-${colorScheme}.png`) });
		}
		await page!.setViewportSize({ width: 1440, height: 900 });
	};
	await say("Anselm plays the cello.", "Lovely.");
	assert(!lastSent().includes(OFF) && await isOn(), "a plain message moves nothing");
	await learn();
	await waitUntil(() => noted("Anselm"), "what is said while it is on is learned");
	await openRoomPanel(page, "Memory");
	await waitUntil(async () => await learningShown(page!) === true, "the menu of the message box shows it on");
	assert(await memoryPanel(page).getByRole("switch").count() === 0, "and no switch stands among the notes");

	await say("Stop remembering things for now. Berta plays the cello too.", "Fine, nothing more is noted here.");
	assert(lastSent().includes(OFF), "the room is told before it answers");
	assert(!(await isOn()), "the switch is off");
	assert(!/"memory_learn_now"/.test(lastSent()), "the room can't ask for a learn any more in that very answer");
	await page.locator(".messages").getByText(MEMORY_OFF_LINE).waitFor();
	const said = await chat();
	assert(said.indexOf(MEMORY_OFF_LINE) > said.indexOf("Fine, nothing more is noted here."), "the chat's line stands under the answer");
	await waitUntil(async () => await learningShown(page!) === false, "the switch in the menu moves by itself");
	await shot("off");
	await say("Cosmo plays the cello as well.", "Nice.");
	assert(lastSent().lastIndexOf("# Room state") > lastSent().lastIndexOf(OFF) || !lastSent().includes(OFF), "the next message is told of as any other");

	await say("You can remember again.", "Good, I remember again from here.");
	assert(lastSent().includes(ON) && await isOn(), "on again, and the room knows");
	await page.locator(".messages").getByText(MEMORY_ON_AGAIN_LINE).waitFor();
	await waitUntil(async () => await learningShown(page!) === true, "the switch is on again");
	await say("Dora plays the cello.", "Good to know.");
	await learn();
	await waitUntil(() => noted("Dora"), "what is said from then on is learned");
	assert(noted("Anselm"), "the notes from before stay");
	assert(!noted("Berta") && !noted("Cosmo"), "nothing said while it was off is, the asking message included");
	assert(model.learnCalls.every((call) => !/Berta|Cosmo/.test(call.prompt)), "nor ever sent for it");
	await say("Stop remembering that Dora plays the cello.", "That is gone.");
	assert(await isOn(), "an ask to forget one thing leaves the switch");
	await page.reload();
	await page.getByText("Dora plays the cello.", { exact: true }).first().waitFor();
	const after = await chat();
	assert(after.split(MEMORY_OFF_LINE).length === 2 && after.split(MEMORY_ON_AGAIN_LINE).length === 2 && after.indexOf(MEMORY_OFF_LINE) < after.indexOf(MEMORY_ON_AGAIN_LINE), "both lines stand once, in place, after the page opens again");
	await shot("on");
	console.log("learning ask ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	if (page) await page.screenshot({ path: "/tmp/learning-ask-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
