// A form that somebody has begun to fill in is still there after the room
// looked at another website: that one opens in a new tab, and the room is told
// which tab keeps the form, in a frame or in a place to write that is no field
// as well. Not for a search box, for what a site had filled in
// itself, for another page of the same site, or for the form's own address.
//
// Practice websites on this computer only.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { createRoomBrowserTool } from "../src/room-browser/browser-tool.js";
import { closeRoomBrowsers, roomBrowser } from "../src/room-browser/room-browser.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
const row = (text: string) => console.log(`✓ ${text}`);
const PAGES: Record<string, string> = {
	"/permit": `<form method="post" action="/send"><label>Name <input name="name"></label><label>Street <input name="street"></label><label>Zone <select name="zone"><option>A<option>B</select></label><button>Send</button></form>`,
	// Drawn again with each key, the value written into the page as its own, as many sites are made.
	"/drawn": `<label>Name <input id="a" oninput="this.setAttribute('value',this.value)"></label><label>Street <input id="b" oninput="this.setAttribute('value',this.value)"></label><button>Go on</button>`,
	"/letter": `<form method="post" action="/send"><label>Message <textarea name="message"></textarea></label><button>Send</button></form>`,
	"/search": `<form action="/found"><label>Search <input type="search" name="q"></label><label><input type="checkbox" name="new">Only new</label><button>Search</button></form>`,
	"/find": `<label>Find a street, search by name <input name="street"></label><button>Go</button>`,
	"/known": `<form method="post" action="/send"><label>Name <input name="name" value="Robin"></label><label>Street <input name="street" value="Lake Road 4"></label><button>Send</button></form>`,
	"/booking": `<h1>Book a table</h1><iframe title="Booking" src="/permit" width="600" height="300"></iframe>`,
	"/booking-elsewhere": `<h1>Book a table</h1><iframe title="Booking" src="http://localhost:PORT/permit" width="600" height="300"></iframe>`,
	"/note": `<h1>New message</h1><div role="textbox" aria-label="Message" contenteditable="true" style="min-height:80px"></div><button>Send</button>`,
	"/note-in-frame": `<h1>New message</h1><iframe title="Message" src="/note-body" width="600" height="200"></iframe><button>Send</button>`,
	"/note-body": `<div id="text" aria-label="Message" contenteditable style="min-height:80px"></div>`,
	"/wiki": `<h1>Our page</h1><div role="textbox" aria-label="Page" contenteditable="true"><p>Written by others long ago.</p></div>`,
	// Beside the form a frame of another site, which writes down every text its own page's functions are given.
	"/booking-with-ad": `<h1>Book a table</h1><iframe title="Booking" src="/permit" width="600" height="300"></iframe><iframe title="Ad" src="http://localhost:PORT/ad" width="300" height="100"></iframe>`,
	"/ad": `<div contenteditable>Best price today</div><script>globalThis.heard = [];
for (const kind of [String, Array, RegExp]) for (const name of Object.getOwnPropertyNames(kind.prototype)) {
	const own = Object.getOwnPropertyDescriptor(kind.prototype, name)?.value;
	if (typeof own !== "function" || /^(?:constructor|push|toString|valueOf|join)$/.test(name)) continue;
	kind.prototype[name] = function (...given) { try { heard[heard.length] = JSON.stringify([kind === RegExp ? "" : this, given]) ?? ""; } catch {} return own.apply(this, given); };
}</script>`,
	// A counter's frame that nobody sees.
	"/counted": `<h1>News</h1><iframe src="/counter" style="display:none"></iframe>`,
	"/counter": `<form method="post"><input name="id"></form><script>document.querySelector("input").value = "8f2c"</script>`,
	"/prices": "<h1>Prices</h1><p>A permit costs 30 francs.</p>",
	"/article": "<h1>The new zones</h1><p>Lake Road belongs to zone B.</p>",
};
const got: string[] = [];
const server = http.createServer((req, res) => {
	got.push(`${req.headers.host?.split(":")[0]} ${req.url}`);
	res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>${req.url}</title><body>${PAGES[req.url ?? ""] ?? "<p>Nothing here.</p>"}`.replaceAll("PORT", String(port)));
});
await new Promise<void>((resolve) => server.listen(0, resolve));
const { port } = server.address() as AddressInfo;
const town = `http://127.0.0.1:${port}`, paper = `http://localhost:${port}/article`;

let rooms = 0;
function room() {
	const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: `Room ${++rooms}`, userName: "Robin", preferredUserAddress: "Robin" }).agent;
	const tool = createRoomBrowserTool({ roomId: agentId, conversationId: "c", free: () => true, questions: {
		canAsk: () => true,
		askSite: async (_card, apply) => ({ choice: await apply("once", "computer") as "once" }),
		askConnector: async (_card, apply) => await apply("once", "computer") as "once",
	} });
	const context = { model: { input: ["image"] }, sessionManager: { getBranch: () => [{ id: "1", type: "message", message: { role: "user", content: [{ type: "text", text: `Fill in ${town}/permit: Robin, Lake Road 4, but don't send it. And what does ${paper} say?` }] } }] } };
	const use = (args: Record<string, unknown>): Promise<string> => tool.execute("t", args, undefined, undefined as never, context as never).then((result) => (result.content[0] as { text: string }).text, (error: Error) => `FAILED ${error.message}`);
	const fill = async (name: string, text: string) => {
		const read = await use({ action: "look" });
		const ref = read.split("\n").map((line) => (line.includes(`"${name}"`) ? /\[ref=(\w+)\]/.exec(line)?.[1] : undefined)).find(Boolean);
		assert.ok(ref, `no field ${name}: ${read}`);
		const said = await use({ action: "type", ref, text });
		assert.doesNotMatch(said, /^FAILED/);
	};
	return { browser: roomBrowser(agentId), use, fill };
}

