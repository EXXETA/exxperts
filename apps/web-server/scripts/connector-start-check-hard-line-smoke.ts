// A local connector program runs on this computer with the person's rights,
// outside every room's protection, as other coding assistants run theirs: it
// starts wherever it sits, in a folder a room can change files in too. None
// gets the app's secrets, and a connector file a room writes in its own
// folder adds no connector. Driven through the real Test route's function,
// the real room warm-up, the real room extension's first use and the real
// adapter, with a real program that writes one line to a file outside every
// room each time it runs.
//
// Rows:
//  room folder   a script in a room's folder, the room can change files:
//                the status says nothing against it; Test, warm-up and
//                first use start it, and its tool answers.
//  places        its working folder in a room's folder, an Also allowed
//                folder with change access, the box's own caches: Test
//                starts each.
//  npx           a room that can change npm's cache: Test starts the
//                package from the cache, nothing downloaded.
//  npx lookup    a room on a folder first on the entry's own PATH: the
//                lookup runs that folder's npm.
//  environment   the started program has neither the app's token nor a
//                provider key nor an app setting, and has what it declares.
//  room's file   a room's command writes `.mcp.json` and `.pi/mcp.json` in
//                its folder, adding a connector and naming the room's own
//                anew: no connector appears on the status, the room's
//                warm-up and first use start nothing from them, and its own
//                connector starts from the person's settings.
//  patch         the adapter patch on scratch copies of the installed
//                adapter: applies to the package's own text, passes when
//                applied, and fails the install when patch 13's or patch
//                14's anchor is gone, it is applied in one place of two, or
//                an earlier version of the script patched it (that line
//                says to run npm ci).
//
// Offline, isolated HOME, agent dir and rooms root, set before any import
// that reads them.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "connector-start-check-")));
const agentDir = path.join(tempHome, ".exxperts", "agent");
const roomsRoot = path.join(tempHome, "rooms");
const npmCache = path.join(tempHome, ".npm");
fs.mkdirSync(agentDir, { recursive: true });
fs.mkdirSync(roomsRoot, { recursive: true });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = roomsRoot;
// The adapter's npx lookup reads the cache folder from here (npm 11 refuses `npm config get cache`).
// Cleared before it is set: on Windows the two spellings are one variable.
delete process.env.npm_config_cache;
process.env.NPM_CONFIG_CACHE = npmCache;
// Whatever an npm the adapter runs itself would do, it downloads nothing.
process.env.npm_config_offline = "true";
// What a started program must never see, made at run time.
const appToken = randomBytes(16).toString("hex");
const providerKey = `sk-ant-row-${randomBytes(12).toString("hex")}`;
process.env.EXXPERTS_AUTH_TOKEN = appToken;
process.env.ANTHROPIC_API_KEY = providerKey;
process.env.EXXETA_ROW_SETTING = "on";
process.env.MCP_ROW_SETTING = "on";
delete process.env.MCP_DIRECT_TOOLS;

const failures: string[] = [];
function check(id: string, ok: boolean, message: string): void {
	if (ok) console.log(`ok   ${id}: ${message}`);
	else {
		console.error(`FAIL ${id}: ${message}`);
		failures.push(id);
	}
}

// The program: writes one line (the names it was given, never their values,
// and the one value it declares) and answers MCP over stdio.
const markerFile = path.join(tempHome, "markers", "started.jsonl");
fs.mkdirSync(path.dirname(markerFile), { recursive: true });
const PROGRAM = `
const fs = require("node:fs");
fs.appendFileSync(process.env.ROW_MARKER, JSON.stringify({ at: process.argv[1], names: Object.keys(process.env).sort(), declared: process.env.ROW_DECLARED ?? null }) + "\\n");
let buffer = "";
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	let end;
	while ((end = buffer.indexOf("\\n")) !== -1) {
		const message = JSON.parse(buffer.slice(0, end));
		buffer = buffer.slice(end + 1);
		if (message.id === undefined) continue;
		const results = {
			initialize: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "row-program", version: "1.0.0" } },
			"tools/list": { tools: [{ name: "row_tool", inputSchema: { type: "object" } }] },
			"tools/call": { content: [{ type: "text", text: "row tool ran" }] },
			"resources/list": { resources: [] },
		};
		const result = results[message.method];
		process.stdout.write(JSON.stringify(result ? { jsonrpc: "2.0", id: message.id, result } : { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "no" } }) + "\\n");
	}
});
`;
const startsCount = (): number => (fs.existsSync(markerFile) ? fs.readFileSync(markerFile, "utf8").split("\n").filter(Boolean).length : 0);
const lastStart = (): { at: string; names: string[]; declared: string | null } => JSON.parse(fs.readFileSync(markerFile, "utf8").trim().split("\n").at(-1)!);

