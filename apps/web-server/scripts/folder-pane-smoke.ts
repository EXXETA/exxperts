// "What it may do" as a person uses it, the page of the room's settings that
// the room's Workspace leads to, against a real server in
// this process with a gateway playing the model: each change saves on its
// click, and a screen reader hears Saved where no row shows it; Change folder
// keeps whether the room changes files and runs programs, and Stop using keeps
// its programs and protection; a room with no folder shows only the folder's row, its one
// line, and the tab its sites; the three switches each say a line only where
// something isn't plain, and one true for the state they show in; turning protection off
// asks first, in words true for the room's programs, and turning it on saves
// at once; what was allowed besides follows the list; a phone only reads the list and is told to go
// to the computer for it and the server refuses its
// writes; an older Bounded room whose programs are turned on sends its next
// command to the box.
//
// The protection's states other than the one this computer has are stand-ins:
// a `page.route` that fulfils the list's read of the room with that state
// (each such row says "stand-in"). The box never starts here: the server's
// ask for a box is counted and refused, as a box that won't start is. A row
// that needs protection to run, or to not run, says skip where it can't, and
// where this kind of computer never can, which systems run it instead.
// Run: npm run smokes -- folder-pane
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page, type Request, type Route } from "playwright";

import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, putRunWithoutAsking, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { chooseRight, openAppHome, openMayDo, openRight, openRoomPanel, openSettingsHere, rightChoice, rightNow, rightRow } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { closeBrowser } from "./smoke-close-context.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("folder pane smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const ROWS = [
	"each change saves on its click and a screen reader hears Saved, while no row shows it; every save sends the room's Can change files and only running programs sends Commands; Escape closes the list and asks nothing",
	"another folder keeps Can change files off and Commands on; back in no folder of its own, Commands and protection are kept for the next one",
	"with no folder (stand-in reads): no switch but the one for web searches, which need no folder; the Protection switch only where the person turned it off",
	"a new room where protection runs gets commands on in Run without asking at its first folder",
	"the Commands line for each state (stand-in reads): protected, none in any mode, since nothing there needs saying; this computer, this computer with Can change files off (shown off and greyed), off by the person or for the folder, each on Ask and on Auto, where it says the room runs commands without asking; a failed read of the mode shows no Commands row",
	"with Can change files off a write is refused and no command or commands ask is offered, and with it on the same write lands and the ask is offered (on a computer with no protection)",
	"Can change files' line for each state and position (stand-in reads): on, no line; off, its commands only read too where protection is on, still change files where the person turned it off, for the folder or a cause not known, and go unnamed where this computer holds them off",
	"the Protection switch for each state (stand-in reads): on, movable and with no line where On, off and movable where the person turned it off, saying what turning it on does; off and held with only the cause, on one line, for this computer, this folder and not known, with no button on the row; no Unprotected mark anywhere on the page; also for a folder that is gone and with commands off",
	"turning the switch off asks first, in words for the room's Commands on and off: Cancel, Escape and the backdrop send nothing and leave it on, Turn off sends one {state:\"off\"}; turning it on saves at once, and the websites switch then shows the mode read with it, or nothing when that read fails; Home's list is read again (stand-in route)",
	"a refused protection change (stand-in route): a cause that stands says its line, a refusal with no cause standing says the whole sentence, a wait greys, any other failure puts the switch back with the failure line, and a failed read offers Try again",
	"in every protection state (stand-in reads) the websites the room was allowed are listed, to take back, with a folder and without one, and no folder is: those stand under the message box",
	"on a phone, in a room with a folder and in one without: the Workspace is the browser alone, with no way to the list, no list of what was allowed and no folder's name or path, and the list's page in Room settings says only that it is at the computer; there it has the list",
	"a paired device's writes are refused: the folder, Stop using, the protection and the list",
	"an older Bounded room reads Commands off and offers no command; once turned on in the list, its next command goes to the box (asked for, and refused as a box that won't start)",
	"a read of the list that began before a removal never puts the row back (stand-in route)",
	"the room's own text with Can change files off and Commands on: it can only read files while protection holds its commands, and its commands can still change files once the person turns protection off",
	"after Stop using, the read says commands start on exactly where the next folder's commands run without asking, not where they ask first or are off",
	"Stop using keeps a protection the person turned off: turned off through its route, then Stop using and the next folder, both the commands read and the folder read say Off by the person",
	"a folder saved with no tool choice keeps Can change files: left reading only, Stop using and the next folder saved with the folder alone (as the chat's pick sends it) read only, and the kept state goes with that save; left able to, it comes back able to; a new room's first folder, or one kept before the field, starts able to; a room with a folder, reading only, given another still reads only",
	"the kept Can change files is still there after the server starts again, and the next folder saved there reads only (a server of its own, started twice)",
	"a room left reading only with commands on and Run without asking: after Stop using the read says commands don't start on; on a computer with no protection the next folder offers neither commands nor their ask",
	"a room whose commands ran without asking, turned off with Commands off: once Commands is turned on, each command asks first; turned back on, they run without asking again",
];

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const waitUntil = waitEvery(50, 20_000);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-folder-pane-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const folders = path.join(home, "Documents");
for (const dir of [agentDir, agentsRoot, folders]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const MODEL = { provider: "openai-compatible", model: "room-model" };

// --- The gateway plays the model: each leg of a turn makes its calls, then it answers in words.
type Call = { name: string; args: Record<string, unknown> };
let legs: Call[][] = [];
let toolResults: string[] = [];
let offered: string[] = [];
/** Each offered tool's description, by name, as the model reads it. */
let described: Record<string, string> = {};
const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		const text = (message: any) => (typeof message?.content === "string" ? message.content : Array.isArray(message?.content) ? message.content.map((part: any) => String(part?.text ?? "")).join("") : "");
		const tools = (parsed.tools ?? []).map((tool: any) => String(tool?.function?.name ?? tool?.name ?? ""));
		const sinceUser = messages.slice(messages.map((message) => message?.role).lastIndexOf("user") + 1);
		if (tools.length > 0) {
			offered = tools;
			described = Object.fromEntries((parsed.tools ?? []).map((tool: any) => [String(tool?.function?.name ?? tool?.name ?? ""), String(tool?.function?.description ?? tool?.description ?? "")]));
			toolResults = sinceUser.filter((message) => message?.role === "tool").map(text);
		}
		const done = sinceUser.filter((message) => message?.role === "assistant").length;
		const leg = tools.length > 0 ? legs[done] : undefined;
		const base = { id: `cmpl_${done}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		if (leg) {
			const tool_calls = leg.map((call, index) => ({ index, id: `call_${Date.now()}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		} else {
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Done." }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 4, total_tokens: 154 } }));
		}
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
writeSetting(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
writeSetting(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-folder-pane" } });
writeSetting(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
writeSetting(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, {
	HOME: home,
	USERPROFILE: home,
	PORT: String(port),
	EXXETA_HOME: repoRoot,
	EXXPERTS_CODING_AGENT_DIR: agentDir,
	EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	EXXPERTS_REMOTE_TEST_ADDRESS: "::1",
	LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
});

const cards = await import("../src/room-box/card-text.js");
const { RoomBox } = await import("../src/room-box/box-session.js");
const { WindowsRoomBox } = await import("../src/room-box/windows/windows-engine.js");
const { BoxFault } = await import("../src/room-box/box-process.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
await import("../src/index.js");
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((response) => response.ok, () => false), "the server is up", 60_000);

// --- The server's ask for a room's box, counted by room and refused: no box ever starts here.
const boxAsks = new Map<string, number>();
const asksOf = (roomId: string) => boxAsks.get(roomId) ?? 0;
const noBox = function (this: object) {
	const roomId = String((this as any).options.roomId);
	boxAsks.set(roomId, asksOf(roomId) + 1);
	return Promise.reject(new BoxFault("the box did not start"));
};
// A Mac's and Linux' box, and Windows' own.
for (const box of [RoomBox, WindowsRoomBox]) Object.assign(box.prototype, { ensureRun: noBox });

async function json(pathname: string, init: AuthedFetchInit = {}, base = baseUrl): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${base}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const roomPath = (roomId: string, tail = "") => `/api/persistent-agents/${encodeURIComponent(roomId)}${tail}`;
const runtimeOf = (roomId: string, ...names: string[]) => path.join(agentsRoot, roomId, "runtime", ...names);
const folderRead = async (roomId: string) => (await json(roomPath(roomId, "/workspace-default"))).body;
const READ_TOOLS = ["read", "ls", "find", "grep"];
const ALL_TOOLS = [...READ_TOOLS, "write", "edit"];

let made = 0;
const newFolder = (name = `folder-${++made}`): string => {
	const folder = path.join(folders, name);
	fs.mkdirSync(folder, { recursive: true });
	return folder;
};
/** A room as this smoke needs it: made before commands started on unless `startsOn`, with a folder saved as given. */
async function newRoom(name: string, folder?: { root?: string; tools?: string[]; commands?: boolean; access?: "bounded" | "localFiles" }, startsOn = false): Promise<string> {
	const created = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const id = String(created.body?.agent?.id ?? "");
	assert(created.status === 201 && id, `${name} was made, got ${created.status}`);
	if (!startsOn) for (const file of ["commands-start-on.json", "bash-settings.json"]) fs.rmSync(runtimeOf(id, file), { force: true });
	if (folder) {
		const saved = await json(roomPath(id, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: folder.root ?? newFolder(), workspaceAccessMode: folder.access ?? "localFiles", ...(folder.tools ? { toolSelection: { kind: "custom", allowedToolNames: folder.tools } } : {}), ...(folder.commands === undefined ? {} : { bashEnabled: folder.commands }) }) });
		assert(saved.status === 200, `${name}'s folder was saved, got ${saved.status}: ${JSON.stringify(saved.body)}`);
	}
	return id;
}
/** What Stop using kept for the room's next folder, as on disk, or null. */
const keptOf = (roomId: string, root = agentsRoot) => {
	const file = path.join(root, roomId, "runtime", "commands-kept.json");
	return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
};
const storedCommands = (roomId: string) => {
	const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId);
	return policy ? policyStore.persistentRoomCommandsOf(policy) : null;
};
/** A list of tools in one order, so two lists compare by what is in them. */
const toolSet = (names: readonly string[] | undefined) => (names ? [...names].sort().join(",") : null);
const storedTools = (roomId: string) => {
	const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId);
	return policy ? toolSet(policyStore.persistentRoomCapabilityPolicyView(policy).allowedToolNames) : null;
};

