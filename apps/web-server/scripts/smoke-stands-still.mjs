// What a check that stands still waits for. The runner (scripts/run-smokes.mjs) loads this into each smoke it ends when
// nothing was printed for SMOKE_SILENT_SECONDS: shortly before, the smoke says here what it still holds open. No such
// line before the runner's own means that something held up the smoke's process itself, a call that never came back.
import { ChildProcess } from "node:child_process";
import net from "node:net";

const SAYS_BEFORE_MS = 20_000;
const LOOK_MS = 5_000;
const silentMs = Number(process.env.SMOKE_SILENT_SECONDS) * 1000;
// A process the smoke starts by fork() loads this file too, and has nothing to say.
delete process.env.SMOKE_SILENT_SECONDS;

const short = (text) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);
const held = (handle) => {
	if (handle instanceof ChildProcess) return `the program ${short((handle.spawnargs ?? []).join(" "))}`;
	if (handle instanceof net.Server) return `a server at ${JSON.stringify(handle.address())}`;
	if (handle instanceof net.Socket && handle.remotePort) return `a connection to ${handle.remoteAddress}:${handle.remotePort}`;
	return null;
};

if (silentMs > 0) {
	// Not Date: some smokes have a clock of their own.
	let printed = performance.now(), said = false;
	for (const stream of [process.stdout, process.stderr]) {
		const write = stream.write;
		stream.write = function (...given) {
			printed = performance.now();
			said = false;
			return write.apply(this, given);
		};
	}
	setInterval(() => {
		if (said || performance.now() - printed < silentMs - SAYS_BEFORE_MS) return;
		const holds = [...process._getActiveHandles().map(held).filter(Boolean), ...process._getActiveRequests().map((request) => request.constructor?.name)];
		console.error(`[stands still] waits for: ${[...new Set(holds)].join("; ") || "nothing it holds open"}; in Node's words: ${[...new Set(process.getActiveResourcesInfo())].join(", ")}`);
		said = true;
	}, LOOK_MS).unref();
}
