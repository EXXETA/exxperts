// Loaded with --import into a server a smoke starts: a wait of five minutes
// (the learn as a pause begins, memory-pause.ts) ends after a second, with the
// server's clock moved on by what was left of it. Every other wait is real.
const PAUSE_MS = 5 * 60_000;
const realSetTimeout = globalThis.setTimeout;
const realNow = Date.now;
let movedOn = 0;
Date.now = () => realNow() + movedOn;

globalThis.setTimeout = Object.assign((run, ms, ...args) => {
	if (!(ms > PAUSE_MS - 10_000 && ms <= PAUSE_MS + 1_000)) return realSetTimeout(run, ms, ...args);
	return realSetTimeout(() => {
		movedOn += ms - 1_000;
		run(...args);
	}, 1_000);
}, realSetTimeout);
