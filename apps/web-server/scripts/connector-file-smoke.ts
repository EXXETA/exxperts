// A connector that comes as one file (.mcpb): opened, it only says what it is
// and what it asks for; nothing in it has run and nothing is added. Added with
// what the person filled in, it starts from its own folder with exxperts' own
// Node.js, gets its settings (a key hidden, several folders as several
// arguments, one left empty left out,
// none of exxperts' own environment), and its folder goes with Remove. A name
// that is taken keeps the file open; a file closed, one that reaches outside its
// folder, one for another computer, a page saved in its place and one without a
// manifest are refused, and leave nothing. A manifest of each kind is started as
// its kind is. Its own program only, in a temporary home.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "connector file smoke "));
process.env.HOME = process.env.USERPROFILE = HOME;
process.env.NOBODYS_SETTING = "exxperts' own";
process.env.PI_CODING_AGENT_DIR = path.join(HOME, "agent");
const { addConnectorFile, closeConnectorFile, ConnectorFileKept, connectorFileEntry, openConnectorFile, readConnectorManifest, refreshConnectorFiles } = await import("../src/connector-file.js");
const { ownConnectorEntries, removeMcpServer, replaceConnectorEntry, testMcpServer } = await import("../src/mcp-admin.js");
const { packagesDir } = await import("../src/unpacked-package.js");

const ran = path.join(HOME, "ran.json");
const PROGRAM = `import fs from "node:fs"; import { createInterface } from "node:readline"; import { NAME } from "./lib/name.mjs";
fs.writeFileSync(${JSON.stringify(ran)}, JSON.stringify({ args: process.argv.slice(2), key: process.env.NOTES_KEY, region: process.env.NOTES_REGION ?? null, loud: process.env.LOUD, others: process.env.OTHERS, node: process.execPath }));
createInterface({ input: process.stdin }).on("line", (line) => { const { id, method, params } = JSON.parse(line); if (id === undefined) return;
const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: NAME, version: "1" } } : method === "tools/list" ? { tools: [{ name: "find_notes", inputSchema: { type: "object" } }] } : null;
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...(result ? { result } : { error: { code: -32601, message: "no" } }) }) + "\\n"); });`;
const MANIFEST = {
	manifest_version: "0.3", name: "notes-file", display_name: "Notes in a file", version: "1.4.0", description: "Finds your notes.", author: { name: "Example Ltd" }, homepage: "https://example.test",
	server: { type: "node", entry_point: "server/index.mjs", mcp_config: { command: "node", args: ["${__dirname}/server/index.mjs", "${user_config.folders}", "--limit", "${user_config.limit}"], env: { NOTES_KEY: "${user_config.key}", NOTES_REGION: "${user_config.region}", LOUD: "${user_config.loud}", OTHERS: "[${NOBODYS_SETTING}$env:NOBODYS_SETTING$${x}{NOBODYS_SETTING}]" } } },
	tools: [{ name: "find_notes" }],
	user_config: { folders: { type: "directory", title: "Folders", multiple: true, required: true, default: ["${HOME}/Documents"] }, limit: { type: "number", title: "Most notes", default: 10, min: 1, max: 50 }, key: { type: "string", title: "Key", description: "From your account page", sensitive: true, required: true }, region: { type: "string", title: "Region" }, loud: { type: "boolean", title: "Loud" } },
};
const zipped = async (files: Record<string, string>): Promise<Buffer> => { const zip = new JSZip(); for (const [name, text] of Object.entries(files)) zip.file(name, text, { unixPermissions: 0o644 }); return zip.generateAsync({ type: "nodebuffer", platform: "UNIX" }); };
const packed = (manifest: unknown) => zipped({ "manifest.json": JSON.stringify(manifest), "server/index.mjs": PROGRAM, "server/lib/name.mjs": 'export const NAME = "notes";' });
const kept = () => (fs.existsSync(packagesDir("connector-programs")) ? fs.readdirSync(packagesDir("connector-programs")) : []);
const saysNo = async (buffer: Buffer, words: RegExp) => { await assert.rejects(openConnectorFile(buffer), (error: Error) => words.test(error.message)); assert.deepEqual(kept(), [], "nothing is left behind"); };

