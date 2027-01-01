// What a room is allowed besides its folder, as its Workspace shows it: the routes the tab uses,
// driven as the page drives them, and what a real command and a real file call
// can reach after each change. Add a folder opens the computer's own window
// (here a stand-in for the program it runs) and reads no path from the page; a
// refused pick says why and leaves the list as it was; iCloud Drive and each
// cloud drive in a Mac's CloudStorage open to a pick and nothing else in ~/Library does; while the room answers, only
// what narrows works; Stop allowing keeps the entry for Undo; a pick replaces what it
// covers; an entry unsound for one conversation's folder stays on the list; a
// room with no folder shows the sites its web reader's yes added, alone, and
// none on a shared server. Every refused row has an allowed neighbour.
//
// It plants folders in the home it runs under, so it refuses to start anywhere
// but the throwaway home `npm run smokes` makes. The rows that run a command in
// the box need a Mac; elsewhere each says it was skipped, by name.
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import { chooseRight, openAppHome, openMayDo, openRight, openRoomPanel, openSettingsHere, rightChoice, rightRow } from "./smoke-open-app.js";

const home = fs.realpathSync(os.homedir());
const sharedTemp = fs.realpathSync(os.tmpdir());
if (path.dirname(home) !== sharedTemp || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`room also-allowed smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-also-allowed`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
// A model rooms are offered, so a turn can be marked as running.
const appDir = path.join(home, ".exxperts", "app");
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model" }], maintenanceModel: "room-model" }));
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }));

// The computer's folder window, as the program the server starts for it answers: what the person picks, or a cancel.
const folderWindow = { calls: 0, answer: { pick: "" } as { pick: string } | { cancel: true } | { missing: true }, onOpen: undefined as (() => void) | undefined };
const realExecFile = childProcess.execFile;
(childProcess as any).execFile = (command: string, args: readonly string[], options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
	const program = path.basename(command).toLowerCase();
	if (!["osascript", "zenity", "powershell.exe"].includes(program)) return (realExecFile as any)(command, args, options, callback);
	folderWindow.calls += 1;
	folderWindow.onOpen?.();
	const answer = folderWindow.answer;
	setImmediate(() => {
		if ("missing" in answer) return callback(Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }), "", "");
		if ("cancel" in answer) return program === "powershell.exe" ? callback(null, "CANCEL\n", "") : callback(Object.assign(new Error("User canceled. (-128)"), { code: 1 }), "", "execution error: User canceled. (-128)");
		// Each window's script: zenity prints the path itself; osascript and PowerShell print it as JSON.
		callback(null, program === "powershell.exe" ? `OK:${JSON.stringify(answer.pick)}\n` : program === "zenity" ? `${answer.pick}\n` : `${JSON.stringify(answer.pick)}\n`, "");
	});
	return { kill() {}, on() {} } as any;
};
syncBuiltinESMExports();
// zenity opens its window on a display; on a Linux runner with none the chooser answers unavailable before the stand-in above is asked.
process.env.DISPLAY ||= ":0";