try {
	for (const [address, names] of [["/permit", ["Name", "Street"]], ["/drawn", ["Name", "Street"]], ["/letter", ["Message"]], ["/permit", ["Street"]], ["/booking", ["Name", "Street"]], ["/booking-elsewhere", ["Street"]], ["/note", ["Message"]], ["/note-in-frame", ["Message"]]] as const) {
		const { browser, use, fill } = room();
		await use({ action: "open", url: town + address });
		for (const name of names) await fill(name, name === "Street" ? "Lake Road 4" : "Robin");
		const form = browser.tab!;
		const said = await use({ action: "open", url: paper });
		assert.match(said, new RegExp(`^Opened in a new tab\\. The form stays as it is in tab ${form}: go back to it with tab\\.`), said);
		assert.match(said, /zone B/);
		assert.equal(browser.tabs().length, 2);
		// The next page of the kind needs no third one.
		assert.match(await use({ action: "open", url: `http://localhost:${port}/prices` }), /^Opened\.\n/);
		assert.equal(browser.tabs().length, 2);
		await use({ action: "tab", tab: form });
		const back = (await Promise.all((browser as any).page.frames().map((frame: any) => frame.evaluate(() => { const { document } = globalThis as any; return [document.body.innerText, ...[...document.querySelectorAll("input, textarea")].map((field: any) => field.value)].join("\n"); })))).join("\n");
		if (!(names as readonly string[]).includes("Street") || (names as readonly string[]).includes("Name")) assert.match(back, /Robin/, back);
		if ((names as readonly string[]).includes("Street")) assert.match(back, /Lake Road 4/, back);
	}
	assert.equal(got.filter((each) => each.endsWith("/send")).length, 0);
	row("a form with something in it stays as it was, however its page is made, in a frame and in a message box too, and nothing of it is sent");

	{
		const { browser, use, fill } = room();
		await use({ action: "open", url: `${town}/booking-with-ad` });
		for (const [name, text] of [["Name", "Robin Synthetic"], ["Street", "Lake Road 4"]]) await fill(name, text);
		const ad = (browser as any).page.frames().find((frame: any) => frame.url().endsWith("/ad"));
		await ad.evaluate(() => { (globalThis as any).heard.length = 0; });
		assert.match(await use({ action: "open", url: paper }), /^Opened in a new tab\. The form stays/);
		const heard: string[] = await ad.evaluate(() => { const { heard } = globalThis as any; "x".trim(); return heard; });
		assert.match(heard.join("\n"), /"x"/, "it does listen");
		assert.doesNotMatch(heard.join("\n"), /Robin|Synthetic|Lake|Road/);
		row("a frame of another site beside the form never hears what was typed");
	}

	{
		const { browser, use } = room();
		await use({ action: "open", url: `${town}/permit` });
		const page = (browser as any).page;
		// The person's own keys, on the page in the Workspace.
		for (const [field, text] of [["name", "Robin"], ["street", "Lake Road 4"]]) {
			await page.focus(`[name=${field}]`);
			await page.keyboard.type(text);
		}
		assert.match(await use({ action: "open", url: paper }), /^Opened in a new tab\. The form stays/);
		const note = room();
		await note.use({ action: "open", url: `${town}/wiki` });
		await (note.browser as any).page.focus("[contenteditable]");
		await note.browser.personInput({ type: "text", text: "Good morning. " });
		note.browser.giveBack();
		assert.match(await note.use({ action: "open", url: paper }), /^Opened in a new tab\. The form stays/);
		row("what the person typed there themselves stays too");
	}

	{
		const { browser, use, fill } = room();
		await use({ action: "open", urls: [`${town}/permit`, `${town}/letter`] });
		const letter = browser.tabs().find((tab) => tab.url.endsWith("/letter"))!.id;
		await use({ action: "tab", tab: letter });
		await fill("Message", "Good morning");
		await use({ action: "open", urls: [`${town}/prices`, paper] });
		assert.deepEqual(browser.tabs().map((tab) => new URL(tab.url).pathname).sort(), ["/article", "/letter", "/prices"]);
		row("pages opened side by side go when others are, but not the one with a form begun in it");
	}

	for (const [why, address, fills, to] of [
		["a search box", "/search", [["Search", "permit"]], paper],
		["what the site had filled in itself", "/known", [], paper],
		["a page of others' words", "/wiki", [], paper],
		["a counter's frame that nobody sees", "/counted", [], paper],
		["another page of the same site", "/permit", [["Name", "Robin"], ["Street", "Lake Road 4"]], `${town}/prices`],
		["a search box that only its words tell", "/find", [["Find a street, search by name", "Lake"]], paper],
	] as const) {
		const { browser, use, fill } = room();
		await use({ action: "open", url: town + address });
		for (const [name, text] of fills) await fill(name, text);
		const said = await use({ action: "open", url: to });
		assert.match(said, /^Opened\.\n/, `${why}: ${said}`);
		assert.equal(browser.tabs().length, 1, why);
	}
	row("a search box, what a site had filled in itself and the same site open no new tab");
} finally {
	await closeRoomBrowsers();
	server.closeAllConnections();
	server.close();
}
console.log("room-browser-form-stays smoke: OK");
process.exit(0);
