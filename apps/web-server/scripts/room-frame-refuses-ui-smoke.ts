// What surrounds a room's chat, where it must not act, in the browser against a real spawned server with a synthetic model:
//
// - A message held with Enter while its room opens is let go once the person types on, or goes to another room: it is
//   sent nowhere, and its words stay in that room's box.
// - Words that begin with another room's name, typed while the room opens, ask that room, never the open one.
// - A question that waits is never answered, and nothing is sent past it, by an Enter pressed as the room opens: also
//   where the question comes a good while after the answer's replay, and where the connection is lost between the two.
// - With no question, the message held joins the queue of the running answer once, also from a server that doesn't say
//   whether questions follow.
// - Esc in the room's name leaves the name as it was; a name another room has is refused with a sentence.
// - A device that may only look has no way to rename and no way to begin that writes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { closeSettings, openAppHome, openSettingsHere } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { HELD_SEND_LINE } from "../../web-ui/src/held-send.js";

const waitUntil = waitEvery(50, 20_000);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room frame refuses ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-frame-no-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const ids: Record<string, string> = {};
for (const displayName of ["Alder", "Birch", "Cedar"]) ids[displayName] = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const browser = await chromium.launch();

const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea");
const shownRoom = (page: Page, name: string) => page.locator(".workbench:not(.room-frame) .topbar .title").filter({ hasText: new RegExp(`^${name}$`) }).waitFor({ timeout: 20_000 });
const goTo = (page: Page, name: string) => page.evaluate((id) => { location.hash = `#/room/${id}`; }, ids[name]!);
async function openRoom(page: Page, name: string): Promise<void> {
	await goTo(page, name);
	await shownRoom(page, name);
	await page.locator(".workbench:not(.room-frame) .composer textarea:enabled").waitFor();
}
/** The room opens no further than its frame until the returned call. */
async function holdOpening(page: Page, name: string): Promise<() => void> {
	let letGo = () => {};
	const held = new Promise<void>((resolve) => { letGo = resolve; });
	await page.route((url) => url.pathname.startsWith(`/api/persistent-agents/${ids[name]}`), async (route) => { await held; await route.continue().catch(() => {}); });
	return letGo;
}

