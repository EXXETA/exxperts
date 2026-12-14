// Hard line, a new room from this room (room-from-room.ts), its kill row with
// open items and scheduled tasks ticked: what a kill or a failed write leaves
// of a Create and of its Undo. The other rows are in
// room-from-room-hard-line-smoke.ts, and M3 in
// room-from-room-kill-hard-line-smoke.ts; these run apart, so each smoke ends
// inside the smoke runner's time limit.
//
// M18 open items and scheduled tasks ticked: a kill or a failed write at each
//     step from the new room's rename on, and at each of its Undo, leaves the
//     new room both tasks once or none, none run there for a time already
//     past, and no task waiting under an id no room has
//
// Each cut runs in a child of room-from-room-kill-cuts.ts, which holds what
// the kill rows share, on its own copy of one prepared home, and its next
// start is another child, as kill-at-write-harness.ts runs a server's; the
// cuts run in that harness's pool.
// Run: npx tsx apps/web-server/scripts/room-from-room-kill-ticked-hard-line-smoke.ts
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

console.log("new room from this room: kill hard line, ticked");

await row("M18 open items and scheduled tasks ticked, a write that fails or a kill at each write from the new room's rename on, and at each of its Undo, then the same request sent again: the new room has both tasks once or none, none runs there for a time already past, and no task waits under an id no room has", async () => {
	process.env.ROOM_FROM_ROOM_TICKED = "1";
	try {
		const template = killTemplate();
		const traced = await childAt("create", template, "ticked-trace", "trace");
		assert(lineOf(traced.output, "CREATED") === "201 ", `the traced Create: ${traced.output.slice(-2000)}`);
		fs.copyFileSync(path.join(traced.home, "before.json"), path.join(template, "before.json"));
		const renamed = traced.steps.findIndex((step) => step.op === "renameSync" && path.basename(step.target) === "kill-target");
		assert(renamed > 0 && traced.steps.slice(renamed).some((step) => step.target.includes("persistent-room-schedules")), `the tasks are written after the rename: ${JSON.stringify(traced.steps.slice(-12))}`);
		const ranOnce = { count: 0 };
		const creates = cutsOf(traced.steps.slice(renamed));
		const problems = await runCuts("create", template, creates, ranOnce);
		const undoTemplate = path.join(tempRoot, "ticked-undo-template");
		fs.cpSync(traced.home, undoTemplate, { recursive: true });
		const undoTrace = await childAt("undo", undoTemplate, "ticked-undo-trace", "trace");
		assert(lineOf(undoTrace.output, "UNDONE") === "200 ", `the traced Undo: ${undoTrace.output.slice(-2000)}`);
		const undos = cutsOf(undoTrace.steps);
		problems.push(...await runCuts("undo", undoTemplate, undos, ranOnce));
		assert(problems.length === 0, `${problems.length} problems over ${creates.length + undos.length} cuts:\n${problems.slice(0, 8).join("\n")}`);
		assert(ranOnce.count > 0, "no cut's next start ran the due occurrence");
		console.log(`       (${creates.length} cuts of the Create, ${undos.length} of the Undo)`);
	} finally {
		delete process.env.ROOM_FROM_ROOM_TICKED;
	}
});

await finish();