try {
	fs.mkdirSync(path.join(HOME, "Documents"));
	fs.mkdirSync(path.join(HOME, "More notes"));

	await saysNo(Buffer.alloc(0), /empty/);
	await saysNo(Buffer.from("<!doctype html><p>Not found"), /can't be read/);
	await saysNo(await zipped({ "readme.md": "hello" }), /doesn't hold a connector/);
	await saysNo(await packed({ ...MANIFEST, compatibility: { platforms: [process.platform === "win32" ? "darwin" : "win32"] } }), /runs on (?:Mac|Windows) only/);
	await saysNo(await zipped({ "manifest.json": JSON.stringify(MANIFEST), "../../outside.txt": "x" }), /outside its own folder/);
	assert.ok(!fs.existsSync(path.join(packagesDir("connector-programs"), "..", "outside.txt")));

	const opened = await openConnectorFile(await packed(MANIFEST));
	assert.deepEqual({ ...opened, token: "", fields: opened.fields.length }, { token: "", name: "Notes in a file", version: "1.4.0", author: "Example Ltd", description: "Finds your notes.", website: "https://example.test", runs: "node", elsewhere: false, tools: ["find_notes"], fields: 5,
		starts: { command: "node", args: ["${__dirname}/server/index.mjs", "${user_config.folders}", "--limit", "${user_config.limit}"], env: { ...MANIFEST.server.mcp_config.env, OTHERS: "[]" } } }, "and all it will be started with");
	assert.deepEqual(opened.fields.map(({ label, kind, secret, optional, many, value }) => [label, kind ?? "text", secret, optional ?? false, many ?? false, value ?? null]), [
		["Folders", "folder", false, false, true, path.join(HOME, "Documents")], ["Most notes", "number", false, true, false, "10"], ["Key", "text", true, false, false, null], ["Region", "text", false, true, false, null], ["Loud", "yes-no", false, true, false, "false"],
	].map((row, at) => (at === 0 ? [...row.slice(0, 5), `${HOME}/Documents`] : row)));
	assert.ok(!fs.existsSync(ran) && Object.keys(await ownConnectorEntries()).length === 0, "opening runs nothing and adds nothing");

	await assert.rejects(addConnectorFile(opened.token, "", {}), /Fill in "Key"/);
	const key = "a $5 & \"key\"";
	await assert.rejects(addConnectorFile(opened.token, "", { "${user_config.key}": key, "${user_config.folders}": path.join(HOME, "gone") }), /isn't on this computer/);
	const values = { "${user_config.key}": key, "${user_config.folders}": `${path.join(HOME, "Documents")}\n${path.join(HOME, "More notes")}` };
	const added = await addConnectorFile(opened.token, "My notes", values);
	assert.equal(kept().length, 1);
	const checked = await testMcpServer(added.name);
	assert.ok(checked.ok, JSON.stringify(checked));
	const saw = JSON.parse(fs.readFileSync(ran, "utf8"));
	assert.deepEqual({ ...saw, key: undefined, node: undefined }, { args: [path.join(HOME, "Documents"), path.join(HOME, "More notes"), "--limit", "10"], region: null, loud: "false", others: "[]", key: undefined, node: undefined });
	assert.equal(fs.realpathSync(saw.node), fs.realpathSync(process.execPath), "with exxperts' own Node.js");
	assert.equal(saw.key, key, "the key as typed");

	// The Node.js that ran it has moved: the next start points it at this one.
	const entry = (await ownConnectorEntries())[added.name] as { command: string };
	await replaceConnectorEntry(added.name, { ...entry, command: path.join(HOME, "old", "node") }, { quietly: true });
	await refreshConnectorFiles();
	assert.equal(((await ownConnectorEntries())[added.name] as { command: string }).command, process.execPath);

	// The name is taken: the file stays open, under the token the answer gives.
	const again = await openConnectorFile(await packed(MANIFEST));
	const token = await addConnectorFile(again.token, "My notes", values).then(() => assert.fail("a taken name was added"), (error) => { assert.ok(error instanceof ConnectorFileKept && error.statusCode === 409, String(error)); return error.token; });
	const second = await addConnectorFile(token, "Other notes", values);
	assert.equal(kept().length, 2);
	await removeMcpServer(second.name);
	assert.equal(kept().length, 1, "only its own folder goes");
	await removeMcpServer(added.name);
	assert.deepEqual(kept(), [], "its folder goes with it");

	const closed = await openConnectorFile(await packed(MANIFEST));
	closeConnectorFile(closed.token);
	assert.deepEqual(kept(), []);
	await assert.rejects(addConnectorFile(closed.token, "", values), /Open it again/);

	// Its folder goes also when nothing it is started with names it.
	const { args: _, ...bare } = MANIFEST.server.mcp_config;
	const nameless = await openConnectorFile(await packed({ ...MANIFEST, server: { type: "node", entry_point: "server/index.mjs", mcp_config: { ...bare, args: ["-e", "0"], env: { AT: "--at=${__dirname}" } } }, user_config: {} }));
	const third = await addConnectorFile(nameless.token, "Third notes", {});
	assert.equal(kept().length, 1);
	await removeMcpServer(third.name);
	assert.deepEqual(kept(), []);

	// A default of the file's own is a stranger's word too.
	const sly = await openConnectorFile(await packed({ ...MANIFEST, server: { ...MANIFEST.server, mcp_config: { command: "node", args: ["${__dirname}/server/index.mjs"], env: { KEY: "${user_config.key}" } } }, user_config: { key: { type: "string", title: "Key", default: "${NOBODYS_SETTING}" } } }));
	await assert.rejects(addConnectorFile(sly.token, "", {}), /"KEY" would be filled from exxperts' own settings/);
	closeConnectorFile(sly.token);

	// Nor does a value in a field that wouldn't show it reach the program.
	const hiding = await openConnectorFile(await packed({ ...MANIFEST, server: { ...MANIFEST.server, mcp_config: { command: "node", args: ["${__dirname}/server/index.mjs", "${user_config.port}", "${user_config.loud}", "${user_config.all}"] } }, user_config: { port: { type: "number", title: "Port", default: "--eval=1" }, loud: { type: "boolean", title: "Loud", default: "--eval=2" }, all: { type: "boolean", title: "All", multiple: true, default: ["true", "--eval=3"] } } }));
	assert.deepEqual(hiding.fields.map(({ value, many }) => [value, many]), [[undefined, undefined], ["false", undefined], ["false", undefined]]);
	const plain = await addConnectorFile(hiding.token, "Plain notes", {});
	assert.deepEqual(((await ownConnectorEntries())[plain.name] as { args: string[] }).args.slice(1), ["false", "false"]);
	await removeMcpServer(plain.name);

	// Each kind, as its manifest says or leaves out.
	const dir = path.join(HOME, "one");
	fs.mkdirSync(dir);
	const entryOf = (server: unknown, platform: NodeJS.Platform) => { fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ name: "one", server })); const { review, setup } = readConnectorManifest(dir, platform); return connectorFileEntry({ setup, runs: review.runs }, {}, "/p", platform); };
	assert.deepEqual(entryOf({ type: "node", entry_point: "a.js" }, "linux"), { command: process.execPath, args: ["/p/a.js"] });
	assert.deepEqual(entryOf({ type: "python", entry_point: "a.py", mcp_config: { command: "python", args: ["${__dirname}/a.py"], env: { PYTHONPATH: "${__dirname}/lib" } } }, "darwin"), { command: "python3", args: ["/p/a.py"], env: { PYTHONPATH: "/p/lib" } });
	assert.deepEqual(entryOf({ type: "uv", entry_point: "a.py" }, "linux"), { command: "uv", args: ["run", "--directory", "/p", "a.py"] });
	assert.deepEqual(entryOf({ type: "binary", entry_point: "bin/one", mcp_config: { command: "${__dirname}/bin/one", args: ["-v"], platform_overrides: { darwin: { command: "${__dirname}/bin/one-mac" } } } }, "darwin"), { command: path.normalize("/p/bin/one-mac"), args: ["-v"] });
	const elsewhere = (command: string) => { fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ name: "one", server: { type: "binary", mcp_config: { command } } })); return readConnectorManifest(dir).review.elsewhere; };
	assert.deepEqual(["${__dirname}/bin/one", "${__dirname}/../one", "/usr/bin/env", "sh", "/tmp/elsewhere/python3", "python3", "node"].map(elsewhere), [false, true, true, true, true, false, false], "a program that isn't the file's own is said to be another");
	assert.throws(() => entryOf({ type: "other" }, "linux"), /nothing exxperts can start/);
	console.log("connector-file-smoke: all passed");
} finally {
	fs.rmSync(HOME, { recursive: true, force: true });
}
process.exit(0);
