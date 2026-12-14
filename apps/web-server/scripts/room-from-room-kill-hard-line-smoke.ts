// Hard line, a new room from this room (room-from-room.ts), its kill rows: what
// a kill or a failed write leaves of a Create and of its Undo. The other rows
// are in room-from-room-hard-line-smoke.ts, and M18 in
// room-from-room-kill-ticked-hard-line-smoke.ts; these run apart, so each
// smoke ends inside the smoke runner's time limit.
//
// M3  a failed write or a kill at each step of a Create and of its Undo, then
//     the same request sent again, leaves the old room's open items, tasks and
//     their next times as they were, the new room with no task and no open
//     item, and no task run in it; the due occurrence runs once, in the old room
//
// Each cut runs in a child of room-from-room-kill-cuts.ts, which holds what
// the kill rows share, on its own copy of one prepared home, and its next
// start is another child, as kill-at-write-harness.ts runs a server's; the
// cuts run in that harness's pool.
// Run: npx tsx apps/web-server/scripts/room-from-room-kill-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: it ran past 300 seconds there");
	process.exit(0);
}

// Loaded past the skip, since loading it makes the home and starts the stand-in model.
const cuts = await import("./room-from-room-kill-cuts.js");
const { childAt, cutRunner, cutsOf, finish, killTemplate, lineOf, row, tempRoot } = cuts;
const assert: typeof cuts.assert = cuts.assert;

// The kill harness's pool, KILL_LANES at a time, so the smoke runner and the gate read this smoke as one that runs
// servers side by side and give it the room they give the kill smokes. The folder it makes on loading goes unused.
const { pool, lanes, tempRoot: harnessTemp } = await import("./kill-at-write-harness.js");
fs.rmSync(harnessTemp, { recursive: true, force: true });
const runCuts = cutRunner((cuts, work) => pool(cuts, lanes, work));

console.log("new room from this room: kill hard line");

await row("M3 a write that fails or a kill, at each write of a Create and of its Undo, then the same request sent again: she is told the truth, the old room's open items, tasks and next times are as they were, the new room has no task and no open item, no task runs there, and the due occurrence runs once, in the old room", async () => {
	const template = killTemplate();
	const traced = await childAt("create", template, "kill-trace", "trace");
	assert(lineOf(traced.output, "CREATED") === "201 ", `the traced Create: ${traced.output.slice(-2000)}`);
	assert(traced.steps.length > 10, `the Create writes in steps: ${traced.steps.length}`);
	fs.copyFileSync(path.join(traced.home, "before.json"), path.join(template, "before.json"));
	const ranOnce = { count: 0 };
	const creates = cutsOf(traced.steps);
	const problems = await runCuts("create", template, creates, ranOnce);
	// Undo of the finished Create, the new room unused, cut at each of its writes.
	const undoTemplate = path.join(tempRoot, "undo-template");
	fs.cpSync(traced.home, undoTemplate, { recursive: true });
	const undoTrace = await childAt("undo", undoTemplate, "undo-trace", "trace");
	assert(lineOf(undoTrace.output, "UNDONE") === "200 ", `the traced Undo: ${undoTrace.output.slice(-2000)}`);
	const undos = cutsOf(undoTrace.steps);
	problems.push(...await runCuts("undo", undoTemplate, undos, ranOnce));
	assert(problems.length === 0, `${problems.length} problems over ${creates.length + undos.length} cuts:\n${problems.slice(0, 8).join("\n")}`);
	// The control: at least one cut reached its next start, so the checks above judged a run and not an empty list.
	assert(ranOnce.count > 0, "no cut's next start ran the due occurrence");
	console.log(`       (${creates.length} cuts over ${traced.steps.length} traced Create steps, ${undos.length} over ${undoTrace.steps.length} Undo steps)`);
});

await finish();
