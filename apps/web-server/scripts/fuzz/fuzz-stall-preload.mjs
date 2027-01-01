// Loaded into a fuzzed server: says where the program stands when it does nothing but one thing for longer than a
// second, since every window, chat and task waits meanwhile. A thread of its own watches, because the busy one can't.
import inspector from "node:inspector";
import { isMainThread, Worker, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";

const LONG_MS = Number(process.env.FUZZ_STALL_MS ?? 1_000);

if (isMainThread && process.env.FUZZ_STALL !== "off") {
	const beat = new Int32Array(new SharedArrayBuffer(4));
	const beating = setInterval(() => { Atomics.add(beat, 0, 1); }, 50);
	beating.unref();
	new Worker(fileURLToPath(import.meta.url), { workerData: { fuzzBeat: beat }, execArgv: [], env: { ...process.env, NODE_OPTIONS: "" } }).unref();
} else if (workerData?.fuzzBeat) {
	const beat = workerData.fuzzBeat;
	const session = new inspector.Session();
	session.connectToMainThread();
	const say = (words) => process._rawDebug(words);
	let told = false, last = -1, since = Date.now(), looked = Date.now(), away = 0, worked = process.cpuUsage();
	session.on("Debugger.paused", ({ params }) => {
		say(`STALL ${params.callFrames.slice(0, 40).map((frame) => `${frame.functionName || "?"} ${frame.url.replace(/^.*\/(?=(?:apps|pi-package|runtime|node_modules)\/)/, "")}:${frame.location.lineNumber + 1}`).join(" < ")}`);
		session.post("Debugger.resume");
	});
	session.post("Debugger.enable");
	setInterval(() => {
		const now = Atomics.load(beat, 0);
		// This thread does nothing else: when it comes late too, the whole computer paused, not the app.
		away = Math.max(away, Date.now() - looked);
		looked = Date.now();
		if (now !== last) {
			const { user, system } = process.cpuUsage(worked);
			if (told) say(`STALLED ${Date.now() - since} ms, ${Math.round((user + system) / 1_000)} ms of them at work${away > LONG_MS ? `; the computer itself paused for ${away} ms` : ""}, at ${new Date().toISOString().slice(11, 19)}`);
			[last, since, told, away, worked] = [now, Date.now(), false, 0, process.cpuUsage()];
		} else if (!told && Date.now() - since > LONG_MS) {
			told = true;
			session.post("Debugger.pause");
		}
	}, 100);
}
