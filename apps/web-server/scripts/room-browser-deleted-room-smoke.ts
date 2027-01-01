// A room's browser goes with its room. The next temporary chat, and the next room of the same name, gets the same id: its
// browser starts empty and signed out all the same, and nothing of the old sign-ins is written down for it. A delete that
// is refused leaves the room signed in.
// Run: npm run smokes -- room-browser-deleted-room
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { Computer, holds, same } from "./copy-smoke-parts.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room browser deleted room smoke skipped (Chromium not installed)");
	process.exit(0);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-deleted-"));
const here = new Computer(path.join(temp, "home"));
/** Who asked for the page, by the sign-in the browser sent along. */
const cameAs: string[] = [];
const site = http.createServer((req, res) => {
	const who = /who=(\w+)/.exec(req.headers.cookie ?? "")?.[1];
	if (req.url === "/account") cameAs.push(who ?? "nobody");
	res.writeHead(200, { "content-type": "text/html", ...(req.url === "/login" ? { "set-cookie": "who=Robin; Path=/; Max-Age=99999" } : {}) }).end(`<title>${who ?? "Nobody"}</title><h1>Account</h1>`);
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
const at = (room: string) => `/api/persistent-agents/${room}`;
const open = (room: string, page: string) => here.must("POST", `${at(room)}/browser/open`, { address: `${origin}${page}` });
const pageOf = async (room: string) => (await here.must("GET", `${at(room)}/browser`)).view?.url ?? "";
const make = async (body: object): Promise<string> => (await here.must("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Rossi, Anna", ...body })).agent.id;

/** Signs in in one room, deletes it, and looks at what the next one of the same id has. */
async function goesWith(what: string, room: object, end: (id: string) => Promise<unknown>, between?: (id: string) => Promise<void>): Promise<void> {
	const first = await make(room);
	await open(first, "/login");
	await open(first, "/account");
	same(cameAs.splice(0), ["Robin"], `${what}: signed in`);
	await between?.(first);
	await end(first);
	const second = await make(room);
	same(second, first, `${what}: the next one has the same id`);
	holds(!(await pageOf(second)).includes("/account"), `${what}: the next one's browser is empty, not on ${await pageOf(second)}`);
	await open(second, "/account");
	same(cameAs.splice(0), ["nobody"], `${what}: and signed in nowhere`);
	await here.must("POST", `${at(second)}/browser/do`, { what: "close" });
	const kept = path.join(here.rooms, second, "browser", "sign-ins.json");
	holds(!fs.existsSync(kept) || !fs.readFileSync(kept, "utf8").includes("Robin"), `${what}: nothing of the old sign-in is written down for it`);
	await end(second);
	console.log(`ok ${what}`);
}

let failure: unknown;
try {
	await here.start({ EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}) });
	await goesWith("a temporary chat that is ended takes its browser with it", { temporary: true }, (id) => here.must("POST", `${at(id)}/end-temporary`));
	await goesWith("so does a room that is deleted, and only once it is", {}, (id) => here.must("POST", `${at(id)}/purge`, { confirmation: `DELETE ${id} FOREVER` }), async (id) => {
		same((await here.call("POST", `${at(id)}/purge`, { confirmation: "DELETE" })).status, 400, "a delete that is refused");
		await open(id, "/account");
		same(cameAs.splice(0), ["Robin"], "leaves it signed in");
	});
	await goesWith("and one whose browser is closing at that moment", {}, async (id) => {
		const closing = here.must("POST", `${at(id)}/browser/do`, { what: "close" });
		await here.must("POST", `${at(id)}/purge`, { confirmation: `DELETE ${id} FOREVER` });
		await closing;
	});
} catch (error) {
	failure = error;
	console.error(here.output.join("").slice(-3000));
}
await here.stop();
site.closeAllConnections();
site.close();
fs.rmSync(temp, { recursive: true, force: true });
if (failure) throw failure;
console.log("room browser deleted room smoke passed");
process.exit(0);
