// What a person does on Settings' connector pages and on a room's Connectors,
// and what comes of it.
// In Settings: a connector's page opens at its start; Reconnect waits while a
// check runs; Change address saves with Enter and leaves the edit with Escape;
// a refused Add says why, and the ways out of the form wait while Add saves;
// Remove's question starts on Keep, so Enter deletes nothing, and a removal that
// failed says so.
// In a room: a connector switched off stays off; Remove takes back one old
// "allowed without asking" answer; Open connectors opens Settings there; an
// archived room has no switch; over remote access an old answer has no Remove
// and a change pressed is refused in words. On a shared server the page says what asks first there, offers no
// way to Settings and shows nothing of where a connector is.
//
// The server, the connectors (on this computer) and the rooms' files are real.
// Answered in the page: who is looking (remote access, a shared server) and the
// refusal a remote device gets.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { answered, assert, closeWindow, desktop, goToPage, lookPages, same } from "./settings-look-smoke-parts.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { FOR_ALL_ROOMS, onInRoomLine } from "../../web-ui/src/in-room-adding.js";
import { waitEvery } from "./smoke-wait.js";
import { openAddConnector } from "./smoke-open-app.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("settings connector steps ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const waitUntil = waitEvery(50, 15_000);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connector-steps-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const homeEnv = { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot };
Object.assign(process.env, homeEnv);

const { CONNECTOR_WORDS: WORDS } = await import("../../web-ui/src/connector-rows.js");
const { SHARED_SERVER_ADMIN_LINE } = await import("../../web-ui/src/remote-client-context.js");
const { CONNECTOR_FORM_LINES } = await import("../src/connector-form.js");
const { CONNECTORS_EACH_TOOL_LINE } = await import("../src/room-box/card-text.js");
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const roomFile = await import("../src/persistent-room-mcp-settings.js");
const authStore = await import("pi-mcp-adapter/mcp-auth.ts" as string);

// The connectors on this computer: each path is one, and /gone is an address that isn't there.
const standIns = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.url === "/gone") return void res.writeHead(404).end();
		if (req.method !== "POST") return void res.writeHead(405).end();
		const message = JSON.parse(raw || "{}");
		if (message.id === undefined) return void res.writeHead(202).end();
		const result = message.method === "initialize" ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1.0.0" } }
			: message.method === "tools/list" ? { tools: [{ name: "search_pages", inputSchema: { type: "object" } }] } : {};
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
	});
});
await new Promise<void>((resolve) => standIns.listen(0, "127.0.0.1", resolve));
const at = (where: string) => `http://127.0.0.1:${(standIns.address() as AddressInfo).port}${where}`;
const WIKI = { id: "team-wiki", name: "Team wiki" };
const BOARD = { id: "board-files", name: "Board files" };
const GONE = { id: "ticket-desk", name: "Ticket desk" };
const ROOM = "Steps Room";
const PACKED_ROOM = "Packed Room";

const roomIdOf = (displayName: string) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
const roomId = roomIdOf(ROOM);
const packedRoomId = roomIdOf(PACKED_ROOM);
const storage = { persistentAgentsRoot: agentsRoot };
/** The room's connectors as its file has them. */
const onDisk = () => roomFile.readPersistentRoomMcpSettings(roomId, storage);

async function api(method: string, route: string, body?: object): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await answer.text();
	assert(answer.ok, `${method} ${route}: ${answer.status} ${text}`);
	return JSON.parse(text);
}
const addressOf = async (id: string): Promise<string | undefined> => (await api("GET", "/api/mcp/status")).servers.find((one: { name: string }) => one.name === id)?.target;

/** Who the page says is looking: someone at the computer, over remote access, or on a shared server. */
let looking: "at the computer" | "remote" | "shared" = "at the computer";
const REMOTE_REFUSAL = "This action is only available on the computer running Exxperts.";

const { openPage, openWindow } = lookPages({ baseUrl, room: ROOM });
const pane = (page: Page) => page.locator(".settings-dialog-pane").filter({ visible: true }).first();
const button = (page: Page, name: string) => pane(page).getByRole("button", { name, exact: true });
const switchOf = (page: Page, name: string) => pane(page).getByRole("switch", { name, exact: true });

