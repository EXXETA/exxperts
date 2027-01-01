// Loaded into the server of server-stop-smoke's exit-listeners row: the memory-use counters' own delayed write
// (src/memory-use.ts) never comes, so what the file holds after the exit was written by the exit listeners.
const setTimeoutOfNode = globalThis.setTimeout;
globalThis.setTimeout = Object.assign((callback, ms, ...rest) => {
	if (typeof callback !== "function" || !String(callback).includes("writePending(")) return setTimeoutOfNode(callback, ms, ...rest);
	console.log("held the memory-use write");
	return setTimeoutOfNode(() => {}, ms);
}, setTimeoutOfNode);
