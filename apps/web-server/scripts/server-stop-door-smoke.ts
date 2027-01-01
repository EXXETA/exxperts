// The stop's door, read without a server: a stopping server refuses every
// request that starts work, Memorize's and Review's resumes among them, and
// lets the neighbours that start none through. And its last words: a turn that
// is over still has a message to hand back to its page, so the page's
// connection closes only after that.
//
// Run: node --import tsx/esm apps/web-server/scripts/server-stop-door-smoke.ts
import { holdStopForLastWords, installServerStop, stopRefuses, trackLiveConnection } from "../src/server-stop.js";

const refused: Array<[string, string]> = [
	["GET", "/ws"],
	["POST", "/api/persistent-agents/:id/absorb/propose"],
	["POST", "/api/persistent-agents/:id/absorb/runs/:runId/resume"],
	["POST", "/api/persistent-agents/:id/review/runs/:runId/resume"],
];
const passing: Array<[string, string | undefined]> = [
	["HEAD", "/ws"],
	["GET", "/api/persistent-agents/:id/threads/:threadId"],
	["POST", "/api/persistent-agents/:id/review/runs/:runId/cancel"],
	["GET", undefined],
];
const wrong = [
	...refused.filter(([method, url]) => !stopRefuses(method, url)).map(([method, url]) => `lets ${method} ${url} through`),
	...passing.filter(([method, url]) => stopRefuses(method, url)).map(([method, url]) => `refuses ${method} ${url}`),
];
if (wrong.length > 0) throw new Error(`the stop's door ${wrong.join("; ")}`);
console.log(`server-stop-door smoke: ok (the door refuses ${refused.length} requests that start work, Memorize's resume among them, and lets ${passing.length} neighbours through)`);

const order: string[] = [];
const exited = new Promise<void>((resolve) => {
	process.exit = (() => {
		order.push("exit");
		resolve();
	}) as unknown as typeof process.exit;
});
installServerStop({
	app: { close: async () => {}, server: { closeAllConnections: () => {} } } as unknown as Parameters<typeof installServerStop>[0]["app"],
	sharedServer: false,
	waitSeconds: () => 0,
	turnsRunning: () => 0,
	schedulerTickRunning: () => false,
	stopLoops: () => {},
});
const letGo = trackLiveConnection({
	notify: () => {},
	endTurn: () => {},
	close: () => {
		order.push("the page's connection closes");
		letGo();
	},
});
const handedBack = holdStopForLastWords();
process.emit("SIGTERM", "SIGTERM");
setTimeout(() => {
	order.push("the message is handed back");
	handedBack();
}, 200);
await exited;
if (order.join(", then ") !== "the message is handed back, then the page's connection closes, then exit") throw new Error(`a stop closes the page's connection before its message is handed back: ${order.join(", then ")}`);
console.log("server-stop-door smoke: ok (a message handed back as the app stops reaches its page before the connection closes)");
