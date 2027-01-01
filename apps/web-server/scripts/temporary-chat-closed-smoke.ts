// Temporary chats end with the app: closed as it should be, it deletes them with their own folders before it is gone; cut
// short, at the next start, before anything reads them. Each exxperts ends its own and leaves those of another one that runs
// on the same rooms. No copy of the rooms holds one, and the other rooms stay as they are.
// Run: npm run smokes -- temporary-chat-closed

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Computer, filesUnder, holds, same } from "./copy-smoke-parts.js";

const SECRET = "kelpwort-7719";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-temporary-closed-"));
const here = new Computer(path.join(temp, "home"));
const beside = new Computer(path.join(temp, "home"));
const holding = (root: string) => filesUnder(root).filter(([place, bytes]) => place.includes(SECRET) || bytes.includes(SECRET)).map(([place]) => place);

async function temporaryChat(): Promise<string> {
	const { id } = (await here.must("POST", "/api/persistent-agents", { displayName: "Temporary chat", userName: "Rossi, Anna", temporary: true })).agent;
	await here.must("PUT", `/api/persistent-agents/${id}/threads/temporary_01`, { state: "active", origin: "launcher", model: { provider: "synthetic", model: "room-model" }, items: [{ kind: "user", id: "q1", text: `Open ${SECRET}`, ts: 1 }] });
	const folders = fs.readdirSync(here.own).filter((name) => name.startsWith("Temporary chat"));
	same(folders.length, 1, "it has a folder of its own, as a room does");
	fs.writeFileSync(path.join(here.own, folders[0]!, `${SECRET}.txt`), SECRET);
	return id;
}

let failure: unknown;
try {
	await here.start();
	const garden = (await here.must("POST", "/api/persistent-agents", { displayName: "Garden", userName: "Rossi, Anna" })).agent.id;
	fs.writeFileSync(path.join(here.own, "Garden", "bulbs.txt"), "tulips");
	await temporaryChat();
	const copy = path.join(temp, "copy.zip");
	await here.save(copy);
	const sent = await here.send(copy);
	same(sent.body.rooms?.map((room: { name: string }) => room.name) ?? sent.body, ["Garden"], "a copy holds the room and not the temporary chat");
	await here.must("DELETE", `/api/copy/in/${sent.body.id}`);
	console.log("ok no copy holds it");

	await here.stop();
	same(holding(here.home), [], "closed, the app leaves nothing of it, before any next start");
	same(here.names(), [garden], "and the room beside it stays");
	same(fs.readFileSync(path.join(here.own, "Garden", "bulbs.txt"), "utf8"), "tulips", "with its files");
	console.log("ok closing the app ends it");

	await here.start();
	await temporaryChat();
	await here.kill();
	holds(holding(here.home).length > 0, "cut short, the app had no time to delete it");
	await here.start();
	same(holding(here.home), [], "the next start does");
	same((await here.must("GET", "/api/persistent-agents")).map((room: { id: string }) => room.id), [garden], "before it lists the rooms");
	console.log("ok the next start ends one that was left");

	const open = await temporaryChat();
	await here.kill();
	await here.start({ EXXPERTS_SAME_SITTING: "1" });
	holds((await here.must("GET", "/api/persistent-agents")).some((room: { id: string }) => room.id === open) && holding(here.rooms).length > 0, "started again by the desktop app after a crash, it still has the chat that was open");
	holds(fs.existsSync(path.join(here.own, "Temporary chat", `${SECRET}.txt`)), "and its files");
	await here.stop();
	same(holding(here.home), [], "until the app is closed");
	console.log("ok a crash that the desktop app mends by itself ends none");

	await here.start();
	const first = await temporaryChat();
	await beside.start();
	const own = (await beside.must("POST", "/api/persistent-agents", { displayName: "Temporary chat", userName: "Rossi, Anna", temporary: true })).agent.id;
	same(here.names(), [garden, first, own].sort(), "exxperts started once more on another port leaves the first one's temporary chat alone");
	await beside.stop();
	same(here.names(), [garden, first].sort(), "closed again, it ends its own and no other");
	holds(fs.existsSync(path.join(here.own, "Temporary chat", `${SECRET}.txt`)), "and the first one's files are there");
	await here.stop();
	same(here.names(), [garden], "which go when that one is closed");
	console.log("ok a second exxperts on the same rooms ends only its own");

	// The number of an app that was cut short may be another program's by now: this one's, which runs on.
	const left = async (note: object): Promise<string[]> => {
		await here.start();
		const id = await temporaryChat();
		await here.kill();
		fs.writeFileSync(path.join(here.rooms, id, "runtime", "temporary-chat.json"), JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now(), ...note }));
		await here.start();
		const names = here.names().filter((name) => name !== garden);
		await here.call("POST", `/api/persistent-agents/${id}/end-temporary`);
		await here.stop();
		return names;
	};
	same(await left({}), ["temporary-chat"], "one that may still be another app's stays");
	same(await left({ host: "another-computer" }), ["temporary-chat"], "one of another computer that shares the data folder too");
	same(await left({ at: Date.now() - (os.uptime() + 60) * 1000 }), [], "one from before the computer started is nobody's any more");
	console.log("ok it is ended only where no other app can have it");
} catch (error) {
	failure = error;
	console.error(here.output.join("").slice(-4000));
}
await beside.stop();
await here.stop();
fs.rmSync(temp, { recursive: true, force: true });
if (failure) throw failure;
console.log("temporary-chat-closed-smoke passed");
process.exit(0);
