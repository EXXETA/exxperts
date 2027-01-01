// Pages in the person's own network, as they are used (company-pages-smoke has the hostile ones): a sign-in on the web that
// comes back, links to the web, what the room may do there and when, a name that leads elsewhere in the middle of a page,
// and sign-ins that are kept apart and go with the address.
import assert from "node:assert/strict";

import { allowCompany, closeAll, companyAnswer, computer, createRoomBrowserTool, inFront, keptSites, network, open, OTHER, readSignIns, roomBrowser, roomId, shownCompany, takeBackCompany, THERE } from "./made-up-company.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);

let ok = false;
try {
	for (const address of [THERE, OTHER]) assert.equal(await allowCompany(roomId, `${address}/`), null);

	// ── Signing in ──
	assert.equal(await open(`${THERE}/hours`), null);
	await waitUntil(async () => /38/.test(await inFront().locator("h1").textContent().catch(() => "") ?? ""), "the sign-in page on the web leads back");
	row("a sign-in page on the web that has to come back does");

	// ── Links to the web ──
	await open(`${THERE}/`);
	const companys = () => roomBrowser(roomId).tabs().filter((tab) => tab.company).length, before = companys(), front = roomBrowser(roomId).tab!;
	for (const [link, at] of [["#out", "/article"], ["#new", "/other"]] as const) {
		await roomBrowser(roomId).switchTo(front);
		await inFront().locator(link).click();
		await waitUntil(() => roomBrowser(roomId).address === `http://evil.example${at}` && !roomBrowser(roomId).showsCompany(), `${link} opens on the web's side`);
		await waitUntil(() => companys() === before, "and leaves no empty window");
	}
	await roomBrowser(roomId).switchTo(front);
	assert.equal(await inFront().evaluate((to) => fetch(to).then((answer) => answer.status, () => 0), `${THERE}/own-after`), 200, "the page it stood on goes on as before");
	row("a link to the web opens on the web's side");

	// ── The room ──
	let there = true;
	const tool = (atComputer?: () => boolean) => createRoomBrowserTool({ roomId, conversationId: "c", questions: null, free: () => true, ...(atComputer ? { atComputer } : {}) });
	const branch = (words: string) => ({ sessionManager: { getBranch: () => (words ? [{ type: "message", message: { role: "user", content: [{ type: "text", text: words }] } }] : []) } });
	const use = async (of: ReturnType<typeof tool>, params: Record<string, unknown>, words = "Read my hours"): Promise<string> => (await of.execute("call", params as never, undefined, undefined, branch(words) as never)).content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	const chat = tool(() => there), alone = tool();
	roomBrowser(roomId).giveBack();
	assert.match(await use(chat, { action: "open", url: `${THERE}/hours` }), /Your hours: 38/);
	for (const params of [{ action: "look" }, { action: "see" }, { action: "open", url: `${THERE}/hours` }, { action: "open", urls: [`${THERE}/hours`, "http://evil.example/"] }, { action: "click", target: "Send hours" }, { action: "steps", steps: [{ action: "click", target: "Send hours" }] }, { action: "tab", tab: roomBrowser(roomId).tab }]) {
		await assert.rejects(use(alone, params), /own network/, `unattended: ${JSON.stringify(params)}`);
	}
	await assert.rejects(use(chat, { action: "look" }, ""), /own network/, "an answer that nobody's words began");
	await assert.rejects(use(chat, { action: "watch", url: `${THERE}/hours`, task: "Tell me" }), /can't be watched/);
	there = false;
	await assert.rejects(use(chat, { action: "look" }), /own network/, "from a phone");
	there = true;
	await assert.rejects(use(chat, { action: "open", url: "http://printer.firma.internal/" }), /only they can/);
	assert.match(await use(alone, { action: "open", url: "http://evil.example/" }), /On the web/);
	const listed = [await use(alone, { action: "look" }), await use(alone, { action: "tab", tab: 99 }).catch((error: Error) => error.message)];
	for (const list of listed) {
		assert.match(list, /abs: .*a page in the user's own network/);
		assert.doesNotMatch(list, /intranet/, "nor is its address told in the list of the tabs");
	}
	assert.match(await use(chat, { action: "look" }), /^Tabs: .*intranet\/hours/, "while they write it is");
	assert.match(String((await roomBrowser(roomId).readAside(`${THERE}/hours`) as { failed?: string }).failed), /didn't open/, "a watch");
	row("the room reads it while the person writes at the computer, and never by itself or from a phone");

	// ── What the app does by itself once a step or an answer has ended ──
	const saidNo = (host: string) => network.heard.includes(`GET ${host}/own-said-no`);
	await use(chat, { action: "open", url: "http://evil.example/film" }, "Open http://evil.example/film");
	const rested = Date.now();
	roomBrowser(roomId).rests();
	await waitUntil(() => saidNo("evil.example"), "on the web a notice the room left gets its no");
	const took = Date.now() - rested;
	assert.match(await use(chat, { action: "open", url: `${THERE}/film` }), /There is a film on this page/);
	const besides = await use(alone, { action: "how_to" }).catch((error: Error) => error.message);
	assert.doesNotMatch(besides, /film on this page|intranet/, "a step beside the page tells nothing of it");
	roomBrowser(roomId).rests();
	await new Promise((resolve) => setTimeout(resolve, took + 1_000));
	assert.equal(saidNo("intranet"), false, "and here nothing is pressed");
	row("once they are gone the app tells the room nothing of the page and presses nothing on it");

	// ── Leading elsewhere ──
	await open(`${THERE}/`);
	for (const [name, address] of [["the web", "93.184.216.34"], ["this computer", "127.0.0.1"], ["another network", "10.99.0.5"]] as const) {
		network.set({ intranet: [address] });
		network.dialled();
		const answered = await inFront().evaluate((to) => fetch(to).then((answer) => answer.status, () => 0), `${THERE}/own-${address}`);
		assert.ok([0, 502].includes(answered) && !network.heard.includes(`GET intranet/own-${address}`), name);
		assert.deepEqual(network.dialled(), [], `${name}: nothing was dialled`);
	}
	assert.deepEqual(await companyAnswer(roomId, computer, `${THERE}/`), { offer: { host: "intranet", address: `${THERE}/`, moved: true } }, "and in another network they are asked again");
	network.set({ intranet: [] });
	assert.match(JSON.stringify(await companyAnswer(roomId, computer, `${THERE}/`)), /VPN/);
	network.set({ intranet: ["10.77.0.5"] });
	row("a name that leads elsewhere now is dialled no more, in the middle of a page too");

	// ── Kept, and taken back ──
	await roomBrowser(roomId).close();
	const [web, company] = [await readSignIns(roomId), await readSignIns(roomId, "company")].map((kept) => (kept === "closed" ? [] : kept?.cookies ?? []).map((cookie) => cookie.domain));
	assert.deepEqual([web.some((domain) => /intranet|login/.test(String(domain))), company.includes("intranet"), company.includes("login.example")], [false, true, true]);
	assert.ok((await keptSites(roomId)).includes("intranet"));
	assert.equal(await open(`${THERE}/hours`), null);
	assert.match(await inFront().locator("h1").textContent() ?? "", /38/, "still signed in after the browser closed");
	await takeBackCompany(roomId, "intranet:443");
	assert.deepEqual([shownCompany(roomId).map(({ host }) => host), roomBrowser(roomId).tabs()], [["zeit.andere.example"], []]);
	assert.equal(await readSignIns(roomId, "company"), undefined, "nothing is kept, the shared sign-in page's neither, while another address stays allowed");
	assert.match(String(await open(`${THERE}/hours`)), /only they can/);
	assert.equal(await allowCompany(roomId, `${THERE}/`), null);
	assert.equal(await open(`${THERE}/hours`), null);
	await takeBackCompany(roomId, "zeit.andere.example:443");
	assert.equal(await open(`${THERE}/hours`), null);
	const atWork = roomBrowser(roomId).tabs().length;
	// Another window still lists it and takes it back once more.
	await takeBackCompany(roomId, "zeit.andere.example:443");
	assert.equal(roomBrowser(roomId).tabs().length, atWork, "a page that is still allowed stays open");
	await takeBackCompany(roomId, "intranet:443");
	assert.equal(await readSignIns(roomId, "company"), undefined);
	row("its sign-ins are kept apart from the web's, and go with the address");
	ok = true;
} finally {
	await closeAll();
}
if (ok) console.log("company pages room smoke passed");