const agents = await import("../src/persistent-agents.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const { addAlsoAllowedFolder, readAlsoAllowed, saveAlsoAllowedFolders, writeRoomJson } = await import("../src/room-box/also-allowed.js");
const cards = await import("../src/room-box/card-text.js");
const { realPathOf } = await import("../src/room-box/box-closed.js");
const { AnswerFolders, chooseFolderForRoom } = await import("../src/room-box/folder-question.js");
const { chooseLocalFolder, folderPickerPrompt } = await import("../src/local-folder-picker.js");
const { RoomBox, roomBoxAvailable } = await import("../src/room-box/box-session.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { createRoomWebReaderExtension } = await import("../src/room-web-reader.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
const { boxRules, homeLinksTo } = await import("../src/room-box/box-rules.js");
await import("../src/room-settings-routes.js");
await import("../src/remote-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
// A paired phone, as the tunnel's check marks one: the remote gate and the routes read this mark.
app.addHook("onRequest", async (req) => {
	if (req.headers["x-smoke-phone"] === "1") (req as any).exxRemoteDevice = { id: "smoke-phone", capability: "full" };
});

let passed = 0;
const failures: string[] = [];

async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

/** A row that runs a command in the box: only a Mac has one. */
async function boxRow(name: string, body: () => Promise<void> | void): Promise<void> {
	if (!roomBoxAvailable()) {
		console.log(`  skip ${name} (needs a Mac's box)`);
		return;
	}
	await row(name, body);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const made = (...parts: string[]) => {
	const folder = path.join(home, ...parts);
	fs.mkdirSync(folder, { recursive: true });
	return realPathOf(folder);
};
const plant = (folder: string, name: string, text: string) => fs.writeFileSync(path.join(folder, name), text);

/** A room with its folder chosen, as the window What it may do saves it. */
function roomWith(label: string, folder: string): string {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: label, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: label, source: "manual" }));
	return roomId;
}

/**
 * A room with a folder on its list and then none of its own: the pick goes on
 * the list, and Clear takes the room's folder and leaves the list as it is.
 */
async function roomWithoutFolder(label: string, listed: string): Promise<string> {
	const roomId = roomWith(label, sales);
	addAlsoAllowedFolder(roomId, listed, "read");
	const cleared = await app.inject({ method: "DELETE", url: `/api/persistent-agents/${roomId}/workspace-default`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
	assert(cleared.statusCode === 200 && policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId) === null, `${label}'s Clear: ${cleared.body}`);
	return roomId;
}

/**
 * The room's web reader as a turn's fetch_url call meets it, each call in a
 * turn of its own, its page card answered at the computer: `asked` counts the
 * cards so far, and `open` says whether the call went on.
 */
function webReaderOf(roomId: string) {
	let cards = 0;
	let answer: "once" | "room" | "decline" = "decline";
	const handlers: Record<string, (event: any, ctx: any) => any> = {};
	// A yes is applied as the bridge applies it, before the answer comes back.
	const questions = { canAsk: () => true, askSite: async (_card: unknown, apply: (choice: "once" | "room", answeredBy: "computer") => unknown) => {
		cards += 1;
		if (answer !== "decline") apply(answer, "computer");
		return { choice: answer, answeredBy: "computer" as const };
	} };
	createRoomWebReaderExtension({ roomId, questions })({ on: (event: string, handler: any) => { handlers[event] = handler; } } as any);
	return {
		asked: () => cards,
		async open(url: string, choice: typeof answer): Promise<boolean> {
			answer = choice;
			handlers.agent_start({}, {});
			const decision = await handlers.tool_call({ type: "tool_call", toolName: "fetch_url", toolCallId: "call", input: { url } }, {});
			return !decision?.block;
		},
	};
}

type Answer = { status: number; body: any };
async function api(method: "GET" | "POST", roomId: string, tail: string, body?: unknown, phone = false): Promise<Answer> {
	const answer = await app.inject({ method, url: `/api/persistent-agents/${roomId}/also-allowed${tail}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(phone ? { "x-smoke-phone": "1" } : {}) }, ...(body === undefined ? {} : { payload: body as any }) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
const pick = (folder: string) => {
	folderWindow.answer = { pick: folder };
};
/** The window's pick for the room, as the chat's own question gives it. */
async function add(roomId: string): Promise<{ state: string; line?: string }> {
	const view = { folder: policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId)!.roots[0].realpath, canChangeFiles: true, commands: "unavailable" as const, boxed: false };
	const outcome = await chooseFolderForRoom({ roomId, room: view, access: "read", pickFolder: (signal) => chooseLocalFolder({ prompt: folderPickerPrompt("room-asks"), timeoutMs: null, signal }), signal: new AbortController().signal });
	return "done" in outcome ? { state: outcome.done.state === "picked" ? "added" : outcome.done.state } : "line" in outcome ? { state: "refused", line: outcome.line } : { state: "unchanged" };
}
const listOf = (roomId: string) => readAlsoAllowed(roomId);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A turn in flight in the room, as a message being answered makes one; `end` finishes it. */
function answering(roomId: string): { end: () => void } {
	const threadId = `also_allowed_turn_${Math.random().toString(36).slice(2, 10)}`;
	agents.writePersistentAgentThread(roomId, threadId, { state: "standby", origin: "home", model: { provider: "openai-compatible", model: "room-model", label: "Room Model" }, items: [{ kind: "user", id: "u1", text: "Synthetic message." }] } as any);
	const turn = agents.beginPersistentAgentTurn(roomId, threadId, { turnId: `turn-${threadId}`, connectionId: "synthetic-ws" });
	return { end: () => agents.finishPersistentAgentTurn(roomId, threadId, { turnId: turn.turnId, terminalReason: "completed" }) };
}

/**
 * The room's commands and file tools as one answer holds them: the same box for
 * the whole turn. `answer`: the running answer's own folders, as the live room
 * passes them. `file` runs as on a computer without the box, `boxFile` in the
 * box.
 */
function roomTools(roomId: string, folder: string, conversationId = "conversation-a", live: { answer?: () => InstanceType<typeof AnswerFolders> } = {}) {
	const box = new RoomBox({
		roomId,
		conversationId: () => conversationId,
		questions: { canAsk: () => false, askSite: async () => ({ choice: "decline", answeredBy: "none" }), closeSiteCards: () => {} } as any,
		rights: () => ({ canChangeFiles: true, skillFolders: [] }),
		warn: () => {},
		...(live.answer ? { answer: live.answer } : {}),
	});
	const commands = createRoomCommandTools(folder, { box, outside: { questions: { canAsk: () => false } as any, setOffered: () => {} } });
	const bash = async (command: string): Promise<{ text: string; failed: boolean }> => {
		const tool = commands.tools.find((each) => each.name === "bash")!;
		try {
			const result: any = await tool.execute(`c-${Math.random()}`, { command } as any, undefined as any, undefined as any, undefined as any);
			return { text: (result.content ?? []).map((part: any) => part.text ?? "").join(""), failed: false };
		} catch (error) {
			return { text: (error as Error).message, failed: true };
		}
	};
	const fileTool = async (name: "read" | "write", params: Record<string, unknown>, inBox: boolean): Promise<{ text: string; failed: boolean }> => {
		const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId);
		const tool = createPersistentRoomWorkspaceTools(policy!, { ...(inBox ? { box } : {}), ...live }).find((each) => each.name === name) as any;
		try {
			const result = await tool.execute(`f-${Math.random()}`, params, undefined, undefined, {} as any);
			return { text: (result?.content ?? []).map((part: any) => String(part.text ?? "")).join("\n"), failed: false };
		} catch (error) {
			return { text: (error as Error).message, failed: true };
		}
	};
	const file = (name: "read" | "write", params: Record<string, unknown>) => fileTool(name, params, false);
	const boxFile = (name: "read" | "write", params: Record<string, unknown>) => fileTool(name, params, true);
	return { bash, file, boxFile, end: () => box.endTurn() };
}
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

// Ana's room, its folder in Documents, and the folders she keeps elsewhere.
const sales = made("Documents", "Sales Review");
const finance = made("Finance");
const finance2025 = made("Finance", "2025");
const reports = made("Reports");
plant(finance, "figures.md", "finance figures\n");
plant(finance2025, "q3.md", "q3 figures\n");
plant(reports, "draft.md", "report draft\n");
const room = roomWith("Sales Review", sales);

async function main(): Promise<void> {
	console.log("room also-allowed smoke");

	await row("each new route has its remote class: a phone may read the list, and only the computer changes it", () => {
		const base = "/api/persistent-agents/:id/also-allowed";
		assert(classifyRemoteRoute("GET", base) === "read", "the read");
		for (const tail of ["/remove", "/restore"]) assert(classifyRemoteRoute("POST", `${base}${tail}`) === "local", `POST ${tail}`);
	});

	await row("the list: folders with their access, sites with host and port; a phone gets names and no path", async () => {
		writeRoomJson(path.join(policyStore.persistentAgentRootPath(room), "runtime", "also-allowed.json"), { folders: [{ path: reports, access: "write" }, { path: finance, access: "read" }], sites: [{ host: "pypi.org", port: 443 }] });
		const computer = await api("GET", room, "");
		assert(computer.status === 200, `the read: ${computer.status}`);
		assert(same(computer.body.folders.map((each: any) => [each.name, each.access, each.path]), [["Reports", "write", reports], ["Finance", "read", finance]]), `folders: ${JSON.stringify(computer.body.folders)}`);
		assert(same(computer.body.sites, [{ host: "pypi.org", port: 443 }]), `sites: ${JSON.stringify(computer.body.sites)}`);
		const phone = await api("GET", room, "", undefined, true);
		assert(phone.status === 200 && same(phone.body.folders.map((each: any) => each.name), ["Reports", "Finance"]), `the phone's read: ${JSON.stringify(phone.body)}`);
		assert(!JSON.stringify(phone.body).includes(home) && phone.body.folders.every((each: any) => !("path" in each)), `a path reached the phone: ${JSON.stringify(phone.body)}`);
	});

	await row("a phone is refused every change, and the list stays as it was", async () => {
		const before = listOf(room);
		const calls = folderWindow.calls;
		for (const [tail, body] of [["/remove", { path: finance }], ["/restore", { path: finance }]] as const) {
			const answer = await api("POST", room, tail, body, true);
			assert(answer.status === 403 && answer.body.code === "remote_local_only", `${tail}: ${answer.status} ${JSON.stringify(answer.body)}`);
		}
		assert(same(listOf(room), before) && folderWindow.calls === calls, "a phone changed the list or opened the window");
	});

	await row("a pick starts at Can read, and stores the disk's own spelling", async () => {
		saveAlsoAllowedFolders(room, []);
		const calls = folderWindow.calls;
		const spelled = fs.existsSync(path.join(home, "REPORTS")) ? path.join(home, "REPORTS") : reports;
		pick(`${spelled}/`);
		const answer = await add(room);
		assert(answer.state === "added", `the add: ${JSON.stringify(answer)}`);
		assert(folderWindow.calls === calls + 1, "the window didn't open once");
		assert(same(listOf(room).folders, [{ path: reports, access: "read" }]), `stored: ${JSON.stringify(listOf(room).folders)}`);
	});

	await row("the tab leaves out a row the room's own folder makes unusable, and the room's list keeps it", async () => {
		const before = listOf(room);
		const inside = made("Documents", "Sales Review", "Drafts");
		saveAlsoAllowedFolders(room, [{ path: inside, access: "read" }, { path: finance, access: "read" }]);
		const view = await api("GET", room, "");
		assert(same(view.body.folders.map((each: any) => each.name), ["Finance"]), `the tab's rows: ${JSON.stringify(view.body.folders)}`);
		assert(listOf(room).folders.some((each) => each.path === inside), "the room's list lost the row");
		saveAlsoAllowedFolders(room, before.folders);
	});

	await row("a cancel changes nothing", async () => {
		const before = listOf(room);
		folderWindow.answer = { cancel: true };
		const answer = await add(room);
		assert(answer.state === "unchanged" && same(listOf(room), before), `the cancel: ${JSON.stringify(answer)}`);
	});

	await row("a refused pick gets its line: already covered, holds this room's folder, or any other it can't use", async () => {
		const before = listOf(room);
		pick(path.join(reports));
		const covered = await add(room);
		assert(covered.state === "already", `covered: ${JSON.stringify(covered)}`);
		pick(path.join(home, "Documents"));
		const holds = await add(room);
		assert(holds.state === "refused" && holds.line === "This room can't use Documents, because this room's folder is inside it. Choose a folder inside Documents.", `holds the room: ${JSON.stringify(holds)}`);
		pick(made("Library", "Preferences"));
		const other = await add(room);
		assert(other.state === "refused" && other.line === cards.folderRefusedLine({ reason: "library" }, "", cards.FOLDER_PICK_REFUSED), `~/Library/Preferences: ${JSON.stringify(other)}`);
		assert(same(listOf(room), before), "a refused pick changed the list");
		// The allowed neighbour: a folder inside Documents, beside the room's.
		pick(made("Documents", "Contracts"));
		assert((await add(room)).state === "added", "a folder beside the room's");
		saveAlsoAllowedFolders(room, before.folders);
	});

	await row("the list stays unchanged for home's own places, ~/Library, .ssh in another case, ~/.claude for change, a parent of the room, and a link into a place commands write", async () => {
		const before = listOf(room);
		const ssh = made(".ssh");
		const claude = made(".claude");
		const inRoom = made("Documents", "Sales Review", "drafts");
		const link = path.join(home, "drafts-link");
		fs.symlinkSync(inRoom, link);
		const caseFolds = fs.existsSync(path.join(home, ".SSH"));
		const refusedPicks = [home, made("Library", "Preferences"), made("Library"), caseFolds ? path.join(home, ".SSH") : ssh, claude, path.join(home, "Documents"), link, inRoom];
		for (const folder of refusedPicks) {
			pick(folder);
			const answer = await add(room);
			assert(answer.state !== "added" && same(listOf(room), before), `${folder}: ${JSON.stringify(answer)}`);
		}
		// ~/.claude on the list by hand, for reading: no command can use it, so the tab draws no row.
		saveAlsoAllowedFolders(room, [...before.folders, { path: claude, access: "read" }]);
		const view = (await api("GET", room, "")).body.folders.find((each: any) => each.path === claude);
		assert(view === undefined, `the tab draws ~/.claude: ${JSON.stringify(view)}`);
		saveAlsoAllowedFolders(room, before.folders);
	});

	await row("a pick through a link in a place commands write is refused; the same folder through a link elsewhere is added", async () => {
		const before = listOf(room);
		// A command in the room could leave this link, so that a pick in the window leads somewhere the person didn't choose.
		const planted = path.join(sales, "finance-shortcut");
		fs.symlinkSync(finance, planted);
		pick(planted);
		const refused = await add(room);
		assert(refused.state === "refused" && refused.line === cards.FOLDER_PICK_REFUSED && same(listOf(room), before), `through the room: ${JSON.stringify(refused)}`);
		const own = path.join(home, "finance-shortcut");
		fs.symlinkSync(finance, own);
		pick(own);
		const added = await add(room);
		assert(added.state === "added" && listOf(room).folders.some((each) => each.path === finance), `through home: ${JSON.stringify(added)}`);
		saveAlsoAllowedFolders(room, before.folders);
	});

	await row("iCloud Drive and, but on Windows, each cloud drive in CloudStorage open to a pick, account roots included, by their path alone; Mobile Documents and CloudStorage itself stay closed", async () => {
		const before = listOf(room);
		const tryPick = async (folder: string) => {
			pick(folder);
			const answer = await add(room);
			saveAlsoAllowedFolders(room, before.folders);
			return answer.state as string;
		};
		const icloud = made("Library", "Mobile Documents", "com~apple~CloudDocs");
		assert(await tryPick(made("Library", "Mobile Documents", "com~apple~CloudDocs", "Budget")) === "added", "a folder in iCloud Drive");
		assert(await tryPick(icloud) === "added", "iCloud Drive's root");
		assert(await tryPick(made("Library", "Mobile Documents")) === "refused", "Mobile Documents itself");
		assert(await tryPick(made("Library", "Mobile Documents", "com~apple~Pages", "Documents")) === "refused", "another app's iCloud folder");
		// CloudStorage is where a Mac keeps its cloud drives: on Windows a folder of that name is Library's, and refused as the rest of it is.
		const inStorage = process.platform === "win32" ? "refused" : "added";
		const storage = made("Library", "CloudStorage");
		const contoso = made("Library", "CloudStorage", "OneDrive-Contoso");
		assert(await tryPick(made("Library", "CloudStorage", "OneDrive-Contoso", "Q3")) === inStorage, "a folder in OneDrive");
		assert(await tryPick(made("Library", "CloudStorage", "OneDrive-Contoso", "Shared Library - Sales")) === inStorage, "a SharePoint library under OneDrive");
		assert(await tryPick(contoso) === inStorage, "OneDrive's account root");
		assert(await tryPick(storage) === "refused", "CloudStorage itself");
		const dropbox = made("Library", "CloudStorage", "Dropbox", "Clients");
		assert(await tryPick(path.dirname(dropbox)) === inStorage, "another provider's account root");
		assert(await tryPick(dropbox) === inStorage, "a folder in another provider's account");
		assert(await tryPick(made("Library", "CloudStorage", "GoogleDrive-ana", "My Drive")) === inStorage, "a third provider's folder");
		assert(same(listOf(room), before), "the list changed");
	});

	await boxRow("a pick in iCloud Drive and one in OneDrive are used by the next command", async () => {
		const before = listOf(room);
		const budget = made("Library", "Mobile Documents", "com~apple~CloudDocs", "Budget");
		const q3 = made("Library", "CloudStorage", "OneDrive-Contoso", "Q3");
		plant(budget, "budget.md", "icloud budget\n");
		plant(q3, "q3.md", "onedrive q3\n");
		const tools = roomTools(room, sales);
		const both = `cat ${quoted(path.join(budget, "budget.md"))} ${quoted(path.join(q3, "q3.md"))}`;
		assert((await tools.bash(both)).failed, "the command read the cloud files before any pick");
		for (const folder of [budget, q3]) {
			pick(folder);
			assert((await add(room)).state === "added", `the pick of ${folder}`);
		}
		const after = await tools.bash(both);
		assert(!after.failed && after.text.includes("icloud budget") && after.text.includes("onedrive q3"), `after the picks: ${after.text}`);
		await tools.end();
		saveAlsoAllowedFolders(room, before.folders);
	});

	await boxRow("a room whose folder is reached through OneDrive's home link runs its commands, and that link alone is open for reading", async () => {
		const project = made("Library", "CloudStorage", "OneDrive-Contoso", "Project");
		plant(project, "plan.md", "the plan\n");
		const link = path.join(home, "OneDrive - Contoso");
		fs.symlinkSync(path.dirname(project), link);
		const unrelated = path.join(home, "Elsewhere link");
		fs.symlinkSync(finance2025, unrelated);
		const cloudRoom = roomWith("Cloud Plan", path.join(link, "Project"));
		const tools = roomTools(cloudRoom, path.join(link, "Project"));
		const ran = await tools.bash("cat plan.md && pwd");
		assert(!ran.failed && ran.text.includes("the plan"), `the command: ${ran.text}`);
		await tools.end();
		assert(same(homeLinksTo([project]), [link]), `links opened: ${JSON.stringify(homeLinksTo([project]))}`);
		const places = { temp: made("box-temp"), caches: made("box-caches"), shim: made("box-shim"), gitTemplate: made("box-git") };
		const rules = boxRules({ folder: project, canChangeFiles: true, alsoAllowed: [], skillFolders: [], places }).profileRules;
		assert(rules.includes(`(allow file-read* (literal ${JSON.stringify(link)}))`) && !rules.includes(JSON.stringify(unrelated)), `the rules: ${rules}`);
	});

	await row("while the room answers: a folder can be taken off and put back, only by its person at the computer", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: reports, access: "write" }]);
		const turn = answering(room);
		try {
			const removed = await api("POST", room, "/remove", { path: finance });
			assert(removed.status === 200 && !listOf(room).folders.some((each) => each.path === finance), `Stop allowing: ${JSON.stringify(removed.body)}`);
			const undo = await api("POST", room, "/restore", { path: finance });
			assert(undo.status === 200 && listOf(room).folders.some((each) => each.path === finance && each.access === "read"), `Undo while answering: ${undo.status}`);
			assert((await api("POST", room, "/restore", { path: finance })).status === 404, "put back twice");
			for (const [tail, body] of [["/remove", { path: reports }], ["/restore", { path: finance }], ["/access", { path: reports, access: "read" }]] as const) {
				assert((await api("POST", room, tail, body, true)).status === 403, `a phone, ${tail}`);
			}
		} finally {
			turn.end();
		}
	});

	await boxRow("a row removed mid-turn: the next command and the next file call can't reach it; back to Can read: they can only read", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: reports, access: "write" }]);
		const tools = roomTools(room, sales);
		const turn = answering(room);
		try {
			const figures = path.join(finance, "figures.md");
			assert(!(await tools.bash(`cat ${quoted(figures)}`)).failed && !(await tools.file("read", { path: figures })).failed, "Finance before Stop allowing");
			assert((await api("POST", room, "/remove", { path: finance })).status === 200, "Stop allowing");
			assert((await tools.bash(`cat ${quoted(figures)}`)).failed, "the next command still read Finance");
			assert((await tools.file("read", { path: figures })).failed, "the next file call still read Finance");
			const draft = path.join(reports, "draft.md");
			assert(!(await tools.bash(`echo more >> ${quoted(draft)}`)).failed, "Reports before the button");
			saveAlsoAllowedFolders(room, [{ path: reports, access: "read" }]);
			assert((await tools.bash(`echo again >> ${quoted(draft)}`)).failed, "the next command still changed Reports");
			assert((await tools.file("write", { path: draft, content: "replaced\n" })).failed, "the next file call still changed Reports");
			const read = await tools.bash(`cat ${quoted(draft)}`);
			assert(!read.failed && read.text.includes("more"), `Reports can still be read: ${read.text}`);
		} finally {
			turn.end();
			await tools.end();
		}
	});

	await row("Stop allowing keeps what it took for Undo, which puts it back with the access it had; a site the same; nothing kept, nothing put back", async () => {
		writeRoomJson(path.join(policyStore.persistentAgentRootPath(room), "runtime", "also-allowed.json"), { folders: [{ path: reports, access: "write" }], sites: [{ host: "pypi.org", port: 443 }] });
		const folder = await api("POST", room, "/remove", { path: reports });
		assert(folder.status === 200 && same(folder.body.removed, { kind: "folder", name: "Reports", path: reports, access: "write" }) && listOf(room).folders.length === 0, `Stop allowing: ${JSON.stringify(folder.body)}`);
		const site = await api("POST", room, "/remove", { host: "pypi.org", port: 443 });
		assert(site.status === 200 && listOf(room).sites.length === 0, `a site's cross: ${JSON.stringify(site.body)}`);
		assert((await api("POST", room, "/restore", { path: reports })).status === 200 && same(listOf(room).folders, [{ path: reports, access: "write" }]), "Undo on the folder");
		assert((await api("POST", room, "/restore", { host: "pypi.org", port: 443 })).status === 200 && same(listOf(room).sites, [{ host: "pypi.org", port: 443 }]), "Undo on the site");
		assert((await api("POST", room, "/restore", { path: reports })).status === 404, "a second Undo put something back");
		const neverListed = made("Never Listed");
		assert((await api("POST", room, "/restore", { path: neverListed })).status === 404 && !listOf(room).folders.some((each) => each.path === neverListed), "Undo put back a path the page named");
		assert((await api("POST", room, "/remove", { path: neverListed })).status === 404, "a cross on what isn't listed");
		// Undo puts a row back where it stood, not at the list's end.
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: reports, access: "write" }, { path: neverListed, access: "read" }]);
		await api("POST", room, "/remove", { path: reports });
		await api("POST", room, "/restore", { path: reports });
		assert(same(listOf(room).folders.map((each) => each.path), [finance, reports, neverListed]), `the order after Undo: ${JSON.stringify(listOf(room).folders)}`);
		saveAlsoAllowedFolders(room, []);
	});

	await row("a room with no folder: the site its web reader's yes for the room added is listed; Stop allowing takes it off and the reader asks again; Undo puts it back and the reader opens it with no card", async () => {
		const bare = await roomWithoutFolder("No Folder Site Desk", reports);
		const reader = webReaderOf(bare);
		assert(await reader.open("https://docs.python.org/3/", "room") && reader.asked() === 1, `the first call: ${reader.asked()}`);
		assert(await reader.open("https://docs.python.org/3/library/", "decline") && reader.asked() === 1, "the room's yes still asked");
		const listed = await api("GET", bare, "");
		assert(listed.status === 200 && same(listed.body.sites, [{ host: "docs.python.org", port: 443 }]), `the list: ${JSON.stringify(listed.body)}`);
		const removed = await api("POST", bare, "/remove", { host: "docs.python.org", port: 443 });
		assert(removed.status === 200 && same(removed.body.removed, { kind: "site", host: "docs.python.org", port: 443 }) && same(removed.body.list.sites, []), `Stop allowing: ${JSON.stringify(removed.body)}`);
		assert(!(await reader.open("https://docs.python.org/3/library/", "decline")) && reader.asked() === 2, `after Stop allowing: ${reader.asked()}`);
		const restored = await api("POST", bare, "/restore", { host: "docs.python.org", port: 443 });
		assert(restored.status === 200 && same(restored.body.list.sites, [{ host: "docs.python.org", port: 443 }]), `Undo: ${JSON.stringify(restored.body)}`);
		assert(await reader.open("https://docs.python.org/3/library/", "decline") && reader.asked() === 2, "after Undo the reader asked");
	});

	await row("a pick replaces the rows it covers with the same or less access, and keeps a narrower row with more access", async () => {
		const q4 = made("Finance", "2025", "Q4");
		saveAlsoAllowedFolders(room, [{ path: finance2025, access: "write" }, { path: q4, access: "read" }, { path: reports, access: "read" }]);
		pick(finance);
		assert((await add(room)).state === "added", "the pick of Finance");
		assert(same(listOf(room).folders, [{ path: finance2025, access: "write" }, { path: reports, access: "read" }, { path: finance, access: "read" }]), `a read pick: ${JSON.stringify(listOf(room).folders)}`);
		addAlsoAllowedFolder(room, finance, "write");
		assert(same(listOf(room).folders, [{ path: reports, access: "read" }, { path: finance, access: "write" }]), `Allow changes covers 2025: ${JSON.stringify(listOf(room).folders)}`);
	});

	await boxRow("after Stop allowing on a narrower row another still covers, the folder stays readable and the answer names that row; after Allow changes a command can write", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }, { path: finance2025, access: "write" }]);
		const tools = roomTools(room, sales);
		const q3 = path.join(finance2025, "q3.md");
		assert(!(await tools.bash(`echo more >> ${quoted(q3)}`)).failed, "2025 can change before Stop allowing");
		const removed = await api("POST", room, "/remove", { path: finance2025 });
		assert(removed.body.stillReadThrough === "Finance", `the answer: ${JSON.stringify(removed.body)}`);
		assert((await tools.bash(`echo again >> ${quoted(q3)}`)).failed, "2025 can still change");
		const read = await tools.bash(`cat ${quoted(q3)}`);
		assert(!read.failed && read.text.includes("q3 figures"), `2025 can't be read: ${read.text}`);
		const lone = await api("POST", room, "/remove", { path: finance });
		assert(lone.status === 200 && !("stillReadThrough" in lone.body), `the last row: ${JSON.stringify(lone.body)}`);
		await api("POST", room, "/restore", { path: finance });
		assert((await tools.bash(`echo x >> ${quoted(path.join(finance, "figures.md"))}`)).failed, "Finance changes before Allow changes");
		addAlsoAllowedFolder(room, finance, "write");
		assert(!(await tools.bash(`echo x >> ${quoted(path.join(finance, "figures.md"))}`)).failed, "Finance can't change after Allow changes");
		await tools.end();
	});

	// Allow this time and Allow changes this time: the running answer's own folders, read at each call beside the list, and gone with the answer.
	const plans = made("Plans");
	plant(plans, "plan.md", "the plan\n");
	const plan = path.join(plans, "plan.md");

	await row("given this time, without the box: this answer's file tools read the folder, can't change a folder given to read, and the next answer's can't open it; the list never holds it", async () => {
		saveAlsoAllowedFolders(room, []);
		let answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		try {
			assert((await tools.file("read", { path: plan })).failed, "the folder opened before the pick");
			assert(answer.give(plans, "read"), "the pick");
			const read = await tools.file("read", { path: plan });
			assert(!read.failed && read.text.includes("the plan"), `this answer's read: ${read.text}`);
			const write = await tools.file("write", { path: path.join(plans, "new.md"), content: "x" });
			assert(write.failed && write.text.includes("in a folder this room can only read"), `a write into a folder given to read: ${write.text}`);
			answer.end();
			answer = new AnswerFolders();
			const after = await tools.file("read", { path: plan });
			assert(after.failed && after.text.includes("outside this room's folder"), `the next answer's read: ${after.text}`);
			assert(listOf(room).folders.length === 0, "the list holds a folder given this time");
			answer.end();
			assert(!answer.give(plans, "read"), "an ended answer took a pick");
			assert((await tools.file("read", { path: plan })).failed, "a pick after its answer ended opened the folder");
		} finally {
			await tools.end();
		}
	});

	await boxRow("given this time, in the box: this answer's commands and file tools reach the folder, a changeable one before its first command; the next answer's can't", async () => {
		saveAlsoAllowedFolders(room, []);
		let answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		try {
			assert((await tools.bash(`cat ${quoted(plan)}`)).failed, "a command read the folder before the pick");
			answer.give(plans, "write");
			const read = await tools.bash(`echo more >> ${quoted(plan)} && cat ${quoted(plan)}`);
			assert(!read.failed && read.text.includes("more"), `this answer's command: ${read.text}`);
			const boxed = await tools.boxFile("read", { path: plan });
			assert(!boxed.failed && boxed.text.includes("more"), `this answer's file tool in the box: ${boxed.text}`);
			answer.end();
			await tools.end();
			answer = new AnswerFolders();
			assert((await tools.bash(`cat ${quoted(plan)}`)).failed, "the next answer's command read the folder");
			assert((await tools.boxFile("read", { path: plan })).failed, "the next answer's file tool in the box read the folder");
			assert(listOf(room).folders.length === 0, "the list holds a folder given this time");
		} finally {
			answer.end();
			await tools.end();
		}
	});

	await row("Allow this time with access change on a Can read folder of the list: writes land until the answer ends, the list still says Can read, and the next answer's write is refused", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }]);
		let answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		try {
			const refused = await tools.file("write", { path: path.join(finance, "before.md"), content: "zero" });
			assert(refused.failed && refused.text.includes("in a folder this room can only read"), `the write before the pick: ${refused.text}`);
			answer.give(finance, "write");
			const first = await tools.file("write", { path: path.join(finance, "this-time.md"), content: "one" });
			const second = await tools.file("write", { path: path.join(finance, "this-time-2.md"), content: "two" });
			assert(!first.failed && !second.failed, `the writes after the pick: ${first.text} ${second.text}`);
			assert(same(listOf(room).folders, [{ path: finance, access: "read" }]), `the list after: ${JSON.stringify(listOf(room).folders)}`);
			answer.end();
			answer = new AnswerFolders();
			const next = await tools.file("write", { path: path.join(finance, "next.md"), content: "three" });
			assert(next.failed && next.text.includes("in a folder this room can only read") && !fs.existsSync(path.join(finance, "next.md")), `the next answer's write: ${next.text}`);
		} finally {
			answer.end();
			await tools.end();
		}
	});

	await boxRow("a change given this time reaches the answer's commands, and ends with it", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }]);
		let answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		const figures = path.join(finance, "figures.md");
		try {
			assert((await tools.bash(`echo before >> ${quoted(figures)}`)).failed, "a command changed a Can read folder");
			answer.give(finance, "write");
			assert(!(await tools.bash(`echo during >> ${quoted(figures)}`)).failed, "the command after the pick this time");
			answer.end();
			await tools.end();
			answer = new AnswerFolders();
			assert((await tools.bash(`echo after >> ${quoted(figures)}`)).failed, "the next answer's command changed the folder");
			const read = await tools.bash(`cat ${quoted(figures)}`);
			assert(!read.failed && read.text.includes("during"), `the folder can still be read: ${read.text}`);
		} finally {
			answer.end();
			await tools.end();
		}
	});

	await row("a change given this time over a listed folder is this answer's own: removing the entry in the room's Workspace leaves it until the answer ends, and putting the entry back brings back reading only", async () => {
		saveAlsoAllowedFolders(room, [{ path: finance, access: "read" }]);
		let answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		try {
			answer.give(finance, "write");
			assert(!(await tools.file("write", { path: path.join(finance, "removed.md"), content: "x" })).failed, "the write before Stop allowing");
			assert((await api("POST", room, "/remove", { path: finance })).status === 200, "Stop allowing");
			assert(!(await tools.file("write", { path: path.join(finance, "removed-2.md"), content: "x" })).failed, "the answer lost its own pick with the list's entry");
			answer.end();
			answer = new AnswerFolders();
			assert((await tools.file("read", { path: path.join(finance, "figures.md") })).failed, "the next answer still opened the folder");
			assert((await api("POST", room, "/restore", { path: finance })).status === 200 && same(listOf(room).folders, [{ path: finance, access: "read" }]), `Undo: ${JSON.stringify(listOf(room).folders)}`);
			const back = await tools.file("write", { path: path.join(finance, "removed-3.md"), content: "x" });
			assert(back.failed && back.text.includes("in a folder this room can only read"), `the change came back with the folder: ${back.text}`);
			assert(!(await tools.file("read", { path: path.join(finance, "figures.md") })).failed, "the folder put back can be read");
		} finally {
			answer.end();
			await tools.end();
		}
	});

	await row("a folder given this time and swapped for a link mid-answer drops out at the next call", async () => {
		saveAlsoAllowedFolders(room, []);
		const swapped = made("Swapped");
		plant(swapped, "notes.md", "notes\n");
		const elsewhere = made("Elsewhere");
		plant(elsewhere, "notes.md", "elsewhere\n");
		const answer = new AnswerFolders();
		const tools = roomTools(room, sales, "conversation-a", { answer: () => answer });
		try {
			answer.give(swapped, "read");
			assert(!(await tools.file("read", { path: path.join(swapped, "notes.md") })).failed, "the read before the swap");
			fs.renameSync(swapped, `${swapped}-moved`);
			fs.symlinkSync(elsewhere, swapped);
			const after = await tools.file("read", { path: path.join(swapped, "notes.md") });
			assert(after.failed && !after.text.includes("elsewhere"), `the read through the link: ${after.text}`);
			if (roomBoxAvailable()) assert((await tools.bash(`cat ${quoted(path.join(elsewhere, "notes.md"))}`)).failed, "a command read where the link leads");
		} finally {
			answer.end();
			await tools.end();
		}
	});
}

