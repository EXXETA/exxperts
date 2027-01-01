// A room keeps its colour and its door: people find it by them. A real server, twelve rooms, its own throwaway HOME.
//
// RL1  the list says each room's look, and seven rooms in a row have seven colours
// RL2  with the oldest room archived and the app started again, every other room looks as before
// RL3  a new room changes no older one's look, and its look is there with the answer that made it
// RL4  brought back from the archive, the room has the look it had
// RL5  a room deleted for good leaves nothing of itself in the file, and the others look as before
// RL6  a file that can't be read costs no room its place in the list
// RL7  rooms from before doors could be chosen keep their colour, get a door and keep that
// RL8  a door its person chose is kept, also by a rename; letters that are the name's own follow the name
// RL9  a room from when there were several kinds of door keeps its colour and what was on it; its old door stays in the file,
//      and two rooms that only their kind of door told apart get a third letter, once
// RL10 a room's own picture is kept as a PNG and nothing else, sent back so that nothing in it can run, and goes with the room
// RL11 while the rooms' folder can't be read no room is taken for gone: each has its door and its picture again after it
// RL12 a new picture there is no room for is refused, and the room has the one it had
//
// Run: npm run smokes -- room-look-kept
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

type Look = { hue: number; colour: string; sign: { is: string; text?: string; name?: string; at?: string } };

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-look-")));
const tempHome = path.join(tempRoot, "home"), appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const looksFile = path.join(appDir, "room-looks.json");
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
const unreadable = path.join(tempRoot, "unreadable"), full = path.join(tempRoot, "full"), preload = (name: string) => pathToFileURL(path.join(import.meta.dirname, name)).href;
let server: ChildProcessWithoutNullStreams | null = null;
const output: string[] = [];

async function start(): Promise<void> {
	await stopSmokeServer(server);
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, UNREADABLE_WHILE: unreadable, UNREADABLE_FOLDER: agentsRoot, FULL_DISK_FILE: full, FULL_DISK_ROOT: tempHome }) as NodeJS.ProcessEnv }, { nodeOnlyImports: [preload("unreadable-folder-preload.mjs"), preload("full-disk-preload.mjs")] });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, baseUrl, 60_000);
}
async function ask(method: string, route: string, body?: unknown): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	assert(answer.ok, `${method} ${route}: ${answer.status} ${answer.ok ? "" : await answer.text()}`);
	return answer.json();
}
const looks = async (): Promise<Record<string, Look>> => Object.fromEntries((await ask("GET", "/api/persistent-agents")).map((room: { id: string; look: Look }) => [room.id, room.look]));
const without = (all: Record<string, Look>, ...ids: string[]) => Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id)));
const make = (displayName: string) => ask("POST", "/api/persistent-agents", { displayName, userName: "Hugo", preferredUserAddress: "Hugo" });
const ok = (words: string) => console.log(`  ok  ${words}`);

