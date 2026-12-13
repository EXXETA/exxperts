// Every write step of deleting a room for good, killed, restarted and checked (kill-at-write-harness.ts says how), and
// a delete the disk refuses part of, over real starts.
import os from "node:os";
import { refusedDeleteProblems, runKillMatrix } from "./kill-at-write-harness.js";

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: the kill smokes run past 300 seconds there");
	process.exit(0);
}

await runKillMatrix(["delete a room for good"], refusedDeleteProblems);
