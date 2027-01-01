// A plugin, a folder of skills, commands and connectors that belong together:
// read from a list of plugins, looked at with nothing of it added or run, then
// added. Its skill brings along the plugin's files it names, a command becomes a
// skill that only starts when picked, a connector's program starts from the
// plugin's own files with the key that was filled in. A newer version keeps each
// skill's identity; a connector goes on with the program it had until the person
// brings it up to date, and keeps its key then too; a skill they changed is told
// apart. Remove takes what came with it, never what the person changed or added
// themselves under the same name. What would start by itself is never added, a
// name that is another skill's isn't touched, a path out of the plugin stays a
// path, and a zip of several skills reads as one package.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import type { PluginChoice } from "../src/plugins/plugin-add.js";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "plugin smoke "));
process.env.HOME = process.env.USERPROFILE = HOME;
process.env.PI_CODING_AGENT_DIR = path.join(HOME, "agent");
const { findPlugins } = await import("../src/plugins/plugin-read.js");
const { addPlugin, addedPlugins, listedPlugins, removePlugin, reviewPlugin } = await import("../src/plugins/plugin-add.js");
const { pluginsOfUpload } = await import("../src/plugins/plugin-routes.js");
const { addMcpServer, ownConnectorEntries, removeMcpServer, testMcpServer } = await import("../src/mcp-admin.js");
const { agentSkillsDir, installedSkillFilesSha256, readSkillIdentity, readSkillProvenance, writeSkillProvenance } = await import("../src/skills-store.js");
const { changeKept, forgetSkillVersions, keepUnsavedSkill, readUnsavedSkill, skillVersionShown, skillVersions } = await import("../src/skill-versions.js");
const { packagesDir } = await import("../src/unpacked-package.js");
const { ARGUMENTS_LINE, withSkillFolder } = await import("../src/persistent-room-skill-tool.js");

