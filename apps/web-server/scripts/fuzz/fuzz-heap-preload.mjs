// Loaded into a fuzzed server with FUZZ_HEAP=1: says each minute what it still holds once everything unused is thrown
// away. The memory a program takes from the computer says little, as it gives it back late. SIGUSR2 writes all of it to a
// file, for a look with Chrome's memory tool.
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";
import { isMainThread } from "node:worker_threads";

if (process.env.FUZZ_HEAP && isMainThread) {
	v8.setFlagsFromString("--expose-gc");
	const gc = vm.runInNewContext("gc");
	const began = Date.now();
	setInterval(() => {
		gc();
		const { heapUsed, external, rss } = process.memoryUsage();
		const kinds = {};
		for (const kind of process.getActiveResourcesInfo()) kinds[kind] = (kinds[kind] ?? 0) + 1;
		process._rawDebug(`HEAP ${Math.round((Date.now() - began) / 60_000)} min: ${Math.round(heapUsed / 1e6)} MB held, ${Math.round(external / 1e6)} MB beside it, ${Math.round(rss / 1e6)} MB taken, ${globalThis.exxpertsConnectorManagers?.size ?? 0} chats open ${JSON.stringify(kinds)}`);
	}, 60_000).unref();
	process.on("SIGUSR2", () => process._rawDebug(`HEAP written to ${v8.writeHeapSnapshot(path.join(os.tmpdir(), `exxperts-fuzz-${process.pid}-${Date.now()}.heapsnapshot`))}`));
}
