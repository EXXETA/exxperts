// Runs the folder contract (folder-contract.ts) on a real folder.
//
//   FOLDER_CONTRACT_DIR=<folder>   the folder under test; the system's temporary folder if unset
//   FOLDER_CONTRACT_ONLY=<part>    runs the rows whose name holds this
import { FOLDER_CONTRACT, rowProblems, runContractSmoke, runRoleIfAsked } from "./folder-contract.js";

// Before anything else: a folder cannot be flushed on Windows.
if (process.platform === "win32") {
	console.log("folder contract smoke skipped on Windows: it runs only on macOS and Linux");
	process.exit(0);
}

await runRoleIfAsked();

// --- The run ---------------------------------------------------------------------

await runContractSmoke("folder contract", async ({ wanted, freshFolder, report }) => {
	console.log("the promises:");
	for (const promise of FOLDER_CONTRACT) {
		if (!wanted(promise.id)) continue;
		const started = Date.now();
		if (typeof promise.heldBy === "string") console.log(`  held elsewhere  ${promise.id}: ${promise.heldBy}`);
		else report(promise.id, await rowProblems(promise.id, freshFolder()), started);
	}
});
