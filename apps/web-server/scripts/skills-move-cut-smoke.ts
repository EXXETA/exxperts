// Skills of an older release are moved into the shared skills folder at the start. Where that folder is on another
// disk they are copied, and a copy can be cut off by a power cut or a full disk: the skill must never stand there half
// done, the original stays until the copy is whole, and one an older release left half done is completed. A skill
// somebody made or changed under the same name is never touched.
//
// Offline, no server. "Another disk" is a rename that answers EXDEV, as the system does.
//
// Run, from apps/web-server:
//   npx --no tsx scripts/skills-move-cut-smoke.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cutAfter = Number(process.env.SKILLS_MOVE_CUT_AFTER ?? 0);
const home = process.env.SKILLS_MOVE_HOME ?? fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-skills-move-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_STATE_HOME: home, EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent") });
const { agentSkillsDir, legacyUserSkillsDir, migrateLegacyUserSkills, restoreCutReplaces } = await import("../src/skills-store.js");
const [from, to] = [legacyUserSkillsDir(), agentSkillsDir()];

const { renameSync, cpSync } = fs;
fs.renameSync = (a, b) => {
	if (String(a).startsWith(from + path.sep)) throw Object.assign(new Error("EXDEV: cross-device link not permitted, rename"), { code: "EXDEV" });
	renameSync(a, b);
};

const FILES: Record<string, string> = { "SKILL.md": "---\nname: plan\ndescription: Plans a week\n---\nRead lists/steps.md first.\n", "lists/steps.md": "One, two, three.\n".repeat(40), "run.py": "print('ready')\n" };
const write = (dir: string, files: Record<string, string>) => {
	for (const [name, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), text);
	}
};
const read = (dir: string) => Object.fromEntries(Object.keys(FILES).filter((name) => fs.existsSync(path.join(dir, name))).map((name) => [name, fs.readFileSync(path.join(dir, name), "utf8")]));
/** As a copy that got no further than `count` files, the last of them ending early. */
const partOf = (count: number) => Object.fromEntries(Object.entries(FILES).slice(0, count).map(([name, text], n) => [name, n === count - 1 ? text.slice(0, text.length >> 1) : text]));

if (cutAfter > 0) {
	// The process that is cut: it ends in the middle of the copy.
	fs.cpSync = (_src, dst) => { write(String(dst), partOf(cutAfter)); process.exit(9); };
	migrateLegacyUserSkills();
	process.exit(0);
}

try {
	const [old, now] = [path.join(from, "plan"), path.join(to, "plan")];
	const start = () => { restoreCutReplaces(0); return migrateLegacyUserSkills(); };
	const clean = () => { for (const dir of [from, to]) fs.rmSync(dir, { recursive: true, force: true }); };
	const noneBeside = () => assert.deepEqual(fs.readdirSync(path.dirname(to)).filter((name) => name.startsWith(".skill-replace")), [], "nothing of the copy is left beside the store");

	for (const count of [1, 2, 3]) {
		clean();
		write(old, FILES);
		const cut = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], { env: { ...process.env, SKILLS_MOVE_HOME: home, SKILLS_MOVE_CUT_AFTER: String(count) }, encoding: "utf8" });
		assert.equal(cut.status, 9, `the copy was cut: ${cut.stderr}`);
		assert.ok(!fs.existsSync(now), `cut in file ${count}: no half skill stands in the store`);
		assert.deepEqual(read(old), FILES, "and the original is whole");
		assert.deepEqual(start().moved, ["plan"]);
		assert.deepEqual([read(now), fs.existsSync(old)], [FILES, false], "the next start brings it whole");
		noneBeside();
	}
	console.log("  ok  a copy cut off leaves no half skill, and the next start moves it whole");

	for (const count of [1, 2]) {
		clean();
		write(old, FILES);
		write(now, partOf(count));
		assert.deepEqual(start().moved, ["plan"], `${count} files there: completed`);
		assert.deepEqual([read(now), fs.existsSync(old)], [FILES, false]);
		noneBeside();
	}
	console.log("  ok  one an older release left half done is completed");

	for (const [what, files] of [
		["changed since", { ...FILES, "SKILL.md": `${FILES["SKILL.md"]}Ask before Friday.\n` }],
		["another skill of that name", { "SKILL.md": "---\nname: plan\ndescription: Plans a trip\n---\n" }],
		["a file of its own", { "SKILL.md": FILES["SKILL.md"]!, "mine.md": "Mine.\n" }],
		["one file shortened", { ...FILES, "run.py": "print(" }],
	] as const) {
		clean();
		write(old, FILES);
		write(now, files);
		assert.deepEqual(start(), { moved: [], skipped: ["plan"] }, what);
		assert.deepEqual([read(old), Object.fromEntries(Object.keys(files).map((name) => [name, fs.readFileSync(path.join(now, name), "utf8")]))], [FILES, files], `${what}: both stay as they are`);
	}
	console.log("  ok  a skill somebody made or changed under that name stays, and so does the old one");

	clean();
	write(old, FILES);
	write(path.join(from, "after"), FILES);
	fs.cpSync = (src, dst, options) => {
		if (String(src) === path.join(from, "after")) { write(String(dst), partOf(2)); throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); }
		cpSync(src, dst, options);
	};
	const told: string[] = [];
	assert.deepEqual(migrateLegacyUserSkills((line) => told.push(line)), { moved: ["plan"], skipped: ["after"] });
	assert.ok(!fs.existsSync(path.join(to, "after")) && told.some((line) => line.includes("after") && line.includes("ENOSPC")));
	noneBeside();
	fs.cpSync = cpSync;
	assert.deepEqual(start().moved, ["after"]);
	assert.deepEqual(read(path.join(to, "after")), FILES);
	console.log("  ok  a full disk leaves the one it stopped, moves the others, and the next start brings it");
	console.log("skills-move-cut smoke: OK");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