/** A window opened on its Connectors, as `who`: the page reads who is looking as it loads. */
async function openConnectors(page: Page, which: "settings" | "room", who = looking): Promise<void> {
	if (who !== looking) {
		looking = who;
		await page.reload();
		await page.locator(".persistent-agent-card").first().waitFor();
	}
	await openWindow(page, which);
	await goToPage(page, "Connectors");
	await answered(page, `${which}'s Connectors, ${who}`);
}
async function openConnector(page: Page, name: string): Promise<void> {
	await pane(page).locator(".connector-item", { hasText: name }).locator(".connector-item-hit").click();
	await pane(page).locator(".connector-page").waitFor();
}
async function backToList(page: Page): Promise<void> {
	await button(page, WORDS.details.backName).click();
	await pane(page).locator(".connector-list").waitFor();
}
// The new look's room page says where each connector's asking is set.
const ROOM_TOOL_LINE = "In Settings you choose what each may do without asking";
/** What a room's Connectors says of what asks first and of where its connectors are, and its ways to add one. */
async function readRoom(page: Page) {
	const words = await pane(page).locator(".room-connectors-section").innerText();
	return {
		setPerTool: words.includes(ROOM_TOOL_LINE),
		onlyReadingRunsFreely: words.includes("Reading runs freely. Anything else asks you first."),
		addresses: words.includes("127.0.0.1"),
		waysToAdd: await pane(page).getByRole("button", { name: WORDS.moreApps, exact: true }).count(),
	};
}
/** The page's requests to `url` with `method`, held until the returned function is called. */
async function hold(page: Page, url: string, method: string): Promise<() => Promise<void>> {
	let release = () => {};
	const until = new Promise<void>((resolve) => { release = resolve; });
	await page.route(url, async (route) => {
		if (route.request().method() === method) await until;
		await route.fallback();
	});
	return async () => { release(); await page.unroute(url); };
}

// --- Settings, Connectors -------------------------------------------------------------

/** In a window lower than the page is long, from a list scrolled down to the connector's row. */
async function checkOpensAtItsStart(page: Page): Promise<void> {
	const size = page.viewportSize()!;
	await page.setViewportSize({ ...size, height: 420 });
	await pane(page).locator(".connector-item", { hasText: GONE.name }).evaluate((row) => row.scrollIntoView({ block: "center" }));
	const scrolled = () => pane(page).evaluate((element) => ({ by: element.scrollTop, couldBe: element.scrollHeight > element.clientHeight }));
	assert((await scrolled()).by > 0, "the list is scrolled down to the connector's row");
	await openConnector(page, GONE.name);
	same(await scrolled(), { by: 0, couldBe: true }, "a connector's page opens at its start");
	await page.setViewportSize(size);
	await backToList(page);
	console.log("  ok  a connector's page opens at its start");
}

async function checkReconnectWaits(page: Page): Promise<void> {
	await openConnector(page, WIKI.name);
	const reconnect = button(page, WORDS.button.reconnect);
	assert(await reconnect.isEnabled(), "Reconnect can be pressed before a check");
	const release = await hold(page, `**/api/mcp/servers/${WIKI.id}/test`, "POST");
	await button(page, WORDS.button.checkConnection).click();
	await pane(page).locator(".connector-status-words", { hasText: WORDS.status.checking }).waitFor();
	assert(await reconnect.isDisabled(), "Reconnect waits while a check runs: its end would end the sign-in just started");
	await release();
	await waitUntil(() => reconnect.isEnabled(), "Reconnect can be pressed once the check has ended");
	await backToList(page);
	console.log("  ok  Reconnect waits while a check runs");
}

async function checkAddressKeys(page: Page): Promise<void> {
	await openConnector(page, BOARD.name);
	const field = pane(page).getByRole("textbox", { name: WORDS.details.address });
	await button(page, WORDS.button.changeAddress).click();
	await field.fill(at("/moved"));
	await field.press("Escape");
	await field.waitFor({ state: "detached", timeout: 5_000 });
	same([await pane(page).locator(".connector-page").count(), await addressOf(BOARD.id)], [1, at("/board")], "Escape leaves the edit alone: the connector's page open, its address as it was");
	await button(page, WORDS.button.changeAddress).click();
	await field.fill(at("/moved"));
	await field.press("Enter");
	await waitUntil(async () => (await addressOf(BOARD.id)) === at("/moved"), "Enter saves the new address");
	await pane(page).getByRole("status").filter({ hasText: WORDS.addressSaved }).waitFor();
	await answered(page, "the saved address");
	await backToList(page);
	console.log("  ok  Change address: Enter saves, Escape leaves the edit");
}

