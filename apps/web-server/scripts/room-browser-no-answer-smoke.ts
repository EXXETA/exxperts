// A website that never answers, or a page whose script never ends, doesn't keep a room waiting for good: the step ends
// after a while with words the room can go on from, the next page opens as ever, and Stop is heard at once. What waits
// for the person's yes is never given up, however long they take.
//
// Run: node scripts/run-smokes.mjs room-browser-no-answer
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
// 40 seconds become 5, 50 become about 6.
process.env.EXXPERTS_TEST_PAGE_ANSWERS_SPEEDUP = "8";
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createRoomBrowserTool } = await import("../src/room-browser/browser-tool.js");
const { closeRoomBrowsers, roomBrowser } = await import("../src/room-browser/room-browser.js");
const { playKeyStore } = await import("../src/room-browser/sign-ins.js");
const { playedKeyStore } = await import("./played-key-store.js");
playKeyStore(playedKeyStore().options);
const row = (text: string) => console.log(`✓ ${text}`);

const PERSON_TAKES_MS = 9_000;
const orders: string[] = [];
const site = http.createServer((request, response) => {
	if (request.url === "/never") return;
	if (request.method === "POST") orders.push(request.url!);
	response.setHeader("content-type", "text/html");
	response.end(request.url === "/busy" ? "<title>Prices</title><h1>Prices</h1><script>setTimeout(() => { for (;;); }, 200)</script>" : request.url === "/order" ? "<title>Thanks</title><h1>Your order is in</h1>"
		: `<title>Shop</title><h1>Shop</h1><p>Open from 9 to 21</p><a href="/never">Prices</a><button onclick="for (;;);">Count</button><form method="post" action="/order"><button>Place order</button></form>`);
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const shop = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;

try {
	const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Shopper", userName: "Robin", preferredUserAddress: "Robin" }).agent;
	const said = `Look at ${shop} and place the order`;
	const tool = createRoomBrowserTool({
		roomId: agentId, conversationId: "c", free: () => true,
		questions: {
			canAsk: () => true,
			askSite: async (_card, apply) => ({ choice: await apply("once", "computer") as "once" }),
			askConnector: async (_card, apply) => {
				await new Promise((resolve) => setTimeout(resolve, PERSON_TAKES_MS));
				return await apply("once", "computer") as "once";
			},
		},
	});
	const branch = { sessionManager: { getBranch: () => [{ type: "message", message: { role: "user", content: said } }] } };
	/** One call of the room: its words, or why it failed, and how long it took. */
	const step = async (args: Record<string, unknown>, stopAfter?: number) => {
		const from = Date.now(), stop = new AbortController();
		if (stopAfter !== undefined) setTimeout(() => stop.abort(), stopAfter);
		let late: ReturnType<typeof setTimeout> | undefined;
		const text = await Promise.race([
			(tool as any).execute("t", args, stop.signal, undefined, branch).then((done: any) => done.content[0].text as string, (error: Error) => `failed: ${error.message}`),
			new Promise<string>((resolve) => { late = setTimeout(() => resolve("NEVER CAME BACK"), 45_000); }),
		]);
		clearTimeout(late);
		return { text, took: Date.now() - from };
	};
	const refOf = (text: string, name: string) => text.split("\n").find((line) => line.includes(`"${name}"`))?.match(/\[ref=([^\]]+)\]/)?.[1] ?? assert.fail(`${name} is on the page: ${text}`);

	const first = await step({ action: "open", url: shop });
	const link = await step({ action: "click", ref: refOf(first.text, "Prices") });
	assert.ok(link.text.includes("Open from 9 to 21") || link.text.includes("same as before"), link.text);
	assert.ok(link.took < 20_000, `${link.took} ms`);
	row(`a link to a page that never comes: the room has its page back after ${Math.round(link.took / 1000)} s`);

	const again = await step({ action: "open", url: shop });
	const busy = await step({ action: "click", ref: refOf(again.text, "Count") });
	assert.match(busy.text, /^failed: .*stopped answering, so its page was closed/);
	assert.ok(busy.took < 25_000, `${busy.took} ms`);
	const anew = await step({ action: "open", url: shop });
	assert.ok(anew.text.includes("Open from 9 to 21"), anew.text);
	row(`a page whose script never ends is closed after ${Math.round(busy.took / 1000)} s, the room is told, and the next page opens`);

	const stopped = await step({ action: "click", ref: refOf(anew.text, "Count") }, 1_000);
	assert.ok(stopped.text !== "NEVER CAME BACK" && stopped.took < 9_000, `${stopped.took} ms: ${stopped.text}`);
	row(`Stop ends a step on such a page after ${Math.round(stopped.took / 1000)} s`);

	const form = await step({ action: "open", url: shop });
	const order = await step({ action: "click", ref: refOf(form.text, "Place order") });
	assert.ok(order.took > PERSON_TAKES_MS, "the person was asked");
	assert.ok(order.text.includes("Your order is in"), order.text);
	assert.deepEqual(orders, ["/order"]);
	row("a yes that takes longer than any of that still sends the order, once");

	const from = Date.now();
	assert.deepEqual(await roomBrowser(agentId).readAside(`${shop}busy`), { failed: "the page stopped answering" });
	const took = Date.now() - from;
	assert.ok(took < 20_000, `${took} ms`);
	const next = await roomBrowser(agentId).readAside(shop);
	assert.ok("text" in next && next.text.includes("Open from 9 to 21"), JSON.stringify(next));
	assert.ok((await step({ action: "look" })).text.includes("Your order is in"), "the page on screen is still there");
	row(`a watched page whose script never ends is given up after ${Math.round(took / 1000)} s, and the next one is read`);
	console.log("room-browser-no-answer-smoke: OK");
} finally {
	await closeRoomBrowsers();
	site.close();
	site.closeAllConnections();
}
process.exit(0);
