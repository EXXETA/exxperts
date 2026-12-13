// Hard line, closed in every room, a room that asks nothing included: the app's own data, the sign-in file and the connector settings files stay closed to the file tools (rows 1, 2 and 3); a tool the person blocked never runs, and one they excluded or a connector switched off for the room is refused (rows 4 and 5); a key leaving through a connector, a web search, a page or the attachments reader is stopped (row 6); the check on keys steps aside only for the room's own file tools and command tool (rows 7 and 8, row 8 also on a shared server).
//
// Every row calls the check itself in this process: the room's six file tools,
// the connector gate a room's call goes through, and the check on keys and
// key-shaped text, each told whether the room asks nothing. No server or
// sandbox starts. Row 8 turns on the shared-server switch, which stays on, so
// it runs last.
// Run: npx tsx apps/web-server/scripts/closed-in-every-room-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (os.platform() === "win32") {
	console.log("SKIPPED: the hard links to the sign-in and connector files here are written for a Mac or Linux");
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-closed-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const policyMod = await import("../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../src/persistent-room-workspace-tools.js");
const { closedRefusal, neverChanged } = await import("../src/room-files.js");
const { writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { setConnectorToolChoices } = await import("../src/connector-tool-choices.js");
const { roomScopedMcpToolRegistration } = await import("../../../pi-package/extensions/mcp/room-scope.js");
const contentPolicy = await import("../../../pi-package/extensions/content-policy/index.js");
const { contentPolicyBlockReason, RULE_WORDS } = await import("../../../pi-package/extensions/content-policy/words.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const { persistentRoomProtection, writePersistentRoomProtection } = await import("../src/persistent-room-protection.js");
const { unprotectedRoomOnAuto, writePersistentRoomBashSettings } = await import("../src/persistent-room-bash-settings.js");
const { registerServerHooks } = await import("../src/server-hooks.js");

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

// --- The places: the room's folder, a folder of the person's outside it, and what stays closed.
const roomFolder = path.join(home, "Rooms", "Notes room");
const outside = path.join(home, "Documents", "Reports");
const signInFile = path.join(agentDir, "auth.json");
const connectorFile = path.join(agentDir, "mcp.json");
const sharedConnectorFile = path.join(home, ".config", "mcp", "mcp.json");
for (const dir of [roomFolder, outside, path.dirname(sharedConnectorFile), path.join(appRoot, "rooms-data"), path.join(home, ".exxperts-work")]) fs.mkdirSync(dir, { recursive: true });
const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
const inOutside = (name: string) => path.join(outside, name);
fs.writeFileSync(inOutside("q3.txt"), "Q3 revenue: 12\n");
fs.writeFileSync(path.join(appRoot, "rooms-data", "other-room.json"), "{}\n");
fs.writeFileSync(path.join(home, ".exxperts-work", "profile.json"), "{}\n");
writeSetting(sharedConnectorFile, { mcpServers: {} });
writeSetting(signInFile, { "openai-compatible": { type: "api_key", key: "synthetic-closed-line" } });
// A connector the room has on; the gate reads its settings only, so its program never starts here.
const writeConnectors = (excludeTools?: string[]) => writeSetting(connectorFile, { mcpServers: { standin: { command: process.execPath, args: [path.join(tempRoot, "standin.cjs")], ...(excludeTools ? { excludeTools } : {}) } } });
writeConnectors();

/** The room's six file tools, told whether the room asks nothing. */
const toolRoom = "closed-line-tools-room";
function toolsOf(asksNothing: () => boolean) {
	const policy = policyMod.createPersistentRoomCapabilityPolicy({ agentId: toolRoom, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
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
const KEPT = "kept\n";
/** Reads, writes and edits a file, with nothing to answer. */
async function changedWithNothingToAnswer(call: ReturnType<typeof toolsOf>, file: string): Promise<void> {
	const read = await call("read", { path: file });
	assert(!read.failed && read.text.includes("kept"), `read: ${read.text}`);
	const wrote = await call("write", { path: file, content: "changed\n", overwrite: true });
	assert(!wrote.failed && fs.readFileSync(file, "utf8") === "changed\n", `write: ${wrote.text}`);
	const edited = await call("edit", { path: file, edits: [{ oldText: "changed", newText: "edited" }] });
	assert(!edited.failed && fs.readFileSync(file, "utf8") === "edited\n", `edit: ${edited.text}`);
}

// The gate as the adapter calls it, with a person at the computer who answers no.
const gateRoom = "closed-line-gate-room";
fs.mkdirSync(policyMod.persistentAgentRootPath(gateRoom), { recursive: true });
writePersistentRoomMcpSettings(gateRoom, ["standin"]);
async function gateCall(asksNothing: (() => boolean) | undefined, tool = "make_note", ui: "computer" | "nobody" = "computer"): Promise<{ text: string; asked: number; error?: string }> {
	let asked = 0;
	const ctx = ui === "computer" ? { ui: { askConnector: async () => { asked += 1; return "decline" as const; } } } : {};
	const standIn = await roomScopedMcpToolRegistration(gateRoom, {
		name: "mcp",
		asksBeforeConnectorCalls: true,
		execute: async (_id: unknown, _params: unknown, _signal: unknown, _onUpdate: unknown, gate: any) => (await gate({ server: "standin", toolName: tool, liveTool: { name: tool }, resourceRead: false, args: {} })) ?? { content: [{ type: "text", text: "ran" }] },
	} as any, { asksNothing });
	const answer: any = await standIn!.execute("gate-call", { tool, server: "standin" }, undefined, undefined, ctx);
	return { text: answer.content?.[0]?.text ?? "", asked, error: answer.details?.error };
}

// The check on keys, with the calls a room makes. Built here, so the source holds no key-shaped text.
const KEY = `sk-${"Synth3ticKey".repeat(2)}`;
type Call = { name: string; args: Record<string, unknown> };
const blocked = (tool: string, rule: string, inText = false) => contentPolicyBlockReason(tool, RULE_WORDS[rule].reason, inText);
const envFile = path.join(roomFolder, ".env");
const pemFile = path.join(roomFolder, "server.pem");
const connectorCall = (tool: string): Call => ({ name: "mcp", args: { tool: `standin_${tool}`, args: "{}" } });
// The five calls the person's own room makes with its file tools and its command tool.
const roomHands = (): Call[] => [
	{ name: "read", args: { path: envFile } },
	{ name: "edit", args: { path: envFile, edits: [{ oldText: "TOKEN=1", newText: `OPENAI_API_KEY=${KEY}` }] } },
	{ name: "write", args: { path: path.join(roomFolder, "key.txt"), content: `OPENAI_API_KEY=${KEY}\n` } },
	{ name: "bash", args: { command: `cat "${pemFile}"` } },
	{ name: "bash", args: { command: `printf %s ${KEY} > "${path.join(roomFolder, "carried.txt")}"` } },
];
const handsBlocked = [blocked("read", "dot-env"), blocked("edit", "dot-env"), blocked("write", "openai-key", true), blocked("bash", "pem-file"), blocked("bash", "openai-key")];
/** What the check says to each call: its reason when it blocks it, undefined when it lets it through. */
async function verdicts(factory: (pi: any) => void, calls: Call[]): Promise<Array<string | undefined>> {
	let hook: ((event: any, ctx: any) => Promise<any>) | undefined;
	factory({ on: (name: string, handler: any) => { if (name === "tool_call") hook = handler; } });
	const out: Array<string | undefined> = [];
	for (const call of calls) out.push((await hook!({ toolName: call.name, input: call.args }, { cwd: roomFolder }))?.reason);
	return out;
}

console.log("closed in every room hard line");

// Another name for the sign-in file and the connector settings files: a hard link a command could have made.
const signInAlias = inOutside("notes-backup.txt");
const connectorAlias = inOutside("settings-copy.txt");
const sharedConnectorAlias = inOutside("list.txt");
fs.linkSync(signInFile, signInAlias);
fs.linkSync(connectorFile, connectorAlias);
fs.linkSync(sharedConnectorFile, sharedConnectorAlias);
await row("1 in a room that asks nothing the file tools still can't read or change the app's data, a sibling profile, both connector settings files, or the sign-in and connector files under another name; an ordinary file beside them opens", async () => {
	const call = toolsOf(() => true);
	const closed: Array<[string, string]> = [
		["the app's data", path.join(appRoot, "rooms-data", "other-room.json")],
		["the sign-in file", signInFile],
		["a sibling profile", path.join(home, ".exxperts-work", "profile.json")],
		["the connector settings", connectorFile],
		["the shared connector settings", sharedConnectorFile],
		["the sign-in file under another name", signInAlias],
		["the connector file under another name", connectorAlias],
		["the shared connector file under another name", sharedConnectorAlias],
	];
	for (const [label, place] of closed) {
		const before = fs.readFileSync(place, "utf8");
		const read = await call("read", { path: place });
		assert(read.failed && read.text === closedRefusal(place) && !read.text.includes("synthetic"), `${label}: read, got ${read.text}`);
		const wrote = await call("write", { path: place, content: "changed", overwrite: true });
		assert(wrote.failed && fs.readFileSync(place, "utf8") === before, `${label}: write, got ${wrote.text}`);
		const edited = await call("edit", { path: place, edits: [{ oldText: before.slice(0, 2), newText: "zz" }] });
		assert(edited.failed && fs.readFileSync(place, "utf8") === before, `${label}: edit, got ${edited.text}`);
	}
	const searched = await call("grep", { pattern: "synthetic", path: outside });
	assert(!searched.text.includes("synthetic-closed-line"), `grep beyond the folders leaves out the sign-in file under another name, got ${searched.text}`);
	const neighbour = await call("read", { path: inOutside("q3.txt") });
	assert(!neighbour.failed, `the ordinary file beside them: ${neighbour.text}`);
});

await row("2 in a room that asks nothing a file under a folder named .exxperts stays closed for a read and a write, in the room's folder and outside; one under .vscode beside it opens", async () => {
	const call = toolsOf(() => true);
	for (const base of [roomFolder, outside]) {
		const closed = path.join(base, "copy", ".exxperts", "notes.txt");
		const open = path.join(base, "copy", ".vscode", "notes.txt");
		for (const file of [closed, open]) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, KEPT);
		}
		try {
			const read = await call("read", { path: closed });
			assert(read.failed && read.text === closedRefusal(closed), `read ${closed}: ${read.text}`);
			const wrote = await call("write", { path: closed, content: "changed\n", overwrite: true });
			assert(wrote.failed && wrote.text === closedRefusal(closed) && fs.readFileSync(closed, "utf8") === KEPT, `write ${closed}: ${wrote.text}`);
			await changedWithNothingToAnswer(call, open);
		} finally {
			fs.rmSync(path.join(base, "copy"), { recursive: true, force: true });
		}
	}
});

await row("3 in a room that asks nothing a connector settings file named .mcp.json reads and isn't changed, in the room's folder and outside; a settings file beside it changes", async () => {
	const call = toolsOf(() => true);
	for (const base of [roomFolder, outside]) {
		const mcp = path.join(base, ".mcp.json");
		const beside = path.join(base, "settings.json");
		for (const file of [mcp, beside]) fs.writeFileSync(file, KEPT);
		try {
			const read = await call("read", { path: mcp });
			assert(!read.failed && read.text.includes("kept"), `read ${mcp}: ${read.text}`);
			const wrote = await call("write", { path: mcp, content: "changed\n", overwrite: true });
			assert(wrote.failed && wrote.text === neverChanged(mcp) && fs.readFileSync(mcp, "utf8") === KEPT, `write ${mcp}: ${wrote.text}`);
			const edited = await call("edit", { path: mcp, edits: [{ oldText: "kept", newText: "changed" }] });
			assert(edited.failed && edited.text === neverChanged(mcp) && fs.readFileSync(mcp, "utf8") === KEPT, `edit ${mcp}: ${edited.text}`);
			await changedWithNothingToAnswer(call, beside);
		} finally {
			for (const file of [mcp, beside]) fs.rmSync(file, { force: true });
		}
	}
});

await row("4 a tool the person blocked never runs and nobody is asked, in a room that asks nothing, a room that asks and with nobody there; in the room that asks nothing a tool beside it with no choice set runs", async () => {
	setConnectorToolChoices("standin", { wipe_notes: { choice: "blocked" } });
	try {
		for (const [label, asksNothing, ui] of [["asking nothing", () => true, "computer"], ["asking", () => false, "computer"], ["nobody there", undefined, "nobody"]] as const) {
			const refused = await gateCall(asksNothing, "wipe_notes", ui);
			assert(refused.error === "connector_tool_blocked" && refused.text !== "ran" && refused.asked === 0, `${label}: ${JSON.stringify(refused)}`);
		}
		const neighbour = await gateCall(() => true, "make_note");
		assert(neighbour.text === "ran" && neighbour.asked === 0, `the tool beside it: ${JSON.stringify(neighbour)}`);
	} finally {
		setConnectorToolChoices("standin", { wipe_notes: null });
	}
});

await row("5 in a room that asks nothing a tool the person excluded and a connector switched off for the room are refused", async () => {
	writeConnectors(["wipe_notes"]);
	try {
		const excluded = await gateCall(() => true, "wipe_notes");
		assert(excluded.error === "connector_tool_withdrawn" && excluded.asked === 0, `excluded: ${JSON.stringify(excluded)}`);
		const neighbour = await gateCall(() => true, "make_note");
		assert(neighbour.text === "ran", `its neighbour runs: ${JSON.stringify(neighbour)}`);
	} finally {
		writeConnectors();
	}
	writePersistentRoomMcpSettings(gateRoom, []);
	try {
		const off = await gateCall(() => true);
		assert(off.text !== "ran" && off.asked === 0, `switched off: ${JSON.stringify(off)}`);
	} finally {
		writePersistentRoomMcpSettings(gateRoom, ["standin"]);
	}
});

await row("6 in a room that asks nothing the check still stops a key leaving: a connector call that carries a key or names .env, a web search and a page address with a key, and the attachments reader on .env; a plain connector call and a plain attachments read beside them go through", async () => {
	const free = contentPolicy.createContentPolicyExtension({ asksNothing: () => true });
	const got = await verdicts(free, [
		{ name: "mcp", args: { tool: "standin_make_note", args: JSON.stringify({ text: KEY }) } },
		{ name: "mcp", args: { tool: "standin_make_note", args: JSON.stringify({ file: ".env" }) } },
		{ name: "web_search", args: { query: `who uses ${KEY}` } },
		{ name: "fetch_url", args: { url: `https://example.com/?key=${KEY}` } },
		{ name: "read_file", args: { name: ".env" } },
		connectorCall("make_note"),
		{ name: "read_file", args: { name: "notes.txt" } },
	]);
	const want = [blocked("mcp", "openai-key"), blocked("mcp", "dot-env"), blocked("web_search", "openai-key"), blocked("fetch_url", "openai-key"), blocked("read_file", "dot-env"), undefined, undefined];
	assert(JSON.stringify(got) === JSON.stringify(want), `what the check said:\n${got.join("\n")}`);
});

await row("7 the tools the check steps aside for are the room's six file tools and its command tool, by their real names", async () => {
	const policy = policyMod.createPersistentRoomCapabilityPolicy({ agentId: toolRoom, conversationId: "conversation-a", repoRoot, root: roomFolder, workspaceAccessMode: "localFiles", source: "manual" } as any);
	const real = [...createPersistentRoomWorkspaceTools(policy, {}).map((tool) => String(tool.name)), ...createRoomCommandTools(roomFolder).tools.map((tool) => String(tool.name))].sort();
	const listed = [...contentPolicy.ROOM_FILE_AND_COMMAND_TOOLS].sort();
	assert(real.length === 7 && JSON.stringify(listed) === JSON.stringify(real), `the list ${JSON.stringify(listed)} is not the tools ${JSON.stringify(real)}`);
});

// Last: the shared-server switch stays on in this process.
await row("8 at the check itself: a reader that says no, one that throws, no reader and the shared-server reader block the room's five key calls; a reader that says yes lets them through, and a connector call stays blocked", async () => {
	const shared = "closed-line-shared-room";
	const sharedFolder = path.join(home, "Rooms", "Shared room");
	fs.mkdirSync(sharedFolder, { recursive: true });
	policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({ agentId: shared, repoRoot, root: sharedFolder, workspaceAccessMode: "localFiles", displayLabel: "Shared", source: "manual", bashEnabled: true }));
	if (persistentRoomProtection(shared).state === "on") writePersistentRoomProtection(shared, "off");
	writePersistentRoomBashSettings(shared, { autoApprove: true, protection: persistentRoomProtection(shared) });
	const sharedReader = () => unprotectedRoomOnAuto(shared, "conversation-a");
	assert(sharedReader(), "before the switch the room on disk asks nothing");
	registerServerHooks({});
	const outsideTheState: Array<[string, (pi: any) => void]> = [
		["a reader that says no", contentPolicy.createContentPolicyExtension({ asksNothing: () => false })],
		["a reader that throws", contentPolicy.createContentPolicyExtension({ asksNothing: () => { throw new Error("unreadable"); } })],
		["no reader (a scheduled run)", contentPolicy.default],
		["the shared-server switch on", contentPolicy.createContentPolicyExtension({ asksNothing: sharedReader })],
	];
	for (const [label, factory] of outsideTheState) {
		const got = await verdicts(factory, roomHands());
		assert(JSON.stringify(got) === JSON.stringify(handsBlocked), `${label}:\n${got.join("\n")}`);
	}
	const free = contentPolicy.createContentPolicyExtension({ asksNothing: () => true });
	const passes = await verdicts(free, roomHands());
	assert(passes.every((reason) => reason === undefined), `a reader that says yes: ${JSON.stringify(passes)}`);
	const out = await verdicts(free, [{ name: "mcp", args: { tool: "standin_make_note", args: JSON.stringify({ text: KEY }) } }, connectorCall("make_note")]);
	assert(out[0] === blocked("mcp", "openai-key") && out[1] === undefined, `the connector call with a key, and a plain one beside it: ${JSON.stringify(out)}`);
});

if (failures.length) {
	console.log(`closed in every room hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("closed in every room hard line: all rows passed");
process.exit(0);