async function checkAdd(page: Page): Promise<void> {
	await openAddConnector(page, WORDS.addWays.web);
	const name = pane(page).getByRole("textbox", { name: WORDS.form.name, exact: true });
	await name.fill(WIKI.name);
	await pane(page).getByRole("textbox", { name: WORDS.form.address, exact: true }).fill(at("/press"));
	await button(page, WORDS.form.add).click();
	const alert = pane(page).getByRole("alert");
	await alert.waitFor({ timeout: 5_000 }).catch(() => assert(false, "a refused Add says why: no line came"));
	same(await alert.innerText(), CONNECTOR_FORM_LINES.nameTaken(WIKI.name), "a refused Add says why");
	// A name that is free: while it saves, neither way out leaves, as the late answer would close a page opened since.
	await name.fill("Press desk");
	const release = await hold(page, "**/api/mcp/servers", "POST");
	await button(page, WORDS.form.add).click();
	await button(page, WORDS.form.adding).waitFor();
	same([await button(page, WORDS.details.backName).isDisabled(), await button(page, WORDS.form.cancel).isDisabled()], [true, true], "the way back and Cancel wait while Add saves");
	await release();
	await pane(page).locator(".connector-item", { hasText: "Press desk" }).waitFor();
	same(await addressOf("press-desk"), at("/press"), "the connector added");
	await answered(page, "the added connector's check");
	console.log("  ok  a refused Add says why, and the ways out wait while Add saves");
}

async function checkRemove(page: Page): Promise<void> {
	await openConnector(page, "Press desk");
	const question = page.locator(".confirm-dialog-backdrop");
	const keep = question.getByRole("button", { name: WORDS.button.keep, exact: true });
	await button(page, WORDS.button.remove).click();
	await keep.waitFor();
	assert(await keep.evaluate((element) => element === document.activeElement), "Remove's question starts on Keep");
	await page.keyboard.press("Enter");
	await question.waitFor({ state: "detached" });
	// Asked again and answered Remove, it goes: the Enter before left it there.
	await button(page, WORDS.button.remove).click();
	same(await addressOf("press-desk"), at("/press"), "Enter on Remove's question deletes nothing");
	const refuse = "**/api/mcp/servers/press-desk";
	await page.route(refuse, (route) => route.request().method() === "DELETE" ? route.fulfill({ status: 500, json: { error: "refused" } }) : route.fallback());
	await question.getByRole("button", { name: WORDS.button.remove, exact: true }).click();
	const failure = pane(page).locator(".connector-page-error");
	await failure.waitFor({ timeout: 5_000 }).catch(() => assert(false, "a removal that failed says so: no line came"));
	same([await failure.locator("span").first().innerText(), await addressOf("press-desk")], [WORDS.remove.failed, at("/press")], "a removal that failed says so, and the connector stays");
	await page.unroute(refuse);
	await failure.getByRole("button", { name: WORDS.button.tryAgain, exact: true }).click();
	await waitUntil(async () => (await addressOf("press-desk")) === undefined, "Try again takes the connector out of the app");
	await pane(page).locator(".connector-list").waitFor();
	await closeWindow(page);
	console.log("  ok  Remove's question starts on Keep, Enter deletes nothing, and a removal that failed says so");
}

// --- A room's Connectors ----------------------------------------------------------------

/** An "allowed without asking" answer given before each tool had its own choice. */
const oldAnswer = (tool: string, where: string) => ({ tool, addressPin: roomFile.connectorAddressPin(at(where)) });

async function checkOldAnswers(page: Page): Promise<void> {
	roomFile.writePersistentRoomMcpSettings(roomId, [WIKI.id, BOARD.id], storage, new Date(), { [WIKI.id]: [oldAnswer("create_page", "/wiki"), oldAnswer("move_page", "/wiki")] });
	await openConnectors(page, "room");
	const removes = pane(page).locator(".room-connector-answer").getByRole("button");
	same(await removes.count(), 2, "both old answers are listed, each with Remove");
	await removes.first().focus();
	await page.keyboard.press("Enter");
	await waitUntil(async () => (await removes.count()) === 1, "the removed answer leaves the page");
	same([onDisk().allowedTools[WIKI.id]?.map((one) => one.tool), onDisk().grantedConnectors], [["move_page"], [WIKI.id, BOARD.id].sort()], "Remove takes back that one answer, and the connectors stay on");
	await waitUntil(() => removes.first().evaluate((element) => element === document.activeElement), "the keyboard is on the next Remove");
	console.log("  ok  Remove takes back one old answer");
}