await main();
await pageRows();
console.log(`room also-allowed smoke: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
	for (const name of failures) console.log(`  failed: ${name}`);
	process.exit(1);
}
process.exit(0);

/**
 * The list in the Workspace tab, against a real server: the rows and their words,
 * each change saving on its click, Undo, a failed save, a lost answer, the window's
 * answers (the page sends no path), what waits while the room answers, and a phone.
 */
async function pageRows(): Promise<void> {
	const { chromium } = await import("playwright");
	const browserPath = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!browserPath || !fs.existsSync(browserPath)) {
		console.log("room also-allowed smoke skipped the tab's rows (Chromium not installed)");
		return;
	}
	const http = await import("node:http");
	const { freePort, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer } = await import("./smoke-server-process.js");
	const { closeBrowser } = await import("./smoke-close-context.js");
	const { waitEvery } = await import("./smoke-wait.js");
	const waitUntil = waitEvery(100, 15_000);

	// The room's model: it answers at once, or, while `holding` is set, starts and holds its answer.
	let holding = false;
	const held: Array<() => void> = [];
	const gateway = http.createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => { raw += chunk; });
		req.on("end", () => {
			res.writeHead(200, { "content-type": "text/event-stream" });
			const base = { id: "cmpl", object: "chat.completion.chunk", created: 0, model: "room-model" };
			res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Working on it." }, finish_reason: null }] })}\n\n`);
			const finish = () => {
				res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } })}\n\ndata: [DONE]\n\n`);
				res.end();
			};
			if (holding) held.push(finish);
			else finish();
		});
	});
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const agentDir = path.join(home, ".exxperts", "agent");
	fs.mkdirSync(agentDir, { recursive: true });
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(gateway.address() as any).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }));
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-also-allowed-key" } }), { mode: 0o600 });

	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const output: string[] = [];
	const server = childProcess.spawn("npx", ["tsx", "src/index.ts"], { shell: process.platform === "win32", ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: path.resolve(import.meta.dirname, ".."), env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir }) as NodeJS.ProcessEnv });
	server.stdout?.on("data", (chunk) => output.push(String(chunk)));
	server.stderr?.on("data", (chunk) => output.push(String(chunk)));
	const browser = await chromium.launch();
	try {
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((answer) => answer.ok).catch(() => false), "the server is ready");
		const listFile = (roomId: string) => path.join(policyStore.persistentAgentRootPath(roomId), "runtime", "also-allowed.json");
		const desk = roomWith("Harbour Desk", sales);
		roomWith("Empty List Desk", sales);
		// Rooms with no folder: one whose web reader was given a site for the room, one with a folder alone on its list.
		const bareDesk = await roomWithoutFolder("Bare Site Desk", reports);
		const bareReader = webReaderOf(bareDesk);
		assert(await bareReader.open("https://docs.python.org/3/", "room"), "Bare Site Desk's yes for the room");
		await roomWithoutFolder("Bare Empty Desk", finance);
		const setList = (roomId: string, folders: { path: string; access: "read" | "write" }[], sites: { host: string; port: number }[] = []) => writeRoomJson(listFile(roomId), { folders, sites });

		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		const goToRooms = (on: typeof page) => on.evaluate(() => { window.location.hash = "#/rooms"; });
		// Two frames after an answer the page has drawn what it brought.
		const drawn = (on: typeof page) => on.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		/** The room's Workspace, entered from All rooms, so the tab reads the list as it stands now. A row that failed may have left a window open: Escape closes it. */
		const openWorkspace = async (on: typeof page, roomName: string) => {
			// The list stands in Room settings, which a menu may still be open over.
			for (let left = 3; left > 0 && (await on.locator(".settings-dialog").count() || left === 3); left -= 1) {
				await on.keyboard.press("Escape");
				await on.waitForTimeout(300);
			}
			await goToRooms(on);
			const card = on.locator(".persistent-agent-card").filter({ hasText: roomName });
			const read = Promise.all(["workspace-default", "bash-settings", "computer", "search-asks", "picture-asks"].map((tail) => on.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname.endsWith(`/${tail}`), { timeout: 8_000 }))).catch(() => undefined);
			await card.getByRole("link").click();
			await openRoomPanel(on, "Browser");
			// The room's own read, not what stood here at the last visit; a phone and a failed read have none to wait for.
			await read;
			await drawn(on);
			return on.locator(".browser-panel");
		};
		const listIn = (on: typeof page) => on.locator(".room-rights");
		const openList = async (on: typeof page, roomName: string) => {
			await openWorkspace(on, roomName);
			return openMayDo(on);
		};
		type List = ReturnType<typeof listIn>;
		const rowOf = (list: List, name: string) => list.locator(".list-row").filter({ has: list.page().locator(".list-row-title", { hasText: new RegExp(`^${name.replaceAll(".", "\\.")}$`) }) });
		const undoName = (name: string) => `${cards.UNDO}: allow ${name} again`;
		/** A row's choice, pressed as a person presses it. */
		const press = (list: List, name: string, choice: string) => chooseRight(list, name, choice);
		const cross = (list: List, name: string) => press(list, name, cards.STOP_ALLOWING);
		/** The line that stands where a row was taken back, with its Undo. */
		const removedLine = (list: List) => list.locator(".list-row.pc-removed");
		const undoIn = (list: List, name: string) => removedLine(list).getByRole("button", { name: undoName(name), exact: true });
		const focused = (on: typeof page) => on.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");
		const waitsWith = (button: ReturnType<typeof undoIn>) => button.evaluate((el) => {
			const described = el.ownerDocument.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent;
			// A title is read as a description only where the name stands elsewhere.
			const title = el.getAttribute("title");
			return described ?? (title !== el.getAttribute("aria-label") ? title : null);
		});
		const namesUnder = (list: List, head: string) => list.getByRole("region", { name: head, exact: true }).locator(".rights-row .list-row-title").allInnerTexts();
		const allowedNames = (list: List) => namesUnder(list, cards.ALLOWED_SITES);
		// How far a row's icon and how it stands sit from the line's middle, in pixels.
		// No named helper inside: the page has no __name, which tsx adds to one.
		const offCentre = (each: ReturnType<typeof rowOf>) => each.evaluate((rowEl) => [".list-row-lead", ".list-row-end"].map((spot) => {
			const [box, outer] = [rowEl.querySelector(spot)!.getBoundingClientRect(), rowEl.querySelector(".list-row-line")!.getBoundingClientRect()];
			return Math.round(Math.abs(box.top + box.height / 2 - (outer.top + outer.height / 2)));
		}));

		await row("the tab: a room allowed nothing besides shows nothing to take back", async () => {
			const list = await openList(page, "Empty List Desk");
			await rightRow(list, cards.CHANGE_FILES).waitFor({ timeout: 10_000 });
			assert(same(await allowedNames(list), []), `the empty list: ${await list.innerText()}`);
		});

		await row("the tab: a site's row has its choice named for a screen reader, its icon centred, and the room's folders are not on this page", async () => {
			setList(desk, [{ path: reports, access: "write" }], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk"), each = rowOf(list, "pypi.org");
			await each.waitFor({ timeout: 10_000 });
			const menu = await openRight(list, "pypi.org");
			assert(same(await menu.locator("button").allInnerTexts(), [cards.STOP_ALLOWING]) && await menu.getAttribute("aria-label") === "pypi.org", `its choices: ${JSON.stringify(await menu.locator("button").allInnerTexts())}`);
			await page.keyboard.press("Escape");
			assert((await offCentre(each)).every((off) => off <= 1), `the icon and how it stands centred in their row: ${JSON.stringify(await offCentre(each))}`);
			assert(!(await list.innerText()).includes("Reports"), `a folder on the page: ${await list.innerText()}`);
		});

		await row("the tab: Stop allowing leaves its line with Undo, and Undo puts the row back, with the keyboard on Undo and then on the row", async () => {
			setList(desk, [], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk");
			await cross(list, "pypi.org");
			const line = removedLine(list).getByText(cards.siteRemovedLine("pypi.org"), { exact: true });
			await line.waitFor({ timeout: 10_000 });
			await waitUntil(async () => await focused(page) === undoName("pypi.org"), "the keyboard goes on from Undo");
			// The line takes the name's column, as a row's words do, not a word to a line.
			const lines = await line.evaluate((el) => Math.round(el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight)));
			assert(lines <= 2, `the line takes ${lines} lines`);
			assert(await line.evaluate((el) => el.closest("[role=status]") !== null), "a screen reader doesn't hear the line");
			assert(listOf(desk).sites.length === 0, "Stop allowing saved at once");
			await undoIn(list, "pypi.org").click();
			await rowOf(list, "pypi.org").waitFor({ timeout: 10_000 });
			await waitUntil(async () => await focused(page) === "pypi.org", "the keyboard goes on from the row Undo put back");
			assert(same(listOf(desk).sites, [{ host: "pypi.org", port: 443 }]), "Undo put the site back as it was");
		});

		await row("the tab: the line in a removed row's place starts at the row's left edge, where its icon stood, and its Undo stays inside the row, at desktop and phone width", async () => {
			for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
				setList(desk, [], [{ host: "pypi.org", port: 443 }]);
				const narrow = viewport.width === 1280 ? null : await browser.newContext({ viewport });
				const on = narrow ? await narrow.newPage() : page;
				try {
					if (narrow) await openAppHome(on, baseUrl);
					const list = await openList(on, "Harbour Desk");
					// Workspace slides in: measured on the way, the icon stands a pixel beside its place.
					const iconLeft = await rowOf(list, "pypi.org").locator(".list-row-lead").evaluate(async (el) => {
						let left = NaN;
						for (let still = 0; still < 5;) {
							await new Promise((next) => requestAnimationFrame(next));
							const now = el.getBoundingClientRect().left;
							still = now === left ? still + 1 : 0;
							left = now;
						}
						return left;
					});
					await cross(list, "pypi.org");
					const removed = removedLine(list);
					await removed.getByText(cards.siteRemovedLine("pypi.org"), { exact: true }).waitFor({ timeout: 10_000 });
					const at = `${viewport.width} px`;
					const edges = await removed.evaluate((rowEl) => ({ row: rowEl.querySelector(".list-row-line")!.getBoundingClientRect(), line: rowEl.querySelector(".list-row-title")!.getBoundingClientRect(), undo: rowEl.querySelector(".list-row-control button")!.getBoundingClientRect() }));
					assert(Math.abs(edges.line.left - iconLeft) <= 1, `${at}: the line starts where the icon stood (${edges.line.left}, ${iconLeft})`);
					assert(edges.undo.right <= edges.row.right + 1 && edges.undo.left >= edges.line.right, `${at}: Undo stands after the line, inside the row (${JSON.stringify(edges)})`);
					await undoIn(list, "pypi.org").click();
					await rowOf(list, "pypi.org").waitFor({ timeout: 10_000 });
				} finally {
					await narrow?.close();
				}
			}
		});

		/** A request the page sends for this room's list, from the moment this is called. */
		const listRequest = (on: typeof page, roomId: string, tail: string) => on.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === `/api/persistent-agents/${roomId}/also-allowed${tail}`, { timeout: 10_000 });

		await row("the tab in a room with no folder: its site's row, to take back, and no folder", async () => {
			const list = await openList(page, "Bare Site Desk");
			await rowOf(list, "docs.python.org").waitFor({ timeout: 10_000 });
			assert(same(await allowedNames(list), ["docs.python.org"]) && !(await list.innerText()).includes("Reports"), `the list: ${await list.innerText()}`);
			assert(await rightRow(list, cards.OTHER_FILES).count() === 0, "with no folder, there are no other files to speak of");
		});

		await row("the tab in a room with no folder: Stop allowing saves through the remove route, with its line and Undo, and the reader asks again; Undo saves through the restore route and the keyboard goes on from the row", async () => {
			const list = await openList(page, "Bare Site Desk");
			const removeSent = listRequest(page, bareDesk, "/remove");
			await cross(list, "docs.python.org");
			await removeSent;
			await removedLine(list).getByText(cards.siteRemovedLine("docs.python.org"), { exact: true }).waitFor({ timeout: 10_000 });
			await waitUntil(async () => await focused(page) === undoName("docs.python.org"), "the keyboard is on Undo");
			assert(listOf(bareDesk).sites.length === 0, "Stop allowing saved");
			const asked = bareReader.asked();
			assert(!(await bareReader.open("https://docs.python.org/3/library/", "decline")) && bareReader.asked() === asked + 1, "the reader didn't ask after Stop allowing");
			const restoreSent = listRequest(page, bareDesk, "/restore");
			await undoIn(list, "docs.python.org").click();
			await restoreSent;
			await waitUntil(async () => await focused(page) === "docs.python.org", "Undo put the site back, with the keyboard on its row");
			assert(same(listOf(bareDesk).sites, [{ host: "docs.python.org", port: 443 }]), `the site is back: ${JSON.stringify(listOf(bareDesk).sites)}`);
			assert(await bareReader.open("https://docs.python.org/3/library/", "decline") && bareReader.asked() === asked + 1, "the reader asked after Undo");
		});

		await row("the tab in a room with no folder and no site: nothing it was allowed, even with a folder on its list", async () => {
			const panel = await openList(page, "Bare Empty Desk");
			await drawn(page);
			assert(same(await allowedNames(listIn(page)), []) && !(await panel.innerText()).includes("Finance"), `the tab: ${await panel.innerText()}`);
		});

		await row("the tab: a failed save leaves the row as it was, with the line under it", async () => {
			setList(desk, [], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk");
			await page.route("**/also-allowed/remove", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal Server Error" }) }));
			try {
				await cross(list, "pypi.org");
				await rowOf(list, "pypi.org").getByRole("alert").getByText(cards.CHANGE_SAVE_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
			} finally {
				await page.unroute("**/also-allowed/remove");
			}
		});

		await row("the tab: a failed Undo keeps the line and its Undo, with the failure under it; Undo again works", async () => {
			setList(desk, [], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk");
			await cross(list, "pypi.org");
			const removed = removedLine(list);
			await removed.getByText(cards.siteRemovedLine("pypi.org"), { exact: true }).waitFor({ timeout: 10_000 });
			await page.route("**/also-allowed/restore", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal Server Error" }) }));
			try {
				await undoIn(list, "pypi.org").click();
				await removed.getByRole("alert").getByText(cards.CHANGE_SAVE_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
				await waitUntil(() => undoIn(list, "pypi.org").isEnabled(), "Undo can be pressed again");
				assert(await removed.getByText(cards.siteRemovedLine("pypi.org"), { exact: true }).count() === 1, `after the failed Undo: ${await list.innerText()}`);
			} finally {
				await page.unroute("**/also-allowed/restore");
			}
			await undoIn(list, "pypi.org").click();
			await rowOf(list, "pypi.org").waitFor({ timeout: 10_000 });
			assert(listOf(desk).sites.some((each) => each.host === "pypi.org"), "Undo again put it back");
		});

		/** The server saves; the answer never reaches the page. */
		const loseAnswer = async (route: any) => {
			await route.fetch().catch(() => undefined);
			await route.abort();
		};

		await row("the tab: a Stop allowing that saved but whose answer was lost still shows its line and Undo", async () => {
			setList(desk, [], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk");
			await page.route("**/also-allowed/remove", loseAnswer);
			try {
				await cross(list, "pypi.org");
				await rowOf(list, "pypi.org").waitFor({ state: "detached", timeout: 10_000 });
				await drawn(page);
				assert(!listOf(desk).sites.some((each) => each.host === "pypi.org"), "Stop allowing saved");
				assert(await removedLine(list).getByText(cards.siteRemovedLine("pypi.org"), { exact: true }).count() === 1 && await undoIn(list, "pypi.org").isEnabled(), `after the lost answer: ${await list.innerText()}`);
			} finally {
				await page.unroute("**/also-allowed/remove");
			}
		});

		await row("the tab: an Undo that saved but whose answer was lost shows the row back, with no failure line", async () => {
			setList(desk, [], [{ host: "pypi.org", port: 443 }]);
			const list = await openList(page, "Harbour Desk");
			await cross(list, "pypi.org");
			await undoIn(list, "pypi.org").waitFor({ timeout: 10_000 });
			await page.route("**/also-allowed/restore", loseAnswer);
			try {
				await undoIn(list, "pypi.org").click();
				await rowOf(list, "pypi.org").waitFor({ timeout: 10_000 });
				await drawn(page);
				assert(await removedLine(list).count() === 0 && await list.getByText(cards.CHANGE_SAVE_FAILED).count() === 0 && listOf(desk).sites.some((each) => each.host === "pypi.org"), `after the lost Undo: ${await list.innerText()}`);
			} finally {
				await page.unroute("**/also-allowed/restore");
			}
		});

		/** The room on screen starts an answer that lasts until `letItEnd`. */
		const startAnswer = async () => {
			const composer = page.locator("textarea").first();
			await composer.waitFor({ timeout: 15_000 });
			holding = true;
			await composer.fill("Take your time.");
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').click();
			await waitUntil(() => held.length > 0, "the room is answering");
			await page.locator(".stop-btn").first().waitFor({ timeout: 10_000 });
		};
		const letItEnd = () => {
			holding = false;
			for (const finish of held.splice(0)) finish();
		};

		await row("the tab in a room with no folder while it answers: Stop allowing works, with no wait over it; once it is used, Undo waits with the reason", async () => {
			await openWorkspace(page, "Bare Site Desk");
			await startAnswer();
			const list = await openMayDo(page);
			try {
				const menu = await openRight(list, "docs.python.org");
				assert(await rightChoice(menu, cards.STOP_ALLOWING).isEnabled() && !(await menu.innerText()).includes(cards.ROOM_ANSWERING_CHANGE_LINE), `before it: ${await menu.innerText()}`);
				await cross(list, "docs.python.org");
				const undo = undoIn(list, "docs.python.org");
				await undo.waitFor({ timeout: 10_000 });
				assert(await undo.isDisabled() && await waitsWith(undo) === cards.ROOM_ANSWERING_CHANGE_LINE && listOf(bareDesk).sites.length === 0, `after Stop allowing: ${await waitsWith(undo)}`);
				letItEnd();
				await waitUntil(async () => await undo.isEnabled(), "Undo works once the answer ends");
				await undo.click();
				await rowOf(list, "docs.python.org").waitFor({ timeout: 10_000 });
			} finally {
				letItEnd();
			}
		});

		await row("the tab in a room with no folder whose list can't be read says so, with Try again; a read that works shows the site's row", async () => {
			const reads = `**/api/persistent-agents/${bareDesk}/computer`;
			await page.route(reads, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal Server Error" }) }));
			const list = listIn(page);
			try {
				// A page that read this room before goes on showing what it knew.
				await page.reload();
				await openWorkspace(page, "Bare Site Desk");
				await openSettingsHere(page);
				await page.locator(".settings-dialog-nav-item").filter({ hasText: cards.MAY_DO }).first().click();
				await list.getByText(cards.FOLDER_LOAD_FAILED, { exact: true }).waitFor({ timeout: 10_000 });
				assert(!(await list.innerText()).includes("docs.python.org"), `the failed read: ${await list.innerText()}`);
			} finally {
				await page.unroute(reads);
			}
			await list.getByRole("button", { name: cards.TRY_AGAIN, exact: true }).click();
			await rowOf(list, "docs.python.org").waitFor({ timeout: 10_000 });
		});

		/** The page as a phone (`remote`) or a shared server's member sees it, with its client context; `asked` counts its reads of what a room is allowed. */
		const pageAs = async (context: { remote: boolean; sharedServer: boolean; person?: { id: string; name: string; admin: boolean } }) => {
			const as = await browser.newContext({ viewport: { width: 390, height: 844 } });
			const on = await as.newPage();
			let asked = 0;
			on.on("request", (request) => { if (/\/api\/persistent-agents\/[^/]+\/(?:also-allowed|computer)$/.test(new URL(request.url()).pathname)) asked += 1; });
			await on.route("**/api/remote/client-context", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ capability: "full", ...context }) }));
			await openAppHome(on, baseUrl);
			return { on, asked: () => asked, close: () => as.close() };
		};

		await row("on a phone the Workspace is its browser alone, in a room with a folder and in one without: no list, no name on it, nothing to change, and the page never asks for it", async () => {
			setList(desk, [{ path: finance, access: "read" }], [{ host: "pypi.org", port: 443 }]);
			const phone = await pageAs({ remote: true, sharedServer: false });
			try {
				for (const [name, listed] of [["Harbour Desk", "Finance"], ["Bare Site Desk", "docs.python.org"]] as const) {
					const panel = await openWorkspace(phone.on, name);
					await panel.locator(":is(.browser-bar, .browser-start)").first().waitFor({ timeout: 10_000 });
					await drawn(phone.on);
					assert(await listIn(phone.on).count() === 0 && !(await phone.on.locator("body").innerText()).includes(listed) && await panel.getByRole("button", { name: new RegExp(`^(?:${cards.CHOOSE_FOLDER}|${cards.MAY_DO}.*)$`) }).count() === 0, `${name} on the phone: ${await panel.innerText()}`);
				}
				assert(phone.asked() === 0, `the phone asked ${phone.asked()} times`);
			} finally {
				await phone.close();
			}
		});

		await row("on a shared server a room has no Workspace: no list, and the page never asks for it", async () => {
			const member = await pageAs({ remote: false, sharedServer: true, person: { id: "member-1", name: "member", admin: false } });
			try {
				await goToRooms(member.on);
				await member.on.locator(".persistent-agent-card").filter({ hasText: "Bare Site Desk" }).getByRole("link").click();
				await openRoomPanel(member.on, "Files");
				await drawn(member.on);
				assert(await member.on.getByRole("tab", { name: "Browser", exact: true }).count() === 0 && !(await member.on.locator("body").innerText()).includes("docs.python.org") && member.asked() === 0, `the shared server's room asked ${member.asked()} times: ${await member.on.locator("body").innerText()}`);
			} finally {
				await member.close();
			}
		});
		await context.close();
	} catch (error) {
		console.log(output.join("").slice(-3000));
		throw error;
	} finally {
		holding = false;
		for (const finish of held.splice(0)) finish();
		await closeBrowser(browser);
		gateway.closeAllConnections();
		gateway.close();
		await stopSmokeServer(server as any);
	}
}