try {
	await start();
	const ids: string[] = [];
	for (const name of ["Car", "Spanish", "Book club", "Taxes", "Garden", "Kitchen", "Choir", "Holiday", "School", "Doctor", "Bikes", "Recipes"]) ids.push((await make(name)).agent.id);
	const first = await looks();
	assert.equal(Object.keys(first).length, 12);
	assert.equal(new Set(ids.slice(0, 7).map((id) => first[id]!.colour)).size, 7, "seven rooms, seven colours");
	assert(ids.every((id) => ["letters", "symbol"].includes(first[id]!.sign.is)), "each has something on its door");
	ok("RL1 every room has a look in the list, and seven rooms have seven colours");

	const oldest = ids[0]!;
	await ask("POST", `/api/persistent-agents/${oldest}/archive`, { confirmation: `DELETE ${oldest}` });
	await start();
	assert.deepEqual(await looks(), without(first, oldest));
	ok("RL2 after the oldest is archived and the app starts again, the others look as before");

	const made = await make("Allotment");
	const newest = made.agent.id as string;
	const more = await looks();
	assert.deepEqual(without(more, newest), without(first, oldest));
	assert.deepEqual(made.status.look, more[newest]);
	assert.deepEqual((await ask("GET", `/api/persistent-agents/${newest}/status`)).look, more[newest]);
	ok("RL3 a new room changes no older one's look and has its own from the first answer");

	await ask("POST", `/api/persistent-agents/${oldest}/restore`, {});
	assert.deepEqual(without(await looks(), newest), first);
	ok("RL4 back from the archive it looks as it did");

	await ask("POST", `/api/persistent-agents/${oldest}/archive`, { confirmation: `DELETE ${oldest}` });
	await ask("POST", `/api/persistent-agents/${oldest}/purge`, { confirmation: `DELETE ${oldest} FOREVER` });
	assert.deepEqual(without(await looks(), newest), without(first, oldest));
	assert(!fs.readFileSync(looksFile, "utf-8").includes(`"${oldest}"`), "nothing of the deleted room is left in the file");
	ok("RL5 a room deleted for good leaves nothing in the file, and the others look as before");

	await stopSmokeServer(server);
	fs.writeFileSync(looksFile, "not what the app saved");
	await start();
	assert.equal(Object.values(await looks()).filter(Boolean).length, 12);
	assert.equal(Object.keys(JSON.parse(fs.readFileSync(looksFile, "utf-8")).rooms).length, 12);
	ok("RL6 a broken file costs no room its place, and is written anew");

	await stopSmokeServer(server);
	const now = JSON.parse(fs.readFileSync(looksFile, "utf-8")), [one, two] = [ids[1]!, ids[2]!];
	now.rooms[one] = { hue: 3, door: 5 };
	now.rooms[two] = { hue: 0, door: 1 };
	fs.writeFileSync(looksFile, JSON.stringify(now));
	await start();
	const upgraded = await looks();
	assert.deepEqual([upgraded[one]!.colour, upgraded[one]!.hue, upgraded[two]!.colour, upgraded[two]!.hue], ["#8a55c7", 3, "#4a63d8", 0]);
	assert.deepEqual(without(upgraded, one, two), without(Object.fromEntries(Object.entries(now.rooms as Record<string, Look>).filter(([id]) => id !== oldest).map(([id, { hue, colour, sign }]) => [id, { hue, colour, sign }])), one, two));
	await start();
	assert.deepEqual(await looks(), upgraded);
	ok("RL7 older rooms keep their colour, get a new door and keep it");

	const chosen = { hue: 0, colour: "#123456", sign: { is: "letters" } };
	const saved = await ask("POST", `/api/persistent-agents/${one}/look`, { look: chosen });
	assert.deepEqual([saved.look.colour, saved.look.sign], ["#123456", { is: "letters" }]);
	await ask("POST", `/api/persistent-agents/${one}/rename`, { displayName: "Portuguese" });
	assert.deepEqual((await looks())[one], saved.look, "letters without a text are read from the name");
	await start();
	assert.deepEqual(await looks(), { ...upgraded, [one]: saved.look });
	ok("RL8 a door chosen by its person stays, and nobody else's changes");

	// A file as the app wrote it while a door had a kind, something beside it, and sometimes an AI's drawing.
	const reports = (await make("Kestrel Energy reports")).agent.id as string, invoices = (await make("Kestrel Energy invoices")).agent.id as string, surf = (await make("Surf club")).agent.id as string;
	await stopSmokeServer(server);
	const older = JSON.parse(fs.readFileSync(looksFile, "utf-8")), drawing = { name: "Shack", opening: [22, 37, 56, 55], back: [{ rect: [9, 34, 82, 58], fill: "m3" }] };
	delete older.oneDoor;
	older.rooms[reports] = { hue: 2, door: 3, colour: "#1d8a57", sign: { is: "letters" }, beside: "" };
	older.rooms[invoices] = { hue: 2, door: 4, colour: "#1d8a57", sign: { is: "letters" }, beside: "books" };
	older.rooms[surf] = { hue: 5, door: 0, colour: "#0a84b8", sign: { is: "letters", text: "SU" }, beside: "plant", drawn: drawing };
	fs.writeFileSync(looksFile, JSON.stringify(older));
	await start();
	const now18 = await looks();
	assert.deepEqual([now18[reports]!.sign.text, now18[invoices]!.sign.text, now18[reports]!.colour, now18[invoices]!.colour], ["KER", "KEI", "#1d8a57", "#1d8a57"]);
	assert.deepEqual(now18[surf], { hue: 5, colour: "#0a84b8", sign: { is: "letters", text: "SU" } }, "the page gets the colour and the letters, and no drawing");
	await ask("POST", `/api/persistent-agents/${surf}/look`, { look: { ...now18[surf], colour: "#c8508f" } });
	const written = JSON.parse(fs.readFileSync(looksFile, "utf-8")).rooms;
	assert.deepEqual([written[surf].door, written[surf].beside, written[surf].drawn, written[surf].colour], [0, "plant", drawing, "#c8508f"], "what a person made stays in the file");
	assert.deepEqual([written[invoices].door, written[invoices].beside], [4, "books"]);
	await ask("POST", `/api/persistent-agents/${reports}/look`, { look: { ...now18[reports], sign: { is: "letters" } } });
	await ask("POST", `/api/persistent-agents/${invoices}/rename`, { displayName: "Kestrel Energy taxes" });
	await start();
	assert.deepEqual([(await looks())[reports]!.sign, (await looks())[invoices]!.sign], [{ is: "letters" }, { is: "letters", text: "KET" }], "it is done once, and the third letter goes with the name");
	ok("RL9 an older door keeps its colour and letters, is still in the file, and rooms alike are told apart");

	const put = async (id: string, body: unknown) => (await authedFetch(`${baseUrl}/api/persistent-agents/${id}/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", url = `data:image/png;base64,${png}`, framed = { ...chosen, sign: { is: "picture" } };
	const pictures = path.join(appDir, "room-pictures"), route = `${baseUrl}/api/persistent-agents/${one}/look/picture`;
	for (const [what, picture] of [["an SVG", `data:image/svg+xml;base64,${Buffer.from("<svg onload='alert(1)'/>").toString("base64")}`], ["a page called PNG", `data:image/png;base64,${Buffer.from("<html><script>alert(1)</script></html>".padEnd(80)).toString("base64")}`], ["an address", "https://evil.example/a.png"], ["a huge one", `data:image/png;base64,${png.slice(0, -4)}${"A".repeat(700_000)}`]] as const) assert.equal(await put(one, { look: framed, picture }), 400, what);
	assert.equal(await put(one, { look: { ...chosen, sign: { is: "picture", at: "0123456789abcdef" } } }), 409, "a picture the room doesn't have");
	assert.equal(await put("../../agent", { look: framed, picture: url }), 404);
	assert.equal(await put("no-such-room", { look: framed, picture: url }), 404);
	assert(!fs.existsSync(pictures) || fs.readdirSync(pictures).length === 0, "nothing refused is kept");
	assert.equal(await put(one, { look: framed, picture: url }), 200);
	const back = await authedFetch(route);
	assert.deepEqual([back.status, back.headers.get("content-type"), back.headers.get("x-content-type-options")], [200, "image/png", "nosniff"]);
	assert.match(back.headers.get("content-security-policy") ?? "", /sandbox/);
	assert.equal(Buffer.from(await back.arrayBuffer()).toString("base64"), png);
	assert.equal((await fetch(route)).ok, false, "not without the sign-in");
	assert.deepEqual(fs.readdirSync(pictures), [`${one}.png`]);
	await ask("POST", `/api/persistent-agents/${one}/archive`, { confirmation: `DELETE ${one}` });
	await ask("POST", `/api/persistent-agents/${one}/purge`, { confirmation: `DELETE ${one} FOREVER` });
	await looks();
	assert.deepEqual(fs.readdirSync(pictures), []);
	ok("RL10 a room's own picture is a PNG, can't run anything, and goes with the room");

	assert.equal(await put(two, { look: framed, picture: url }), 200);
	const beforeIt = await looks();
	fs.writeFileSync(unreadable, "");
	assert.deepEqual(await looks(), {}, "the list has no room to show for a moment");
	fs.rmSync(unreadable);
	assert.deepEqual(await looks(), beforeIt);
	assert.deepEqual(fs.readdirSync(pictures), [`${two}.png`]);
	ok("RL11 a rooms' folder that can't be read for a moment costs no room its door or picture");

	const other = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", pictureNow = async () => Buffer.from(await (await authedFetch(`${baseUrl}/api/persistent-agents/${two}/look/picture`)).arrayBuffer()).toString("base64");
	// Once with no room at all, and once where the picture was the last that fitted.
	for (const fits of ["", "room-pictures"]) {
		fs.writeFileSync(full, fits);
		assert.equal(await put(two, { look: framed, picture: `data:image/png;base64,${other}` }), 500);
		fs.rmSync(full);
		assert.equal(await pictureNow(), png, `the room keeps its picture (${fits || "nothing"} fits)`);
		assert.deepEqual([await looks(), fs.readdirSync(pictures)], [beforeIt, [`${two}.png`]]);
	}
	assert.equal(await put(two, { look: framed, picture: `data:image/png;base64,${other}` }), 200);
	assert.equal(await pictureNow(), other);
	assert.deepEqual(fs.readdirSync(pictures), [`${two}.png`]);
	ok("RL12 a new picture there is no room for leaves the room the one it had");
	console.log("room look kept smoke passed");
} catch (error) {
	console.error(output.join("").slice(-2_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
