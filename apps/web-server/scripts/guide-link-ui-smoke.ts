// A room asked how exxperts works, in the real page: it looks it up in the guide that ships with the app, the chat says
// so, and each link its answer may give opens the page it names, for every place a guide page can name.
// Offline: the stand-in answers on this computer. Run: tsx this file; GUIDE_SHOTS=<folder> keeps pictures
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { GUIDE_PLACES, type GuidePlace, guidePlaceLink } from "../../web-ui/src/guide-places.js";
import { startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("guide link ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const shots = process.env.GUIDE_SHOTS;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "guide-link-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "synthetic-model", contextWindow: 200_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));

/** What stands on the screen once a place is open: a window with that heading, a panel's tab, or a page's address. */
const inWindow = (heading: string) => (at: Page) => at.getByRole("dialog").getByRole("heading", { name: heading, exact: true }).first().waitFor();
/** These four stand together on General: the page, with the part the link names on screen. */
const onGeneral = (part: string) => async (at: Page) => { await inWindow("General")(at); await at.locator(`.settings-part[data-part="${part}"] .settings-row`).filter({ visible: true }).first().waitFor(); };
const atPage = (address: string) => (at: Page) => at.waitForURL((url) => url.hash === address);
const SHOWS: Record<GuidePlace, (at: Page) => Promise<unknown>> = {
	"settings/ai-setup": inWindow("AI models"),
	"settings/instructions": inWindow("Instructions"),
	"settings/skills": inWindow("Skills"),
	"settings/connectors": inWindow("Connectors"),
	"settings/notes-by": inWindow("Taking notes"),
	"settings/web-search": inWindow("Web search"),
	"settings/privacy": inWindow("Privacy and data"),
	"settings/your-name": onGeneral("your-name"),
	"settings/appearance": inWindow("Appearance"),
	"settings/awake": onGeneral("awake"),
	"settings/voice": inWindow("Voice"),
	"settings/remote": inWindow("Phone access"),
	"settings/copy": inWindow("Copy and move"),
	"settings/profile": inWindow("Profiles"),
	"settings/rooms-may-do": inWindow("What rooms may do"),
	"room-settings/general": inWindow("General"),
	"room-settings/may-do": inWindow("What it may do"),
	"room-settings/skills": inWindow("Skills"),
	"room-settings/connectors": inWindow("Connectors"),
	"room-settings/memory": inWindow("Memory"),
	"room/memory": (at) => at.locator('[role="tab"][aria-selected="true"]').filter({ hasText: "Memory" }).first().waitFor(),
	"room/files": (at) => at.locator('[role="tab"][aria-selected="true"]').filter({ hasText: "Files" }).first().waitFor(),
	"room/workspace": (at) => at.locator('[role="tab"][aria-selected="true"]').filter({ hasText: "Browser" }).first().waitFor(),
	rooms: atPage("#/rooms"),
	scheduled: atPage("#/scheduled"),
	usage: inWindow("Usage"),
};

let browser: Browser | null = null;
let page: Page | null = null;
try {
	await waitForServer(server, baseUrl, 60_000);
	await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Harbor", userName: "Anna" }) });
	browser = await chromium.launch();
	page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(10_000);
	await openAppHome(page, baseUrl);
	const toRoom = () => page!.locator(".rooms-sidebar-row").filter({ hasText: "Harbor" }).click();
	await toRoom();
	const places = Object.keys(GUIDE_PLACES) as GuidePlace[];
	model.roomLegs.push([{ name: "exxperts_guide", arguments: { question: "speak instead of typing" } }]);
	model.roomAnswer = `Press the microphone.\n\n${places.map((place) => `- ${guidePlaceLink(place)}`).join("\n")}\n- [Open nothing](#open/no-such-place)`;
	const box = page.getByPlaceholder("Ask Harbor");
	await box.fill("Can I speak instead of typing?");
	await box.press("Enter");
	await page.getByText("Press the microphone.").waitFor();
	const told = (JSON.parse(model.roomRequests.at(-1)!.body).messages as Array<{ role: string; content: unknown }>).filter((message) => message.role === "tool").map((message) => String(message.content)).join("\n");
	assert(told.startsWith("From the guide of exxperts") && /microphone/i.test(told), `the room reads the guide's part on speaking, got ${told.slice(0, 300)}`);
	assert((await page.getByText("Looked in the guide").count()) === 0, "one look in the guide leaves no line over the answer");
	assert(!/no-such-place/.test(await page.locator("main").innerText()), "a place the app hasn't got shows no address");
	assert((await page.locator('a[href*="no-such-place"]').count()) === 0, "and is no link");
	for (const place of places) {
		await page.getByRole("link", { name: GUIDE_PLACES[place], exact: true }).or(page.getByRole("button", { name: GUIDE_PLACES[place], exact: true })).first().click();
		await SHOWS[place](page);
		if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${place.replace("/", "-")}.png`) }); }
		await page.keyboard.press("Escape");
		if (!page.url().endsWith("#/room/harbor")) await toRoom();
		await page.getByRole("dialog").waitFor({ state: "detached" });
		await box.waitFor();
	}
	console.log(`guide link ui smoke passed: ${places.length} places`);
} catch (error) {
	console.error(output.join("").slice(-1_500));
	if (page) await page.screenshot({ path: "/tmp/guide-link-failed.png" }).catch(() => {});
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
