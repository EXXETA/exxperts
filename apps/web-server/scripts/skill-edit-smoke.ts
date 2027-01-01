// Changing a skill of the person's own in the app and going back to an earlier version (skill-edit.ts,
// skill-versions.ts), driven through the routes, in-process.
//
// S1  the name, the line and the instructions change, every other line and line end of SKILL.md stays, and so do the rooms
// S2  what is typed is kept without going into the skill, comes back, and goes once it is saved or thrown away
// S3  two windows, or an update meanwhile: nobody's text is written over, and one let go for the other is kept
// S4  the earlier versions: an edit, an update's or a Replace's new files, a change made without the app; back and forth
// S5  scripts come back with their right to run, and Update automatically goes off with a way back
// S6  a damaged top, no top, a text in an older code, a link and a torn list of versions lose nothing and say what is so
// S7  a skill the app doesn't own is never changed: a copy with its files is
// S8  a deleted skill takes its versions and its unsaved text along, and one added again under its name has none
// S9  a paired device and a request without the page's mark reach none of it
//
// It writes into the skills of the home it runs under, so it refuses to start anywhere but the throwaway home of `npm run smokes`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.realpathSync(os.homedir());
if (path.dirname(home) !== fs.realpathSync(os.tmpdir()) || !path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`skill edit smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- skill-edit`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const { skillFieldsOf, skillText } = await import("../src/skill-edit-shapes.js");
const { agentSkillsDir, installedSkillFilesSha256, readSkillIdentity, readSkillProvenance, replaceSkillDir, sharedAgentsSkillsDir, writeSkillProvenance } = await import("../src/skills-store.js");
const { changeKept } = await import("../src/skill-versions.js");
const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
const { TEXT_EDITED_MAX_CHARS } = await import("../src/room-folder-shapes.js");
await import("../src/skill-routes.js");
await import("../src/skill-edit-routes.js");
await import("../src/remote-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
app.addHook("onRequest", async (req) => {
	const device = req.headers["x-smoke-device"];
	if (device === "full" || device === "read-only") (req as any).exxRemoteDevice = { id: "smoke-device", capability: device };
});

const ok = (what: string) => console.log(`  ok   ${what}`);
const at = (id: string, ...rest: string[]) => path.join(agentSkillsDir(), id, ...rest);
const kept = (id: string, ...rest: string[]) => productAppStatePath("skill-versions", id, ...rest);
const manifest = (id: string) => fs.readFileSync(at(id, "SKILL.md"), "utf-8");
const put = (id: string, text: string | Buffer, files: Record<string, string> = {}) => {
	fs.mkdirSync(at(id), { recursive: true });
	fs.writeFileSync(at(id, "SKILL.md"), text);
	for (const [file, words] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(at(id, file)), { recursive: true });
		fs.writeFileSync(at(id, file), words);
	}
};
async function ask(method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...headers }, ...(body === undefined ? {} : { payload: body as object }) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
const open = async (id: string) => (await ask("GET", `/api/skills/${id}/edit`)).body;
const save = (id: string, from: string, fields: { name: string; line: string; instructions: string }, more = {}) => ask("PUT", `/api/skills/${id}`, { id, from, displayName: fields.name, description: fields.line, instructions: fields.instructions, ...more });
const type = (id: string, from: string, base: unknown, text: string, more = {}) => ask("POST", `/api/skills/${id}/edit`, { from, base, text, ...more });
const versions = async (id: string) => (await ask("GET", `/api/skills/${id}/versions`)).body.versions as { id: string; by: string; wordsOnly?: true }[];
const back = async (id: string, to: string) => ask("POST", `/api/skills/${id}/versions/back`, { version: to, from: (await versions(id)).at(-1)!.id });

// ---- S1 ----
const REPORT = ["---", "name: Monthly report", "license: MIT", "description: >", "  Use this for the", "  monthly report.", "allowed-tools: read", "disable-model-invocation: true # by hand", "metadata:", "  version: \"1.4\"", "---", "", "# Report", "", "* First the numbers", "* Then the words  ", "", ""].join("\r\n");
put("monthly-report", REPORT);
const first = await open("monthly-report");
assert.deepEqual(skillFieldsOf(first.now.text), { name: "Monthly report", line: "Use this for the monthly report.", instructions: "# Report\n\n* First the numbers\n* Then the words" });
assert.equal(first.unsavedAt, undefined);
const fields = skillFieldsOf(first.now.text);
assert.equal((await save("monthly-report", first.now.version, fields)).status, 200);
assert.equal(manifest("monthly-report"), REPORT, "saved without a change, not a sign of it moves");
assert.deepEqual(await versions("monthly-report"), [], "and no version is made of it");
assert.equal((await save("monthly-report", first.now.version, { ...fields, instructions: fields.instructions.replace("numbers", "sums") })).status, 200);
assert.equal(manifest("monthly-report"), REPORT.replace("numbers", "sums"), "only the changed word moves: the top, the signs and the Windows line ends stay");
const second = await open("monthly-report");
const renamed = await save("monthly-report", second.now.version, { ...skillFieldsOf(second.now.text), name: "Board: report # 2", line: '"Quoted", with: a colon' });
assert.equal(renamed.status, 200);
assert.equal(renamed.body.name, "monthly-report", "the name rooms call it by stays");
assert.equal(renamed.body.displayName, "Board: report # 2");
assert.equal(renamed.body.description, '"Quoted", with: a colon');
assert.equal(renamed.body.disableModelInvocation, true, "the author's mark stays");
assert.equal(renamed.body.version, "1.4");
for (const line of ["license: MIT\r\n", "allowed-tools: read\r\n", "name: \"Monthly report\"\r\n", "* First the sums\r\n"]) assert.ok(manifest("monthly-report").includes(line), `${JSON.stringify(line)} stays`);
for (const [name, line, instructions, status] of [["", "x", "y", 400], ["x", "", "y", 400], ["x", "y", " \n", 400], ["x", "y".repeat(1025), "z", 400]] as const) {
	const before = manifest("monthly-report");
	assert.equal((await save("monthly-report", (await open("monthly-report")).now.version, { name, line, instructions })).status, status);
	assert.equal(manifest("monthly-report"), before, "a refused save changes nothing");
}
for (const breaks of ["\u2028", " \u2029"]) {
	const now = (await open("monthly-report")).now;
	const saved = await save("monthly-report", now.version, { ...skillFieldsOf(now.text), name: `Board${breaks}report`, line: `For the${breaks}board.` });
	assert.deepEqual([saved.status, saved.body.displayName, saved.body.description], [200, "Board report", "For the board."], "a line break nobody sees is a space");
	for (const line of ["license: MIT\r\n", "allowed-tools: read\r\n", "metadata:\r\n"]) assert.ok(manifest("monthly-report").includes(line), `${JSON.stringify(line)} stays after it`);
}
ok("S1 the three fields change, and nothing else of the file");

// ---- S2 ----
await ask("POST", "/api/skills", { id: "brand-voice", displayName: "Brand voice", description: "How we write.", instructions: "Short words.\n\nNo shouting.\n\nSay please." });
const identity = readSkillIdentity(at("brand-voice"));
assert.ok(typeof identity === "string");
const voice = await open("brand-voice");
const typed = voice.now.text.replace("Short words.", "Short, warm wor");
const one = await type("brand-voice", voice.now.version, voice.base, typed);
assert.equal(one.status, 200);
assert.ok(manifest("brand-voice").includes("Short words."), "the rooms go on with the skill as it was saved");
const again = await open("brand-voice");
assert.equal(again.now.text, typed, "what was typed is there when it is opened again");
assert.ok(again.unsavedAt > 0);
assert.deepEqual(again.base, voice.base);
assert.equal((await ask("GET", "/api/skills/brand-voice")).body.unsaved, true);
const two = await type("brand-voice", one.body.version, voice.base, typed.replace("wor", "words."));
assert.equal(two.status, 200);
assert.equal((await save("brand-voice", voice.base.version, skillFieldsOf(typed.replace("wor", "words.")))).status, 200);
assert.ok(manifest("brand-voice").includes("Short, warm words."));
assert.equal(readSkillIdentity(at("brand-voice")), identity, "it is the same skill for its rooms");
assert.equal((await open("brand-voice")).unsavedAt, undefined, "once saved, nothing waits any more");
const now = await open("brand-voice");
await type("brand-voice", now.now.version, now.base, `${now.now.text} More.`);
assert.equal((await ask("DELETE", "/api/skills/brand-voice/edit")).status, 200);
assert.equal((await open("brand-voice")).now.text, now.now.text, "thrown away, the skill's own text is back");
const there = await type("brand-voice", now.now.version, now.base, `${now.now.text} More.`);
await type("brand-voice", there.body.version, now.base, now.now.text);
assert.equal((await open("brand-voice")).unsavedAt, undefined, "typed back to what it was, nothing waits");
assert.equal((await type("brand-voice", now.now.version, now.base, "x".repeat(TEXT_EDITED_MAX_CHARS + 1))).status, 409);
ok("S2 what is typed is kept beside the skill until it is saved");

// ---- S3 ----
const left = await open("brand-voice");
const mine = await type("brand-voice", left.now.version, left.base, left.now.text.replace("Say please.", "Say thanks."));
const late = await type("brand-voice", left.now.version, left.base, left.now.text.replace("No shouting.", "Never shout."));
assert.equal(late.status, 409, "a second window's text doesn't write over the first one's");
assert.equal(late.body.now.version, mine.body.version);
assert.ok(late.body.now.text.includes("Say thanks."));
put("brand-voice", manifest("brand-voice").replace("No shouting.", "Whisper."));
const refused = await save("brand-voice", left.base.version, skillFieldsOf(left.now.text.replace("No shouting.", "Never shout.")));
assert.equal(refused.status, 409);
assert.equal(refused.body.code, "skill-changed-meanwhile");
assert.ok(refused.body.now.text.includes("Whisper."), "the answer holds the skill as it is by now");
assert.ok(manifest("brand-voice").includes("Whisper."), "and nothing was written");
assert.equal((await open("brand-voice")).now.text, late.body.now.text, "what was typed still waits");
const aside = await save("brand-voice", left.base.version, skillFieldsOf(left.now.text.replace("No shouting.", "Never shout.")), { aside: true });
assert.equal(aside.status, 200);
assert.ok(manifest("brand-voice").includes("Whisper."), "the skill's own text was chosen");
const letGo = (await versions("brand-voice")).at(-2)!;
assert.ok((await ask("GET", `/api/skills/brand-voice/versions/${letGo.id}`)).body.text.includes("Never shout."), "the one let go stands before it");
ok("S3 two texts meet without one being lost");

// ---- S4, S5 ----
const RUN = "#!/bin/sh\necho one\n"; // portability-ok: kept and compared as bytes, never run
put("sort-invoices", "---\nname: sort-invoices\ndescription: Sorts invoices.\n---\n\nRun scripts/sort.sh.\n", { "scripts/sort.sh": RUN, "notes/list.md": "# List\n" });
fs.chmodSync(at("sort-invoices", "scripts/sort.sh"), 0o755);
const repository = { address: "https://example.org/skills.git", refKind: "default" as const, path: "sort-invoices", commit: "a".repeat(40), filesSha256: installedSkillFilesSha256(at("sort-invoices"))! };
const key = "11111111-2222-4333-8444-555555555555";
writeSkillProvenance(at("sort-invoices"), { source: "https://example.org/skills.git", importedAt: "2026-01-01T00:00:00.000Z", license: "MIT", sha256: "0", identity: key, repository, autoUpdate: true });
const sorted = await open("sort-invoices");
await save("sort-invoices", sorted.now.version, { ...skillFieldsOf(sorted.now.text), instructions: "Run scripts/sort.sh twice." });
assert.equal(readSkillProvenance(at("sort-invoices"))?.repository?.filesSha256, repository.filesSha256, "the record still names what the repository gave, so an update asks before it replaces the change");
changeKept("sort-invoices", "update", { files: true }, () => replaceSkillDir("sort-invoices", (fresh) => {
	fs.mkdirSync(path.join(fresh, "scripts"));
	fs.writeFileSync(path.join(fresh, "SKILL.md"), "---\nname: sort-invoices\ndescription: Sorts invoices.\n---\n\nRun scripts/new.sh.\n");
	fs.writeFileSync(path.join(fresh, "scripts", "new.sh"), "#!/bin/sh\necho two\n"); // portability-ok: as above
	writeSkillProvenance(fresh, { source: "https://example.org/skills.git", importedAt: "2026-01-01T00:00:00.000Z", license: "MIT", sha256: "0", identity: key, repository: { ...repository, commit: "b".repeat(40), filesSha256: "new" }, autoUpdate: true });
}));
const three = await versions("sort-invoices");
assert.deepEqual(three.map(({ by }) => by), ["outside", "you", "update"]);
assert.deepEqual(Object.keys((await ask("GET", `/api/skills/sort-invoices/versions/${three[1]!.id}`)).body.files).sort(), ["notes/list.md", "scripts/sort.sh"]);
const went = await back("sort-invoices", three[1]!.id);
assert.deepEqual(went, { status: 200, body: { ok: true, autoUpdateOff: true } });
assert.ok(manifest("sort-invoices").includes("twice."));
assert.equal(fs.readFileSync(at("sort-invoices", "scripts/sort.sh"), "utf-8"), RUN);
if (process.platform !== "win32") assert.equal(fs.statSync(at("sort-invoices", "scripts/sort.sh")).mode & 0o777, 0o700, "a script may run again");
assert.ok(!fs.existsSync(at("sort-invoices", "scripts/new.sh")), "what the update brought is gone with it");
const record = readSkillProvenance(at("sort-invoices"))!;
assert.equal(record.repository?.commit, repository.commit, "so the update is offered again");
assert.equal(record.autoUpdate, undefined, "but never taken by itself");
assert.equal(record.identity, key);
const forth = await back("sort-invoices", three[2]!.id);
assert.equal(forth.status, 200, "and the way back can be taken back");
assert.ok(fs.existsSync(at("sort-invoices", "scripts/new.sh")) && !fs.existsSync(at("sort-invoices", "notes")));
assert.equal((await ask("POST", "/api/skills/sort-invoices/versions/back", { version: three[0]!.id, from: three[0]!.id })).status, 409, "the skill changed since the person looked");
assert.equal((await ask("POST", "/api/skills/sort-invoices/versions/back", { version: "../../x", from: (await versions("sort-invoices")).at(-1)!.id })).status, 404);
fs.appendFileSync(at("sort-invoices", "SKILL.md"), "By hand.\n");
assert.equal((await versions("sort-invoices")).at(-1)!.by, "outside", "a change made without the app shows as one");
const before = (await versions("sort-invoices")).at(-2)!;
await back("sort-invoices", before.id);
assert.ok(!manifest("sort-invoices").includes("By hand."));
assert.ok((await versions("sort-invoices")).some(({ by }) => by === "outside"), "and is kept when the person goes back before it");
// Replaced by a file through the review's own route.
const replaced = await ask("POST", "/api/skills/accept", { id: "sort-invoices", displayName: "sort-invoices", description: "Another one.", instructions: "Something else.", replace: true });
assert.equal(replaced.status, 200);
assert.ok(!fs.existsSync(at("sort-invoices", "scripts")));
const last = await versions("sort-invoices");
assert.equal(last.at(-1)!.by, "replace");
await back("sort-invoices", last.at(-2)!.id);
assert.ok(fs.existsSync(at("sort-invoices", "scripts/new.sh")), "a Replace isn't the end of the old skill");
// A skill of SKILL.md alone: the same, or it would be told as up to date with what it was taken back from.
put("house-style", "---\nname: house-style\ndescription: Says how.\n---\n\nVersion one.\n");
const from = { source: "https://example.org/skills.git", importedAt: "2026-01-01T00:00:00.000Z", license: "MIT", sha256: "0" };
const single = { ...repository, path: "house-style", filesSha256: installedSkillFilesSha256(at("house-style"))! };
writeSkillProvenance(at("house-style"), { ...from, repository: single });
changeKept("house-style", "update", { files: true }, () => replaceSkillDir("house-style", (fresh) => {
	fs.writeFileSync(path.join(fresh, "SKILL.md"), "---\nname: house-style\ndescription: Says how.\n---\n\nVersion two.\n");
	writeSkillProvenance(fresh, { ...from, repository: { ...single, commit: "b".repeat(40), filesSha256: "new" } });
}));
assert.equal((await back("house-style", (await versions("house-style"))[0]!.id)).status, 200);
assert.ok(manifest("house-style").includes("Version one."));
assert.deepEqual(readSkillProvenance(at("house-style"))!.repository, single, "its update is offered again too");
assert.equal((await ask("POST", "/api/skills/accept", { id: "house-style", displayName: "house-style", description: "Another one.", instructions: "From a file.", replace: true })).status, 200);
assert.equal(readSkillProvenance(at("house-style"))!.repository, undefined);
assert.equal((await back("house-style", (await versions("house-style")).at(-2)!.id)).status, 200);
assert.deepEqual(readSkillProvenance(at("house-style"))!.repository, single, "a Replace taken back leaves it with its repository");
for (let round = 0; round < 25; round += 1) {
	const each = await open("sort-invoices");
	await save("sort-invoices", each.now.version, { ...skillFieldsOf(each.now.text), instructions: `Round ${round}.` });
}
assert.equal((await versions("sort-invoices")).length, 20, "the oldest go");
const named = JSON.parse(fs.readFileSync(kept("sort-invoices", "index.json"), "utf-8"));
assert.ok(fs.readdirSync(kept("sort-invoices", "bytes")).length <= 20 + Object.values(named.rests).flat().length, "with their bytes");
ok("S4 S5 back and forth, with the files, their right to run and what the repository gave");

// ---- S6 ----
const TORN = "---\nname: Torn skill\nlicense: MIT\ndescription: Still says when\n\n# How\n\nDo it.\n";
put("torn-skill", TORN);
const torn = await open("torn-skill");
assert.equal(torn.damaged, true);
assert.deepEqual(skillFieldsOf(torn.now.text), { name: "Torn skill", line: "Still says when", instructions: "# How\n\nDo it." });
assert.equal((await ask("GET", "/api/skills/torn-skill")).body.damaged, true);
const mended = await save("torn-skill", torn.now.version, skillFieldsOf(torn.now.text));
assert.equal(mended.status, 200);
assert.equal(mended.body.description, "Still says when");
assert.equal((await open("torn-skill")).damaged, undefined, "saved, it is whole again");
assert.equal(manifest("torn-skill"), TORN.replace("when\n", "when\n---\n"), "with nothing else changed");
const [tornThen, tornNow] = await versions("torn-skill");
assert.equal((await ask("POST", "/api/skills/torn-skill/versions/back", { version: tornThen!.id, from: tornNow!.id })).status, 200);
assert.equal(manifest("torn-skill"), TORN, "and the damaged one is still there");
put("torn-bare", "---\nJust words\n");
const tornBare = await open("torn-bare");
assert.deepEqual(skillFieldsOf(tornBare.now.text), { name: "torn-bare", line: "", instructions: "---\nJust words" }, "a top that can't be mended is all there");
await save("torn-bare", tornBare.now.version, { name: "Torn bare", line: "When torn.", instructions: "Just words" });
assert.deepEqual((await open("torn-bare")).damaged, undefined);
put("bare-skill", "Just do it.\n");
const bare = await open("bare-skill");
assert.deepEqual([bare.damaged, skillFieldsOf(bare.now.text)], [undefined, { name: "bare-skill", line: "Just do it.", instructions: "Just do it." }]);
await save("bare-skill", bare.now.version, { name: "Bare", line: "When bare.", instructions: "Just do it." });
assert.ok(manifest("bare-skill").endsWith("---\nJust do it.\n"));
put("old-code", Buffer.concat([Buffer.from("---\nname: old-code\ndescription: Old\n---\nGr"), Buffer.from([0xfc]), Buffer.from("ezi\n")]));
const old = await ask("GET", "/api/skills/old-code/edit");
assert.equal(old.status, 409);
assert.equal(old.body.code, "skill-not-editable");
if (process.platform !== "win32") {
	fs.writeFileSync(path.join(home, "elsewhere.md"), "---\nname: x\ndescription: y\n---\nz\n");
	fs.mkdirSync(at("linked-skill"));
	fs.symlinkSync(path.join(home, "elsewhere.md"), at("linked-skill", "SKILL.md"));
	assert.equal((await ask("GET", "/api/skills/linked-skill/edit")).status, 409);
	assert.equal((await ask("GET", "/api/skills/linked-skill/versions")).status, 409);
	assert.equal((await save("linked-skill", "x", { name: "x", line: "y", instructions: "changed" })).status, 404);
	assert.ok(fs.readFileSync(path.join(home, "elsewhere.md"), "utf-8").endsWith("z\n"), "nothing is written through a link");
}
// A list of versions, or a typed text, that is there and can't be read just now is not taken for none.
const whole = await open("brand-voice"), names = fs.readdirSync(kept("brand-voice", "bytes")), listed = await versions("brand-voice");
fs.renameSync(kept("brand-voice", "index.json"), kept("brand-voice", "whole"));
fs.mkdirSync(kept("brand-voice", "index.json"));
assert.equal((await ask("GET", "/api/skills/brand-voice/versions")).status, 500);
assert.equal((await save("brand-voice", whole.now.version, { ...skillFieldsOf(whole.now.text), instructions: "Meanwhile." })).status, 200, "it stops no save");
assert.ok(names.every((name) => fs.existsSync(kept("brand-voice", "bytes", name))), "and costs no version");
fs.rmdirSync(kept("brand-voice", "index.json"));
fs.renameSync(kept("brand-voice", "whole"), kept("brand-voice", "index.json"));
assert.ok((await versions("brand-voice")).length > listed.length, "read again, they are all there");
fs.mkdirSync(kept("brand-voice", "unsaved.json"));
assert.equal((await ask("GET", "/api/skills/brand-voice/edit")).status, 500);
assert.equal((await ask("GET", "/api/skills/brand-voice")).body.unsaved, true);
fs.rmdirSync(kept("brand-voice", "unsaved.json"));
fs.writeFileSync(kept("brand-voice", "index.json"), "{ torn");
assert.deepEqual(await versions("brand-voice"), []);
const fresh = await open("brand-voice");
assert.equal((await save("brand-voice", fresh.now.version, { ...skillFieldsOf(fresh.now.text), instructions: "Anew." })).status, 200, "a torn list of versions never stops a save");
assert.ok(names.every((name) => fs.existsSync(kept("brand-voice", "bytes", name))) && fs.readdirSync(kept("brand-voice")).some((name) => name.startsWith("damaged-")), "nor does it cost what it named");
assert.equal((await versions("brand-voice")).length, 2);
if (process.platform !== "win32" && process.getuid?.() !== 0) {
	fs.chmodSync(kept("brand-voice"), 0o500);
	const full = await open("brand-voice");
	assert.equal((await save("brand-voice", full.now.version, { ...skillFieldsOf(full.now.text), instructions: "No room for versions." })).status, 200);
	fs.chmodSync(kept("brand-voice"), 0o700);
	assert.ok(manifest("brand-voice").includes("No room for versions."));
}
ok("S6 a damaged skill says so and loses nothing");

// ---- S7 ----
const shared = path.join(sharedAgentsSkillsDir(), "tidy-files");
fs.mkdirSync(path.join(shared, "scripts"), { recursive: true });
fs.writeFileSync(path.join(shared, "SKILL.md"), "---\nname: tidy-files\ndescription: Tidies files.\nlicense: MIT\n---\n\nTidy.\n");
fs.writeFileSync(path.join(shared, "scripts", "tidy.sh"), "#!/bin/sh\n");
fs.writeFileSync(path.join(shared, "provenance.json"), "{\"identity\":\"theirs\"}");
assert.equal((await ask("GET", "/api/skills/tidy-files/edit")).status, 404, "a skill of another program isn't changed here");
const copy = await ask("POST", "/api/skills/tidy-files/copy");
assert.equal(copy.status, 201);
assert.deepEqual([copy.body.name, copy.body.displayName, copy.body.source, copy.body.license], ["tidy-files-copy", "tidy-files (my copy)", "user", "MIT"]);
assert.ok(fs.existsSync(at("tidy-files-copy", "scripts/tidy.sh")));
assert.notEqual(readSkillIdentity(at("tidy-files-copy")), "unreadable");
assert.equal((await ask("POST", "/api/skills/tidy-files/copy")).body.name, "tidy-files-copy-2");
assert.equal(fs.readFileSync(path.join(shared, "SKILL.md"), "utf-8").includes("copy"), false);
assert.equal((await ask("POST", "/api/skills/nothing-here/copy")).status, 404);
ok("S7 a skill the app doesn't own gets a copy");

// ---- S8 ----
const gone = await open("brand-voice");
await type("brand-voice", gone.now.version, gone.base, `${gone.now.text} Kept.`);
assert.equal((await ask("DELETE", "/api/skills/brand-voice")).status, 200);
assert.ok(!fs.existsSync(kept("brand-voice")));
const after = await type("brand-voice", gone.now.version, gone.base, `${gone.now.text} Kept.`);
assert.deepEqual([after.status, after.body.code], [404, "skill-gone"]);
assert.equal((await save("brand-voice", gone.now.version, skillFieldsOf(gone.now.text))).body.code, "skill-gone");
await ask("POST", "/api/skills", { id: "bare-note", displayName: "Bare note", description: "One.", instructions: "One." });
const note = await open("bare-note");
await save("bare-note", note.now.version, { name: "Bare note", line: "One.", instructions: "Two." });
fs.rmSync(at("bare-note"), { recursive: true });
await ask("POST", "/api/skills", { id: "bare-note", displayName: "Bare note", description: "One.", instructions: "Another." });
assert.deepEqual(await versions("bare-note"), [], "a skill added again under a name is not the one before");
ok("S8 a deleted skill leaves nothing behind");

// ---- S9 ----
const routes = [["GET", "/api/skills/bare-note/edit"], ["POST", "/api/skills/bare-note/edit"], ["DELETE", "/api/skills/bare-note/edit"], ["GET", "/api/skills/bare-note/versions"], ["GET", "/api/skills/bare-note/versions/x"], ["POST", "/api/skills/bare-note/versions/back"], ["POST", "/api/skills/tidy-files/copy"], ["PUT", "/api/skills/bare-note"]] as const;
for (const [method, url] of routes) {
	for (const device of ["full", "read-only"]) assert.equal((await ask(method, url, method === "GET" ? undefined : {}, { "x-smoke-device": device })).status, 403, `${method} ${url} from a phone`);
	const answer = await app.inject({ method, url, ...(method === "GET" ? {} : { payload: {} }) });
	assert.ok([401, 403].includes(answer.statusCode), `${method} ${url} without the page's mark: ${answer.statusCode}`);
}
ok("S9 a phone and a stranger reach none of it");
assert.equal(skillText({ name: "a", line: "b", instructions: "c\nd" }), "a\nb\nc\nd");
await app.close();
console.log("skill-edit-smoke: OK");
process.exit(0);