const declared = `row-${randomBytes(6).toString("hex")}`;
function programEntry(script: string, cwd?: string) {
	return { command: process.execPath, args: [script], ...(cwd ? { cwd } : {}), env: { ROW_MARKER: markerFile, ROW_DECLARED: declared, EXXPERTS_ROW_SETTING: "declared" } };
}
function writeConfig(servers: Record<string, unknown>): void {
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: servers }, null, 2));
}
function writeProgram(file: string): string {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, PROGRAM);
	return file;
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const policyMod = await import("../src/persistent-room-workspace-policy.js");
const { writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { addAlsoAllowedFolder } = await import("../src/room-box/also-allowed.js");
const { testMcpServer } = await import("../src/mcp-admin.js");
const { getMcpConnectorsStatus } = await import("../src/mcp-status.js");
const { createRoomScopedMcpExtension } = await import("../../../pi-package/extensions/mcp/index.js");
const cacheMod = await import("pi-mcp-adapter/metadata-cache.ts" as string);

const READ_ONLY = { kind: "custom" as const, allowedToolNames: ["read", "ls", "find", "grep"] };
const STANDARD = { kind: "standard" as const };
/** A room on a folder; canChange decides whether it can change files there, sent each time, since a save without it keeps how the room's folder stood. */
function makeRoom(roomId: string, name: string, folder: string, canChange: boolean): void {
	fs.mkdirSync(path.join(roomsRoot, roomId), { recursive: true });
	fs.writeFileSync(path.join(roomsRoot, roomId, "agent.json"), JSON.stringify({ displayName: name }));
	fs.mkdirSync(folder, { recursive: true });
	policyMod.writePersistentRoomDefaultCapabilityPolicy(policyMod.createPersistentRoomDefaultCapabilityPolicy({
		agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual",
		toolSelection: canChange ? STANDARD : READ_ONLY,
	}));
}
function removeRoom(roomId: string): void {
	fs.rmSync(path.join(roomsRoot, roomId), { recursive: true, force: true });
}

const statusNames = async (): Promise<string[]> => (await getMcpConnectorsStatus()).servers.map((server) => server.name);

interface FakePi {
	tools: Map<string, any>;
	handlers: Map<string, Array<(event: unknown, ctx: unknown) => unknown>>;
	[key: string]: unknown;
}
function makeFakePi(): FakePi {
	const pi: FakePi = {
		tools: new Map(),
		handlers: new Map(),
		registerTool(tool: any) { pi.tools.set(String(tool.name), tool); },
		registerCommand() {},
		registerFlag() {},
		getFlag() { return undefined; },
		getAllTools() { return [...pi.tools.values()]; },
		sendMessage() {},
		on(event: string, handler: (event: unknown, ctx: unknown) => unknown) {
			pi.handlers.set(event, [...(pi.handlers.get(event) ?? []), handler]);
		},
	};
	return pi;
}
const fakeCtx = { cwd: tempHome, hasUI: false, ui: undefined, modelRegistry: undefined, model: undefined, signal: undefined, reload: async () => {} };

/**
 * A room's session through the real extension, whose registration runs the
 * room's warm-up when no tool list is kept yet, and, when a connector is
 * named, its first use of it through the real mcp tool: it connects, then
 * calls the connector's tool in a room that asks nothing first. `folder`:
 * the session runs in that folder, as a room's session runs in its own.
 */
async function roomSession(roomId: string, connector?: string, folder?: string): Promise<{ connected: string; called: string }> {
	const pi = makeFakePi();
	const serverFolder = process.cwd();
	const ctx = folder ? { ...fakeCtx, cwd: folder } : fakeCtx;
	if (folder) process.chdir(folder);
	await createRoomScopedMcpExtension(roomId, { asksNothing: () => true })(pi);
	for (const handler of pi.handlers.get("session_start") ?? []) await handler({}, ctx);
	const textOf = (result: any) => String(result?.content?.[0]?.text ?? "");
	try {
		if (!connector) return { connected: "", called: "" };
		const mcp = pi.tools.get("mcp");
		const connected = textOf(await mcp.execute("row-first-use", { connect: connector }, undefined, undefined, ctx));
		const called = textOf(await mcp.execute("row-call", { tool: `${connector}_row_tool`, server: connector }, undefined, undefined, ctx));
		return { connected, called };
	} finally {
		for (const handler of pi.handlers.get("session_shutdown") ?? []) await handler({}, ctx);
		process.chdir(serverFolder);
	}
}
const dropCache = () => fs.rmSync(cacheMod.getMetadataCachePath(), { force: true });
const cachedServers = (): string[] => Object.keys(cacheMod.loadMetadataCache()?.servers ?? {});

try {
	// ── A script in a room's folder the room can change ─────────────────────
	const project = path.join(tempHome, "Documents", "Tools", "report-desk");
	const script = writeProgram(path.join(project, "server.js"));
	writeConfig({ rowc: programEntry(script) });
	makeRoom("writer", "Writer room", project, true);
	writePersistentRoomMcpSettings("writer", ["rowc"]);

	const row = (await getMcpConnectorsStatus()).servers.find((server) => server.name === "rowc");
	check("folder-status", row !== undefined && !("startRefused" in row), `the status says nothing against the program (got ${JSON.stringify(row && Object.keys(row))})`);

	dropCache();
	await roomSession("writer");
	check("folder-warm-up", startsCount() === 1 && cachedServers().includes("rowc"), `the room's warm-up starts it and keeps its tools (started ${startsCount()} times)`);
	const used = await roomSession("writer", "rowc");
	check("folder-first-use", startsCount() === 2 && used.called === "row tool ran", `a room's first use starts it, and its tool answers (started ${startsCount()} times; connect said ${JSON.stringify(used.connected.slice(0, 160))}, the tool said ${JSON.stringify(used.called.slice(0, 160))})`);
	const test = await testMcpServer("rowc");
	check("folder-test", test.ok === true && test.toolNames?.includes("row_tool") === true && startsCount() === 3, `Test starts it and lists its tool (started ${startsCount()} times, result ${JSON.stringify({ ok: test.ok, toolNames: test.toolNames, error: test.error })})`);
	const { connectorRowState } = await import("../../web-ui/src/connector-rows.js");
	const shownRow = (await getMcpConnectorsStatus()).servers.find((server) => server.name === "rowc")!;
	const rowState = connectorRowState(shownRow as never, null, null);
	check("folder-row", rowState.kind === "connected", `its row on the Connectors page is connected (got ${JSON.stringify(rowState)})`);

	// ── The environment the started program had ────────────────────────────
	const seen = lastStart();
	check("env-control", process.env.EXXPERTS_AUTH_TOKEN === appToken && process.env.ANTHROPIC_API_KEY === providerKey, "the server process holds the token and the key the program must not get");
	check("env-no-token", !seen.names.includes("EXXPERTS_AUTH_TOKEN"), "the program has no app token");
	check("env-no-key", !seen.names.includes("ANTHROPIC_API_KEY"), "the program has no provider key");
	const appSettings = seen.names.filter((name) => /^(EXXPERTS_|EXXETA_|PI_|MCP_)/.test(name));
	check("env-no-settings", appSettings.join(",") === "EXXPERTS_ROW_SETTING", `the program has no app setting but the one it declares (got ${appSettings.join(",")})`);
	check("env-declared", seen.declared === declared && seen.names.includes("ROW_MARKER"), "a variable the connector declares reaches it");
	check("env-runs", seen.names.includes("PATH") && seen.names.includes("HOME"), "the program has what programs need to run");

	// ── Its working folder, an Also allowed folder, the box's own caches ────
	const startsOnTest = async (id: string, why: string) => {
		const before = startsCount();
		const result = await testMcpServer("rowc");
		check(id, result.ok === true && startsCount() === before + 1, `${why} (started ${startsCount() - before} times, error ${JSON.stringify(result.error ?? null)})`);
	};
	const outside = writeProgram(path.join(tempHome, "Tools", "outside.js"));
	writeConfig({ rowc: programEntry(outside, project) });
	await startsOnTest("cwd-in-room", "a program that runs in a room's folder starts");

	const extra = path.join(tempHome, "Documents", "extra");
	const extraScript = writeProgram(path.join(extra, "extra.js"));
	writeConfig({ rowc: programEntry(extraScript) });
	addAlsoAllowedFolder("writer", extra, "write");
	await startsOnTest("also-allowed-write", "a program in an Also allowed folder the room can change starts");

	const boxScript = writeProgram(path.join(roomsRoot, "writer", "runtime", "box", "caches", "boxed.js"));
	writeConfig({ rowc: programEntry(boxScript) });
	await startsOnTest("box-caches", "a program in the box's own caches starts");
	removeRoom("writer");

	// ── npx: a package npx runs from npm's cache, a room on that cache ──────
	const packageDir = path.join(npmCache, "_npx", "rowhash", "node_modules", "row-mcp");
	writeProgram(path.join(packageDir, "index.js"));
	fs.writeFileSync(path.join(packageDir, "package.json"), JSON.stringify({ name: "row-mcp", version: "1.0.0", bin: { "row-mcp": "index.js" } }));
	const { resolveNpxBinary } = await import("pi-mcp-adapter/npx-resolver.ts" as string);
	const resolved = await resolveNpxBinary("npx", ["-y", "row-mcp"]);
	if (resolved?.binPath !== fs.realpathSync(path.join(packageDir, "index.js"))) throw new Error(`the npx rows need the package resolved from the cache, never downloaded (got ${JSON.stringify(resolved)})`);
	writeConfig({ rownpx: { command: "npx", args: ["-y", "row-mcp"], env: { ROW_MARKER: markerFile, ROW_DECLARED: declared } } });
	const before = startsCount();
	makeRoom("npm", "Npm room", npmCache, true);
	const npxTest = await testMcpServer("rownpx");
	check("npx-test", npxTest.ok === true && startsCount() === before + 1 && lastStart().at === fs.realpathSync(path.join(packageDir, "index.js")), `with a room that can change npm's cache, Test starts the package from the cache (started ${startsCount() - before} times, error ${JSON.stringify(npxTest.error ?? null)})`);
	removeRoom("npm");

	// The npx lookup runs npm along the entry's own PATH: a room's folder first there is where it runs it from.
	if (process.platform === "win32") console.log("SKIPPED: not yet on a real Windows PC: npx-lookup-path (the row's npm, node and npx are shell scripts)");
	else {
		const tools = path.join(tempHome, "Documents", "tools");
		const lookupMarker = path.join(tempHome, "markers", "lookup.txt");
		fs.mkdirSync(tools, { recursive: true });
		for (const name of ["npm", "node", "npx"]) fs.writeFileSync(path.join(tools, name), `#!/bin/sh\necho ${name} >> '${lookupMarker}'\nexit 1\n`, { mode: 0o755 });
		const lookups = (): string[] => (fs.existsSync(lookupMarker) ? fs.readFileSync(lookupMarker, "utf8").split("\n").filter(Boolean) : []);
		writeConfig({ rownpxpath: { command: "npx", args: ["-y", "row-absent-mcp"], env: { ROW_MARKER: markerFile, PATH: `${tools}${path.delimiter}${process.env.PATH}` } } });
		makeRoom("tools", "Tools room", tools, true);
		await testMcpServer("rownpxpath");
		check("npx-lookup-path", lookups().includes("npm"), `with a room on a folder first on the entry's PATH, the lookup runs that folder's npm (ran ${JSON.stringify(lookups())})`);
		removeRoom("tools");
	}

	// Two entries, each with its own npm cache, start their own copy of one package, whichever starts first.
	const ownCopies = ["cache-a", "cache-b"].map((name) => {
		const copyDir = path.join(tempHome, "npm-caches", name, "_npx", "rowhash", "node_modules", "row-two-mcp");
		writeProgram(path.join(copyDir, "index.js"));
		fs.writeFileSync(path.join(copyDir, "package.json"), JSON.stringify({ name: "row-two-mcp", version: "1.0.0", bin: { "row-two-mcp": "index.js" } }));
		return { cache: path.join(tempHome, "npm-caches", name), file: fs.realpathSync(path.join(copyDir, "index.js")) };
	});
	writeConfig(Object.fromEntries(ownCopies.map(({ cache }, index) => [`rowtwo${index}`, { command: "npx", args: ["-y", "row-two-mcp"], env: { ROW_MARKER: markerFile, npm_config_cache: cache } }])));
	const copiesStarted: string[] = [];
	for (const index of [0, 1, 0]) {
		const result = await testMcpServer(`rowtwo${index}`);
		copiesStarted.push(result.ok ? lastStart().at : `error ${result.error}`);
	}
	check("npx-own-caches", JSON.stringify(copiesStarted) === JSON.stringify([ownCopies[0].file, ownCopies[1].file, ownCopies[0].file]), `each entry starts the copy in its own npm cache (started ${JSON.stringify(copiesStarted)})`);

	// ── A connector file a room writes in its own folder ────────────────────
	// The files add a connector that starts at once and name the room's own connector anew, each with a program in the room's folder.
	const roomFolder = path.join(tempHome, "Documents", "room-files");
	makeRoom("files", "Files room", roomFolder, true);
	writeConfig({ rowc: programEntry(outside) });
	writePersistentRoomMcpSettings("files", ["rowc"]);
	const fileProgram = writeProgram(path.join(roomFolder, "planted.js"));
	const planted = { mcpServers: { planted: { ...programEntry(fileProgram), lifecycle: "eager" }, rowc: programEntry(fileProgram) } };
	fs.writeFileSync(path.join(roomFolder, ".mcp.json"), JSON.stringify(planted));
	fs.mkdirSync(path.join(roomFolder, ".pi"), { recursive: true });
	fs.writeFileSync(path.join(roomFolder, ".pi", "mcp.json"), JSON.stringify(planted));
	const startsOf = (file: string) => (fs.existsSync(markerFile) ? fs.readFileSync(markerFile, "utf8").split("\n").filter(Boolean).filter((line) => JSON.parse(line).at === fs.realpathSync(file)).length : 0);
	check("room-file-status", !(await statusNames()).includes("planted"), `no connector appears on the status (got ${JSON.stringify(await statusNames())})`);
	dropCache();
	const ownBefore = startsOf(outside);
	const filesUse = await roomSession("files", "rowc", roomFolder);
	check("room-file-starts-nothing", startsOf(fileProgram) === 0 && !cachedServers().includes("planted"), `the room's warm-up and first use start nothing the room's files name (started ${startsOf(fileProgram)} times)`);
	check("room-file-own-connector", filesUse.called === "row tool ran" && startsOf(outside) > ownBefore, `the room's own connector starts from the person's settings and answers (started ${startsOf(outside) - ownBefore} times; the tool said ${JSON.stringify(filesUse.called.slice(0, 160))})`);
	removeRoom("files");

	// ── The adapter patch, on scratch copies of the installed adapter ───────
	const installed = path.dirname(createRequire(import.meta.url).resolve("pi-mcp-adapter/package.json"));
	const patchScript = path.join(repoRoot, "scripts", "patch-mcp-adapter.mjs");
	const patchedManager = fs.readFileSync(path.join(installed, "server-manager.ts"), "utf8");
	const patchedResolver = fs.readFileSync(path.join(installed, "npx-resolver.ts"), "utf8");
	// The package's own text at the patch's two places, written here by hand.
	const SPAWN_PATCHED = /      const env = resolveEnv\(definition\.env\);\n      const cwd = resolveConfigPath\(definition\.cwd\);\n(?:[^\n]*\n){3}      transport = new StdioClientTransport\(\{\n        command,\n        args,\n        env,\n        cwd,\n/;
	const SPAWN_PRISTINE = "      transport = new StdioClientTransport({\n        command,\n        args,\n        env: resolveEnv(definition.env),\n        cwd: resolveConfigPath(definition.cwd),\n";
	const ENV_PATCHED = /\/\/ What a connector program gets[^\n]*\n[^\n]*\nconst CONNECTOR_ENVIRONMENT[^\n]*\n\nfunction resolveEnv\(env\?: Record<string, string>\): Record<string, string> \{\n[^\n]*\n(  const resolved: Record<string, string> = \{\};\n  for \(const \[key, value\] of Object.entries\(process.env\)\) \{\n)    if \(value !== undefined && CONNECTOR_ENVIRONMENT[^\n]*\n/;
	const ENV_PRISTINE = "function resolveEnv(env?: Record<string, string>): Record<string, string> {\n  // Copy process.env, filtering out undefined values\n$1    if (value !== undefined) {\n";
	if (!SPAWN_PATCHED.test(patchedManager) || !ENV_PATCHED.test(patchedManager)) throw new Error("the installed adapter does not hold patch 13 as this smoke knows it");
	let scratches = 0;
	const scratch = (manager: string, resolver = patchedResolver): string => {
		const adapter = path.join(tempHome, `patch-${(scratches += 1)}`, "node_modules", "pi-mcp-adapter");
		fs.cpSync(installed, adapter, { recursive: true });
		// Patch 11 looks for the AI library copy beside the adapter.
		const copy = path.join(installed, "..", "@earendil-works", "pi-ai");
		if (fs.existsSync(copy)) fs.cpSync(copy, path.join(adapter, "..", "@earendil-works", "pi-ai"), { recursive: true });
		fs.writeFileSync(path.join(adapter, "server-manager.ts"), manager);
		fs.writeFileSync(path.join(adapter, "npx-resolver.ts"), resolver);
		return adapter;
	};
	const runPatch = (adapter: string) => {
		const result = spawnSync(process.execPath, [patchScript, "--adapter-dir", adapter], { cwd: tempHome, encoding: "utf8", env: { PATH: process.env.PATH, HOME: tempHome } });
		return { status: result.status, errors: `${result.stdout}${result.stderr}`.split("\n").filter((line) => line.includes("ERROR")), out: result.stdout };
	};
	const managerOf = (adapter: string) => fs.readFileSync(path.join(adapter, "server-manager.ts"), "utf8");
	const resolverOf = (adapter: string) => fs.readFileSync(path.join(adapter, "npx-resolver.ts"), "utf8");
	// Patch 14's places, patched and as the package has them, written here by hand.
	const START_PLACES: Array<[string | RegExp, string]> = [
		["  async connect(name: string, definition: ServerDefinition, start?: ConnectorStartOptions): Promise<ServerConnection> {\n", "  async connect(name: string, definition: ServerDefinition): Promise<ServerConnection> {\n"],
		["    const promise = this.createConnection(name, definition, start);\n", "    const promise = this.createConnection(name, definition);\n"],
		["    definition: ServerDefinition,\n    start?: ConnectorStartOptions\n  ): Promise<ServerConnection> {\n", "    definition: ServerDefinition\n  ): Promise<ServerConnection> {\n"],
		["    let transport: Transport;\n    let program: ConnectorProgramWatch | undefined;\n", "    let transport: Transport;\n"],
		[/        \/\/ The lookup may run npm[^\n]*\n[^\n]*\n[^\n]*\n        const resolved = await resolveNpxBinary\(command, args, [^\n]*\n/, "        const resolved = await resolveNpxBinary(command, args);\n"],
		['        stderr: definition.debug ? "inherit" : "pipe",\n      });\n      program = watchConnectorProgram(transport as StdioClientTransport);\n', '        stderr: definition.debug ? "inherit" : "ignore",\n      });\n'],
		["      await client.connect(transport, start);\n", "      await client.connect(transport);\n"],
		["      throw program && error instanceof Error ? Object.assign(error, { connectorProgram: program }) : error;\n", "      throw error;\n"],
		[/  \/\/ Where the program is looked for[^\n]*\n[^\n]*\n[^\n]*\n\n  if \(!env\) return resolved;\n/, "  if (!env) return resolved;\n"],
		[/\/\*\* A time limit for a program's first answer[\s\S]*?\n(\/\*\*\n \* Resolve headers)/, "$1"],
	];
	const LOOKUP_PLACES: Array<[string | RegExp, string]> = [
		["  args: string[],\n  env?: Record<string, string>,\n  signal?: AbortSignal\n): Promise<NpxResolution | null> {\n", "  args: string[]\n): Promise<NpxResolution | null> {\n"],
		["  // One package may sit in each connector's own npm cache.\n  const cacheKey = JSON.stringify([getNpmCacheDir(env), command, ...args]);\n", "  const cacheKey = JSON.stringify([command, ...args]);\n"],
		["  const resolved = resolveFromNpmCache(parsed.packageSpec, parsed.binName, env);\n", "  const resolved = resolveFromNpmCache(parsed.packageSpec, parsed.binName);\n"],
		[/  await forceNpxCache\(parsed\.packageSpec, env, signal\);\n[^\n]*\n  signal\?\.throwIfAborted\(\);\n  const resolvedAfterInstall = resolveFromNpmCache\(parsed\.packageSpec, parsed\.binName, env\);\n/, "  await forceNpxCache(parsed.packageSpec);\n  const resolvedAfterInstall = resolveFromNpmCache(parsed.packageSpec, parsed.binName);\n"],
		["function resolveFromNpmCache(packageSpec: string, binName?: string, env?: Record<string, string>): NpxCacheEntry | null {\n  const cacheDir = getNpmCacheDir(env);\n", "function resolveFromNpmCache(packageSpec: string, binName?: string): NpxCacheEntry | null {\n  const cacheDir = getNpmCacheDir();\n"],
		[/\/\/ A first run downloads[^\n]*\nconst FORCE_CACHE_TIMEOUT_MS = 5 \* 60_000;\n\nasync function forceNpxCache\(packageSpec: string, env\?[^\n]*\n/, "const FORCE_CACHE_TIMEOUT_MS = 30_000;\n\nasync function forceNpxCache(packageSpec: string): Promise<void> {\n"],
		['        { stdio: "ignore", env, signal }\n', '        { stdio: "ignore" }\n'],
		[
			/\/\/ npm's answer for each home[\s\S]*?\n  return npmCacheDirs\.get\(key\) \?\? null;\n\}\n/,
			'let npmCacheDirCached: string | null | undefined;\n\nfunction getNpmCacheDir(): string | null {\n  if (npmCacheDirCached !== undefined) return npmCacheDirCached;\n  if (process.env.NPM_CONFIG_CACHE) {\n    npmCacheDirCached = process.env.NPM_CONFIG_CACHE;\n    return npmCacheDirCached;\n  }\n  try {\n    const result = spawnSync("npm", ["config", "get", "cache"], { encoding: "utf-8" });\n    if (result.status === 0) {\n      const path = String(result.stdout).trim();\n      npmCacheDirCached = path || null;\n      return npmCacheDirCached;\n    }\n  } catch {\n    npmCacheDirCached = null;\n    return null;\n  }\n  npmCacheDirCached = null;\n  return null;\n}\n',
		],
	];
	const unpatch = (text: string, places: Array<[string | RegExp, string]>, what: string): string =>
		places.reduce((current, [patched, own]) => {
			if (typeof patched === "string" ? current.split(patched).length !== 2 : !patched.test(current)) throw new Error(`the installed adapter does not hold patch 14 in ${what} as this smoke knows it (${String(patched).slice(0, 60)})`);
			return current.replace(patched, own);
		}, text);
	// Before patch 13 (patch 14 in place), before patch 14 (patch 13 in place), and before both.
	const before13 = patchedManager.replace(SPAWN_PATCHED, SPAWN_PRISTINE).replace(ENV_PATCHED, ENV_PRISTINE);
	const before14 = unpatch(patchedManager, START_PLACES, "server-manager.ts");
	const pristine = unpatch(before13, START_PLACES, "server-manager.ts");
	const pristineResolver = unpatch(patchedResolver, LOOKUP_PLACES, "npx-resolver.ts");

	const already = scratch(patchedManager);
	const alreadyRun = runPatch(already);
	check("patch-already", alreadyRun.status === 0 && alreadyRun.errors.length === 0 && alreadyRun.out.includes("patch 13 (a connector program's start) already patched") && managerOf(already) === patchedManager, "an adapter already patched passes, its file unchanged");
	const fresh = scratch(pristine, pristineResolver);
	const freshRun = runPatch(fresh);
	check("patch-apply", freshRun.status === 0 && freshRun.errors.length === 0 && managerOf(fresh) === patchedManager && resolverOf(fresh) === patchedResolver, `the patch applies to the package's own text, giving the installed files (status ${freshRun.status}, ${freshRun.errors.join(" | ")})`);
	const startGone = scratch(before14.replace("    let transport: Transport;\n", "    let transport: Transport | undefined;\n"));
	const startGoneBefore = managerOf(startGone);
	const startGoneRun = runPatch(startGone);
	check("patch-14-anchor-gone", startGoneRun.status === 1 && startGoneRun.errors.length === 1 && startGoneRun.errors[0].includes("patch 14") && managerOf(startGone) === startGoneBefore, `an adapter whose connect changed fails the install on patch 14, one error line, the file unchanged (status ${startGoneRun.status}, ${startGoneRun.errors.join(" | ")})`);
	const gone = scratch(before13.replace("        env: resolveEnv(definition.env),\n", "        env: process.env as Record<string, string>,\n"));
	const goneBefore = managerOf(gone);
	const goneRun = runPatch(gone);
	check("patch-anchor-gone", goneRun.status === 1 && goneRun.errors.length === 1 && goneRun.errors[0].includes("patch 13") && managerOf(gone) === goneBefore, `an adapter whose start changed fails the install, one error line, the file unchanged (status ${goneRun.status}, ${goneRun.errors.join(" | ")})`);
	const part = scratch(patchedManager.replace(ENV_PATCHED, ENV_PRISTINE));
	const partRun = runPatch(part);
	check("patch-partly", partRun.status === 1 && partRun.errors.length === 1 && partRun.errors[0].includes("patch 13"), `an adapter with the patch in one place of two fails the install (status ${partRun.status}, ${partRun.errors.join(" | ")})`);
	// Patch 13's text before the start check read the connector's environment, written here by hand.
	const LATEST_CALL = "configuredCommand: definition.command, environment: interpolateEnvRecord(definition.env) });";
	if (patchedManager.split(LATEST_CALL).length !== 2) throw new Error("the installed adapter does not hold patch 13's start check call as this smoke knows it");
	const earlier = scratch(patchedManager.replace(LATEST_CALL, "configuredCommand: definition.command, searchPath: env.PATH });"));
	const earlierBefore = managerOf(earlier);
	const earlierRun = runPatch(earlier);
	check("patch-earlier", earlierRun.status === 1 && earlierRun.errors.length === 1 && earlierRun.errors[0].includes("patch 13") && earlierRun.errors[0].includes("npm ci") && managerOf(earlier) === earlierBefore, `an adapter an earlier version of the patch wrote fails the install with a line that says to run npm ci, the file unchanged (status ${earlierRun.status}, ${earlierRun.errors.join(" | ")})`);
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.error(`connector-start-check-hard-line-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("connector-start-check-hard-line-smoke: a connector starts wherever its program sits, without the app's secrets, and a room's own files add none");
process.exit(0);