const WebSocketImpl: any = (await import("ws")).default;
let conversations = 0;
/** One message in a fresh conversation whose turn makes these calls, its cards answered yes: what the tools gave back and what the model was offered. */
async function turn(roomId: string, calls: Call[][]): Promise<{ results: string[]; tools: string[] }> {
	const conversation = `conversation-${++conversations}`;
	const seeded = await json(roomPath(roomId, `/threads/${conversation}`), { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) });
	assert(seeded.status === 200, `${conversation} was seeded, got ${seeded.status}`);
	const ws = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	ws.addEventListener("message", (event: any) => {
		let frame: any;
		try { frame = JSON.parse(String(event.data)); } catch { return; }
		frames.push(frame);
		// The command question's yes, a floor later, as a person reads first: a yes sooner is asked again.
		if (frame.type === "ui_request" && frame.kind === "run") setTimeout(() => ws.send(JSON.stringify({ type: "ui_response", id: frame.id, value: true })), cards.ANSWER_FLOOR_MS + 50);
	});
	await new Promise<void>((resolve, reject) => { ws.addEventListener("open", () => resolve()); ws.addEventListener("error", () => reject(new Error("websocket failed to connect"))); });
	try {
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), `${conversation} is ready`);
		legs = calls;
		toolResults = [];
		offered = [];
		ws.send(JSON.stringify({ type: "prompt", text: "Work in the folder." }));
		await waitUntil(() => frames.some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the turn ended");
		await waitForTurnSettled(json, roomId, "the turn has settled");
		return { results: toolResults, tools: offered };
	} finally {
		ws.close();
	}
}

// --- The page.
const browser = await chromium.launch();
async function newPage(context: { remote?: boolean } = {}): Promise<Page> {
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
	if (context.remote) {
		await page.route("**/api/remote/client-context", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ remote: true, capability: "full", sharedServer: false }) }));
	}
	await openAppHome(page, baseUrl);
	return page;
}
const paneOf = (page: Page) => page.locator(".settings-dialog .room-rights");
/** The websites the person allowed, under it. */
const allowedSites = (page: Page) => paneOf(page).getByRole("region", { name: cards.ALLOWED_SITES, exact: true });
/** The page in this room, read anew unless it is there already. */
async function enterRoom(page: Page, roomId: string): Promise<void> {
	if (await page.evaluate(() => location.hash) === `#/room/${roomId}`) return;
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	// The list of rooms was read before this one was made.
	await page.reload();
	await page.locator("textarea").first().waitFor({ timeout: 30_000 });
}
const drawn = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
/** The list opened as a person opens it, in the room's settings, and read anew. `loaded` false: a read that fails draws no row, so nothing waits for one. */
async function openPane(page: Page, roomId: string, { loaded = true } = {}) {
	await enterRoom(page, roomId);
	// It opens as it stood at the last visit, and reads once ahead of itself: what it says counts once every read since the press is answered.
	const reads = ["/workspace-default", "/bash-settings", "/computer", "/search-asks", "/picture-asks"].map((tail) => ({ path: roomPath(roomId, tail), out: new Set<Request>(), answered: 0 }));
	const readOf = (request: Request) => (request.method() === "GET" ? reads.find((read) => new URL(request.url()).pathname === read.path) : undefined);
	const asked = (request: Request) => { readOf(request)?.out.add(request); };
	const answered = (request: Request) => { const read = readOf(request); if (read?.out.delete(request)) read.answered += 1; };
	const pane = paneOf(page);
	page.on("request", asked).on("requestfinished", answered).on("requestfailed", answered);
	try {
		if (loaded) await openMayDo(page);
		else {
			await openSettingsHere(page);
			await page.locator(".settings-dialog-nav-item").filter({ hasText: cards.MAY_DO }).first().click();
			await pane.waitFor({ timeout: 15_000 });
		}
		await drawn(page);
		await waitUntil(() => reads.every((read) => read.answered > 0 && read.out.size === 0), "the list has read the room");
	} finally {
		page.off("request", asked).off("requestfinished", answered).off("requestfailed", answered);
	}
	await drawn(page);
	if (loaded) await paneOf(page).locator(".rights-row").first().waitFor({ timeout: 15_000 });
	return pane;
}
const paneGone = (page: Page) => page.locator(".settings-dialog").first().waitFor({ state: "detached", timeout: 10_000 });
/** Room settings closed by its Close: the room stands as it did. */
async function closePane(page: Page): Promise<void> {
	await page.locator(".settings-dialog-close").filter({ visible: true }).first().click();
	await paneGone(page);
}
/** A row's choices put away with Escape. With none open the key would close the whole window. */
async function closeMenu(page: Page): Promise<void> {
	const menu = paneOf(page).getByRole("menu");
	if (await menu.count() === 0) return;
	await page.keyboard.press("Escape");
	await menu.waitFor({ state: "detached", timeout: 10_000 });
}
/** Stand-in: the list's read of this room, changed as `edit` says, the rest as the server answers. */
async function standInRead(page: Page, roomId: string, edit: (body: any) => any): Promise<() => Promise<void>> {
	const pattern = `**${roomPath(roomId, "/workspace-default")}`;
	const handler = async (route: Route) => {
		if (route.request().method() !== "GET") return route.continue();
		const response = await route.fetch();
		await route.fulfill({ response, json: edit(await response.json()) }).catch(() => {}); // a read still out when the stand-in ends
	};
	await page.route(pattern, handler);
	return () => page.unroute(pattern, handler);
}
/** The room's mode as the list reads it, stood in for: the answer's settings as the server words them in the stand-in's protection, or a failed read. */
async function standInMode(page: Page, roomId: string, mode: StoredMode | "fails"): Promise<() => Promise<void>> {
	const pattern = `**${roomPath(roomId, "/bash-settings")}`;
	const handler = async (route: Route) => {
		if (route.request().method() !== "GET") return route.continue();
		if (mode === "fails") return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "unreadable" }) });
		const response = await route.fetch();
		const body = await response.json();
		const { free: _free, ...settings } = body.settings ?? {};
		await route.fulfill({ response, json: { ...body, settings: { ...settings, ...mode } } }).catch(() => {}); // a read still out when the stand-in ends
	};
	await page.route(pattern, handler);
	return () => page.unroute(pattern, handler);
}
const rowOf = (page: Page, name: string) => rightRow(paneOf(page), name);
const nowOf = (page: Page, name: string) => rightNow(paneOf(page), name);
const linesOf = (page: Page, name: string) => rowOf(page, name).locator(".list-row-second").allInnerTexts();
/** What it may do in its folders. */
const FOLDER = cards.CHANGE_FILES;
/** What the list's page says on a paired phone, where it is only read. */
const AT_YOUR_COMPUTER = "You can change this at your computer.";
const setChanges = (page: Page, choice: string) => chooseRight(paneOf(page), FOLDER, choice);
const setPrograms = (page: Page, choice: string) => chooseRight(paneOf(page), cards.COMMANDS, choice);
const setOthers = (page: Page, choice: string) => chooseRight(paneOf(page), cards.OTHER_FILES, choice);
/** Whether a row has choices to open. */
const canMove = async (page: Page, name: string) => await rowOf(page, name).locator("button.list-row-words").count() === 1;
/** The window's live line: what a screen reader hears after a change. */
const heard = (page: Page) => paneOf(page).locator(".sr-only[role=status]");
/** A change took: the screen reader hears Saved, and no row shows it. */
async function savedHeardNotShown(page: Page): Promise<void> {
	await waitUntil(async () => (await heard(page).textContent()) === cards.SAVED, "a screen reader hears Saved");
	const shown = await paneOf(page).locator(".list-row").getByText(cards.SAVED, { exact: true }).count();
	assert(shown === 0, `no row shows Saved, got ${shown}`);
}
/**
 * A room's mode as the settings route words it (card-text.ts's `commandModeOf`):
 * `autoApprove` for any mode but Ask, `free` for Auto in a protected room.
 */