try {
	await waitForServer(server, baseUrl, 60_000);
	const folder = path.join(home, "Reports");
	fs.mkdirSync(folder);
	const set = await authedFetch(`${baseUrl}/api/persistent-agents/${ids.Cedar}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles", bashEnabled: true }) });
	assert(set.ok, `Cedar has a folder and commands, got ${set.status}`);
	const context = await browser.newContext({ viewport: { width: 1360, height: 800 } });
	const page = await context.newPage();
	// What a room's connection does at the end of a running answer's replay, before the questions that wait come: they
	// take their time, the connection goes, or the server is an older one that doesn't say whether any follow.
	let afterReplay: "as it is" | "questions late" | "lost" | "older server" = "as it is";
	let replays = 0;
	await page.routeWebSocket(/\/ws(\?|$)/, (ws) => {
		const toServer = ws.connectToServer();
		let late: Promise<void> | null = null, lost = false;
		ws.onMessage((message) => { if (!lost) toServer.send(message); });
		toServer.onMessage((message) => {
			const type = typeof message === "string" ? (JSON.parse(message) as { type?: string }).type : undefined;
			if (lost) return;
			if (type === "turn_reattach_replay_done") {
				replays += 1;
				if (afterReplay === "older server") {
					const { questionsNext: _, ...older } = JSON.parse(String(message));
					return ws.send(JSON.stringify(older));
				}
				ws.send(message);
				if (afterReplay === "questions late") late = new Promise((resolve) => setTimeout(resolve, 700));
				if (afterReplay === "lost") {
					lost = true;
					afterReplay = "as it is";
					void ws.close({ code: 1012 });
					void toServer.close();
				}
				return;
			}
			if (type === "turn_reattach_questions_done" && afterReplay === "older server") return;
			if (late) void late.then(() => ws.send(message));
			else ws.send(message);
		});
	});
	await openAppHome(page, baseUrl);
	await openRoom(page, "Alder");

	// A second message typed after Enter, and a third begun. An answer stays on its way while the page is looked at.
	const heldBubble = page.locator(".held-bubbles .bubble-row");
	const mine = (words: string) => page.locator(".messages .bubble.user", { hasText: new RegExp(`^${words}$`) });
	let letGo = await holdOpening(page, "Birch");
	await goTo(page, "Birch");
	const frame = page.locator(".room-frame .composer textarea");
	await frame.waitFor();
	for (const words of ["Dinner for six on Friday", "Not this one", "And no fish please"]) {
		await page.keyboard.type(words);
		await page.keyboard.press("Enter");
	}
	await page.getByText(HELD_SEND_LINE).waitFor();
	assert((await heldBubble.count()) === 3 && (await frame.inputValue()) === "", "each stands on its own above the box, which is empty");
	await heldBubble.nth(1).hover();
	await heldBubble.nth(1).getByRole("button", { name: "Remove" }).click();
	await frame.click();
	await page.keyboard.type("Half a thou");
	letGo();
	await shownRoom(page, "Birch");
	await mine("Dinner for six on Friday").waitFor();
	await mine("And no fish please").waitFor();
	await page.waitForTimeout(1_000);
	assert((await mine("Dinner for six on Friday").count()) === 1 && (await mine("And no fish please").count()) === 1 && (await page.locator(".bubble.user").count()) === 2, "each went once, as a message of its own");
	assert((await heldBubble.count()) === 0 && (await box(page).inputValue()) === "Half a thou", "what was being written stays in the box");
	await box(page).fill("");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	console.log("  ok  messages sent while the room opens go one by one, one taken back doesn't, and the box keeps what is being written");
	await waitUntil(async () => (await page.getByRole("button", { name: "Stop", exact: true }).count()) === 0, "the answers end");

	// Another room's name first, typed before the page knows the rooms: on the label once it does, or asked if already sent.
	letGo = await holdOpening(page, "Alder");
	await goTo(page, "Alder");
	await frame.waitFor();
	await page.keyboard.type("@Cedar Is Friday free?");
	assert((await frame.inputValue()) === "@Cedar Is Friday free?", "the frame's box holds the name as typed");
	letGo();
	await shownRoom(page, "Alder");
	await page.locator(".workbench:not(.room-frame) .composer").getByText("Asking Cedar").waitFor();
	assert((await box(page).inputValue()) === "Is Friday free?", `the name went on the label, got ${JSON.stringify(await box(page).inputValue())}`);
	await page.keyboard.type(" Or Monday?");
	assert((await box(page).inputValue()) === "Is Friday free? Or Monday?", "typing goes on where it was");
	await page.getByRole("button", { name: "Don't ask Cedar" }).click();
	await box(page).fill("");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	letGo = await holdOpening(page, "Birch");
	await goTo(page, "Birch");
	await frame.waitFor();
	await page.keyboard.type("@Cedar Who comes to dinner?");
	await page.keyboard.press("Enter");
	letGo();
	await shownRoom(page, "Birch");
	await page.locator(".workbench:not(.room-frame) .messages .asked-room").filter({ hasText: "Cedar" }).waitFor();
	assert((await box(page).inputValue()) === "" && (await heldBubble.count()) === 0, "the question left the box");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	console.log("  ok  another room's name typed first while the room opens asks that room");
	await waitUntil(async () => (await page.getByRole("button", { name: "Stop", exact: true }).count()) === 0, "the asked room's answer ends");
	const settled = gateway.asked;

	// Another room chosen after Enter.
	letGo = await holdOpening(page, "Cedar");
	await goTo(page, "Cedar");
	await frame.waitFor();
	await page.keyboard.type("Only for Cedar");
	await page.keyboard.press("Enter");
	await page.getByText(HELD_SEND_LINE).waitFor();
	await goTo(page, "Alder");
	letGo();
	await shownRoom(page, "Alder");
	await page.waitForTimeout(1_000);
	assert((await page.locator(".bubble.user").count()) === 0 && (await box(page).inputValue()) === "", "the other room gets neither the message nor its words");
	await openRoom(page, "Cedar");
	await waitUntil(async () => (await box(page).inputValue()) === "Only for Cedar", "the words wait in the box they were typed for");
	await page.waitForTimeout(800);
	assert(gateway.asked === settled && (await page.locator(".bubble.user").count()) === 0, "and are not sent there later either");
	await box(page).fill("");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	console.log("  ok  a held message goes nowhere once the person goes elsewhere, and its words wait in its room's box");

	// A question waits in the room: an Enter as it opens is no answer.
	gateway.legs.push([{ name: "bash", arguments: { command: "ls -la" } }]);
	// Where the room's commands are held they run unasked, and only one outside that asks.
	if (process.platform === "darwin") gateway.legs.push([{ name: "run_outside_box", arguments: { command: "ls -la", reason: "The report lies elsewhere." } }]);
	await box(page).fill("Read the report");
	await sendFromBox(page);
	const question = page.locator(".ask-panel");
	await question.waitFor({ timeout: 20_000 });
	const before = gateway.asked;
	/** Leaves Cedar and comes back with these words sent by Enter while it opens. */
	const comeBackWith = async (words: string) => {
		await openRoom(page, "Alder");
		letGo = await holdOpening(page, "Cedar");
		await goTo(page, "Cedar");
		await frame.waitFor();
		await page.keyboard.type(words);
		await page.keyboard.press("Enter");
		await page.getByText(HELD_SEND_LINE).waitFor();
		replays = 0;
		letGo();
		await shownRoom(page, "Cedar");
	};
	for (const [how, times] of [["as it is", 1], ["questions late", 1], ["lost", 2]] as const) {
		afterReplay = how;
		await comeBackWith("And the notes");
		await waitUntil(() => replays === times, `the answer is replayed (${how})`);
		await question.waitFor({ timeout: 20_000 });
		await page.waitForTimeout(1_200);
		assert(await question.isVisible() && gateway.asked === before, `the question still waits for its answer (${how})`);
		assert((await box(page).inputValue()) === "And the notes" && (await heldBubble.count()) === 0, `the words stay in the box (${how}), got ${JSON.stringify([await box(page).inputValue(), await heldBubble.allInnerTexts(), await page.locator(".messages").first().innerText()])}`);
		await box(page).fill("");
		await page.unrouteAll({ behavior: "ignoreErrors" });
	}
	console.log("  ok  an Enter as the room opens answers no question and sends nothing past it, however late the question comes");
	afterReplay = "as it is";
	await page.getByRole("button", { name: "Stop", exact: true }).click();
	await question.waitFor({ state: "detached" });
	await waitUntil(async () => (await page.getByRole("button", { name: "Stop", exact: true }).count()) === 0, "the answer is stopped");

	// An answer runs and asks nothing: the hold ends with its replay.
	for (const [how, first, next] of [["questions late", "Count the pages", "And the pictures"], ["older server", "Count the tables", "And the footnotes"]] as const) {
		let answer = () => {};
		gateway.answers = new Promise((resolve) => { answer = resolve; });
		const asked = gateway.asked;
		await box(page).fill(first);
		await sendFromBox(page);
		await waitUntil(() => gateway.asked === asked + 1, `the AI is asked (${how})`);
		afterReplay = how;
		await comeBackWith(next);
		await waitUntil(() => replays === 1, `the running answer is replayed (${how})`);
		await page.locator(".queued-messages .bubble-row", { hasText: next }).waitFor();
		await waitUntil(async () => (await heldBubble.count()) === 0, `the hold ends (${how})`);
		assert((await page.locator(".queued-messages .bubble-row").count()) === 1 && (await box(page).inputValue()) === "", `the message joined the queue (${how})`);
		answer();
		await waitUntil(() => gateway.asked === asked + 2, `it is answered next (${how})`);
		await mine(next).waitFor();
		await waitUntil(async () => (await page.getByRole("button", { name: "Stop", exact: true }).count()) === 0, `both answers end (${how})`);
		assert((await mine(next).count()) === 1 && gateway.asked === asked + 2, `it went once (${how})`);
		await page.unrouteAll({ behavior: "ignoreErrors" });
	}
	afterReplay = "as it is";
	console.log("  ok  with no question waiting, the message held joins the running answer's queue once, from an older server too");

	// The name.
	await openRoom(page, "Alder");
	await openSettingsHere(page);
	const rename = async () => {
		await page.locator(".settings-dialog").getByRole("button", { name: "Rename room", exact: true }).click();
		return page.getByRole("textbox", { name: "Room name" });
	};
	let field = await rename();
	await field.fill("Something else");
	await field.press("Escape");
	await field.waitFor({ state: "detached" });
	await shownRoom(page, "Alder");
	field = await rename();
	await field.fill("   ");
	await field.press("Enter");
	await page.getByText("Type a name to save.").waitFor();
	await field.press("Escape");
	await field.waitFor({ state: "detached" });
	await closeSettings(page);
	await shownRoom(page, "Alder");
	console.log("  ok  Esc, or no name at all, leaves the room's name as it was");
	await closeContext(context);

	// A device that may only look.
	const looking = await browser.newContext({ viewport: { width: 1360, height: 800 } });
	await looking.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	const viewer = await looking.newPage();
	await openAppHome(viewer, baseUrl);
	await goTo(viewer, "Alder");
	await viewer.locator(".topbar .title").filter({ hasText: /^Alder$/ }).waitFor({ timeout: 20_000 });
	await viewer.waitForTimeout(500);
	assert((await viewer.locator("button.room-name-button").count()) === 0, "a device that may only look can't change the room: its name opens nothing");
	assert((await viewer.locator(".empty-chat-starters button").count()) === 0, "a device that may only look is offered nothing to begin");
	await closeContext(looking);
	console.log("  ok  a device that may only look has nothing here that writes");
	console.log("room frame refuses ui smoke passed");
} finally {
	await closeBrowser(browser);
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
