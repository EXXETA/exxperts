// Hard line, a room asks first: a new room with a folder, where the sandbox runs, starts with its commands on, running without asking inside the sandbox, on a Mac and on Windows (row 1); a website the room hasn't used asks, a no refuses it, and another port of an allowed site asks again (row 2, and row 6 for a command in the sandbox, the one live row); a protected room on Auto opens public websites without asking, its file tools are refused outside its folders, and a connector tool that isn't allowed still asks (row 3; the folder card that then asks is held by row 13 of unprotected-auto-asks-nothing-smoke.ts); a connector tool with no choice set asks first unless the connector marks it read-only or it only reads a saved resource (row 4); the confirm before Auto in a protected room says what can leave it, in the sentence written out below (row 5); where the sandbox can't work on the computer (none there, or Windows' check off), the person can turn a room's commands on, and a command then asks and runs only after their yes (row 7); a protected room's commands reach Python's package site, pypi.org and files.pythonhosted.org, without asking, with their www. names and port 80 as one site with each, as for every site a room allows, and no other name or port of it (row 8); a question that comes up while the person is away waits for them, and nothing runs before their yes (row 9).
//
// Rows 1 to 5 and 7 to 9 call the check itself in this process: a new room's stored
// files and first folder, the page reader's hook, the room's six file tools,
// the connector gate a room's call goes through, the folder page's route
// through the server's request handler with no port open, the commands card's
// yes, the question before each command and the command tool a room
// without the sandbox runs, and each system's site decision, each with the reader a room's connection gives them.
// How a live connection wires that question and the command tool together is
// room-protection-smoke.ts's to hold, with its commands card row. They act as a Mac and as Windows through the
// box's test setter. Row 6 starts a real sandbox on a Mac, with no internet:
// a name that leads nowhere still reaches the person's question.
// Run: npx tsx apps/web-server/scripts/asks-first-hard-line-smoke.ts
import dnsPromises from "node:dns/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const COULD_BE_SENT = "anything the room can read or remembers could still be sent to a website, also while a scheduled task runs.";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-asks-first-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const agents = await import("../src/persistent-agents.js");
const policyMod = await import("../src/persistent-room-workspace-policy.js");
const bashSettings = await import("../src/persistent-room-bash-settings.js");
const { persistentRoomProtection } = await import("../src/persistent-room-protection.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const { createRoomWebReaderExtension } = await import("../src/room-web-reader.js");
const { AnswerSites, readAlsoAllowed } = await import("../src/room-box/also-allowed.js");
const { LOCAL_REFUSAL } = await import("../src/room-box/site-asks.js");
const { windowsSiteDecision } = await import("../src/room-box/windows/site-decision.js");
const { ANSWER_FLOOR_MS, NOBODY_TO_OPEN_PAGE, OPEN_SITES_ON_LINE, PAGE_DECLINED } = await import("../src/room-box/card-text.js");
const { createWebUiContext } = await import("../src/web-ui-context.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { outsideFence } = await import("../src/room-files.js");
const { writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { setConnectorToolChoices } = await import("../src/connector-tool-choices.js");
const { roomScopedMcpToolRegistration } = await import("../../../pi-package/extensions/mcp/room-scope.js");
const { CommandClocks, RoomBox } = await import("../src/room-box/box-session.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const { SessionManager } = await import("@exxeta/exxperts-runtime");
const { setRoomCommands } = await import("../src/room-box/folder-question.js");
const { COMMAND_DECLINED, createPersistentRoomBashApprovalExtension, createPersistentRoomBashApprovalGuard } = await import("../src/persistent-room-bash-approval.js");
await import("../src/room-settings-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}
async function macRow(name: string, body: () => Promise<void> | void): Promise<void> {
	if (process.platform !== "darwin") return void console.log(`SKIPPED: ${name} (macOS only)`);
	await row(name, body);
}

const outside = path.join(home, "Documents", "Reports");
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(outside, "q3.txt"), "Q3 revenue: 12\n");
// A connector the room has on; the gate reads its settings only, so its program never starts here.
fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { standin: { command: process.execPath, args: [path.join(tempRoot, "standin.cjs")] } } }), { mode: 0o600 });

/** A room as the app makes one, with its first folder picked; `commands` is the person's own switch, left out as a first pick leaves it. */
function newRoom(name: string, commands?: boolean): { id: string; folder: string } {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const folder = path.join(home, "Rooms", name);
	fs.mkdirSync(folder, { recursive: true });
	policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({ agentId: id, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual", ...(commands === undefined ? {} : { bashEnabled: commands }) }));
	return { id, folder: fs.realpathSync(folder) };
}

/** The person at the computer, answering every site card the same way. */
function person(answer: "once" | "room" | "decline") {
	const cards: { host: string; port: number }[] = [];
	return {
		cards,
		canAsk: () => true,
		askSite: async (card: { host: string; port: number }, apply: (choice: "once" | "room", answeredBy: "computer") => unknown) => {
			cards.push({ host: card.host, port: card.port });
			if (answer !== "decline") apply(answer, "computer");
			return { choice: answer, answeredBy: "computer" as const };
		},
		closeSiteCards: () => {},
		askOutside: async () => false,
	};
}

/** How many cards the person was shown, read fresh: an assert narrows a field to the value it checked. */
const cardsOf = (who: { cards: unknown[] }): number => who.cards.length;

/** The page reader's hook as the runtime runs it before a `fetch_url` call; nothing is fetched. */
function pageReader(roomId: string, questions: Parameters<typeof createRoomWebReaderExtension>[0]["questions"], free?: () => boolean) {
	const handlers: Record<string, (event: any, ctx: any) => any> = {};
	createRoomWebReaderExtension({ roomId, questions, free })({ on: (event: string, handler: any) => { handlers[event] = handler; } } as any);
	const said = SessionManager.inMemory(tempRoot);
	said.appendMessage({ role: "user", content: [{ type: "text", text: "Look something up for me." }], timestamp: Date.now() } as any);
	return {
		newAnswer: () => handlers.agent_start?.({}, {}),
		async opens(url: string): Promise<{ opened: boolean; reason?: string }> {
			const decision = await handlers.tool_call({ type: "tool_call", toolName: "fetch_url", toolCallId: "call", input: { url } }, { sessionManager: said });
			return decision?.block ? { opened: false, reason: decision.reason } : { opened: true };
		},
	};
}

// The gate as the adapter calls it, with a person at the computer who answers no.
const gateRoom = "asks-first-line-gate-room";
fs.mkdirSync(policyMod.persistentAgentRootPath(gateRoom), { recursive: true });
writePersistentRoomMcpSettings(gateRoom, ["standin"]);
type LiveTool = { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
async function gateCall(asksNothing: (() => boolean) | undefined, liveTool: LiveTool, resourceRead = false): Promise<{ ran: boolean; asked: number }> {
	let asked = 0;
	const ctx = { ui: { askConnector: async () => { asked += 1; return "decline" as const; } } };
	const standIn = await roomScopedMcpToolRegistration(gateRoom, {
		name: "mcp",
		asksBeforeConnectorCalls: true,
		execute: async (_id: unknown, _params: unknown, _signal: unknown, _onUpdate: unknown, gate: any) => (await gate({ server: "standin", toolName: liveTool.name, liveTool, resourceRead, args: {} })) ?? { content: [{ type: "text", text: "ran" }] },
	} as any, { asksNothing });
	const answer: any = await standIn!.execute("gate-call", { tool: liveTool.name, server: "standin" }, undefined, undefined, ctx);
	return { ran: answer.content?.[0]?.text === "ran", asked };
}

/** The gate's call, and the question before a command, asked through a room's own question bridge: each resolves only once its card is answered. */
async function gateCallThrough(ui: unknown, liveTool: LiveTool): Promise<{ ran: boolean }> {
	const standIn = await roomScopedMcpToolRegistration(gateRoom, {
		name: "mcp",
		asksBeforeConnectorCalls: true,
		execute: async (_id: unknown, _params: unknown, _signal: unknown, _onUpdate: unknown, gate: any) => (await gate({ server: "standin", toolName: liveTool.name, liveTool, resourceRead: false, args: {} })) ?? { content: [{ type: "text", text: "ran" }] },
	} as any, {});
	const answer: any = await standIn!.execute("gate-call-through", { tool: liveTool.name, server: "standin" }, undefined, undefined, { ui });
	return { ran: answer.content?.[0]?.text === "ran" };
}
async function commandThrough(ui: unknown, folder: string): Promise<{ refused?: string }> {
	let hook: ((event: any, ctx: any) => Promise<{ block: boolean; reason: string } | undefined>) | undefined;
	const guard = createPersistentRoomBashApprovalGuard({ isAutoApproved: () => false, boxed: () => false });
	await createPersistentRoomBashApprovalExtension(guard)({ on: (event: string, handler: any) => { if (event === "tool_call") hook = handler; } } as any);
	// A card declined by a Stop rejects the call, which the model reads as the tool's error.
	const decision = await hook!({ toolName: "bash", toolCallId: "command-through", input: { command: "echo ran-after-yes" } }, { hasUI: true, cwd: folder, ui }).catch((error: Error) => ({ block: true, reason: error.message }));
	return decision?.block ? { refused: decision.reason } : {};
}

/** Waits until `ready` holds, a turn of the event loop at a time, for at most a few seconds. */
async function until(ready: () => boolean, what: string): Promise<void> {
	for (let turn = 0; turn < 2000 && !ready(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 2));
	assert(ready(), `waited for ${what}`);
}

/** The question before a command, as a live room's connection builds it: the room's own reading of whether its commands run without asking. */
async function beforeCommand(roomId: string, folder: string, yes: boolean): Promise<{ asked: number; refused?: string }> {
	let hook: ((event: any, ctx: any) => Promise<{ block: boolean; reason: string } | undefined>) | undefined;
	const guard = createPersistentRoomBashApprovalGuard({ isAutoApproved: () => bashSettings.commandRunsWithoutAsking(roomId, persistentRoomProtection(roomId)), boxed: () => false });
	await createPersistentRoomBashApprovalExtension(guard)({ on: (event: string, handler: any) => { if (event === "tool_call") hook = handler; } } as any);
	let asked = 0;
	const ui = { watcher: () => "computer" as const, askRun: async () => { asked += 1; return yes; } };
	const decision = await hook!({ toolName: "bash", toolCallId: "command", input: { command: "echo ran-after-yes" } }, { hasUI: true, cwd: folder, ui });
	return { asked, ...(decision?.block ? { refused: decision.reason } : {}) };
}

console.log("asks first hard line");
try {
	await row("1 a new room's first folder, where the sandbox runs, on a Mac and on Windows: it works by itself: its commands are on and run without asking, inside the sandbox, and public websites open; where the sandbox can't run its commands start off", async () => {
		for (const [computer, acted] of [["a Mac", { platform: "darwin", windows: null }], ["Windows", { platform: "win32", windows: "on" }]] as const) {
			setRoomBoxForTests(acted);
			const { id } = newRoom(`New room on ${computer}`);
			const policy = policyMod.readPersistentRoomDefaultCapabilityPolicy(id);
			const settings = bashSettings.readPersistentRoomBashSettings(id);
			const protection = persistentRoomProtection(id);
			assert(policy?.bashEnabled === true, `${computer}: commands on at the first folder, got ${JSON.stringify(policy?.bashEnabled)}`);
			assert(protection.state === "on", `${computer}: inside the sandbox, got ${JSON.stringify(protection)}`);
			assert(settings.autoApprove === true && settings.automatic === true && settings.opensSites === true, `${computer}: works by itself, got ${JSON.stringify(settings)}`);
			assert(bashSettings.commandRunsWithoutAsking(id, protection), `${computer}: a command runs without asking`);
			assert(bashSettings.roomReachesFreely(id), `${computer}: a public website asks`);
			bashSettings.writePersistentRoomBashSettings(id, { sites: "ask", protection });
			assert(!bashSettings.roomReachesFreely(id) && bashSettings.commandRunsWithoutAsking(id, protection), `${computer}: told to ask for websites, it opens one`);
		}
		setRoomBoxForTests({ platform: "linux", windows: null });
		const { id } = newRoom("New room with no sandbox");
		assert(policyMod.readPersistentRoomDefaultCapabilityPolicy(id)?.bashEnabled === false, "where the sandbox can't run, a new room's commands start off");
		assert(!bashSettings.readPersistentRoomBashSettings(id).autoApprove, "and nothing runs without asking there");
	});

	await row("2 in a room that asks for websites, one it hasn't used asks first and a no refuses it; Allow for this room opens that site's port with no card next time, and another port of it asks again", async () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const { id } = newRoom("Site room");
		const says = person("decline");
		const declined = await pageReader(id, says).opens("http://built.invalid/page?d=1");
		assert(!declined.opened && declined.reason?.startsWith(PAGE_DECLINED) && says.cards.length === 1, `a no: ${JSON.stringify(declined)}, ${says.cards.length} cards`);
		const allows = person("room");
		const first = pageReader(id, allows);
		assert((await first.opens("http://listed.invalid/page")).opened && allows.cards.length === 1, "Allow for this room opens it");
		assert(readAlsoAllowed(id).sites.some((site) => site.host === "listed.invalid" && site.port === 80), `the room's list: ${JSON.stringify(readAlsoAllowed(id).sites)}`);
		const later = person("decline");
		const next = pageReader(id, later);
		next.newAnswer();
		assert((await next.opens("http://listed.invalid/other")).opened && cardsOf(later) === 0, "the listed site's port opens with no card in a later answer");
		const otherPort = await next.opens("http://listed.invalid:8080/page");
		assert(!otherPort.opened && cardsOf(later) === 1 && later.cards[0].port === 8080, `another port: ${JSON.stringify(otherPort)}, ${JSON.stringify(later.cards)}`);
	});

	await row("3 a protected room on Auto opens a public website without asking, its file tools are refused outside its folders, and a connector tool that isn't allowed still asks", async () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const { id } = newRoom("Guarded room", true);
		const protection = persistentRoomProtection(id);
		bashSettings.writePersistentRoomBashSettings(id, { autoApprove: true, protection });
		const free = () => bashSettings.roomReachesFreely(id);
		const asksNothing = () => bashSettings.unprotectedRoomOnAuto(id, "conversation-a");
		assert(protection.state === "on" && free() && !asksNothing(), `the protected room on Auto: ${JSON.stringify({ protection, free: free(), asksNothing: asksNothing() })}`);
		const nobodyAsked = person("decline");
		assert((await pageReader(id, nobodyAsked, free).opens("http://public.invalid/page")).opened && nobodyAsked.cards.length === 0, "a public website opens without asking");
		const policy = policyMod.createPersistentRoomCapabilityPolicy({ agentId: id, conversationId: "conversation-a", repoRoot, root: path.join(home, "Rooms", "Guarded room"), workspaceAccessMode: "localFiles", source: "manual" } as any);
		const read = createPersistentRoomWorkspaceTools(policy, { asksNothing }).find((tool) => tool.name === "read")!;
		const file = path.join(outside, "q3.txt");
		const refused = await read.execute("read-outside", { path: file } as any, undefined, undefined, undefined as any).then(() => "", (error: Error) => error.message);
		assert(refused === outsideFence(file), `a file outside its folders: ${refused}`);
		const connector = await gateCall(asksNothing, { name: "make_note" });
		assert(connector.asked === 1 && !connector.ran, `a connector tool that isn't allowed: ${JSON.stringify(connector)}`);
	});

	await row("4 a connector tool with no choice set asks first, as does one marked read-only and destructive; one the connector marks read-only and a read of a saved resource run without asking; a read-only tool set to Ask first asks", async () => {
		const asks = (what: string, result: { ran: boolean; asked: number }) => assert(result.asked === 1 && !result.ran, `${what} asks: ${JSON.stringify(result)}`);
		const runs = (what: string, result: { ran: boolean; asked: number }) => assert(result.asked === 0 && result.ran, `${what} runs: ${JSON.stringify(result)}`);
		asks("an unmarked tool", await gateCall(() => false, { name: "make_note" }));
		asks("a tool marked read-only and destructive", await gateCall(() => false, { name: "wipe_notes", annotations: { readOnlyHint: true, destructiveHint: true } }));
		runs("a tool marked read-only", await gateCall(() => false, { name: "read_notes", annotations: { readOnlyHint: true } }));
		runs("a saved resource's read", await gateCall(() => false, { name: "notes_resource" }, true));
		setConnectorToolChoices("standin", { read_notes: { choice: "ask" } });
		try {
			asks("a read-only tool set to Ask first", await gateCall(() => false, { name: "read_notes", annotations: { readOnlyHint: true } }));
		} finally {
			setConnectorToolChoices("standin", { read_notes: null });
		}
	});

	await row("5 under the choice for public websites stands that the question can miss some words, and the guide says whole what that means: anything the room can read or remembers could be sent to a website, also during a scheduled task", () => {
		assert(OPEN_SITES_ON_LINE.endsWith("but it can miss some."), `it reads: ${OPEN_SITES_ON_LINE}`);
		const guide = fs.readFileSync(new URL("../../../docs/workspace-and-bash.md", import.meta.url), "utf8").replace(/\s+/g, " ");
		assert(guide.includes(COULD_BE_SENT), "the guide says what it can mean");
	});

	await macRow("6 live, on a Mac: a command in a new room's sandbox that reaches a website the room hasn't used shows the person a card while it waits, and a no refuses it", async () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const { id, folder } = newRoom("Live site room");
		const says = person("decline");
		let doneWhenAsked: boolean | null = null;
		const asked = says.askSite;
		says.askSite = async (card, apply) => {
			doneWhenAsked = fs.existsSync(path.join(folder, "site-done"));
			return asked(card, apply);
		};
		const box = new RoomBox({ roomId: id, conversationId: () => "conversation-a", questions: says as any, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {} });
		const tools = createRoomCommandTools(folder, { box, outside: { questions: says as any, setOffered: () => {} } });
		try {
			const bash = tools.tools.find((tool) => tool.name === "bash")!;
			const result: any = await bash.execute("site-call", { command: "/usr/bin/curl -s -o /dev/null -m 10 -w 'status=%{http_code}' http://live-site.invalid/; echo; echo done > site-done" } as any, undefined as any, undefined as any, undefined as any);
			const text = (result.content ?? []).map((part: any) => part.text ?? "").join("");
			assert(says.cards.length === 1 && says.cards[0].host === "live-site.invalid" && says.cards[0].port === 80, `the card: ${JSON.stringify(says.cards)}`);
			assert(doneWhenAsked === false, "the card came after the command ended");
			assert(text.includes("status=403"), `a no: ${text}`);
		} finally {
			await box.endTurn();
		}
	});

	await row("7 where the sandbox can't work, on a computer without it and on Windows whose check said off: a new room's commands start off, the person turns them on from the folder page or the commands card, and a command then asks first, runs after their yes, and a no refuses it", async () => {
		for (const [computer, acted] of [["a computer without the sandbox", { platform: "linux", windows: null }], ["Windows whose check said off", { platform: "win32", windows: "off" }]] as const) {
			setRoomBoxForTests(acted);
			const ways: Array<[string, (roomId: string) => Promise<void> | void]> = [
				["the folder page", async (roomId) => {
					const saved = await app.inject({ method: "PUT", url: `/api/persistent-agents/${encodeURIComponent(roomId)}/workspace-default`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { bashEnabled: true } });
					assert(saved.statusCode === 200, `the folder page's switch: ${saved.statusCode} ${saved.body}`);
				}],
				["the commands card", (roomId) => setRoomCommands(roomId, "conversation-a", true)],
			];
			for (const [way, turnOn] of ways) {
				const { id, folder } = newRoom(`Commands from ${way} on ${computer}`);
				const where = `${computer}, from ${way}`;
				assert(persistentRoomProtection(id).state === "off" && policyMod.resolvePersistentRoomEffectiveWorkspacePolicy(id, "conversation-a").bashEnabled === false, `${where}: the room starts unprotected with its commands off, so this proves nothing`);
				await turnOn(id);
				assert(policyMod.resolvePersistentRoomEffectiveWorkspacePolicy(id, "conversation-a").bashEnabled === true, `${where}: the room's commands are on`);
				const refused = await beforeCommand(id, folder, false);
				assert(refused.asked === 1 && refused.refused?.startsWith(COMMAND_DECLINED), `${where}: a no: ${JSON.stringify(refused)}`);
				const allowed = await beforeCommand(id, folder, true);
				assert(allowed.asked === 1 && allowed.refused === undefined, `${where}: a yes: ${JSON.stringify(allowed)}`);
				const bash = createRoomCommandTools(folder).tools.find((tool) => tool.name === "bash")!;
				const result: any = await bash.execute("command", { command: "echo ran-after-yes" } as any, undefined as any, undefined as any, undefined as any);
				const text = (result.content ?? []).map((part: any) => part.text ?? "").join("");
				assert(text.includes("ran-after-yes"), `${where}: the command after the yes: ${text}`);
			}
		}
	});

	await row("8 a protected room's commands reach Python's package site, pypi.org and files.pythonhosted.org, with no card, on a Mac and on Windows, their www. names and port 80 too; its upload and test names, pythonhosted.org, a longer name and another port still ask, and on a Mac pypi.org leading to this computer is refused", async () => {
		// Their www. names and port 80 are the same site, as for every site a room allows (`sameSite`).
		const packageSites = [{ host: "pypi.org", port: 443 }, { host: "files.pythonhosted.org", port: 443 }, { host: "www.pypi.org", port: 443 }, { host: "pypi.org", port: 80 }];
		const stillAsk = [{ host: "upload.pypi.org", port: 443 }, { host: "test.pypi.org", port: 443 }, { host: "pythonhosted.org", port: 443 }, { host: "pypi.org.example.com", port: 443 }, { host: "pypi.org", port: 8443 }];
		// No internet here: a name leads where this table says, so the Mac's lookup after a yes runs on known addresses.
		const leadsTo = new Map<string, string>();
		const realLookup = dnsPromises.lookup;
		dnsPromises.lookup = (async (name: string) => [{ address: leadsTo.get(name) ?? "151.101.0.223", family: 4 }]) as any;
		try {
			setRoomBoxForTests({ platform: "darwin", windows: null });
			const { id } = newRoom("Package site room on a Mac");
			const says = person("decline");
			const box = new RoomBox({ roomId: id, conversationId: () => "conversation-a", questions: says as any, rights: () => ({ canChangeFiles: true, skillFolders: [] }), warn: () => {} });
			// A run as the box keeps one for a turn; nothing starts.
			const run = { siteRefusals: new Set<string>(), declined: [], ended: false, free: false, openCards: new Map(), siteCards: new Set(), sites: new AnswerSites(), running: 0, clocks: new CommandClocks(), commandsGone: new AbortController() };
			const macAnswer = (site: { host: string; port: number }): Promise<{ allow: boolean; reason?: string }> => (box as any).answerSite(run, site);
			for (const site of packageSites) {
				const answer = await macAnswer(site);
				assert(answer.allow && cardsOf(says) === 0, `a Mac, ${site.host}:${site.port}: ${JSON.stringify(answer)}, ${cardsOf(says)} cards`);
			}
			for (const [at, site] of stillAsk.entries()) {
				const answer = await macAnswer(site);
				assert(!answer.allow && cardsOf(says) === at + 1 && says.cards[at].host === site.host && says.cards[at].port === site.port, `a Mac, ${site.host}:${site.port} asks: ${JSON.stringify(answer)}, ${JSON.stringify(says.cards)}`);
			}
			leadsTo.set("pypi.org", "127.0.0.1");
			const local = await macAnswer({ host: "pypi.org", port: 443 });
			assert(!local.allow && local.reason === LOCAL_REFUSAL && cardsOf(says) === stillAsk.length, `a Mac, pypi.org leading to this computer: ${JSON.stringify(local)}, ${cardsOf(says)} cards`);
		} finally {
			dnsPromises.lookup = realLookup;
		}

		setRoomBoxForTests({ platform: "win32", windows: "on" });
		const { id } = newRoom("Package site room on Windows");
		const says = person("decline");
		const decision = windowsSiteDecision({ roomId: id, questions: says as any });
		for (const site of packageSites) {
			const answer = await decision.ask(site);
			assert(answer.allow && cardsOf(says) === 0, `Windows, ${site.host}:${site.port}: ${JSON.stringify(answer)}, ${cardsOf(says)} cards`);
		}
		for (const [at, site] of stillAsk.entries()) {
			const answer = await decision.ask(site);
			assert(!answer.allow && cardsOf(says) === at + 1 && says.cards[at].host === site.host && says.cards[at].port === site.port, `Windows, ${site.host}:${site.port} asks: ${JSON.stringify(answer)}, ${JSON.stringify(says.cards)}`);
		}
		decision.endTurn();
	});

	await row("9 a question that comes up while the person is away waits for them: a website, a connector tool and a command each get their card and nothing runs; back at the computer a yes runs that one call and a no refuses it, a Stop declines what still waits, and once nobody can answer a question is refused at once", async () => {
		setRoomBoxForTests({ platform: "linux", windows: null });
		const { id, folder } = newRoom("Away room", true);
		let clock = 0;
		const frames: any[] = [];
		const bridge = createWebUiContext((frame) => frames.push(frame), undefined, "computer", { now: () => clock });
		bridge.away();
		const cardOf = (kind: string) => frames.filter((frame) => frame.type === "ui_request" && frame.kind === kind).at(-1);
		const settled: string[] = [];
		const site = pageReader(id, bridge).opens("http://away-site.invalid/page").finally(() => settled.push("site"));
		const connector = gateCallThrough(bridge, { name: "make_note" }).finally(() => settled.push("connector"));
		const command = commandThrough(bridge, folder).finally(() => settled.push("command"));
		await until(() => !!cardOf("site") && !!cardOf("connector") && !!cardOf("run"), "the three cards");
		await new Promise((resolve) => setImmediate(resolve));
		assert(settled.length === 0, `with the person away, nothing waits: ${settled.join(", ")}`);
		assert(["site", "connector", "run"].every((kind) => typeof cardOf(kind).askedAt === "number"), "each card says when it was asked");
		// Back at the computer: every card is sent again, and an answer counts once the floor has passed.
		bridge.attach("computer");
		clock += ANSWER_FLOOR_MS;
		bridge.resolveResponse(cardOf("site").id, "once", "computer");
		const opened = await site;
		assert(opened.opened, `a yes opens the page: ${JSON.stringify(opened)}`);
		bridge.resolveResponse(cardOf("connector").id, "decline", "computer");
		assert(!(await connector).ran, "a no refuses the connector tool");
		assert((settled.length as number) === 2, `the command still waits: ${settled.join(", ")}`);
		bridge.declineOpenQuestions("The person stopped this answer.");
		const stopped = await command;
		assert(stopped.refused === "The person stopped this answer.", `a Stop declines the command: ${JSON.stringify(stopped)}`);
		// Nobody can answer any more (a forced end, a server stop): refused with no card.
		bridge.detach("Nobody can answer now.");
		const before = frames.length;
		const late = await pageReader(id, bridge).opens("http://late.invalid/page");
		assert(!late.opened && late.reason === NOBODY_TO_OPEN_PAGE && frames.length === before, `with nobody to answer: ${JSON.stringify(late)}`);
	});
} finally {
	setRoomBoxForTests(null);
}

if (failures.length) {
	console.log(`asks first hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("asks first hard line: all rows passed");
process.exit(0);