type StoredMode = { autoApprove: boolean; opensSites?: true };
const ON_ASK: StoredMode = { autoApprove: false };
const ON_SEMI: StoredMode = { autoApprove: true };
const ON_AUTO_PROTECTED: StoredMode = { autoApprove: true, opensSites: true };
const ON_AUTO_UNPROTECTED: StoredMode = { autoApprove: true };
/** Asks before commands and opens websites by itself, chosen apart before the two went together. */
const ON_MIXED: StoredMode = { autoApprove: false, opensSites: true };
const PROTECTIONS = {
	on: { state: "on" },
	person: { state: "off" },
	computer: { state: "off", cause: "computer" },
	folder: { state: "off", cause: "folder" },
	unknown: { state: "off", cause: "unknown" },
} as const;
type ProtectionKey = keyof typeof PROTECTIONS;

/** The word of a room whose commands are on. */
const programsWord = (key: ProtectionKey, mode: StoredMode): string => mode === ON_MIXED ? "Asks before commands" : !mode.autoApprove ? cards.MODE_NAMES.ask : key === "on" && !mode.opensSites ? cards.MODE_NAMES.semi : key === "on" || key === "unknown" ? cards.MODE_NAMES.auto : cards.FULL_ACCESS;

/** Where this computer's protection stands, as the server reads it for a room. */
const protectionHere = async (roomId: string) => (await folderRead(roomId))?.protection as { state: string; cause?: string } | undefined;

/**
 * Why a row didn't run here. "skip" is a gap: this kind of computer could have
 * run it. `onlyOn` names the systems that run a row this kind never can, in the
 * words the smoke runner takes as another system's part (ONLY_ON in
 * scripts/run-smokes.mjs), so it is no gap here.
 */
type LeftOut = "skip" | { onlyOn: string };
/** Protection runs only on a person's own Mac or Windows PC (roomBoxComputer, src/room-box/box-available.ts); there a row that finds none is a gap. */
const WITHOUT_PROTECTION: LeftOut = process.platform === "darwin" || process.platform === "win32" ? "skip" : { onlyOn: "only on macOS or Windows, where protection runs" };

