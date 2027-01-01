// A program this computer hasn't got: which commands are told of one, with what words, and which command outside the room's
// protection is refused before a question, as its yes could run nothing. The running app: ask-for-computer-ui-smoke.ts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NotNowCount } from "../src/room-box/folder-question.js";
import { calledMissing, cantStart, cantStartLine, missingProgramLine, missingPrograms } from "../src/room-box/missing-program.js";
import { createOutsideTool } from "../src/room-box/outside-tool.js";

if (process.platform === "win32") {
	console.log("room missing program smoke skipped (Windows judges its commands by other rules)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-missing-program-"));
const HAS = path.join(folder, "hasone"), search = `${folder}:/usr/bin:/bin`;
try {
	fs.writeFileSync(HAS, "#!/bin/sh\n", { mode: 0o755 });
	fs.writeFileSync(path.join(folder, "notes"), "no program\n");

	// ── What the output says ──
	for (const [line, name] of [
		["bash: line 1: filmshrink: command not found", "filmshrink"],
		["/bin/bash: filmshrink: command not found", "filmshrink"],
		["sh: 1: filmshrink: not found", "filmshrink"],
		["zsh:1: command not found: filmshrink", "filmshrink"],
		["/usr/bin/which: no filmshrink in (/usr/bin:/bin)", "filmshrink"],
		["env: filmshrink: No such file or directory", "filmshrink"],
		["env: ‘filmshrink’: No such file or directory", "filmshrink"],
		["texmaker-x not found. Please select a different --pdf-engine or install texmaker-x", "texmaker-x"],
		["cat: notes.txt: No such file or directory", undefined],
		["The requested URL returned error: 404 Not Found", undefined],
		["fatal: repository 'https://example.org/a.git/' not found", undefined],
		["ERROR: page: not found", undefined],
		["Key not found", undefined],
	] as const) assert.equal(calledMissing(line), name, line);
	for (const shell of ["bash", "sh"]) {
		const said = spawnSync(shell, ["-c", "filmshrink a.mov"], { encoding: "utf8", env: { PATH: search, LC_ALL: "C" } }).stderr.trim();
		assert.equal(calledMissing(said), "filmshrink", `${shell} says: ${said}`);
	}
	row("the shells', which's, env's and Pandoc's own words name the program, and other things not found name none");

	// ── What the command looked for ──
	for (const [command, names] of [
		["command -v filmshrink", ["filmshrink"]],
		["which filmshrink hasone 2>/dev/null || echo none", ["filmshrink"]],
		["command -v filmshrink >/dev/null 2>&1 && echo yes", ["filmshrink"]],
		["for p in filmshrink hasone filmcut; do command -v \"$p\" || echo \"no $p\"; done", ["filmshrink", "filmcut"]],
		["for p in filmshrink hasone; do\n  which ${p}\ndone", ["filmshrink"]],
		["command -v hasone", []],
		["find . -type filmshrink", []],
		["which python3.99 pip", []],
		["type cd", []],
		["which $PROGRAM", []],
		["echo hello", []],
	] as const) assert.deepEqual(missingPrograms(command, [], search), names, command);
	assert.deepEqual(missingPrograms("./make.sh", ["filmshrink", "hasone", "filmshrink"], search), ["filmshrink"], "one that is here was refused, not missing");
	assert.deepEqual(missingPrograms("notes", ["notes"], search), ["notes"], "a file that can't run is no program");
	assert.equal(missingPrograms("which aa1 aa2 aa3 aa4 aa5 aa6", [], search).length, 4);
	const long = `which ${"a ".repeat(50_000)}`, since = performance.now();
	missingPrograms(long, [], search);
	assert.ok(performance.now() - since < 2_000, "a long command is read in no time");
	row("a command that only looks for a program counts too, also in a loop, and one this computer has never does");

	// ── The words ──
	assert.match(missingProgramLine(["filmshrink"], "ask"), /^filmshrink isn't on this computer, inside this room's protection or outside it\. If the job needs it and pip can't bring it, call ask_for_computer now/);
	assert.match(missingProgramLine(["filmshrink", "filmcut"], "declined"), /^filmshrink and filmcut aren't on this computer.*said Not now.*only if they ask for that now/);
	assert.ok(!missingProgramLine(["filmshrink"], null).includes("ask_for_computer"), "where the room can't ask, it isn't sent there");
	row("the line names what is missing, and the ask only where the room can ask");

	// ── Outside the protection ──
	for (const [command, name] of [
		["filmshrink a.mov b.mov", "filmshrink"],
		["cd \"/tmp\" && filmshrink a.mov", "filmshrink"],
		["cat a.txt | filmshrink -", "filmshrink"],
		["LANG=C filmshrink a.mov", "filmshrink"],
		["/opt/nowhere/filmshrink a.mov", "filmshrink"],
		["/bin/ls; filmshrink a.mov", null],
		["filmshrink a.mov || cp a.mov b.mov", null],
		["if true; then filmshrink; fi", null],
		["$(which filmshrink) a.mov", null],
		["./filmshrink a.mov", null],
		["~/bin/filmshrink a.mov", null],
		["echo 'one; filmshrink two' > a.txt", null],
		["cd \"$PLACE\" && filmshrink a.mov", null],
		["cd /tmp; filmshrink 'my film; short.mov'", "filmshrink"],
		["\"/Applications/My App/run\" x", null],
		["python3 -m filmshrink", null],
		["ls -la", null],
		["sh -c filmshrink", null],
	] as const) assert.equal(cantStart(command), name, command);
	row("only a plain command whose first program isn't here is refused; a step before it that may bring it, or another way, leaves it to the person");

	let asked = 0, ran = 0;
	const notNow = new NotNowCount();
	const outside = createOutsideTool(folder, { exec: async () => { ran += 1; return { exitCode: 0 }; } }, {
		questions: { canAsk: () => true, askOutside: async () => { asked += 1; return true; } },
		setOffered: () => {}, notStarted: () => {}, shellFound: () => true, notNow, commandsOff: () => null, triedInside: () => true, computerWay: () => "ask",
	});
	const call = (command: string) => outside.tool.execute("one", { command, reason: "to make the film smaller" }, undefined, undefined, {} as never);
	await assert.rejects(call("filmshrink a.mov"), (error: Error) => error.message === cantStartLine("filmshrink", "ask"));
	assert.deepEqual([asked, ran], [0, 0], "nobody is asked and nothing runs");
	await call("ls");
	assert.deepEqual([asked, ran], [1, 1], "one that is here asks as before");
	row("run_outside_box asks nobody for a program this computer hasn't got, and says where to get it");
	console.log("room missing program smoke passed");
} finally {
	fs.rmSync(folder, { recursive: true, force: true });
}