async function checkSwitchedOff(page: Page): Promise<void> {
	await switchOf(page, WIKI.name).click();
	await waitUntil(() => onDisk().grantedConnectors.join() === BOARD.id, "a connector switched off is off in the room's file, and the other one on");
	await answered(page, "the switch");
	const switches = async () => [await switchOf(page, WIKI.name).isChecked(), await switchOf(page, BOARD.name).isChecked()];
	same(await switches(), [false, true], "the switches, after one is switched off");
	await closeWindow(page);
	await openConnectors(page, "room");
	same(await switches(), [false, true], "the switches, opened again");
	console.log("  ok  a connector switched off in a room stays off");
}

async function checkOpenConnectors(page: Page): Promise<void> {
	// The new look names no address beside a connector that works, at the computer as on a shared server.
	same(await readRoom(page), { setPerTool: true, onlyReadingRunsFreely: false, addresses: false, waysToAdd: 1 }, "a room's Connectors at the computer");
	const roomStays = async (what: string) => same([await page.locator(".settings-overlay").count(), await page.locator(".rs-shell").count()], [0, 1], what);
	// A connector's page and the page that adds one open in the room's own window, and lead back to its list.
	await button(page, BOARD.name).click();
	await pane(page).locator(".connector-page").waitFor();
	same((await pane(page).locator(".connector-page .pane-head-beside").innerText()).includes(FOR_ALL_ROOMS), true, "a connector's page opened from a room says it is for all rooms");
	await roomStays("a connector's page opens in Room settings");
	await button(page, WORDS.details.backName).click();
	await switchOf(page, BOARD.name).waitFor();
	await openAddConnector(page, WORDS.addWays.web);
	const fields = pane(page).locator(".connector-form input");
	await fields.nth(0).fill("Team shelf");
	await fields.nth(1).fill("http://127.0.0.1:9/shelf");
	await button(page, WORDS.form.add).click();
	await pane(page).locator(".added-in-room").waitFor();
	same((await pane(page).locator(".added-in-room").innerText()).trim(), onInRoomLine("Team shelf", ROOM), "one line says it is on in this room");
	same(await pane(page).locator(".connector-item").count(), 1, "its own row says how its first check goes, and no other connector stands there");
	await roomStays("adding one stays in Room settings");
	await button(page, WORDS.details.backName).click();
	await waitUntil(() => switchOf(page, "Team shelf").isChecked(), "back in the room's list, it is on");
	await closeWindow(page);
	console.log("  ok  a connector is added and looked at in Room settings, on in this room at once, and nobody is sent to Settings");
}

async function checkRemote(page: Page): Promise<void> {
	roomFile.writePersistentRoomMcpSettings(roomId, [BOARD.id], storage, new Date(), { [BOARD.id]: [oldAnswer("create_page", "/moved")] });
	await openConnectors(page, "room", "remote");
	// A phone can't choose what a connector may do: its room page says how each tool goes, not that it chooses that in Settings.
	const phoneWords = await pane(page).locator(".room-connectors-section").innerText();
	same([phoneWords.includes(ROOM_TOOL_LINE), phoneWords.includes(CONNECTORS_EACH_TOOL_LINE)], [false, true], "over remote access: the room's line tells how each tool goes, not that the phone chooses it in Settings");
	const answers = pane(page).locator(".room-connector-answer");
	same([await answers.count(), await answers.getByRole("button").count()], [1, 0], "over remote access: the old answer listed, with no Remove");
	await switchOf(page, WIKI.name).click();
	const alert = pane(page).getByRole("alert");
	await alert.waitFor();
	same(await alert.innerText(), REMOTE_REFUSAL, "a change pressed over remote access is refused in words");
	await waitUntil(() => switchOf(page, WIKI.name).isEnabled(), "the refused switch is free again");
	same([await switchOf(page, WIKI.name).isChecked(), await button(page, WORDS.addConnector).count()], [false, 0], "over remote access: the switch back where it was, and no way to add one");
	console.log("  ok  over remote access the room's line promises no choice in Settings, and a change is refused in words");
}