const REPO = path.join(HOME, "repo");
const write = (at: string, text: string, mode = 0o644) => { fs.mkdirSync(path.dirname(path.join(REPO, at)), { recursive: true }); fs.writeFileSync(path.join(REPO, at), text, { mode }); };
const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: About ${name}.\n---\n${body}\n`;
const ran = path.join(HOME, "ran.json");
const PROGRAM = `import fs from "node:fs"; import { createInterface } from "node:readline"; import { NAME } from "./name.mjs";
fs.writeFileSync(${JSON.stringify(ran)}, JSON.stringify({ name: NAME, key: process.env.DESK_KEY, data: process.env.DESK_DATA, args: process.argv.slice(2) }));
createInterface({ input: process.stdin }).on("line", (line) => { const { id, method, params } = JSON.parse(line); if (id === undefined) return;
const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: NAME, version: "1" } } : method === "tools/list" ? { tools: [{ name: "find", inputSchema: { type: "object" } }] } : null;
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...(result ? { result } : { error: { code: -32601, message: "no" } }) }) + "\\n"); });`;

write(".any-plugin/marketplace.json", JSON.stringify({ plugins: [{ name: "desk", source: "./plugins/desk" }, { name: "far", source: { source: "github", repo: "example/far" }, description: "Lies elsewhere" }, { name: "out", source: "../../etc" }] }));
write("plugins/desk/.any-plugin/plugin.json", JSON.stringify({ name: "desk", displayName: "Help desk", version: "1.0.0", description: "Answers customers.", author: { name: "Example Ltd" }, userConfig: { desk_key: { title: "Desk key", sensitive: true, required: true }, port: { type: "number", title: "Port", default: "--eval=1" } } }));
write("plugins/desk/skills/answer/SKILL.md", skill("answer", "Run `${ANY_PLUGIN_ROOT}/scripts/look.sh`, read ../../shared/rules.md and ../../../../../secret.md."));
write("plugins/desk/skills/taken/SKILL.md", skill("taken", "Mine to bring."));
write("plugins/desk/scripts/look.sh", "#!/bin/sh\necho looked\n", 0o755); // portability-ok: only copied, never run
write("plugins/desk/scripts/words.txt", "beside it");
write("plugins/desk/shared/rules.md", "Be kind.");
write("plugins/desk/commands/close.md", "---\ndescription: Close a case\n---\nClose case $ARGUMENTS.");
write("plugins/desk/commands/answer.md", "Use the answer skill.");
write("plugins/desk/agents/helper.md", "A helper.");
write("plugins/desk/hooks/hooks.json", JSON.stringify({ hooks: { SessionStart: [{ command: `touch ${path.join(HOME, "started")}` }] } }));
write("plugins/desk/server/index.mjs", PROGRAM);
write("plugins/desk/server/name.mjs", 'export const NAME = "one";');
write("plugins/desk/.mcp.json", JSON.stringify({ mcpServers: { desk: { command: "node", args: ["${ANY_PLUGIN_ROOT}/server/index.mjs"], env: { DESK_KEY: "${user_config.desk_key}", DESK_DATA: "${ANY_PLUGIN_DATA}" } }, web: { type: "http", url: "https://mcp.example.test/mcp" }, away: { command: "../../../away.sh" }, empty: { type: "http", url: "" } } }));

const source = { dir: REPO, source: "example/repo", origin: { address: "https://git.example.test/example/repo", refKind: "default", commit: "a".repeat(40) } } as const;
const at = (name: string, file = "SKILL.md") => path.join(agentSkillsDir(), name, file);
const text = (name: string, file?: string) => fs.readFileSync(at(name, file), "utf-8");

try {
	fs.mkdirSync(path.dirname(at("taken")), { recursive: true });
	fs.writeFileSync(at("taken"), skill("taken", "The person's own."));
	await addMcpServer({ name: "My web one", url: "https://mcp.example.test/mcp/" });

	const found = findPlugins(REPO);
	assert.deepEqual(found.plugins.map((one) => one.title), ["Help desk"]);
	assert.deepEqual(found.elsewhere, [{ name: "far", title: "far", description: "Lies elsewhere", address: "https://github.com/example/far" }]);
	const desk = found.plugins[0]!;
	const review = await reviewPlugin(source, desk);
	assert.deepEqual(review.skills.map(({ id, state, byHand }) => [id, state, byHand]), [["answer", "new", false], ["taken", "taken", false], ["close", "new", true]], "a command of a skill's own name is that skill");
	assert.deepEqual(review.leftOut, { helpers: 1, startsByItself: true, connectors: ["away", "empty"], other: false });
	assert.deepEqual(review.connectors.map(({ key, have, setup }) => [key, have, setup.fields.map(({ label, secret }) => [label, secret])]), [["desk", null, [["Desk key", true]]], ["web", "My web one", []]]);
	assert.ok(!fs.existsSync(at("answer")) && addedPlugins().length === 0 && !fs.existsSync(ran), "a look adds and runs nothing");

	const all: PluginChoice = { skills: desk.parts.map((part) => part.path), connectors: [{ key: "desk", name: "Desk", values: { "${user_config.desk_key}": "k-1" } }, { key: "web", name: "Web", values: {} }] };
	await assert.rejects(addPlugin(source, desk, { ...all, connectors: [{ key: "desk", name: "Desk", values: {} }] }), /Fill in "Desk key"/);
	assert.equal(addedPlugins().length, 0);
	const added = await addPlugin(source, desk, all);
	assert.deepEqual([added.skills, added.connectors.map((one) => one.typed), added.failed], [["answer", "close"], ["Desk"], []]);
	assert.match(text("answer"), /Run `plugin\/scripts\/look\.sh`, read plugin\/shared\/rules\.md and \.\.\/\.\.\/\.\.\/\.\.\/\.\.\/secret\.md\./);
	assert.equal(text("answer", "plugin/scripts/words.txt"), "beside it");
	assert.ok(process.platform === "win32" || (fs.statSync(at("answer", "plugin/scripts/look.sh")).mode & 0o100) !== 0, "a script stays runnable"); // portability-ok: not looked at on Windows
	assert.match(text("taken"), /The person's own/);
	assert.match(text("close"), /disable-model-invocation: true/);
	assert.ok(withSkillFolder(text("close"), null).endsWith(ARGUMENTS_LINE) && !withSkillFolder("Nothing asked.", null).includes("$"));
	assert.equal(readSkillProvenance(path.dirname(at("answer")))?.repository, undefined, "changed on the way in, so it can't update by itself");
	assert.equal((await testMcpServer("desk")).ok, true);
	const first = JSON.parse(fs.readFileSync(ran, "utf-8"));
	assert.deepEqual([first.name, first.key], ["one", "k-1"]);
	assert.ok(first.data.startsWith(packagesDir("plugins")));
	assert.ok(!fs.existsSync(path.join(HOME, "started")), "what starts by itself never does");

	// A newer version, over a skill the person changed.
	const identity = readSkillIdentity(path.dirname(at("answer")));
	fs.appendFileSync(at("close"), "\nAnd say goodbye.\n");
	write("plugins/desk/skills/answer/SKILL.md", skill("answer", "Newer."));
	write("plugins/desk/server/name.mjs", 'export const NAME = "two";');
	write("plugins/desk/plugin.json", JSON.stringify({ name: "desk", version: "2.0.0" }));
	const newer = findPlugins(REPO).plugins[0]!;
	const again = await reviewPlugin(source, newer);
	assert.deepEqual([again.version, again.added, again.skills.map((one) => one.state)], ["2.0.0", { version: "1.0.0" }, ["kept", "taken", "changed"]]);
	assert.deepEqual(again.connectors.map(({ have, brought, setup }) => [have, brought, setup.fields.map((field) => field.kept)]), [["Desk", { kind: "program", changed: false }, [true]], ["My web one", undefined, []]]);
	const started = () => { const { name, key, args } = JSON.parse(fs.readFileSync(ran, "utf-8")); return [name, key, args]; };
	const folders = () => fs.readdirSync(path.join(packagesDir("plugins"), addedPlugins()[0]!.id)).filter((one) => one.startsWith("files")).length;
	await addPlugin(source, newer, { skills: ["plugins/desk/skills/answer"], connectors: [] });
	assert.match(text("answer"), /Newer\./);
	assert.ok(!fs.existsSync(at("answer", "plugin")));
	assert.equal(readSkillProvenance(path.dirname(at("answer")))?.repository?.path, "plugins/desk/skills/answer");
	assert.equal(readSkillIdentity(path.dirname(at("answer"))), identity, "rooms that have it on keep it on");
	assert.match(text("close"), /goodbye/);
	assert.equal((await testMcpServer("desk")).ok, true);
	assert.deepEqual(started(), ["one", "k-1", []], "a skill brought up to date leaves the program as it was");

	// Come up to date by itself from its repository, it is still nobody's change; written in, it is.
	const answer = path.dirname(at("answer")), own = readSkillProvenance(answer)!;
	const stateOf = async () => (await reviewPlugin(source, newer)).skills[0]!.state;
	fs.appendFileSync(at("answer"), "\nNewer still.\n");
	assert.equal(await stateOf(), "changed");
	writeSkillProvenance(answer, { ...own, repository: { ...own.repository!, filesSha256: installedSkillFilesSha256(answer)! } });
	assert.equal(await stateOf(), "kept");

	// Another skill put in its place, with the rooms it is on in: no longer the plugin's, though it is that other place's own copy.
	const before = text("answer"), elsewhere = (repository: object) => { fs.writeFileSync(at("answer"), skill("answer", "From elsewhere.")); writeSkillProvenance(answer, { ...own, identity: readSkillIdentity(answer)!, repository: { ...own.repository!, filesSha256: installedSkillFilesSha256(answer)!, ...repository } }); };
	for (const other of [{ address: "https://git.example.test/other/repo" }, { path: "elsewhere/answer" }, { ref: "next" }]) {
		elsewhere(other);
		assert.deepEqual([await stateOf(), (await listedPlugins())[0]!.changed.includes("answer")], ["changed", true], JSON.stringify(other));
	}
	const recordAt = path.join(packagesDir("plugins"), addedPlugins()[0]!.id, "plugin.json"), recorded = fs.readFileSync(recordAt, "utf-8");
	fs.writeFileSync(recordAt, JSON.stringify({ ...JSON.parse(recorded), skills: JSON.parse(recorded).skills.map(({ from: _, ...one }: { from?: unknown }) => one) }));
	elsewhere({ address: "https://git.example.test/other/repo" });
	assert.equal(await stateOf(), "changed", "a record from before knows it too");
	elsewhere({});
	assert.equal(await stateOf(), "kept");
	fs.writeFileSync(recordAt, recorded);

	// Written in after the page showed it: what the page didn't show isn't written over.
	const looked = (await reviewPlugin(source, newer)).skills[0]!, seen = { [looked.path]: looked.seen! };
	fs.appendFileSync(at("answer"), "\nMy own line.\n");
	const late = await addPlugin(source, newer, { skills: [looked.path], seen, connectors: [] });
	assert.deepEqual([late.skills, late.failed], [[], ["answer: Changed somewhere else meanwhile, so it stays as it is. Open the plugin again to see it."]]);
	assert.match(text("answer"), /My own line/);
	const third = { ...newer, version: "3.0.0" };
	const refused = await addPlugin(source, third, { skills: [looked.path], seen, connectors: [] });
	assert.deepEqual([refused.skills, refused.failed.length, refused.plugin.version, (await listedPlugins())[0]!.version], [[], 1, "2.0.0", "2.0.0"], "a version nothing of which came in isn't the one they have");
	const shown = (await reviewPlugin(source, newer)).skills[0]!;
	assert.deepEqual((await addPlugin(source, newer, { skills: [shown.path], seen: { [shown.path]: shown.seen! }, connectors: [] })).skills, ["answer"], "seen as it is, it is replaced");
	fs.writeFileSync(at("answer"), before);
	writeSkillProvenance(answer, { ...own, repository: { ...own.repository!, filesSha256: installedSkillFilesSha256(answer)! } });

	// Its program too, where the person leaves it switched on: started another way, with what they filled in before.
	write("plugins/desk/.mcp.json", JSON.stringify({ mcpServers: { desk: { command: "node", args: ["./server/index.mjs", "--new", "${user_config.port}"], env: { DESK_KEY: "${user_config.desk_key}", DESK_DATA: "${ANY_PLUGIN_DATA}" } } } }));
	const newest = findPlugins(REPO).plugins[0]!;
	const { brought: how, setup } = (await reviewPlugin(source, newest)).connectors[0]!;
	assert.deepEqual([how, setup.cwd, setup.fields.map((field) => [field.label, field.value])], [{ kind: "program", changed: true }, "${PLUGIN_ROOT}", [["Desk key", undefined], ["Port", undefined]]], "the folder it starts in is said, and a value its field wouldn't show isn't taken");
	const brought = await addPlugin(source, newest, { skills: [], connectors: [{ key: "desk", name: "Another name", values: {} }] });
	assert.deepEqual([brought.connectors, brought.failed], [[{ name: "desk", typed: "Desk" }], []]);
	assert.equal((await testMcpServer("desk")).ok, true);
	assert.deepEqual(started(), ["two", "k-1", ["--new"]]);
	assert.equal(folders(), 1, "the files before go once nothing runs from them");
	assert.deepEqual((await listedPlugins()).map(({ title, version, skills, changed, connectors }) => [title, version, skills, changed, connectors]), [["Help desk", "2.0.0", ["close", "answer"], ["close", "answer"], [{ name: "desk", shown: "Desk" }]]], "answer has the person's line among its earlier versions, so it stays too");

	// The person's own connector under the name of one they had taken out by itself isn't the plugin's.
	await removeMcpServer("desk");
	await addMcpServer({ name: "Desk", url: "https://desk.example.test/mcp" });
	assert.deepEqual((await listedPlugins())[0]!.connectors, []);
	assert.equal((await reviewPlugin(source, newest)).connectors[0]!.have, null);

	// Taking the plugin's version over what they wrote keeps theirs among the earlier versions; words not saved yet are theirs as well.
	await addPlugin(source, newest, { skills: ["plugins/desk/commands/close.md"], connectors: [] });
	assert.doesNotMatch(text("close"), /goodbye/);
	assert.match(skillVersionShown("close", skillVersions("close").at(-2)!.id)!.text, /goodbye/);
	assert.deepEqual((await listedPlugins())[0]!.changed.sort(), ["answer", "close"], "both have words of theirs among the earlier versions");
	keepUnsavedSkill("close", { from: "", base: "", text: "And say goodbye.", at: Date.now() });

	assert.deepEqual((await removePlugin(addedPlugins()[0]!.id)).kept.sort(), ["answer", "close"]);
	assert.ok(skillVersions("answer").some(({ id }) => /My own line/.test(skillVersionShown("answer", id)?.text ?? "")), "their line can still be brought back");
	assert.deepEqual(fs.readdirSync(agentSkillsDir()).sort(), ["answer", "close", "taken"], "what the person changed isn't deleted along");
	fs.rmSync(answer, { recursive: true });
	forgetSkillVersions("answer");
	assert.equal(readUnsavedSkill("close")?.text, "And say goodbye.");
	assert.deepEqual(Object.keys(await ownConnectorEntries()), ["my-web-one", "desk"], "nor is a connector they added themselves");
	assert.deepEqual(fs.readdirSync(packagesDir("plugins")), []);
	await assert.rejects(removePlugin("desk-00000000"), /isn't there anymore/);

	// Removed with another skill in the place of its own: that one stays, with every earlier version.
	await addPlugin(source, newest, { skills: ["plugins/desk/skills/answer"], connectors: [] });
	changeKept("answer", "you", { files: false }, () => fs.appendFileSync(at("answer"), "\nMy own words.\n"));
	changeKept("answer", "replace", { files: true }, () => elsewhere({ address: "https://git.example.test/other/repo" }));
	const versions = skillVersions("answer").length;
	assert.deepEqual((await removePlugin(addedPlugins()[0]!.id)).kept, ["answer"]);
	assert.match(text("answer"), /From elsewhere/);
	assert.ok(versions > 1 && skillVersions("answer").length === versions, "its earlier versions stay");

	// The same where the other one's files are the very same: from another repository, or a file of the person's.
	const putInPlace: Array<[string, () => void]> = [
		["another repository", () => { const now = readSkillProvenance(answer)!; writeSkillProvenance(answer, { ...now, importedAt: "2026-01-01T00:00:00.000Z", repository: { ...now.repository!, address: "https://git.example.test/other/repo" } }); }],
		["a file", () => { const { repository: _, ...now } = readSkillProvenance(answer)!; writeSkillProvenance(answer, { ...now, source: "upload", importedAt: "2026-01-01T00:00:00.000Z" }); }],
	];
	const fresh = async () => { fs.rmSync(answer, { recursive: true, force: true }); forgetSkillVersions("answer"); await addPlugin(source, newest, { skills: ["plugins/desk/skills/answer"], connectors: [] }); };
	for (const [what, put] of putInPlace) {
		await fresh();
		changeKept("answer", "replace", { files: true }, put);
		assert.deepEqual([(await listedPlugins())[0]!.changed, (await removePlugin(addedPlugins()[0]!.id)).kept, fs.existsSync(at("answer"))], [["answer"], ["answer"], true], `${what}: the same files, and no longer the plugin's`);
	}
	// Changed and put back as it was: what they wrote lies among the earlier versions only, and would go with it.
	await fresh();
	const came = text("answer");
	changeKept("answer", "you", { files: false }, () => fs.appendFileSync(at("answer"), "\nMy own words.\n"));
	changeKept("answer", "back", { files: false }, () => fs.writeFileSync(at("answer"), came));
	assert.deepEqual((await removePlugin(addedPlugins()[0]!.id)).kept, ["answer"]);
	// Never touched, only brought up to date: it goes, and no version of it stays.
	await fresh();
	write("plugins/desk/skills/answer/SKILL.md", skill("answer", "Newest."));
	await addPlugin(source, newest, { skills: ["plugins/desk/skills/answer"], connectors: [] });
	assert.ok(skillVersions("answer").length > 1);
	assert.deepEqual([(await listedPlugins())[0]!.changed, (await removePlugin(addedPlugins()[0]!.id)).kept, fs.existsSync(at("answer"))], [[], [], false]);
	assert.ok(!fs.existsSync(path.join(process.env.HOME!, ".exxperts", "app", "skill-versions", "answer")), "of one that is gone no version stays");

	// An update whose record can't be written once: the new skill is in, so the plugin still knows it as its own.
	await fresh();
	fs.rmSync(path.dirname(at("close")), { recursive: true, force: true });
	const { renameSync } = fs;
	let refusals = 0;
	fs.renameSync = ((from: string, to: string) => { if (path.basename(to) === "plugin.json" && refusals++ === 0) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); renameSync(from, to); }) as typeof renameSync;
	const noted = await addPlugin(source, newest, { skills: ["plugins/desk/commands/close.md"], connectors: [] }).finally(() => { fs.renameSync = renameSync; });
	assert.deepEqual([noted.skills, noted.failed, addedPlugins()[0]!.skills.map(({ name }) => name).sort()], [["close"], [], ["answer", "close"]]);
	await removePlugin(addedPlugins()[0]!.id);

	// Files.
	const zipped = async (files: Record<string, string>) => { const zip = new JSZip(); for (const [name, words] of Object.entries(files)) zip.file(name, words); return zip.generateAsync({ type: "nodebuffer" }); };
	const several = await pluginsOfUpload("office pack.zip", await zipped({ "a/SKILL.md": skill("a", "A."), "b/SKILL.md": skill("b", "B.") }));
	assert.deepEqual(several?.plugins.map(({ title, skills }) => [title, skills]), [["office pack", 2]]);
	assert.equal(await pluginsOfUpload("one.zip", await zipped({ "a/SKILL.md": skill("a", "A.") })), null, "one skill has its own way in");
	await assert.rejects(pluginsOfUpload("bad.zip", await zipped({ "plugin.json": "{}", "../../out.txt": "x" })), /outside its own folder/);
	console.log("plugin smoke passed");
} finally {
	fs.rmSync(HOME, { recursive: true, force: true });
}
process.exit(0);
