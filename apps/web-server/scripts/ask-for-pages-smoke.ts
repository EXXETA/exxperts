// One question for all the websites a chat answer needs (ask-for-pages.ts), at the tool and the hook on fetch_url: a page that
// needs a yes is first told to ask for all of them; a yes opens what the card showed and ends with the answer; a no covers every
// site on it; anything that wasn't on it asks again; a phone's yes doesn't last; and a model that never asks for all at once
// gets a card for each page, or one for those it opens in the same message.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EXXETA_PERSISTENT_AGENTS_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-for-pages-"));
const { askForAllFirst, createChatAskToOpenTool, refusedInAnswer, refuseInAnswer } = await import("../src/ask-for-pages.js");
const { createRoomWebReaderExtension } = await import("../src/room-web-reader.js");
const { AnswerSites, readAlsoAllowed } = await import("../src/room-box/also-allowed.js");
const { QuestionDeclined } = await import("../src/web-ui-context.js");
const { NOBODY_TO_OPEN_PAGE } = await import("../src/room-box/card-text.js");

const row = (text: string) => console.log(`✓ ${text}`);
type Reply = "once" | "room" | "decline" | "phone" | "written" | "stopped";
let rooms = 0;

/** A room with an answer under way: what the model is told, and the cards the person sees. */
function chat(options: { said?: string; free?: () => boolean; nobody?: boolean } = {}) {
	const roomId = `asks-${++rooms}`;
	const cards: string[][] = [];
	let reply: Reply = "once";
	let answer = new AnswerSites();
	const branch: any[] = [{ id: "u", type: "message", message: { role: "user", content: options.said ?? "Compare ten programs for invoices." } }];
	const questions = {
		canAsk: () => !options.nobody,
		askSite: async (card: { address: string; others?: string[] }, apply: (choice: "once" | "room", by: "computer" | "phone") => unknown) => {
			cards.push([card.address, ...(card.others ?? [])]);
			if (reply === "written") throw new QuestionDeclined("The person wrote instead.");
			if (reply === "stopped") throw new Error("Stopped.");
			if (reply === "decline") return { choice: "decline" as const, answeredBy: "computer" as const };
			const by = reply === "phone" ? "phone" as const : "computer" as const;
			return { choice: apply(reply === "once" ? "once" : "room", by) as "once" | "room", answeredBy: by };
		},
	};
	const free = options.free ?? (() => false);
	const handlers: Record<string, (event: any, ctx: any) => any> = {};
	createRoomWebReaderExtension({ roomId, questions: questions as any, answer: () => answer, free, refused: () => refusedInAnswer(answer), askFirst: (now) => askForAllFirst(answer, now), together: (pages) => refuseInAnswer(answer, pages) })({ on: (event: string, handler: any) => { handlers[event] = handler; } } as any);
	const tool = createChatAskToOpenTool({ roomId, questions: questions as any, answer: () => answer, free, carries: undefined });
	const ctx = { sessionManager: { getBranch: () => branch } };
	let messages = 0;
	/** The model opens these pages in one message: "opens", or what it is told instead. */
	const open = async (...addresses: string[]): Promise<string[]> => {
		const message = `a${++messages}`;
		branch.push({ id: message, type: "message", message: { role: "assistant", content: addresses.map((url, at) => ({ type: "toolCall", id: `${message}-${at}`, name: "fetch_url", arguments: { url } })) } });
		const told: string[] = [];
		for (const [at, url] of addresses.entries()) told.push((await handlers.tool_call!({ toolName: "fetch_url", toolCallId: `${message}-${at}`, input: { url } }, ctx))?.reason ?? "opens");
		return told;
	};
	return {
		cards, open,
		replies: (next: Reply) => { reply = next; },
		askFor: async (...addresses: string[]) => ((await tool.execute("ask", { addresses } as any, undefined, undefined, ctx as any)).content[0] as { text: string }).text,
		nextAnswer: () => { answer.end(); answer = new AnswerSites(); handlers.agent_start!({}, {}); },
		allowed: () => readAlsoAllowed(roomId).sites.map(({ host }) => host),
	};
}
const TEN = Array.from({ length: 10 }, (_, at) => `https://program${at + 1}.example/pricing`);
const NOT_YET = /^Not opened yet: .*ask_to_open/, SAID_NO = /declined opening/;