let passed = 0;
let skipped = 0;
let elsewhere = 0;
const failures: string[] = [];
let rowAt = 0;
const only = process.env.ONLY ? Number(process.env.ONLY) : null;
async function row(name: string, body: () => Promise<void | LeftOut>, why?: string): Promise<void> {
	const at = rowAt++;
	assert(ROWS[at] === name, `rows run in the order ROWS lists them: ${name}`);
	if (only !== null && only !== at + 1) return;
	try {
		const left = await body();
		if (left === "skip") {
			skipped += 1;
			console.log(`  skip ${name} (${why})`);
			return;
		}
		if (left) {
			elsewhere += 1;
			console.log(`SKIPPED: ${name} (${left.onlyOn})`);
			return;
		}
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

console.log("folder pane smoke");
try {
	const page = await newPage();

	await row(ROWS[0], async () => {
		const roomId = await newRoom("Click Desk", { tools: ALL_TOOLS, commands: false });
		const puts: any[] = [];
		page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith(roomPath(roomId, "/workspace-default"))) puts.push(request.postDataJSON()); });
		await openPane(page, roomId);
		await setPrograms(page, cards.ASKS);
		await savedHeardNotShown(page);
		assert(storedCommands(roomId) === "on", `running programs saved on its click, stored ${storedCommands(roomId)}`);
		await setChanges(page, cards.NO);
		await waitUntil(() => storedTools(roomId) === toolSet(READ_TOOLS), "Can change files saved on its click");
		await savedHeardNotShown(page);
		assert(storedTools(roomId) === toolSet(READ_TOOLS), `Can change files saved on its click, stored ${storedTools(roomId)}`);
		assert(puts.length === 2, `one save for each click, got ${puts.length}`);
		assert(puts[0].bashEnabled === true && toolSet(puts[0].toolSelection?.allowedToolNames) === toolSet(ALL_TOOLS) && !("root" in puts[0]), `the Commands save sends Commands with the room's Can change files, got ${JSON.stringify(puts[0])}`);
		assert(!("bashEnabled" in puts[1]) && toolSet(puts[1].toolSelection?.allowedToolNames) === toolSet(READ_TOOLS), `the Can change files save leaves Commands as they stand, got ${JSON.stringify(puts[1])}`);
		assert(storedCommands(roomId) === "on", "Commands stay on after Can change files is turned off");
		await page.keyboard.press("Escape");
		await paneGone(page);
		assert(await page.getByRole("alertdialog").count() === 0, "leaving the list after a change asks nothing");
	});

	await row(ROWS[1], async () => {
		const roomId = await newRoom("Keep Desk", { tools: READ_TOOLS, commands: true });
		fs.writeFileSync(runtimeOf(roomId, "protection.json"), JSON.stringify({ schemaVersion: 1, state: "on", updatedAt: "2026-11-01T00:00:00.000Z" }));
		const protectionBefore = fs.readFileSync(runtimeOf(roomId, "protection.json"), "utf8");
		assert(storedCommands(roomId) === "on" && storedTools(roomId) === toolSet(READ_TOOLS), `the room starts with Can change files off and Commands on, got ${storedTools(roomId)} / ${storedCommands(roomId)}`);
		const works = async (root: string) => { const saved = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root }) }); assert(saved.status === 200, `the folder was saved, got ${saved.status}: ${JSON.stringify(saved.body)}`); };
		const next = newFolder("Keep next");
		await works(next);
		assert(storedTools(roomId) === toolSet(READ_TOOLS) && storedCommands(roomId) === "on", `the new folder keeps Can change files off and Commands on, got ${storedTools(roomId)} / ${storedCommands(roomId)}`);
		assert((await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" })).status === 200 && policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots[0]?.path !== next, "Stop using clears the folder");
		await works(next);
		assert(storedCommands(roomId) === "on", `after Stop using, the next folder has Commands as they were, got ${storedCommands(roomId)}`);
		assert(fs.readFileSync(runtimeOf(roomId, "protection.json"), "utf8") === protectionBefore, "Stop using and the next folder leave the protection as it was");
	});

	await row(ROWS[2], async () => {
		const roomId = await newRoom("Bare Desk");
		const read = (protection: object, commandsStartOn: boolean) => (body: any) => ({ ...body, policy: null, warnings: [], protection, commandsStartOn });
		const look = async () => ({
			programs: await rowOf(page, cards.COMMANDS).count(),
			others: await rowOf(page, cards.OTHER_FILES).count(),
		});
		for (const [label, protection, startsOn, expected] of [
			["On, commands start on", PROTECTIONS.on, true, { programs: 0, others: 0 }],
			["On, commands don't start on", PROTECTIONS.on, false, { programs: 0, others: 0 }],
			["turned off by the person", PROTECTIONS.person, true, { programs: 0, others: 1 }],
			["this computer", PROTECTIONS.computer, true, { programs: 0, others: 0 }],
		] as const) {
			const unroute = await standInRead(page, roomId, read(protection, startsOn));
			try {
				await openPane(page, roomId);
				await rowOf(page, cards.PUBLIC_SITES).waitFor({ timeout: 10_000 });
				const seen = await look();
				assert(JSON.stringify(seen) === JSON.stringify(expected), `stand-in ${label}: got ${JSON.stringify(seen)}`);
				await closePane(page);
			} finally {
				await unroute();
			}
		}
	});

	await row(ROWS[3], async () => {
		const roomId = await newRoom("First Folder Desk", undefined, true);
		const protection = await protectionHere(roomId);
		if (protection?.state !== "on") return WITHOUT_PROTECTION;
		const saved = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: newFolder("First folder") }) });
		assert(saved.status === 200, `the first folder was saved, got ${saved.status}`);
		const settings = (await json(roomPath(roomId, "/bash-settings"))).body?.settings;
		// "automatic": on by the start-on default, which holds only where protection runs.
		assert(storedCommands(roomId) === "automatic" && settings?.autoApprove === true, `the first folder's commands start on in Run without asking, got ${storedCommands(roomId)} / ${JSON.stringify(settings)}`);
		await openPane(page, roomId);
		assert(await nowOf(page, cards.COMMANDS) === cards.MODE_NAMES.auto, "the list shows that it runs programs by itself");
		await closePane(page);
	}, "needs a computer where protection runs");

	const linesDesk = await newRoom("Lines Desk", { tools: ALL_TOOLS, commands: true });
	const linesReadDesk = await newRoom("Lines Read Desk", { tools: READ_TOOLS, commands: true });

	await row(ROWS[4], async () => {
		const expected: Array<[ProtectionKey, string, boolean, string | null, StoredMode]> = [
			["on", "Lines Desk", true, cards.MODE_LINES.auto, ON_ASK],
			["on", "Lines Desk", true, cards.MODE_LINES.auto, ON_SEMI],
			["on", "Lines Read Desk", false, cards.MODE_LINES.auto, ON_SEMI],
			["on", "Lines Desk", true, cards.MODE_LINES.auto, ON_AUTO_PROTECTED],
			["on", "Lines Read Desk", false, cards.MODE_LINES.auto, ON_AUTO_PROTECTED],
			["on", "Lines Desk", true, cards.MODE_LINES.auto, ON_MIXED],
			["computer", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_ASK],
			["computer", "Lines Read Desk", false, cards.COMMANDS_NEED_CHANGES_LINE, ON_ASK],
			["computer", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_AUTO_UNPROTECTED],
			["computer", "Lines Read Desk", false, cards.COMMANDS_NEED_CHANGES_LINE, ON_AUTO_UNPROTECTED],
			["person", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_ASK],
			["person", "Lines Read Desk", false, cards.FULL_ACCESS_LINE, ON_ASK],
			["person", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_AUTO_UNPROTECTED],
			["person", "Lines Read Desk", false, cards.FULL_ACCESS_LINE, ON_AUTO_UNPROTECTED],
			["folder", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_ASK],
			["folder", "Lines Desk", true, cards.FULL_ACCESS_LINE, ON_AUTO_UNPROTECTED],
		];
		for (const [key, name, canChange, line, mode] of expected) {
			const roomId = name === "Lines Desk" ? linesDesk : linesReadDesk;
			// Commands read on, so a switch shown off says the list held it.
			const unroute = await standInRead(page, roomId, (body) => ({ ...body, protection: PROTECTIONS[key], policy: { ...body.policy, bashEnabled: true } }));
			const unrouteMode = await standInMode(page, roomId, mode);
			try {
				await openPane(page, roomId);
				const held = key === "computer" && !canChange;
				// What they reach stands with the choice to run them; the row says what they are for, unless they are held or the room may only read its files.
				const shown = [await linesOf(page, cards.COMMANDS), held ? null : await rightChoice(await openRight(paneOf(page), cards.COMMANDS), key === "on" ? cards.MODE_NAMES.auto : cards.FULL_ACCESS).locator("small").innerText()];
				if (!held) {
					// Between the two only where a room can be protected: else its commands reach every website.
					const offered = await paneOf(page).getByRole("menuitemradio").locator("span").evaluateAll((spans) => spans.map((span) => span.firstChild?.textContent));
					assert(same(offered, key === "on" || key === "person" ? [cards.ASKS, cards.MODE_NAMES.semi, cards.MODE_NAMES.auto, cards.FULL_ACCESS, cards.NO] : [cards.ASKS, cards.FULL_ACCESS, cards.NO]), `stand-in ${key}: the choices for its programs, got ${JSON.stringify(offered)}`);
					await closeMenu(page);
				}
				assert(same(shown, held ? [[line], null] : [[canChange ? cards.PROGRAMS_WHAT_LINE : key === "on" ? cards.PROGRAMS_ONLY_READ_LINE : cards.PROGRAMS_STILL_CHANGE_LINE], line]), `stand-in ${key} read as ${JSON.stringify(mode)}, Can change files ${canChange ? "on" : "off"}: what is said of its programs, got ${JSON.stringify(shown)}`);
				// How it opens public websites always stands there; they go with the programs, with nothing to choose, unless the two were chosen apart.
				const offers = mode === ON_MIXED;
				const opens = key === "on" ? mode.opensSites === true : mode.autoApprove && !held;
				const sites = [await nowOf(page, cards.PUBLIC_SITES), await linesOf(page, cards.PUBLIC_SITES), await canMove(page, cards.PUBLIC_SITES)];
				assert(same(sites, [opens ? cards.YES : cards.ASKS, [offers || held ? cards.PUBLIC_SITES_WHAT_LINE : cards.PUBLIC_SITES_GO_ALONG_LINE], offers]), `stand-in ${key} read as ${JSON.stringify(mode)}: how it opens websites, got ${JSON.stringify(sites)}`);
				if (opens && offers) {
					assert((await (await openRight(paneOf(page), cards.PUBLIC_SITES)).innerText()).includes(cards.OPEN_SITES_ON_LINE), "the choice to open websites says what it can miss");
					await closeMenu(page);
				}
				const programs = [await nowOf(page, cards.COMMANDS), await canMove(page, cards.COMMANDS)];
				assert(same(programs, [held ? cards.NO : programsWord(key, mode), !held]), `stand-in ${key}, Can change files ${canChange ? "on" : "off"}: how it runs programs, got ${JSON.stringify(programs)}`);
				await closePane(page);
			} finally {
				await unroute();
				await unrouteMode();
			}
		}
		// With commands off the websites have a choice of their own, which says what it can miss.
		for (const [mode, stands] of [[ON_ASK, cards.ASKS], [ON_MIXED, cards.YES]] as const) {
			const unroute = await standInRead(page, linesDesk, (body) => ({ ...body, protection: PROTECTIONS.on, policy: { ...body.policy, bashEnabled: false } }));
			const unrouteMode = await standInMode(page, linesDesk, mode);
			try {
				await openPane(page, linesDesk);
				const seen = [await nowOf(page, cards.COMMANDS), await nowOf(page, cards.PUBLIC_SITES), await linesOf(page, cards.PUBLIC_SITES), await rightChoice(await openRight(paneOf(page), cards.PUBLIC_SITES), cards.YES).locator("small").innerText()];
				assert(same(seen, [cards.NO, stands, [cards.PUBLIC_SITES_WHAT_LINE], cards.OPEN_SITES_ON_LINE]), `commands off, read as ${JSON.stringify(mode)}: websites are chosen by themselves, got ${JSON.stringify(seen)}`);
				await closeMenu(page);
				await closePane(page);
			} finally {
				await unroute();
				await unrouteMode();
			}
		}
		// A mode that can't be read: the list shows no Commands row rather than another mode's.
		const unroute = await standInRead(page, linesDesk, (body) => ({ ...body, protection: PROTECTIONS.on, policy: { ...body.policy, bashEnabled: true } }));
		const unrouteMode = await standInMode(page, linesDesk, "fails");
		try {
			await openPane(page, linesDesk, { loaded: false });
			await paneOf(page).getByText(cards.FOLDER_LOAD_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
			assert(await paneOf(page).locator(".rights-row").count() === 0, "a failed read of the mode shows rows");
			await closePane(page);
		} finally {
			await unroute();
			await unrouteMode();
		}
	});

	await row(ROWS[5], async () => {
		const readOnly = await newRoom("Read Only Desk", { tools: READ_TOOLS, commands: false });
		const protection = await protectionHere(readOnly);
		if (protection?.state === "on") return { onlyOn: "only on Linux, where no protection runs" };
		if (!(protection?.state === "off" && protection.cause === "computer")) return "skip";
		const folderOf = (roomId: string) => String(policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots[0]?.path);
		const refused = path.join(folderOf(readOnly), "refused.txt");
		const without = await turn(readOnly, [[{ name: "write", args: { path: refused, content: "no" } }]]);
		assert(!without.tools.includes("write") && !fs.existsSync(refused), `with Can change files off the room has no write and nothing lands, offered ${without.tools.join(",")}`);
		assert(!without.tools.includes("bash") && !without.tools.includes("ask_for_commands"), `with Can change files off commands can't run here, so neither they nor their ask are offered: offered ${without.tools.join(",")}`);
		const writer = await newRoom("Writer Desk", { tools: ALL_TOOLS, commands: false });
		const landed = path.join(folderOf(writer), "landed.txt");
		const withIt = await turn(writer, [[{ name: "write", args: { path: landed, content: "yes" } }]]);
		assert(withIt.tools.includes("write") && fs.existsSync(landed), `with Can change files on the same write lands, results ${JSON.stringify(withIt.results)}`);
		assert(withIt.tools.includes("ask_for_commands"), `with Can change files on the room may ask for commands, offered ${withIt.tools.join(",")}`);
		// The room's questions show above the message box, so what the model reads of them never calls one a card.
		const asking = described.ask_for_commands ?? "";
		assert(asking.includes("They see your reason and say yes or no.") && !/\bcards?\b/i.test(asking), `the commands question's description as the model reads it: ${asking}`);
		// A save answers with the room as the next read gives it: commands on, then Can change files turned off, which here stops them; and a list without Read, no folder.
		const flip = await newRoom("Flip Desk", { tools: ALL_TOOLS, commands: true });
		assert((await folderRead(flip)).policy?.bashEnabled === true, "the room starts with Can change files and Commands on");
		const asked = await json(roomPath(flip, "/workspace-default"), { method: "PUT", body: JSON.stringify({ toolSelection: { kind: "custom", allowedToolNames: READ_TOOLS } }) });
		assert(asked.status === 200 && asked.body.policy?.bashEnabled === false && (await folderRead(flip)).policy?.bashEnabled === false, `the save's answer and the next read agree on commands, got ${JSON.stringify(asked.body.policy?.bashEnabled)}`);
		const noRead = await json(roomPath(writer, "/workspace-default"), { method: "PUT", body: JSON.stringify({ toolSelection: { kind: "custom", allowedToolNames: ["ls"] } }) });
		assert(noRead.status === 200 && noRead.body.policy === null && (await folderRead(writer)).policy === null, `a list without Read answers no folder, as the next read does, got ${JSON.stringify(noRead.body.policy)}`);
	}, "needs a computer with no protection: the Linux stand-in");

	await row(ROWS[6], async () => {
		const offLines: Record<ProtectionKey, string> = {
			on: cards.CAN_CHANGE_FILES_OFF_LINE,
			person: cards.CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE,
			folder: cards.CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE,
			unknown: cards.CAN_CHANGE_FILES_OFF_UNPROTECTED_LINE,
			computer: cards.CAN_CHANGE_FILES_OFF_NO_COMMANDS_LINE,
		};
		for (const [key, name, line] of (Object.keys(offLines) as ProtectionKey[]).flatMap((key) => [[key, "Lines Desk", null], [key, "Lines Read Desk", offLines[key]]] as const)) {
			const unroute = await standInRead(page, name === "Lines Desk" ? linesDesk : linesReadDesk, (body) => ({ ...body, protection: PROTECTIONS[key] }));
			try {
				await openPane(page, name === "Lines Desk" ? linesDesk : linesReadDesk);
				const reads = line !== null;
				assert(await nowOf(page, FOLDER) === (reads ? cards.NO : cards.YES), `stand-in ${key} in ${name}: what it may do in its folder, got ${await nowOf(page, FOLDER)}`);
				const choice = await rightChoice(await openRight(paneOf(page), FOLDER), cards.NO).locator("small").innerText();
				assert(choice === offLines[key], `stand-in ${key} in ${name}: what its No says, got ${choice}`);
				await closeMenu(page);
				await closePane(page);
			} finally {
				await unroute();
			}
		}
	});

	await row(ROWS[7], async () => {
		const goneDesk = await newRoom("Gone Desk", { root: newFolder("gone"), tools: ALL_TOOLS, commands: false });
		fs.rmSync(path.join(folders, "gone"), { recursive: true, force: true });
		// Each state: the warning over the list, how the row stands, and its line. Where the computer or the folder can't hold commands there is nothing to choose, so no row.
		const states: Array<[ProtectionKey, string | null, string | null, string | null]> = [
			["on", null, cards.NO, cards.OTHER_FILES_KEPT_LINE],
			["person", cards.PROTECTION_OFF_TITLE, cards.YES, cards.PROTECTION_OFF_LINE],
			["computer", cards.OPEN_COMPUTER_TITLE, null, null],
			["folder", cards.OPEN_FOLDER_TITLE, null, null],
			["unknown", null, "", cards.OTHER_FILES_CHECKING_LINE],
		];
		for (const [roomId, name] of [[linesDesk, "Lines Desk"], [goneDesk, "Gone Desk"]] as const) {
			for (const [key, warning, stands, line] of states) {
				const unroute = await standInRead(page, roomId, (body) => ({ ...body, protection: PROTECTIONS[key], protectionHelp: undefined }));
				try {
					await openPane(page, roomId);
					await rowOf(page, cards.COMMANDS).waitFor({ timeout: 10_000 });
					const others = rowOf(page, cards.OTHER_FILES), note = paneOf(page).getByRole("note");
					const there = await others.count() > 0;
					const seen = {
						warning: await note.count() ? await note.locator("b").innerText() : null,
						now: !there ? null : await others.locator(".list-row-end").count() ? await nowOf(page, cards.OTHER_FILES) : "",
						line: there ? (await linesOf(page, cards.OTHER_FILES))[0] ?? null : null,
						choices: there && await canMove(page, cards.OTHER_FILES) ? await (await openRight(paneOf(page), cards.OTHER_FILES)).getByRole("menuitemradio").count() : 0,
					};
					// On Windows a command can see some of the names there.
					const says = key === "on" && process.platform === "win32" && await nowOf(page, cards.COMMANDS) !== cards.NO ? cards.OTHER_FILES_NAMES_LINE : line;
					assert(same(seen, { warning, now: stands, line: says, choices: stands ? 2 : 0 }), `stand-in ${key} in ${name}: got ${JSON.stringify(seen)}`);
					await closeMenu(page);
					await closePane(page);
				} finally {
					await unroute();
				}
			}
		}
		const goneRead = await folderRead(goneDesk);
		assert((goneRead?.warnings ?? []).length > 0 && goneRead?.policy?.bashEnabled === false, "the gone folder's room reads its folder missing, with commands off");
	});

	await row(ROWS[8], async () => {
		const roomId = await newRoom("Turn Desk", { tools: ALL_TOOLS, commands: false });
		let shown: object = PROTECTIONS.on;
		const sent: any[] = [];
		const unroute = await standInRead(page, roomId, (body) => ({ ...body, protection: shown }));
		await page.route(`**${roomPath(roomId, "/protection")}`, async (route) => {
			const body = route.request().postDataJSON();
			sent.push(body);
			shown = body.state === "off" ? PROTECTIONS.person : PROTECTIONS.on;
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agentId: roomId, protection: shown }) });
		});
		let listReads = 0;
		page.on("request", (request) => { if (request.method() === "GET" && new URL(request.url()).pathname === "/api/persistent-agents") listReads += 1; });
		try {
			const question = page.getByRole("alertdialog", { name: cards.TURN_OFF_PROTECTION_TITLE });
			const others = () => nowOf(page, cards.OTHER_FILES).catch(() => null);
			const ask = async () => {
				await setOthers(page, cards.YES);
				await question.waitFor({ timeout: 10_000 });
			};
			// With the room's Commands on, the question says what they will be able to do.
			const unrouteOn = await standInRead(page, linesDesk, (body) => ({ ...body, protection: PROTECTIONS.on, policy: { ...body.policy, bashEnabled: true } }));
			try {
				await openPane(page, linesDesk);
				await ask();
				const said = await question.innerText();
				assert(said.includes(cards.TURN_OFF_PROTECTION_BODY) && !said.includes(cards.TURN_OFF_PROTECTION_BODY_COMMANDS_OFF), `with Commands on, the question says what commands will be able to do, got ${said}`);
				await question.getByRole("button", { name: cards.CANCEL, exact: true }).click();
				await question.waitFor({ state: "detached", timeout: 10_000 });
				await closePane(page);
			} finally {
				await unrouteOn();
			}
			// Turn Desk's Commands are off: the question says what they could do once turned on.
			await openPane(page, roomId);
			await ask();
			const said = await question.innerText();
			assert(said.includes(cards.TURN_OFF_PROTECTION_BODY_COMMANDS_OFF) && !said.includes(cards.TURN_OFF_PROTECTION_BODY), `with Commands off, the question says what commands could do once turned on, got ${said}`);
			assert(await question.getByRole("button", { name: cards.CANCEL, exact: true }).evaluate((el) => el === document.activeElement), "the focus starts on Cancel");
			await question.getByRole("button", { name: cards.CANCEL, exact: true }).click();
			await question.waitFor({ state: "detached", timeout: 10_000 });
			await ask();
			await page.keyboard.press("Escape");
			await question.waitFor({ state: "detached", timeout: 10_000 });
			await ask();
			await page.locator(".confirm-dialog-backdrop:not(.is-closing)").click({ position: { x: 4, y: 4 } });
			await question.waitFor({ state: "detached", timeout: 10_000 });
			assert(sent.length === 0, `Cancel, Escape and the backdrop send nothing, got ${JSON.stringify(sent)}`);
			assert(await others() === cards.NO, "after Cancel, Escape and the backdrop it still doesn't see them");
			const readsBefore = listReads;
			await ask();
			await question.getByRole("button", { name: cards.TURN_OFF, exact: true }).click();
			await waitUntil(async () => await others() === cards.YES && (await heard(page).textContent()) === cards.SAVED, "the row says so once Turn off has saved");
			assert(JSON.stringify(sent) === JSON.stringify([{ state: "off" }]), `Turn off sends one {state:"off"}, got ${JSON.stringify(sent)}`);
			await waitUntil(() => listReads > readsBefore, "Home's list is read again after Turn off");
			const readsBeforeOn = listReads;
			await setOthers(page, cards.NO);
			await waitUntil(async () => await others() === cards.NO && JSON.stringify(sent.at(-1)) === JSON.stringify({ state: "on" }), "turning the switch on saves");
			assert(await page.getByRole("alertdialog").count() === 0 && JSON.stringify(sent) === JSON.stringify([{ state: "off" }, { state: "on" }]), `turning it on saves at once, with no question, got ${JSON.stringify(sent)}`);
			await waitUntil(() => listReads > readsBeforeOn, "Home's list is read again after Turn on");
			// Back on, the list shows the mode read with it: Auto's switch on, and no switch at all when that read fails.
			for (const mode of [ON_AUTO_PROTECTED, "fails"] as const) {
				await ask();
				await question.getByRole("button", { name: cards.TURN_OFF, exact: true }).click();
				await waitUntil(async () => await others() === cards.YES && (await heard(page).textContent()) === cards.SAVED, "the row says all of them again");
				const unrouteMode = await standInMode(page, roomId, mode);
				// Its Commands are off: read on, since only there is a mode to show.
				const unrouteCommands = await standInRead(page, roomId, (body) => ({ ...body, protection: shown, policy: { ...body.policy, bashEnabled: true } }));
				try {
					await setOthers(page, cards.NO);
					if (mode === "fails") {
						await paneOf(page).getByText(cards.FOLDER_LOAD_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
						assert(await paneOf(page).locator(".rights-row").count() === 0, "back on, a failed read of the mode shows rows");
					} else {
						await waitUntil(async () => await others() === cards.NO && await nowOf(page, cards.COMMANDS) === cards.MODE_NAMES.auto && await nowOf(page, cards.PUBLIC_SITES) === cards.YES && !(await canMove(page, cards.PUBLIC_SITES)), "back on, a room read as Auto runs commands and opens websites by itself");
					}
				} finally {
					await unrouteCommands();
					await unrouteMode();
				}
			}
			await closePane(page);
		} finally {
			await unroute();
			await page.unroute(`**${roomPath(roomId, "/protection")}`);
		}
	});

	await row(ROWS[9], async () => {
		const roomId = await newRoom("Refuse Desk", { tools: ALL_TOOLS, commands: false });
		let shown: object = PROTECTIONS.on;
		let readFails = false;
		let answer: { status: number; body: object } = { status: 500, body: {} };
		const pattern = `**${roomPath(roomId, "/workspace-default")}`;
		await page.route(pattern, async (route) => {
			if (route.request().method() !== "GET") return route.continue();
			if (readFails) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal Server Error" }) });
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), protection: shown } });
		});
		await page.route(`**${roomPath(roomId, "/protection")}`, (route) => route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) }));
		const SERVER_WORDS = "The server's own words, never shown.";
		try {
			await openPane(page, roomId);
			const turnOff = async () => {
				await setOthers(page, cards.YES);
				await page.getByRole("alertdialog").getByRole("button", { name: cards.TURN_OFF, exact: true }).click();
			};
			// A cause stands now: the warning over the list says it, and no failure line.
			answer = { status: 409, body: { error: SERVER_WORDS, code: "protection_unavailable" } };
			shown = PROTECTIONS.folder;
			await turnOff();
			const cause = cards.OPEN_FOLDER_TITLE;
			await paneOf(page).getByRole("note").getByText(cause, { exact: true }).waitFor({ timeout: 10_000 });
			assert(await paneOf(page).getByText(SERVER_WORDS).count() === 0 && await paneOf(page).getByText(cards.CHANGE_SAVE_FAILED).count() === 0, "a standing cause says its own line, never the server's words or a failure");
			const causeLines = await paneOf(page).getByText(cause, { exact: true }).count();
			const generalLines = await paneOf(page).getByText(cards.PROTECTION_UNAVAILABLE, { exact: true }).count();
			assert(causeLines === 1 && generalLines === 0, `a standing cause says its line once, and not the line for a cause not known: ${causeLines} / ${generalLines}`);
			assert(await heard(page).textContent() !== cards.SAVED, "a refused Turn off whose cause stands is never heard as Saved");
			await closePane(page);
			// Refused for a cause the read back doesn't show: the line stands under the row's own, so it says the whole sentence.
			shown = PROTECTIONS.on;
			await openPane(page, roomId);
			await turnOff();
			await rowOf(page, cards.OTHER_FILES).getByText(cards.PROTECTION_UNAVAILABLE, { exact: true }).waitFor({ timeout: 10_000 });
			assert(await paneOf(page).getByText(SERVER_WORDS).count() === 0, "a refusal with no cause standing says the whole sentence, never the server's words");
			await closePane(page);
			// The room started answering: the row waits, quietly.
			shown = PROTECTIONS.on;
			answer = { status: 409, body: { error: SERVER_WORDS, code: "active_turn_in_flight" } };
			await openPane(page, roomId);
			await turnOff();
			const wait = rowOf(page, cards.OTHER_FILES).getByText(cards.ROOM_ANSWERING_CHANGE_LINE, { exact: true });
			await wait.waitFor({ timeout: 10_000 });
			assert(await wait.getAttribute("role") === "status", "a wait is a quiet status");
			await closePane(page);
			// Any other failure: the room read back shows its stored state, with the failure line.
			answer = { status: 500, body: { error: SERVER_WORDS } };
			await openPane(page, roomId);
			await turnOff();
			await rowOf(page, cards.OTHER_FILES).getByText(cards.CHANGE_SAVE_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
			assert(await nowOf(page, cards.OTHER_FILES) === cards.NO && await paneOf(page).getByText(SERVER_WORDS).count() === 0, "the row stands as stored, with the failure line and not the server's words");
			// And where that read fails too, the list says so with Try again.
			readFails = true;
			await turnOff();
			await paneOf(page).getByText(cards.FOLDER_LOAD_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
			readFails = false;
			await paneOf(page).getByRole("button", { name: cards.TRY_AGAIN }).click();
			await rowOf(page, cards.OTHER_FILES).waitFor({ timeout: 10_000 });
			await closePane(page);
		} finally {
			await page.unroute(pattern);
			await page.unroute(`**${roomPath(roomId, "/protection")}`);
		}
	});

	await row(ROWS[10], async () => {
		const listedRoot = newFolder("Sales Review");
		const priceLists = newFolder("Price Lists");
		const listedDesk = await newRoom("Listed Desk", { root: listedRoot, tools: ALL_TOOLS, commands: true });
		writeSetting(runtimeOf(listedDesk, "also-allowed.json"), { folders: [{ path: priceLists, access: "read" }], sites: [{ host: "example.com", port: 443 }] });
		/** Stand-in: what the rest of the tab reads, in the same protection as the list. */
		const standInTab = async (roomId: string, key: ProtectionKey): Promise<() => Promise<void>> => {
			const pattern = `**${roomPath(roomId, "/computer")}`;
			const handler = async (route: Route) => {
				const response = await route.fetch();
				await route.fulfill({ response, json: { ...(await response.json()), protection: PROTECTIONS[key] } }).catch(() => {}); // a read still out when the stand-in ends
			};
			await page.route(pattern, handler);
			return () => page.unroute(pattern, handler);
		};
		for (const key of Object.keys(PROTECTIONS) as ProtectionKey[]) {
			const unroute = await standInRead(page, listedDesk, (body) => ({ ...body, protection: PROTECTIONS[key] }));
			const unrouteTab = await standInTab(listedDesk, key);
			try {
				await enterRoom(page, listedDesk);
				const read = page.waitForResponse((response) => response.url().endsWith(roomPath(listedDesk, "/computer")));
				await openPane(page, listedDesk);
				await read;
				const shown = await paneOf(page).innerText();
				assert(!/Price Lists|Sales Review/.test(shown) && !shown.includes(folders), `stand-in ${key}: the list names no folder and no path, got ${shown}`);
				assert(await (await openRight(paneOf(page), "example.com")).getByRole("menuitem", { name: cards.STOP_ALLOWING }).count() === 1, `stand-in ${key}: the website is listed, to take back`);
				await closeMenu(page);
				await closePane(page);
			} finally {
				await unroute();
				await unrouteTab();
			}
		}
		// With no folder the row shows only where the person turned protection off or nobody knows yet, and the website is listed all the same.
		const siteOnly = await newRoom("Site Only Desk");
		writeSetting(runtimeOf(siteOnly, "also-allowed.json"), { folders: [], sites: [{ host: "pypi.org", port: 443 }] });
		for (const key of Object.keys(PROTECTIONS) as ProtectionKey[]) {
			const unroute = await standInRead(page, siteOnly, (body) => ({ ...body, protection: PROTECTIONS[key] }));
			const unrouteTab = await standInTab(siteOnly, key);
			try {
				await openPane(page, siteOnly);
				await allowedSites(page).getByText("pypi.org", { exact: true }).waitFor({ timeout: 10_000 });
				const rows = await rowOf(page, cards.OTHER_FILES).count();
				assert(rows === (key === "person" || key === "unknown" ? 1 : 0), `no folder, stand-in ${key}: the row shows ${rows} times`);
				await closePane(page);
			} finally {
				await unroute();
				await unrouteTab();
			}
		}
	});

	await row(ROWS[11], async () => {
		const bare = await newRoom("Phone Bare Desk");
		writeSetting(runtimeOf(bare, "also-allowed.json"), { folders: [], sites: [{ host: "pypi.org", port: 443 }] });
		/** What Room settings has of it: its page in the list of pages, and what that page shows. */
		const leadsThere = async (at: Page) => {
			await openSettingsHere(at);
			const pages = at.locator(".settings-dialog-nav-item").filter({ hasText: cards.MAY_DO });
			await pages.first().waitFor({ timeout: 10_000 });
			const count = await pages.count();
			await pages.first().click();
			const shown = at.locator(".settings-dialog .room-settings-section").filter({ visible: true });
			await shown.getByRole("heading", { name: cards.MAY_DO, exact: true }).first().waitFor({ timeout: 10_000 });
			await paneOf(at).getByText(cards.COMMANDS, { exact: true }).waitFor({ timeout: 10_000 });
			const said = await shown.innerText();
			const seen = { pages: count, sendsAway: said.includes(AT_YOUR_COMPUTER), list: await paneOf(at).count(), presses: await paneOf(at).getByRole("button").count() > 0 };
			await at.locator(".settings-dialog-close").filter({ visible: true }).first().click();
			await paneGone(at);
			return { seen, said };
		};
		const phone = await newPage({ remote: true });
		try {
			for (const [roomId, name] of [[linesDesk, "with a folder"], [bare, "with none"]] as const) {
				await enterRoom(phone, roomId);
				await openRoomPanel(phone, "Browser");
				const tab = phone.locator(".browser-panel");
				await tab.getByRole("textbox").first().waitFor({ timeout: 15_000 });
				const text = await tab.innerText();
				const folder = policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)?.roots[0]?.path;
				assert(await paneOf(phone).count() === 0 && await tab.getByRole("button", { name: cards.CHOOSE_FOLDER }).count() === 0, `a room ${name}: a phone has no way to the list, got: ${text}`);
				assert(await allowedSites(phone).count() === 0 && !text.includes(folders) && !(folder && text.includes(path.basename(folder))) && await tab.locator(`[title*="${folders}"]`).count() === 0, `a room ${name}: a phone sees no list, no folder and no path, got: ${text}`);
				const { seen, said } = await leadsThere(phone);
				assert(same(seen, { pages: 1, sendsAway: true, list: 1, presses: false }) && !said.includes(folders) && !(folder && said.includes(path.basename(folder))) && !said.includes("pypi.org"), `a room ${name}: a phone's Room settings show how it stands, without a press, a folder's name or a site, got ${JSON.stringify(seen)}: ${said}`);
			}
		} finally {
			await phone.context().close();
		}
		await enterRoom(page, linesDesk);
		const { seen: here } = await leadsThere(page);
		assert(same(here, { pages: 1, sendsAway: false, list: 1, presses: true }), `at the computer Room settings have the list, got ${JSON.stringify(here)}`);
	});

	await row(ROWS[12], async () => {
		assert((await json("/api/remote/enable", { method: "POST" })).status === 200, "remote access is on");
		const phone = await pairDevice(port, "Folder pane phone", "full");
		const fromPhone = (tail: string, method: string, body?: object) => remoteRequest(port, roomPath(linesDesk, tail), { method, headers: { Cookie: phone.cookie, Origin: `http://[::1]:${port}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
		const before = JSON.stringify(policyStore.readPersistentRoomDefaultCapabilityPolicy(linesDesk));
		const read = await fromPhone("/workspace-default", "GET");
		assert(read.status === 200, `the phone reads the room's folder, got ${read.status}`);
		for (const [tail, method, body] of [
			["/workspace-default", "PUT", { bashEnabled: false }],
			["/workspace-default", "PUT", { root: newFolder("phone pick") }],
			["/workspace-default", "DELETE", undefined],
			["/protection", "PUT", { state: "off" }],
			["/also-allowed/folders", "POST", { path: newFolder("phone list") }],
			["/also-allowed/remove", "POST", { kind: "site", host: "pypi.org", port: 443 }],
		] as const) {
			const answer = await fromPhone(tail, method, body);
			assert(answer.status === 403, `${method} ${tail} from a phone is refused, got ${answer.status} ${answer.body}`);
		}
		assert(JSON.stringify(policyStore.readPersistentRoomDefaultCapabilityPolicy(linesDesk)) === before, "nothing the phone sent changed the room");
	});

	await row(ROWS[13], async () => {
		const roomId = await newRoom("Bounded Desk", { access: "bounded" });
		const protection = await protectionHere(roomId);
		if (protection?.state !== "on") return WITHOUT_PROTECTION;
		const command = [[{ name: "bash", args: { command: "echo hello" } }]];
		assert(storedCommands(roomId) === "switched-off", `an older Bounded room reads Commands switched off, got ${storedCommands(roomId)}`);
		const off = await turn(roomId, command);
		assert(!off.tools.includes("bash") && !off.tools.includes("ask_for_commands") && asksOf(roomId) === 0, `with Commands off it offers no command and no ask, and asks no box: offered ${off.tools.join(",")}, box asked ${asksOf(roomId)}`);
		await openPane(page, roomId);
		assert(await nowOf(page, cards.COMMANDS) === cards.NO, "the list shows its programs off");
		await setPrograms(page, cards.MODE_NAMES.auto);
		await savedHeardNotShown(page);
		await closePane(page);
		const on = await turn(roomId, command);
		assert(on.tools.includes("bash") && asksOf(roomId) > 0, `once turned on, its next command goes to the box: offered ${on.tools.join(",")}, box asked ${asksOf(roomId)}`);
		assert(!on.results.some((result) => result.includes("hello")), `the box was refused, so the command never ran, got ${JSON.stringify(on.results)}`);
	}, "needs a computer where protection runs");

	await row(ROWS[14], async () => {
		const roomId = await newRoom("Follow Desk", { tools: READ_TOOLS, commands: false });
		writeSetting(runtimeOf(roomId, "also-allowed.json"), { folders: [], sites: [{ host: "example.com", port: 443 }] });
		await openPane(page, roomId);
		const listed = rowOf(page, "example.com");
		await listed.waitFor({ timeout: 10_000 });
		// A read of the list answers late, with what stood there before the row was removed. The Workspace behind it reads the same address, so every read before the removal is held, until the list's own is among them: it alone asks how the room searches.
		const tabPattern = `**${roomPath(roomId, "/computer")}`;
		let removing = false;
		let listReads = false;
		let release!: () => void;
		const released = new Promise<void>((resolve) => { release = resolve; });
		const lateAnswers: Promise<void>[] = [];
		const listAsks = (request: Request) => { if (request.method() === "GET" && new URL(request.url()).pathname === roomPath(roomId, "/search-asks")) listReads = true; };
		await page.route(tabPattern, async (route) => {
			if (removing) return route.fallback();
			const late = (async () => {
				const before = await route.fetch();
				const body = await before.text();
				await released;
				await route.fulfill({ response: before, body }).catch(() => {}); // the row ended before the read was let go
			})();
			lateAnswers.push(late);
			await late;
		});
		page.on("request", listAsks);
		try {
			await waitUntil(() => listReads && lateAnswers.length > 0, "the list reads the room again");
			removing = true;
			await chooseRight(paneOf(page), "example.com", cards.STOP_ALLOWING);
			const removedLine = paneOf(page).locator(".pc-removed").getByText(cards.siteRemovedLine("example.com"), { exact: true });
			await removedLine.waitFor({ timeout: 10_000 });
			release();
			await Promise.all(lateAnswers);
			await drawn(page);
			assert(await listed.count() === 0 && await removedLine.count() === 1, `a late read of the list put a removed row back: ${JSON.stringify(await paneOf(page).innerText())}`);
			await closePane(page);
		} finally {
			release();
			page.off("request", listAsks);
			await page.unroute(tabPattern);
		}
	});

	await row(ROWS[15], async () => {
		const roomId = await newRoom("Text Desk", { tools: READ_TOOLS, commands: true });
		if ((await protectionHere(roomId))?.state !== "on") return WITHOUT_PROTECTION;
		const capability = () => policyStore.resolvePersistentRoomEffectiveWorkspacePolicy(roomId, "conversation-text").capability;
		assert(capability()?.bashEnabled === true && capability()?.commandsChangeFiles === false, `protected: commands on and held to reading, got ${JSON.stringify(capability())}`);
		const off = await json(roomPath(roomId, "/protection"), { method: "PUT", body: JSON.stringify({ state: "off" }) });
		assert(off.status === 200, `the person turns protection off, got ${off.status}`);
		assert(capability()?.commandsChangeFiles === true, `turned off: commands can change files, got ${JSON.stringify(capability())}`);
	}, "needs a computer where protection runs");

	await row(ROWS[16], async () => {
		const probe = await newRoom("Pick Probe Desk");
		const protects = (await protectionHere(probe))?.state === "on";
		// Each room's first folder as the person left it, then Stop using and the next folder with the switch untouched.
		// Where protection runs, a new room's commands start on, "automatic"; elsewhere the person turned them on.
		const cases: Array<[string, { commands?: boolean; runWithoutAsking: boolean }, boolean]> = [
			["commands on, run without asking", { ...(protects ? {} : { commands: true }), runWithoutAsking: true }, true],
			["commands on, each asks first", { ...(protects ? {} : { commands: true }), runWithoutAsking: false }, false],
			["commands off", { commands: false, runWithoutAsking: true }, false],
		];
		for (const [label, first, runsWithoutAsking] of cases) {
			const name = `Pick ${label}`;
			const roomId = await newRoom(name, { tools: ALL_TOOLS, ...(first.commands === undefined ? {} : { commands: first.commands }) }, protects);
			const asking = await putRunWithoutAsking(`${baseUrl}${roomPath(roomId, "/bash-settings")}`, first.runWithoutAsking);
			assert(asking.status === 200, `${label}: Run without asking was saved, got ${asking.status}`);
			const cleared = await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" });
			assert(cleared.status === 200, `${label}: Stop using, got ${cleared.status}`);
			const startsOn = (await folderRead(roomId))?.commandsStartOn;
			assert(startsOn === runsWithoutAsking, `${label}: after Stop using the read says commands start on ${runsWithoutAsking}, got ${startsOn}`);
			const next = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: newFolder(), workspaceAccessMode: "localFiles" }) });
			assert(next.status === 200, `${label}: the next folder was saved, got ${next.status}`);
			const commands = storedCommands(roomId);
			const autoApprove = (await json(roomPath(roomId, "/bash-settings"))).body?.settings?.autoApprove;
			const ran = (commands === "on" || commands === "automatic") && autoApprove === true;
			assert(ran === runsWithoutAsking, `${label}: the next folder's commands ${runsWithoutAsking ? "run without asking" : "ask first or stay off"}, got ${commands} / Run without asking ${autoApprove}`);
		}
	});

	await row(ROWS[17], async () => {
		const roomId = await newRoom("Off Keep Desk", { tools: ALL_TOOLS, commands: true });
		if ((await protectionHere(roomId))?.state !== "on") return WITHOUT_PROTECTION;
		const off = await json(roomPath(roomId, "/protection"), { method: "PUT", body: JSON.stringify({ state: "off" }) });
		assert(off.status === 200, `the person turns protection off, got ${off.status}`);
		const cleared = await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" });
		assert(cleared.status === 200, `Stop using, got ${cleared.status}`);
		const next = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: newFolder(), workspaceAccessMode: "localFiles" }) });
		assert(next.status === 200, `the next folder was saved, got ${next.status}`);
		const byPerson = (protection: any) => protection?.state === "off" && protection.cause === undefined;
		const commandsRead = (await json(roomPath(roomId, "/bash-settings"))).body?.protection;
		const folderProtection = (await folderRead(roomId))?.protection;
		assert(byPerson(commandsRead) && byPerson(folderProtection), `the next folder's room reads Off by the person, got commands ${JSON.stringify(commandsRead)} / folder ${JSON.stringify(folderProtection)}`);
	}, "needs a computer where protection runs");

	await row(ROWS[18], async () => {
		const clear = async (roomId: string, label: string) => {
			const cleared = await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" });
			assert(cleared.status === 200, `${label}: Stop using, got ${cleared.status}`);
		};
		// The chat's pick sends the folder alone.
		const folderAlone = async (roomId: string, label: string) => {
			const saved = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: newFolder() }) });
			assert(saved.status === 200, `${label}: the folder was saved, got ${saved.status}: ${JSON.stringify(saved.body)}`);
		};
		const reader = await newRoom("Left Reading Desk", { tools: READ_TOOLS, commands: false });
		await clear(reader, "left reading only");
		await folderAlone(reader, "left reading only");
		assert(storedTools(reader) === toolSet(READ_TOOLS), `left reading only: the next folder reads only, got ${storedTools(reader)}`);
		assert(keptOf(reader) === null, `left reading only: the kept state goes with the next folder's save, kept ${JSON.stringify(keptOf(reader))}`);
		const writer = await newRoom("Left Writing Desk", { tools: ALL_TOOLS, commands: false });
		await clear(writer, "left able to change files");
		await folderAlone(writer, "left able to change files");
		assert(storedTools(writer) === toolSet(ALL_TOOLS), `left able to change files: the next folder can change files, got ${storedTools(writer)}`);
		const fresh = await newRoom("First Writing Desk");
		await folderAlone(fresh, "a new room's first folder");
		assert(storedTools(fresh) === toolSet(ALL_TOOLS), `a new room's first folder can change files, got ${storedTools(fresh)}`);
		const older = await newRoom("Older Kept Desk");
		fs.writeFileSync(runtimeOf(older, "commands-kept.json"), JSON.stringify({ schemaVersion: 1, commands: "off" }), { mode: 0o600 });
		await folderAlone(older, "kept before the field");
		assert(storedTools(older) === toolSet(ALL_TOOLS), `a kept file with no Can change files: the next folder can change files, got ${storedTools(older)}`);
		const moving = await newRoom("Moving Reader Desk", { tools: READ_TOOLS, commands: false });
		await folderAlone(moving, "another folder while one is set");
		assert(storedTools(moving) === toolSet(READ_TOOLS), `a room with a folder, reading only, given another still reads only, got ${storedTools(moving)}`);
	});

	await row(ROWS[19], async () => {
		const ownHome = path.join(tempRoot, "own-server-home");
		const ownAgents = path.join(ownHome, ".exxperts", "app", "personalized-agents");
		const ownFolder = (name: string) => {
			const folder = path.join(ownHome, "Documents", name);
			fs.mkdirSync(folder, { recursive: true });
			return folder;
		};
		fs.mkdirSync(ownAgents, { recursive: true, mode: 0o700 });
		const ownPort = await freePort();
		const ownUrl = `http://127.0.0.1:${ownPort}`;
		const start = async () => {
			const server = startSmokeServer({
				env: smokeHomeEnv(ownHome, { PORT: String(ownPort), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: ownAgents }) as NodeJS.ProcessEnv,
			});
			server.stdout.resume();
			server.stderr.resume();
			try {
				await waitForServer(server, ownUrl, 60_000);
			} catch (error) {
				await stopSmokeServer(server);
				throw error;
			}
			return server;
		};
		let server = await start();
		let roomId: string;
		try {
			const created = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Restart Reader Desk", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) }, ownUrl);
			roomId = String(created.body?.agent?.id ?? "");
			assert(created.status === 201 && roomId, `the room was made, got ${created.status}`);
			const saved = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: ownFolder("First"), toolSelection: { kind: "custom", allowedToolNames: READ_TOOLS }, bashEnabled: false }) }, ownUrl);
			assert(saved.status === 200, `the room's folder was saved reading only, got ${saved.status}: ${JSON.stringify(saved.body)}`);
			const cleared = await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" }, ownUrl);
			assert(cleared.status === 200, `Stop using, got ${cleared.status}`);
		} finally {
			await stopSmokeServer(server);
		}
		server = await start();
		try {
			assert(keptOf(roomId, ownAgents)?.canChangeFiles === false, `after the server starts again the kept state says it reads only, kept ${JSON.stringify(keptOf(roomId, ownAgents))}`);
			const next = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: ownFolder("Next") }) }, ownUrl);
			assert(next.status === 200, `the next folder was saved, got ${next.status}: ${JSON.stringify(next.body)}`);
			const tools = toolSet(next.body?.policy?.allowedToolNames);
			assert(tools === toolSet(READ_TOOLS), `the next folder reads only, got ${tools}`);
			assert(keptOf(roomId, ownAgents) === null, `the kept state goes with the next folder's save, kept ${JSON.stringify(keptOf(roomId, ownAgents))}`);
		} finally {
			await stopSmokeServer(server);
		}
	});

	await row(ROWS[20], async () => {
		const name = "Reader Commands Desk";
		const roomId = await newRoom(name, { tools: READ_TOOLS, commands: true });
		const asking = await putRunWithoutAsking(`${baseUrl}${roomPath(roomId, "/bash-settings")}`, true);
		assert(asking.status === 200, `Run without asking was saved, got ${asking.status}`);
		const cleared = await json(roomPath(roomId, "/workspace-default"), { method: "DELETE" });
		assert(cleared.status === 200, `Stop using, got ${cleared.status}`);
		const read = await folderRead(roomId);
		assert(read?.commandsStartOn === false, `after Stop using the read says commands don't start on, got ${read?.commandsStartOn}`);
		const protection = read?.protection as { state: string; cause?: string } | undefined;
		const next = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ root: newFolder() }) });
		assert(next.status === 200 && storedTools(roomId) === toolSet(READ_TOOLS), `the next folder reads only, got ${next.status} / ${storedTools(roomId)}`);
		if (protection?.state === "off" && protection.cause === "computer") {
			const { tools } = await turn(roomId, []);
			assert(!tools.includes("bash") && !tools.includes("ask_for_commands"), `on a computer with no protection neither commands nor their ask are offered: offered ${tools.join(",")}`);
		}
	});

	await row(ROWS[21], async () => {
		const roomId = await newRoom("Later Commands Desk", { tools: ALL_TOOLS, commands: true });
		if ((await protectionHere(roomId))?.state !== "on") return WITHOUT_PROTECTION;
		const runsWithoutAsking = async () => (await json(roomPath(roomId, "/bash-settings"))).body?.settings?.autoApprove;
		const asking = await putRunWithoutAsking(`${baseUrl}${roomPath(roomId, "/bash-settings")}`, true);
		assert(asking.status === 200 && await runsWithoutAsking() === true, `protected, commands run without asking, got ${asking.status} / ${await runsWithoutAsking()}`);
		const commandsOff = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ bashEnabled: false }) });
		assert(commandsOff.status === 200 && storedCommands(roomId) !== "on" && storedCommands(roomId) !== "automatic", `Commands turned off, got ${commandsOff.status} / ${storedCommands(roomId)}`);
		const off = await json(roomPath(roomId, "/protection"), { method: "PUT", body: JSON.stringify({ state: "off" }) });
		assert(off.status === 200, `the person turns protection off, got ${off.status}`);
		const commandsOn = await json(roomPath(roomId, "/workspace-default"), { method: "PUT", body: JSON.stringify({ bashEnabled: true }) });
		assert(commandsOn.status === 200 && storedCommands(roomId) === "on", `Commands turned on later, got ${commandsOn.status} / ${storedCommands(roomId)}`);
		assert(await runsWithoutAsking() === false, `turned off, each command asks first, got Run without asking ${await runsWithoutAsking()}`);
		const on = await json(roomPath(roomId, "/protection"), { method: "PUT", body: JSON.stringify({ state: "on" }) });
		assert(on.status === 200 && await runsWithoutAsking() === true, `turned back on, commands run without asking again, got ${on.status} / ${await runsWithoutAsking()}`);
	}, "needs a computer where protection runs");
} finally {
	await closeBrowser(browser);
	gateway.closeAllConnections();
	gateway.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

// Only a gap says skipped, which the smoke runner reads as one (skipLines in scripts/run-smokes.mjs).
console.log(`folder pane smoke: ${passed} passed, ${elsewhere} for another system${skipped ? `, ${skipped} skipped` : ""}, ${failures.length} failed`);
for (const name of failures) console.log(`  failed: ${name}`);
process.exit(failures.length ? 1 : 0);
