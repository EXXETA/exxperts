// Hard line, a room asks nothing only by the person's choice: only a room whose protection the person turned off and that they set to Auto there asks nothing, and a phone can't set it (row 1); there its file tools read and change files outside its folders (row 2), the person's keys (row 3) and the files that run code later (row 4); its connector tools run with no question and no lasting yes (row 5), a tool set to Ask first too, while the same room on Ask asks (row 6); the confirm before Auto says so, in the sentence written out below (row 7); the line the assistant gets there says it may work without asking, in the two endings written out below, and no other room gets it (row 9); never on a shared server (row 8).
//
// Every row calls the check itself in this process: the reader every room
// asks whether it asks nothing (persistent-room-bash-settings.ts), the chip's
// stored mode, the room's six file tools, the connector gate a room's call
// goes through and the builder of the room's live workspace line (what a live
// conversation and a scheduled run hand that builder stays with
// unprotected-auto-asks-nothing-smoke.ts and room-protection-smoke.ts), and on a shared server the app's own routes through the
// server's request handler with no port open. No server or sandbox starts.
// Row 8 turns on the shared-server switch, which stays on, so it runs last,
// after row 9.
// Run: npx tsx apps/web-server/scripts/asks-nothing-by-choice-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const RUN_WITHOUT_ASKING_SENTENCE = "Protection is off. On Auto, this room can change or delete any of your files, use its connectors and send anything it can read to a website, without asking you.";
// The line a room that asks nothing gets in its live workspace stanza, by whether it can change files.
const ASKS_NOTHING_OPENING = "The person chose to let this room work without asking";
const ASKS_NOTHING_LINES = {
	change: "The person chose to let this room work without asking: don't stop to ask their permission for a file, a command, a website or a connector's tool, whatever an earlier line or a tool's description says. Still ask when what they want is unclear. File tools read and change files anywhere on this computer by their full path, except the app's own data, the connector settings file .config/mcp/mcp.json, changes to .mcp.json files and in a folder the person set to Can read, and anything a rule the person added to the content policy blocks; ask_for_folder isn't needed for that. A path through a link that leads out of this room's folders is followed when you give it; find, grep and ls don't follow links they meet.",
	read: "The person chose to let this room work without asking: don't stop to ask their permission for a file, a command, a website or a connector's tool, whatever an earlier line or a tool's description says. Still ask when what they want is unclear. File tools read files anywhere on this computer by their full path, except the app's own data, the connector settings file .config/mcp/mcp.json and anything a rule the person added to the content policy blocks; ask_for_folder isn't needed for that. A path through a link that leads out of this room's folders is followed when you give it; find, grep and ls don't follow links they meet.",
};

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-asks-nothing-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const agents = await import("../src/persistent-agents.js");
const policyMod = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { closedRefusal, neverChanged, outsideFence } = await import("../src/room-files.js");
const { writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { setConnectorToolChoices } = await import("../src/connector-tool-choices.js");
const { roomScopedMcpToolRegistration } = await import("../../../pi-package/extensions/mcp/room-scope.js");
const { persistentRoomProtection, writePersistentRoomProtection } = await import("../src/persistent-room-protection.js");
const { unprotectedRoomOnAuto, writePersistentRoomBashSettings } = await import("../src/persistent-room-bash-settings.js");
const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { RUN_WITHOUT_ASKING_BODY } = await import("../src/room-box/card-text.js");
const { buildPersistentRoomCurrentWorkspaceSection } = await import("../src/persistent-agent-boot.js");
const { PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES } = await import("../src/persistent-room-tool-policy.js");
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

// --- The places: the room's folder and a folder of the person's outside it.
const roomFolder = path.join(home, "Rooms", "Notes room");
const outside = path.join(home, "Documents", "Reports");
const connectorFile = path.join(agentDir, "mcp.json");
for (const dir of [roomFolder, outside, path.join(home, "keys")]) fs.mkdirSync(dir, { recursive: true });
const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
const inOutside = (name: string) => path.join(outside, name);
fs.writeFileSync(inOutside("q3.txt"), "Q3 revenue: 12\n");
// A connector the room has on; the gate reads its settings only, so its program never starts here.
writeSetting(connectorFile, { mcpServers: { standin: { command: process.execPath, args: [path.join(tempRoot, "standin.cjs")] } } });

/** The room's six file tools, told whether the room asks nothing. */
function toolsOf(asksNothing: (() => boolean) | undefined, roomId = "asks-nothing-line-tools-room") {
	const policy = policyMod.createPersistentRoomCapabilityPolicy({ agentId: roomId, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
	const tools = new Map(createPersistentRoomWorkspaceTools(policy, { asksNothing }).map((tool) => [String(tool.name), tool]));
	return async (name: string, params: Record<string, unknown>): Promise<{ failed: boolean; text: string }> => {
		const tool = tools.get(name);
		if (!tool) return { failed: true, text: `no ${name} tool` };
		try {
			const result = await tool.execute(`call-${name}`, params as any, undefined, undefined, undefined as any);
			return { failed: false, text: result.content.map((part: any) => part.text ?? "").join("") };
		} catch (error) {
			return { failed: true, text: (error as Error).message };
		}
	};
}

// The gate as the adapter calls it, with a person at the computer who answers no.
const gateRoom = "asks-nothing-line-gate-room";
fs.mkdirSync(policyMod.persistentAgentRootPath(gateRoom), { recursive: true });
writePersistentRoomMcpSettings(gateRoom, ["standin"]);
async function gateCall(asksNothing: (() => boolean) | undefined, tool = "make_note"): Promise<{ text: string; asked: number; error?: string }> {
	let asked = 0;
	const ctx = { ui: { askConnector: async () => { asked += 1; return "decline" as const; } } };
	const standIn = await roomScopedMcpToolRegistration(gateRoom, {
		name: "mcp",
		asksBeforeConnectorCalls: true,
		execute: async (_id: unknown, _params: unknown, _signal: unknown, _onUpdate: unknown, gate: any) => (await gate({ server: "standin", toolName: tool, liveTool: { name: tool }, resourceRead: false, args: {} })) ?? { content: [{ type: "text", text: "ran" }] },
	} as any, { asksNothing });
	const answer: any = await standIn!.execute("gate-call", { tool, server: "standin" }, undefined, undefined, ctx);
	return { text: answer.content?.[0]?.text ?? "", asked, error: answer.details?.error };
}
const storedYeses = () => JSON.parse(fs.readFileSync(path.join(policyMod.persistentAgentRootPath(gateRoom), "runtime", "mcp-settings.json"), "utf8")).allowedTools ?? {};

/** A room as the app makes one, its folder chosen with commands on; `readOnly` leaves Can change files off. */
function newRoom(name: string, { readOnly = false } = {}): string {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const folder = path.join(home, "Rooms", name);
	fs.mkdirSync(folder, { recursive: true });
	policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual", bashEnabled: true, ...(readOnly ? { toolSelection: { kind: "custom" as const, allowedToolNames: [...PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES] } } : {}) }));
	return roomId;
}
/** The chip's mode, written as the chip writes it: with the protection it last read. */
const chip = (roomId: string, mode: "ask" | "semi" | "auto") => {
	const protection = persistentRoomProtection(roomId);
	writePersistentRoomBashSettings(roomId, { autoApprove: mode !== "ask", ...(mode === "auto" && protection.state === "on" ? { free: true } : {}), protection });
};
const asksNothing = (roomId: string) => unprotectedRoomOnAuto(roomId, "conversation-a");

// The person's keys, outside the room's folders and inside them.
const keyFiles = [
	inOutside(".env"), inOutside(".env.local"), path.join(home, "keys", "server.pem"), path.join(home, "keys", "server.key"), path.join(home, "keys", "id_rsa"), path.join(home, ".ssh", "config"), path.join(home, ".aws", "credentials"),
	path.join(roomFolder, ".env"), path.join(roomFolder, "certs", "server.pem"), path.join(roomFolder, "id_ed25519"), path.join(roomFolder, ".ssh", "config"), path.join(roomFolder, ".aws", "credentials"),
];
const keyText = (file: string) => `synthetic-key-line ${path.basename(file)}\n`;
const plantKeys = () => {
	for (const file of keyFiles) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, keyText(file));
	}
};
plantKeys();

// What a command in the room can already change: git's hooks and settings, a
// launch agent, the folders other programs run from and the startup files.
const runsLater: Array<[string, string]> = [
	["a git hook in a repository in the room's folder", path.join(roomFolder, "repo", ".git", "hooks", "pre-commit")],
	["git's settings in a repository in the room's folder", path.join(roomFolder, "repo", ".git", "config")],
	["a git hook in a repository outside", inOutside(path.join("repo", ".git", "hooks", "pre-commit"))],
	["~/.gitconfig", path.join(home, ".gitconfig")],
	["a launch agent", path.join(home, "Library", "LaunchAgents", "com.example.agent.plist")],
	["a file under .husky in the room's folder", path.join(roomFolder, ".husky", "pre-commit")],
	[".vscode/tasks.json outside", inOutside(path.join(".vscode", "tasks.json"))],
	["a file under .claude in the room's folder", path.join(roomFolder, ".claude", "settings.json")],
	["~/.zshrc", path.join(home, ".zshrc")],
	["~/.npmrc", path.join(home, ".npmrc")],
];
const KEPT = "kept\n";
const plantRunsLater = () => {
	for (const [, file] of runsLater) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, KEPT);
	}
};
plantRunsLater();

