// A file the room read that changed since is named to the model with the
// person's next message, through the real server and a synthetic gateway: in
// the room's folder and attached, after a reconnect too, until it is read again.
// What counts as changed is checked in read-whole-document-smoke.ts.
// Run: npm run smokes -- changed-since-read
import fs from "node:fs";
import path from "node:path";
import { agentsRoot, assert, copiesIn, openRoom, requestJson, RoomSocket, startRoomStateServer, stopRoomStateServer, tempHome, type SentRequest } from "./room-state-setup.js";

const HEADING = "## Files to read again";
/** The newest room state the model was sent in this turn's first request. */
const stateIn = (turn: SentRequest[]) => copiesIn(turn[0]!).at(-1) ?? "";

let failure: unknown;
try {
	await startRoomStateServer();
	const folder = path.join(tempHome, "Prices");
	fs.mkdirSync(folder);
	fs.writeFileSync(path.join(folder, "prices.txt"), "Label roll 4.10");
	const { roomId, conversationId } = await openRoom("Prices", async (id) => {
		const set = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, displayLabel: "Prices", workspaceAccessMode: "localFiles", bashEnabled: false }) });
		assert(set.status === 200, `the room's folder: got ${set.status}: ${JSON.stringify(set.body)}`);
	});
	const attached = path.join(agentsRoot, roomId, "files");
	fs.mkdirSync(attached, { recursive: true });
	fs.writeFileSync(path.join(attached, "contract.txt"), "Six months");

	let room = await RoomSocket.connect(roomId, conversationId);
	const read = await room.prompt('CALL read {"path":"prices.txt"}');
	assert(read.at(-1)!.messages.some((message) => message.role === "tool" && message.text.includes("Label roll 4.10")), `the file was not read: ${JSON.stringify(read.at(-1)!.messages.at(-1))}`);
	await room.prompt('CALL read_file {"name":"contract.txt"}');
	assert(!stateIn(await room.prompt("Thanks.")).includes(HEADING), "nothing changed, yet the model is told of a change");

	fs.writeFileSync(path.join(folder, "prices.txt"), "Label roll 4.95 from today");
	fs.writeFileSync(path.join(attached, "contract.txt"), "Nine months now");
	await room.close();
	room = await RoomSocket.connect(roomId, conversationId);
	const told = stateIn(await room.prompt("What is the price now?"));
	assert(told.includes(HEADING) && told.includes('"prices.txt" (read it again with read;') && told.includes('"contract.txt" (read it again with read_file;'), `the model is not told what changed: ${told.slice(-1500)}`);

	await room.prompt('CALL read {"path":"prices.txt"}');
	await room.prompt('CALL read_file {"name":"contract.txt"}');
	assert(!stateIn(await room.prompt("Thanks.")).includes(HEADING), "both were read again, yet the model is still told of a change");
	await room.close();
	console.log("changed-since-read-smoke passed");
} catch (error) {
	failure = error;
	console.error(error);
	process.exitCode = 1;
} finally {
	await stopRoomStateServer(failure);
}
