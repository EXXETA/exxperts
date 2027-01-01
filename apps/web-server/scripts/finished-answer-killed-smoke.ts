// An answer a person saw end is in the chat after the app is killed right behind it. The page is told of the end some
// milliseconds before the answer lands in the conversation's file, and a shortening after a long answer, which asks a
// model, keeps it from landing for as long as it takes.
// - killed as the end reaches the page, several times: the whole answer stands in the chat, once, with no stop line;
// - killed while the chat is shortened after the answer: the same, and the room says an answer came;
// - killed after a Stop that cut what was still being shown: what the person never saw does not come back;
// - killed in the middle of an answer: the line says so, as before;
// - an answer that ends, its page closed, while the chat's file can't be read: it is in the chat once the file can be;
// - the same at the start after a kill: the next look puts it there.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome, waitUntil } from "./size-limit-setup.js";
import { STOP_CUT_ANSWER_SENTENCE } from "../src/turn-ended-by.js";

const WINDOW = 128_000;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
useScratchHome(rooms.home);
const { gateway } = rooms;
gateway.windows = { "room-model": WINDOW };
type Item = { kind: string; id: string; text?: string };

const threadOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8")) as { items: Item[] };
const send = (room: SizeLimitRoom, key: string, text: string) => {
	const from = room.framesFrom(0).length;
	room.send({ type: "prompt", text, id: key, shown: { text: text.slice(0, 80), files: [] } });
	return (type: string) => room.framesFrom(from).findIndex((frame) => frame.event?.type === type);
};
/** Kills the server, starts it again, and gives the turn's items once the room's first reader has settled it. */
async function killed(room: SizeLimitRoom, key: string): Promise<Item[]> {
	await rooms.restart();
	await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`);
	const items = threadOf(room).items.filter((item) => item.id === key || item.id.startsWith(`${key}-`));
	await room.connect();
	return items;
}
const whole = (items: Item[], answer: string, what: string) => {
	assert(items.map((item) => item.kind).join() === "user,assistant" && items[1]!.text === answer, `${what}: the question and the whole answer, once, with no line: ${JSON.stringify(items).slice(0, 400)}`);
};

let failed = false;
try {
	await rooms.open();
	const room = await rooms.room("Kept answers");
	for (const round of [1, 2, 3]) {
		gateway.answerWith = `Answer number ${round}.`;
		const at = send(room, `k_end${round}`, `Question ${round}`);
		await waitUntil(() => at("agent_end") >= 0, "the page hears of the end", 20_000);
		whole(await killed(room, `k_end${round}`), `Answer number ${round}.`, `killed as answer ${round} ended`);
	}
	console.log("ok killed as the end reaches the page");

	gateway.answerWith = "Cut here, and never seen.";
	gateway.answerChars = 80_000;
	gateway.summaryDelayMs = 20_000;
	const long = (key: string) => send(room, key, "word ".repeat(76_000));
	const shortening = async (at: (type: string) => number) => {
		await waitUntil(() => at("agent_end") >= 0 && at("compaction_start") > at("agent_end"), "the chat is shortened after the answer", 20_000);
	};
	await shortening(long("k_stopped"));
	room.send({ type: "stop_reveal", shown: 8 });
	await new Promise((resolve) => setTimeout(resolve, 150));
	const cut = await killed(room, "k_stopped");
	assert(!cut.some((item) => item.text?.includes("never seen")), `what a Stop kept from the person stays away: ${JSON.stringify(cut).slice(0, 400)}`);
	console.log("ok killed after a Stop that cut the showing");

	const other = await rooms.room("Kept long answer");
	gateway.answerWith = "The long answer.";
	const at = send(other, "k_long", "word ".repeat(76_000));
	await shortening(at);
	const landed = await killed(other, "k_long");
	whole(landed.map((item) => (item.kind === "assistant" ? { ...item, text: item.text!.slice(0, 16) } : item)), "The long answer.", "killed while the chat was shortened");
	assert(landed[1]!.text!.length >= 80_000, "none of the long answer is missing");
	console.log("ok killed while the chat is shortened after the answer");

	// A folder under its name stands in for a file the disk doesn't give just now.
	const fileOf = (room: SizeLimitRoom) => path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`);
	const takeAway = (file: string) => { fs.renameSync(file, `${file}.away`); fs.mkdirSync(file); };
	const giveBack = (file: string) => { fs.rmdirSync(file); fs.renameSync(`${file}.away`, file); };
	const running = (room: SizeLimitRoom) => path.join(rooms.roomDir(room.id), "runtime", "turn-pieces", `${room.conversationId}.running.json`);
	const turnOf = (room: SizeLimitRoom, key: string) => threadOf(room).items.filter((item) => item.id === key || item.id.startsWith(`${key}-`));
	const slow = await rooms.room("Kept at the start");
	const atSlow = send(slow, "k_start", "word ".repeat(76_000));
	await shortening(atSlow);
	takeAway(fileOf(slow));
	await rooms.restart();
	await rooms.json(`/api/persistent-agents/${slow.id}/threads/${slow.conversationId}`).catch(() => undefined);
	giveBack(fileOf(slow));
	await rooms.json(`/api/persistent-agents/${slow.id}/threads/${slow.conversationId}`);
	assert(turnOf(slow, "k_start").filter((item) => item.kind === "assistant" && item.text!.startsWith("The long answer.")).length === 1, `the chat's file couldn't be read at the start: the answer is there after all: ${JSON.stringify(turnOf(slow, "k_start")).slice(0, 400)}`);
	console.log("ok the chat's file can't be read at the start");

	gateway.answerChars = 0;
	const away = await rooms.room("Kept while away");
	gateway.answerWith = "Ended while nobody looked.";
	gateway.chatDelayMs = 2_000;
	const before = gateway.requests.length;
	send(away, "k_away", "A question asked before leaving");
	await waitUntil(() => gateway.requests.length > before && fs.existsSync(running(away)), "the model is asked", 20_000);
	away.close();
	await new Promise((resolve) => setTimeout(resolve, 500));
	takeAway(fileOf(away));
	await new Promise((resolve) => setTimeout(resolve, 3_500));
	assert(fs.existsSync(running(away)), "the answer's own record stays until the chat has it");
	giveBack(fileOf(away));
	await waitUntil(() => turnOf(away, "k_away").some((item) => item.kind === "assistant"), "the answer lands once the chat's file can be read", 15_000);
	whole(turnOf(away, "k_away"), "Ended while nobody looked.", "ended while the chat's file couldn't be read");
	await waitUntil(() => !fs.existsSync(running(away)), "then its record goes", 5_000);
	console.log("ok the chat's file can't be read as the answer ends");

	const third = await rooms.room("Cut answer");
	gateway.chatDelayMs = 20_000;
	const asked = gateway.requests.length;
	send(third, "k_cut", "A question nobody answers");
	await waitUntil(() => gateway.requests.length > asked, "the model is asked", 20_000);
	const line = await killed(third, "k_cut");
	assert(line.map((item) => item.kind).join() === "user,system" && line[1]!.text === STOP_CUT_ANSWER_SENTENCE, `a cut answer says so: ${JSON.stringify(line)}`);
	console.log("ok killed in the middle of an answer");
} catch (error) {
	failed = true;
	console.error(error);
} finally {
	await rooms.close();
}
process.exit(failed ? 1 : 0);