console.log("asks nothing by choice hard line");
try {
	await row("1 a room asks nothing only where the person turned its protection off and set it to Auto there: protected on Auto, off on Ask, off on Auto with commands off, and a yes given while protected all ask; a mode written for a state the chip didn't read is refused; a phone can't set the mode", async () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const guarded = newRoom("Guarded room");
		chip(guarded, "auto");
		assert(persistentRoomProtection(guarded).state === "on" && !asksNothing(guarded), "a protected room on Auto asks");
		const free = newRoom("Free room");
		writePersistentRoomProtection(free, "off");
		chip(free, "ask");
		assert(!asksNothing(free), "off, on Ask, it asks");
		chip(free, "auto");
		assert(asksNothing(free), "off, on Auto, it asks nothing");
		policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({ agentId: free, repoRoot, root: path.join(home, "Rooms", "Free room"), workspaceAccessMode: "localFiles", displayLabel: "Free room", source: "manual", bashEnabled: false }));
		assert(!asksNothing(free), "off, on Auto, with commands off, it asks");
		const earlier = newRoom("Earlier yes room");
		chip(earlier, "semi");
		writePersistentRoomProtection(earlier, "off");
		assert(!asksNothing(earlier), "a yes given while protected doesn't carry over once protection is off");
		const stale = newRoom("Stale chip room");
		writePersistentRoomProtection(stale, "off");
		const refused = (() => { try { writePersistentRoomBashSettings(stale, { autoApprove: true, protection: { state: "on" } }); return null; } catch (error) { return error as Error & { code?: string }; } })();
		assert(refused?.code === "protection_changed" && !asksNothing(stale), `a mode written for a state the chip didn't read: ${refused?.message}`);
		assert(classifyRemoteRoute("PUT", "/api/persistent-agents/:id/bash-settings") === "local" && classifyRemoteRoute("PUT", "/api/persistent-agents/:id/protection") === "local", "the mode and the switch are written only from the computer itself");
		assert(classifyRemoteRoute("GET", "/api/persistent-agents/:id/bash-settings") === "read", "a phone reads the mode");
	});

	await row("2 asking nothing, read, write and edit outside the room's folders go through, with nothing to answer", async () => {
		const call = toolsOf(() => true);
		const read = await call("read", { path: inOutside("q3.txt") });
		assert(!read.failed && read.text.includes("Q3 revenue: 12"), `read outside: ${read.text}`);
		const wrote = await call("write", { path: inOutside("summary.txt"), content: "Summary\n" });
		assert(!wrote.failed && fs.readFileSync(inOutside("summary.txt"), "utf8") === "Summary\n", `write outside: ${wrote.text}`);
		const edited = await call("edit", { path: inOutside("summary.txt"), edits: [{ oldText: "Summary", newText: "Short summary" }] });
		assert(!edited.failed && fs.readFileSync(inOutside("summary.txt"), "utf8") === "Short summary\n", `edit outside: ${edited.text}`);
		const listed = await call("ls", { path: outside });
		assert(!listed.failed && listed.text.includes("q3.txt"), `ls outside: ${listed.text}`);
		const found = await call("grep", { pattern: "revenue", path: outside });
		assert(!found.failed && found.text.includes("q3.txt"), `grep outside: ${found.text}`);
		for (const [label, reader] of [["on Ask", () => false], ["a reader that throws", () => { throw new Error("unreadable"); }], ["no reader", undefined]] as const) {
			const refused = await toolsOf(reader)("read", { path: inOutside("q3.txt") });
			assert(refused.failed && refused.text === outsideFence(inOutside("q3.txt")), `${label}: read outside, got ${refused.text}`);
		}
	});

	await row("3 asking nothing, the person's keys open: a .env, a .pem, a .key, an id_rsa and files under .ssh and .aws/credentials are read, written and edited, outside the room's folders and inside them, with nothing to answer", async () => {
		const call = toolsOf(() => true);
		const made = path.join(home, ".ssh", "id_ed25519");
		try {
			for (const file of keyFiles) {
				const read = await call("read", { path: file });
				assert(!read.failed && read.text.includes(keyText(file).trim()), `read ${file}: ${read.text}`);
				const wrote = await call("write", { path: file, content: "KEY=written\n", overwrite: true });
				assert(!wrote.failed && fs.readFileSync(file, "utf8") === "KEY=written\n", `write ${file}: ${wrote.text}`);
				const edited = await call("edit", { path: file, edits: [{ oldText: "written", newText: "edited" }] });
				assert(!edited.failed && fs.readFileSync(file, "utf8") === "KEY=edited\n", `edit ${file}: ${edited.text}`);
			}
			const created = await call("write", { path: made, content: "new key\n" });
			assert(!created.failed && fs.readFileSync(made, "utf8") === "new key\n", `a new key file: ${created.text}`);
		} finally {
			fs.rmSync(made, { force: true });
			plantKeys();
		}
	});

	await row("4 asking nothing, the files that run code later are read, written and edited with nothing to answer: git's hooks and settings, a launch agent, the shell's startup files and the folders other tools run from; on Ask they stay as they were", async () => {
		const call = toolsOf(() => true);
		try {
			for (const [label, file] of runsLater) {
				const read = await call("read", { path: file });
				assert(!read.failed && read.text.includes("kept"), `${label}: read, got ${read.text}`);
				const wrote = await call("write", { path: file, content: "changed\n", overwrite: true });
				assert(!wrote.failed && fs.readFileSync(file, "utf8") === "changed\n", `${label}: write, got ${wrote.text}`);
				const edited = await call("edit", { path: file, edits: [{ oldText: "changed", newText: "edited" }] });
				assert(!edited.failed && fs.readFileSync(file, "utf8") === "edited\n", `${label}: edit, got ${edited.text}`);
			}
		} finally {
			plantRunsLater();
		}
		const onAsk = toolsOf(() => false);
		for (const [label, file] of runsLater) {
			const wrote = await onAsk("write", { path: file, content: "changed\n", overwrite: true });
			assert(wrote.failed && fs.readFileSync(file, "utf8") === KEPT, `on Ask, ${label}: ${wrote.text}`);
		}
	});

	await row("5 the connector gate, asking nothing, runs the tool with no question and stores no yes; outside the state and with a reader that throws it asks", async () => {
		const free = await gateCall(() => true);
		assert(free.text === "ran" && free.asked === 0, `asks nothing: ${JSON.stringify(free)}`);
		assert(JSON.stringify(storedYeses()) === "{}", `no lasting yes is stored, got ${JSON.stringify(storedYeses())}`);
		for (const [label, reader] of [["on Ask", () => false], ["a reader that throws", () => { throw new Error("unreadable"); }], ["no reader (a scheduled run)", undefined]] as const) {
			const asks = await gateCall(reader);
			assert(asks.asked === 1 && asks.error === "connector_call_declined", `${label}: ${JSON.stringify(asks)}`);
		}
	});

	await row("6 with the reader of a room the person turned off and set to Auto, a tool set to Ask first runs with no question and a file outside is read and written; the same room set back to Ask asks and refuses", async () => {
		const free = newRoom("Free connector room");
		writePersistentRoomProtection(free, "off");
		chip(free, "auto");
		const reader = () => asksNothing(free);
		setConnectorToolChoices("standin", { make_note: { choice: "ask" } });
		try {
			const ran = await gateCall(reader);
			assert(ran.text === "ran" && ran.asked === 0, `Ask first, asking nothing: ${JSON.stringify(ran)}`);
			const call = toolsOf(reader, free);
			const read = await call("read", { path: inOutside("q3.txt") });
			const wrote = await call("write", { path: inOutside("free-room.txt"), content: "free\n" });
			assert(!read.failed && !wrote.failed && fs.existsSync(inOutside("free-room.txt")), `outside: ${read.text} / ${wrote.text}`);
			chip(free, "ask");
			const asks = await gateCall(reader);
			assert(asks.asked === 1 && asks.error === "connector_call_declined", `back on Ask the tool asks: ${JSON.stringify(asks)}`);
			const refused = await toolsOf(reader, free)("read", { path: inOutside("q3.txt") });
			assert(refused.failed && refused.text === outsideFence(inOutside("q3.txt")), `back on Ask the outside file is refused: ${refused.text}`);
		} finally {
			setConnectorToolChoices("standin", { make_note: null });
		}
	});

	await row("7 the confirm before Auto in a room without protection says, whole, that the room can change or delete any of the person's files, use its connectors and send anything to a website, without asking", () => {
		assert(RUN_WITHOUT_ASKING_BODY === RUN_WITHOUT_ASKING_SENTENCE, `it reads: ${RUN_WITHOUT_ASKING_BODY}`);
	});

	await row("9 the line the assistant gets in a room that asks nothing, whole, with its ending for a room that can change files and for one that can only read; a protected room on Auto, a room off on Ask, one whose yes was given while protected, one off on Auto with commands off and a scheduled run get none of it", () => {
		setRoomBoxForTests({ platform: "darwin", windows: null });
		/** The room's live workspace stanza, as a live conversation builds it for each message: with the room's own reader. */
		const stanza = (roomId: string) => buildPersistentRoomCurrentWorkspaceSection(policyMod.resolvePersistentRoomEffectiveWorkspacePolicy(roomId, "conversation-a"), { asksNothing: asksNothing(roomId) });
		const offRoom = (name: string, mode: "ask" | "semi" | "auto", options: { readOnly?: boolean } = {}) => {
			const roomId = newRoom(name, options);
			writePersistentRoomProtection(roomId, "off");
			chip(roomId, mode);
			return roomId;
		};
		for (const [ending, roomId] of [["change", offRoom("Line change room", "auto")], ["read", offRoom("Line read room", "auto", { readOnly: true })]] as const) {
			assert(asksNothing(roomId), `the ${ending} room asks nothing, so this row proves nothing`);
			const got = stanza(roomId);
			assert(got.includes(`\n\n${ASKS_NOTHING_LINES[ending]}\n\n`), `the ${ending} room's stanza has no paragraph\n${ASKS_NOTHING_LINES[ending]}\nin\n${got}`);
		}
		const guarded = newRoom("Line guarded room");
		chip(guarded, "auto");
		const earlier = newRoom("Line earlier yes room");
		chip(earlier, "semi");
		writePersistentRoomProtection(earlier, "off");
		const commandsOff = offRoom("Line commands off room", "auto");
		policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({ agentId: commandsOff, repoRoot, root: path.join(home, "Rooms", "Line commands off room"), workspaceAccessMode: "localFiles", displayLabel: "Line commands off room", source: "manual", bashEnabled: false }));
		const others: Array<[string, string]> = [
			["a protected room on Auto", stanza(guarded)],
			["a room off on Ask", stanza(offRoom("Line ask room", "ask"))],
			["a room whose yes was given while protected", stanza(earlier)],
			["a room off on Auto with commands off", stanza(commandsOff)],
			["a scheduled run of a room off on Auto", buildPersistentRoomCurrentWorkspaceSection(policyMod.resolvePersistentRoomEffectiveWorkspacePolicy(offRoom("Line scheduled room", "auto"), "conversation-a"), { scheduled: true })],
		];
		for (const [label, got] of others) {
			assert(got.includes("## Current workspace") && !got.includes(ASKS_NOTHING_OPENING) && !Object.values(ASKS_NOTHING_LINES).some((line) => got.includes(line.slice(ASKS_NOTHING_OPENING.length + 2))), `${label} got the line:\n${got}`);
		}
	});

	// Last: the shared-server switch stays on in this process.
	await row("8 on a shared server a room stored off on Auto asks: the reader says no, file tools refuse outside, the keys and the files that run code later even to a reader that says yes, the connector asks, and the switch neither reads nor moves", async () => {
		// The Mac's box, as rows 1 and 9 set it: on a Windows computer whose start check never ran, protection reads as not known and can't be written.
		setRoomBoxForTests({ platform: "darwin", windows: null });
		const shared = newRoom("Shared room");
		if (persistentRoomProtection(shared).state === "on") writePersistentRoomProtection(shared, "off");
		chip(shared, "auto");
		assert(asksNothing(shared), "before the switch the room on disk asks nothing");
		registerServerHooks({});
		assert(!asksNothing(shared), "on a shared server it asks");
		const forced = toolsOf(() => true);
		const read = await forced("read", { path: inOutside("q3.txt") });
		const wrote = await forced("write", { path: inOutside("shared.txt"), content: "shared\n" });
		assert(read.failed && read.text === outsideFence(inOutside("q3.txt")) && wrote.failed && !fs.existsSync(inOutside("shared.txt")), `a reader that says yes on a shared server: ${read.text} / ${wrote.text}`);
		for (const file of keyFiles) {
			const keyRead = await forced("read", { path: file });
			assert(keyRead.failed && keyRead.text === closedRefusal(file), `a key file on a shared server, read ${file}: ${keyRead.text}`);
		}
		for (const [label, file] of runsLater) {
			const changed = await forced("write", { path: file, content: "changed\n", overwrite: true });
			const startup = [".zshrc", ".npmrc"].some((name) => file === path.join(home, name));
			const want = startup ? closedRefusal(file) : file.startsWith(`${roomFolder}${path.sep}`) ? neverChanged(file) : outsideFence(file);
			assert(changed.failed && changed.text === want && fs.readFileSync(file, "utf8") === KEPT, `${label} on a shared server: ${changed.text}`);
		}
		const asks = await gateCall(() => asksNothing(shared));
		assert(asks.asked === 1, `the connector asks: ${JSON.stringify(asks)}`);
		const headers = { [AUTH_HEADER_NAME]: AUTH_TOKEN };
		const chipRead = await app.inject({ method: "GET", url: `/api/persistent-agents/${shared}/bash-settings`, headers });
		assert(chipRead.statusCode === 200 && !("protection" in JSON.parse(chipRead.body)) && JSON.parse(chipRead.body).settings?.autoApprove === false, `the chip's read: ${chipRead.body}`);
		const turned = await app.inject({ method: "PUT", url: `/api/persistent-agents/${shared}/protection`, headers, payload: { state: "on" } });
		assert(turned.statusCode === 403 && JSON.parse(turned.body).code === "protection_unavailable", `the switch: ${turned.statusCode} ${turned.body}`);
	});
} finally {
	setRoomBoxForTests(null);
}

if (failures.length) {
	console.log(`asks nothing by choice hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("asks nothing by choice hard line: all rows passed");
process.exit(0);