{
	const room = chat();
	assert.match((await room.open(TEN[0]!))[0]!, NOT_YET);
	assert.deepEqual(room.cards, [], "the first page alone asks nobody");
	const told = await room.askFor(...TEN, TEN[0]!, "http://192.168.1.1/admin", "nonsense");
	assert.deepEqual(room.cards, [TEN], "one card with every address whole, none twice, and none that nobody may open");
	assert.match(told, /You may open these now[\s\S]*program10[\s\S]*can't be opened:\n- http:\/\/192\.168\.1\.1\/admin/);
	for (const page of TEN) assert.deepEqual(await room.open(page), ["opens"]);
	assert.deepEqual(await room.open("https://program4.example/about"), ["opens"], "a yes is for the site, as a single page's is");
	assert.equal(room.cards.length, 1);
	assert.deepEqual(await room.open("https://other.example/"), ["opens"]);
	assert.deepEqual(room.cards[1], ["https://other.example/"], "a site that wasn't on the card asks");
	assert.match((await room.open("https://program4.example:8443/"))[0]!, NOT_YET, "nor is another port of the same name");
	assert.equal(room.cards.length, 2);
	assert.deepEqual(room.allowed(), [], "nothing of it is on the room's list");
	room.nextAnswer();
	assert.match((await room.open(TEN[0]!))[0]!, NOT_YET, "the next answer asks again");
	assert.deepEqual(await room.open(TEN[0]!), ["opens"]);
	assert.deepEqual(room.cards.at(-1), [TEN[0]], "only this page: asked for once more it gets a card of its own");
	row("one card for ten sites, each address whole; the yes ends with the answer, and a site that wasn't on it asks");
}
{
	const room = chat();
	room.replies("decline");
	assert.match(await room.askFor(...TEN.slice(0, 3)), /said no to these/);
	for (const page of [TEN[1]!, "https://program2.example/another", "https://www.program3.example/"]) assert.match((await room.open(page))[0]!, SAID_NO, page);
	assert.match(await room.askFor(TEN[0]!, "https://program1.example/again"), /said no to these/);
	assert.equal(room.cards.length, 1, "one no is a no to all three, however they are asked for");
	room.replies("written");
	assert.match(await room.askFor(TEN[4]!, TEN[5]!), /said no to these/, "a message written instead is a no");
	assert.match((await room.open("https://program6.example/x"))[0]!, SAID_NO);
	room.replies("stopped");
	await assert.rejects(room.askFor(TEN[6]!, TEN[7]!), /Stopped/);
	room.nextAnswer();
	room.replies("once");
	assert.match(await room.askFor(...TEN.slice(0, 3)), /You may open these now/, "the person can be asked again in the next answer");
	row("a no covers every site on the card for the whole answer, a message instead is a no, and a stop is none");
}
{
	const room = chat();
	room.replies("phone");
	assert.match(await room.askFor(TEN[0]!, TEN[1]!), /You may open these now/);
	assert.deepEqual(room.allowed(), [], "a phone's yes for the room holds for this answer alone");
	room.replies("room");
	await room.askFor(TEN[2]!, TEN[3]!);
	assert.deepEqual(room.allowed(), ["program3.example", "program4.example"], "from the computer it is for the room, and for what the card showed");
	room.nextAnswer();
	assert.deepEqual(await room.open(TEN[2]!, TEN[3]!), ["opens", "opens"]);
	row("only the computer's yes for the room lasts");
}
{
	const room = chat();
	assert.ok((await room.open(...TEN.slice(0, 4))).every((told) => NOT_YET.test(told)), "each page of the message is told the same");
	assert.deepEqual(await room.open(...TEN.slice(0, 4), "http://10.0.0.1/"), ["opens", "opens", "opens", "opens", (await room.open("http://10.0.0.1/"))[0]]);
	assert.deepEqual(room.cards, [TEN.slice(0, 4)], "opened again together, they share one card");
	room.replies("decline");
	assert.match((await room.open(TEN[4]!, TEN[5]!))[0]!, NOT_YET, "more sites after a card: told once more");
	const no = await room.open(TEN[4]!, TEN[5]!);
	assert.ok(no.every((told) => SAID_NO.test(told)));
	assert.match((await room.open("https://program6.example/variant"))[0]!, SAID_NO);
	assert.equal(room.cards.length, 2);
	row("pages opened in one message share one card, and a no to it covers all of them");
}
{
	const room = chat();
	const told: string[] = [];
	for (const page of TEN.slice(0, 5)) {
		let now = (await room.open(page))[0]!;
		if (NOT_YET.test(now)) { told.push(page); now = (await room.open(page))[0]!; }
		assert.equal(now, "opens");
	}
	assert.deepEqual(told, TEN.slice(0, 2), "it is told twice at most");
	assert.equal(room.cards.length, 5, "then each page has its card, and nothing opened without one");
	room.nextAnswer();
	for (let at = 0; at < 4; at += 1) await room.askFor(`https://loop${at}.example/`);
	assert.match(await room.askFor("https://loop9.example/"), /asked several times in this answer/);
	assert.equal(room.cards.length, 9);
	row("a model that never asks for all at once gets a card for each page, and one that never stops asking is stopped");
}
{
	const named = chat({ said: `Compare ${TEN[0]} with program2.example please` });
	assert.deepEqual(await named.open(TEN[0]!, TEN[1]!), ["opens", "opens"]);
	assert.match(await named.askFor(TEN[0]!, TEN[1]!), /You may open these now/);
	assert.deepEqual(named.cards, [], "what the person named asks nothing");
	const auto = chat({ free: () => true });
	assert.deepEqual(await auto.open(...TEN), TEN.map(() => "opens"));
	assert.match(await auto.askFor(...TEN), /You may open these now/);
	assert.deepEqual(auto.cards, []);
	const nobody = chat({ nobody: true });
	assert.ok((await nobody.askFor(TEN[0]!)).includes(NOBODY_TO_OPEN_PAGE));
	assert.deepEqual(await nobody.open(TEN[0]!), [NOBODY_TO_OPEN_PAGE]);
	row("pages the person named and a room on Auto ask nothing, and with nobody there nothing opens");
}
console.log("ask for pages smoke passed");
process.exit(0);