/** Archived from a second window while this one, which has its connectors from before, reads them again. */
async function checkArchived(page: Page): Promise<void> {
	const packed = lookPages({ baseUrl, room: PACKED_ROOM });
	const switches = pane(page).getByRole("switch");
	const archived = pane(page).getByText(WORDS.room.archived);
	await packed.openWindow(page, "room");
	await goToPage(page, "Connectors");
	await answered(page, "the room's Connectors before it is archived");
	same([await switches.count(), await archived.count()], [4, 0], "the room's switches before it is archived");
	await closeWindow(page);
	const release = await hold(page, `**/api/persistent-agents/${packedRoomId}/mcp-connectors`, "GET");
	await packed.openWindow(page, "room");
	await goToPage(page, "Connectors");
	await api("POST", `/api/persistent-agents/${packedRoomId}/archive`, { confirmation: `DELETE ${packedRoomId}` });
	await release();
	await archived.waitFor();
	same(await switches.count(), 0, "an archived room's switches");
	await closeWindow(page);
	console.log("  ok  an archived room has no switch");
}

// --- A room's Connectors on a shared server -------------------------------------------------

async function checkSharedServer(page: Page): Promise<void> {
	const listReads: string[] = [];
	page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/mcp/status") listReads.push(request.method()); });
	await openConnectors(page, "room", "shared");
	same(await pane(page).getByRole("switch").count(), 4, "a shared server's room lists its connectors, each with its switch");
	same([await readRoom(page), listReads], [{ setPerTool: false, onlyReadingRunsFreely: true, addresses: false, waysToAdd: 0 }, []], "a shared server's room: its own line on what asks first, no way to Settings, no address shown or read");
	// With none added, who adds them.
	for (const one of [WIKI, BOARD, GONE, { id: "team-shelf" }]) await api("DELETE", `/api/mcp/servers/${one.id}`);
	await closeWindow(page);
	await openConnectors(page, "room");
	same(await pane(page).locator(".room-connectors-section p.cli-note").innerText(), `${WORDS.noneYet} ${SHARED_SERVER_ADMIN_LINE}`, "a shared server's room with no connector added");
	console.log("  ok  a shared server's room says what asks first there, and has no way to Settings");
}

let server: ChildProcessWithoutNullStreams | null = null;
try {
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: {
		[WIKI.id]: { displayName: WIKI.name, url: at("/wiki") },
		[BOARD.id]: { displayName: BOARD.name, url: at("/board") },
		[GONE.id]: { displayName: GONE.name, url: at("/gone") },
	} }));
	authStore.updateTokens(WIKI.id, { accessToken: "synthetic-token", refreshToken: "synthetic-refresh", expiresAt: Math.floor(Date.now() / 1000) + 86_400 }, at("/wiki"));
	// No model is ever asked; the app wants one set up to show its rooms.
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { synthetic: { name: "Synthetic", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "room-model", name: "Room Model", input: ["text"], contextWindow: 128000, maxTokens: 16384 }] } } }));
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, ...homeEnv }) as NodeJS.ProcessEnv, stdio: ["ignore", "ignore", "ignore"] });
	await waitForServer(server, baseUrl, 60_000);
	await api("POST", "/api/auth/api-key", { provider: "synthetic", key: "synthetic-test-key" });
	const browser = await chromium.launch();
	try {
		const page = await openPage(browser, desktop());
		page.setDefaultTimeout(15_000);
		await page.route("**/api/remote/client-context", (route) => looking === "at the computer" ? route.fallback() : route.fulfill({ json: looking === "shared" ? { remote: false, sharedServer: true } : { remote: true, capability: "full" } }));
		await page.route("**/api/persistent-agents/*/mcp-connectors", (route) => looking === "remote" && route.request().method() === "PUT" ? route.fulfill({ status: 403, json: { error: REMOTE_REFUSAL, code: "remote_local_only" } }) : route.fallback());
		await openConnectors(page, "settings");
		await checkOpensAtItsStart(page);
		await checkReconnectWaits(page);
		await checkAddressKeys(page);
		await checkAdd(page);
		await checkRemove(page);
		await checkOldAnswers(page);
		await checkSwitchedOff(page);
		await checkOpenConnectors(page);
		await checkArchived(page);
		await checkRemote(page);
		await checkSharedServer(page);
		await page.unrouteAll({ behavior: "ignoreErrors" });
	} finally {
		await browser.close();
	}
	console.log("settings connector steps ui smoke passed");
} finally {
	await stopSmokeServer(server);
	standIns.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
