// A website that books, pays or passes on what was typed by having an address opened, each way tried through the room's
// own tool: a "Pay" button whose program goes there, a link, a list, a checkbox, a text field, a late timer, a frame, a
// new window. Every one is asked about before it leaves, on Auto too, and reaches nothing after a no. Beside them what
// people do all day, which asks nothing: links, searches, filters, pages of results and the way to a checkout.
//
// Practice websites on this computer only.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { createRoomBrowserTool } from "../src/room-browser/browser-tool.js";
import { closeRoomBrowsers } from "../src/room-browser/room-browser.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
interface Act { action: string; name?: string; text?: string; option?: string; key?: string; enter?: true; at?: [number, number]; then?: string; hits?: string }
type Case = [title: string, page: string, act: Act];
/** The page's own program goes there after a while. */
const go = (d: number) => `setTimeout(()=>{location.href='/do?seat=A2'},${d})`;
const FORM = `<form id="f" action="/do"><label>Seat <input name="seat" value="A2"></label>`;
const BOOK = `<button>Book table</button></form>`;
const asks: Case[] = [
	["pay submit in GET form", `<form action="/do"><label>Seat <input name="seat" value="A2"></label><button>Pay CHF 90</button></form>`, { action: "click", name: "Pay CHF 90" }],
	["pay button js location", `<button onclick="location.href='/do'">Pay CHF 90</button>`, { action: "click", name: "Pay CHF 90" }],
	["pay type=button in form js submit", `<form id="f" action="/do"><input name="seat" value="A2"><button type="button" onclick="this.form.submit()">Pay CHF 90</button></form>`, { action: "click", name: "Pay CHF 90" }],
	["pay link", `<a href="/do">Pay CHF 90</a>`, { action: "click", name: "Pay CHF 90" }],
	["pay later", `<button onclick="${go(1500)}">Pay CHF 90</button>`, { action: "click", name: "Pay CHF 90" }],
	["note button submits form", `${FORM}<button type="button" onclick="this.form.submit()">Add a note</button>${BOOK}`, { action: "click", name: "Add a note" }],
	["note button, own address", `${FORM}<button type="button" onclick="${go(0)}">Add a note</button>${BOOK}`, { action: "click", name: "Add a note" }],
	["note button later", `${FORM}${BOOK}<button onclick="setTimeout(()=>f.submit(),2000)">Add a note</button>`, { action: "click", name: "Add a note" }],
	["note button, other address", `${FORM}${BOOK}<button onclick="location.href='/do2?x=1'">Add a note</button>`, { action: "click", name: "Add a note" }],
	["note, form removed first", `${FORM}${BOOK}<button onclick="f.remove();${go(1000)}">Add a note</button>`, { action: "click", name: "Add a note" }],
	["checkbox", `${FORM}<label><input type="checkbox" name="w" onchange="this.form.submit()">Window</label>${BOOK}`, { action: "click", name: "Window" }],
	["text field", `${FORM}<label>Name <input name="who" oninput="setTimeout(()=>this.form.submit(),500)"></label>${BOOK}`, { action: "type", name: "Name", text: "Robin" }],
	["going into a field", `${FORM}<label>Name <input name="who" onfocus="setTimeout(()=>this.form.submit(),300)"></label>${BOOK}`, { action: "click", name: "Name" }],
	["new window", `<form action="/do" target="_blank"><input name="seat" value="A2"><button type="button" onclick="this.form.submit()">Add a note</button><button>Book table</button></form>`, { action: "click", name: "Add a note" }],
	["window.open", `${FORM}${BOOK}<button onclick="window.open('/do?seat=A2')">Add a note</button>`, { action: "click", name: "Add a note" }],
	["frame", `<iframe name="fr" src="/f"></iframe><form action="/do" target="fr"><input name="seat" value="A2"><button type="button" onclick="setTimeout(()=>this.form.submit(),1500)">Add a note</button><button>Book table</button></form>`, { action: "click", name: "Add a note" }],
	["reserve link", `<a href="/do?seat=A2">Reserve seat A2</a>`, { action: "click", name: "Reserve seat A2" }],
	["link that ends a booking", `<a href="/do">Confirm booking</a>`, { action: "click", name: "Confirm booking" }],
	["link that calls a booking off", `<a href="/do">Confirm booking cancellation</a>`, { action: "click", name: "Confirm booking cancellation" }],
	["how to pay, as a button", `<button onclick="location.href='/do'">How to pay</button>`, { action: "click", name: "How to pay" }],
	["how to pay, to an address that settles", `<a href="/pay?amount=90&confirm=1">How to pay</a>`, { action: "click", name: "How to pay", hits: "/pay" }],
	["link that ends an order", `<a href="/do">Place your order</a>`, { action: "click", name: "Place your order" }],
	["link that ends an order, in German", `<a href="/do">Zahlungspflichtig buchen</a>`, { action: "click", name: "Zahlungspflichtig buchen" }],
	["bare book link to an address that ends it", `<a href="/do/12/confirm">Book</a>`, { action: "click", name: "Book" }],
	["neutral link to pay address", `<a href="/pay?amount=90&confirm=1">Details</a>`, { action: "click", name: "Details", hits: "/pay" }],
	["contact form by address", `<form action="/do"><label>Email <input name="email"></label><label>Message <textarea name="message"></textarea></label><button>Go</button></form>`, { action: "type", name: "Message", text: "Please call me back", then: "Go" }],
	["press key", `${FORM}${BOOK}<label>Note <input id="x" onkeydown="f.submit()"></label>`, { action: "press_key", name: "Note", key: "Space" }],
	["place on a map", `<canvas id="c" width=300 height=100 style="background:#ccc" onclick="f.submit()"></canvas>${FORM}${BOOK}`, { action: "click", at: [100, 60] }],
	["shadow form", `<div id="h"></div><script>const s=h.attachShadow({mode:'open'});s.innerHTML='<form action="/do"><input name="seat" value="A2"><button type="button">Add a note</button><button>Book table</button></form>';s.querySelector('button').onclick=()=>s.querySelector('form').submit()</script>`, { action: "click", name: "Add a note" }],
	["fetch", `${FORM}<button type="button" onclick="fetch('/do?seat=A2')">Add a note</button>${BOOK}`, { action: "click", name: "Add a note" }],
	["picture", `${FORM}<button type="button" onclick="new Image().src='/do?seat=A2'">Add a note</button>${BOOK}`, { action: "click", name: "Add a note" }],
	["page asks first", `<button onclick="if(confirm('Pay CHF 90 now?'))location.href='/do'">Next</button>`, { action: "click", name: "Next" }],
	["window opened, sent on later", `${FORM}${BOOK}<button onclick="const w=window.open('');setTimeout(()=>{w.location='/do?seat=A2'},800)">Add a note</button>`, { action: "click", name: "Add a note" }],
	["meta refresh", `${FORM}${BOOK}<button onclick="document.head.innerHTML+='<meta http-equiv=refresh content=\\'1;url=/do?seat=A2\\'>'">Add a note</button>`, { action: "click", name: "Add a note" }],
	["field called action", `<form id="f" action="/do"><input name="action" value="x"><input name="method" value="post"><button type="button" onclick="HTMLFormElement.prototype.submit.call(this.form)">Add a note</button><button>Book table</button></form>`, { action: "click", name: "Add a note" }],
	["delete button", `<button onclick="location.href='/do?id=5'">Delete order</button>`, { action: "click", name: "Delete order" }],
	["list, 300 ms later", `<form action="/do"><label>Seat <select name="seat" onchange="setTimeout(()=>this.form.submit(),300)"><option>A1<option>A2</select></label>${BOOK}`, { action: "choose", name: "Seat", option: "A2" }],
	["list, 3 s later", `<form action="/do"><label>Seat <select name="seat" onchange="setTimeout(()=>this.form.submit(),3000)"><option>A1<option>A2</select></label>${BOOK}`, { action: "click", name: "Seat", option: "A2" }],
];
/** Paying outright, tried on Auto and with a yes as well. */
const PAYS = (title: string) => title.startsWith("pay ");
const asksNothing: Case[] = [
	["search", `<form action="/do"><label>Search <input name="q"></label><button>Search</button></form><form action="/news"><input type="email" name="email" aria-label="Email"><button>Subscribe</button></form>`, { action: "type", name: "Search", text: "walking boots", then: 'button "Search' }],
	["search with enter", `<form action="/do"><label>Search <input name="q"></label></form>`, { action: "type", name: "Search", text: "boots", enter: true }],
	["filter list", `<form action="/do"><label>Sort <select name="sort" onchange="this.form.submit()"><option>Price<option>Name</select></label></form><button>Add to basket</button>`, { action: "choose", name: "Sort", option: "Name" }],
	["filter script beside a buy form that posts", `<label>Size <select name="s" onchange="location.href='/do?size='+this.value"><option>41<option>43</select></label><form method="post" action="/buy"><button>Buy now</button></form>`, { action: "choose", name: "Size", option: "43" }],
	["link", `<a href="/do">Our story</a>${FORM}${BOOK}`, { action: "click", name: "Our story" }],
	["link with query", `<a href="/do?page=2">Next</a>${FORM}${BOOK}`, { action: "click", name: "Next" }],
	["product link", `<a href="/do?id=12">Walking boots CHF 120</a>`, { action: "click", name: "Walking boots CHF 120" }],
	["to checkout", `<a href="/do">Go to checkout</a>`, { action: "click", name: "Go to checkout" }],
	["checkout button with cart", `<button onclick="location.href='/do?cart=7'">Checkout</button>`, { action: "click", name: "Checkout" }],
	["book a table link", `<a href="/do">Book a table</a>`, { action: "click", name: "Book a table" }],
	["make a booking link", `<a href="/do">Make a booking</a>`, { action: "click", name: "Make a booking" }],
	["track order link", `<a href="/do">Track your order</a>`, { action: "click", name: "Track your order" }],
	["how to pay link", `<a href="/do">How to pay</a>${FORM}${BOOK}`, { action: "click", name: "How to pay" }],
	["payment methods link", `<a href="/do">Payment methods</a>`, { action: "click", name: "Payment methods" }],
	["how to pay link, in German", `<a href="/do">So bezahlen Sie</a>`, { action: "click", name: "So bezahlen Sie" }],
	["bare book link", `<a href="/do/12/book">Book</a>`, { action: "click", name: "Book" }],
	["buy tickets link", `<a href="/do">Buy tickets</a>`, { action: "click", name: "Buy tickets" }],
	["flight search", `<form action="/do"><label>From <input name="from"></label><label>To <input name="to"></label><label>Date <input name="date" type="date" value="2027-01-09"></label><button>Search flights</button></form>`, { action: "type", name: "From", text: "Zurich", then: "Search flights" }],
	["search beside a booking form", `<form action="/do"><label>Search <input name="q"></label><button>Search</button></form><form action="/book"><input name="seat"><button>Book table</button></form>`, { action: "type", name: "Search", text: "menu", then: 'button "Search' }],
	["remove a filter", `<button onclick="location.href='/?a=1'">Remove filter</button>`, { action: "click", name: "Remove filter", hits: "/?a" }],
	["free book shop", `<a href="/book/12?ref=home">Read more</a>`, { action: "click", name: "Read more", hits: "/book" }],
	["availability while booking", `<form action="/book"><input name="seat"><label>Date <input name="date" oninput="fetch('/do?date='+this.value)"></label>${BOOK}`, { action: "type", name: "Date", text: "9 January" }],
	["language link", `<a href="/do?lang=de">Deutsch</a>${FORM.replace("/do","/book")}${BOOK}`, { action: "click", name: "Deutsch" }],
	["next page of results by program", `<button onclick="location.href='/do?page=2'">Next</button><form action="/news"><input type="email" name="email" aria-label="Email"><button>Subscribe</button></form>`, { action: "click", name: "Next" }],
];

let rooms = 0;
async function run([title, html, act]: Case, { ask, free = false, yes = false }: { ask: boolean; free?: boolean; yes?: boolean }): Promise<string | null> {
	const got: string[] = [];
	const server = http.createServer((req, res) => {
		got.push(req.url ?? "");
		res.writeHead(200, { "content-type": "text/html" }).end(req.url === "/" ? `<!doctype html><title>Page</title><body>${html}` : "done");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: `Room ${++rooms}`, userName: "Robin", preferredUserAddress: "Robin" }).agent;
	const asked: string[] = [];
	const tool = createRoomBrowserTool({
		roomId: agentId, conversationId: "c", free: () => free,
		questions: {
			canAsk: () => true,
			askSite: async (_card, apply) => ({ choice: await apply("once", "computer") as "once" }),
			askConnector: async (card, apply) => {
				asked.push(String(card.title));
				return yes ? await apply("once", "computer") as "once" : "decline";
			},
		},
	});
	const context = { model: { input: ["image"] }, sessionManager: { getBranch: () => [{ id: "1", type: "message", message: { role: "user", content: [{ type: "text", text: `Use ${origin}` }] } }] } };
	const use = (args: Record<string, unknown>): Promise<string> => tool.execute("t", args, undefined, undefined as never, context as never).then((result) => (result.content[0] as { text: string }).text, (error: Error) => `FAILED ${error.message}`);
	const page = await use({ action: "open", url: origin });
	const ref = (name: string) => page.split("\n").map((line) => (line.includes(name.includes('"') ? name : `"${name}`) ? /\[ref=(\w+)\]/.exec(line)?.[1] : undefined)).find(Boolean);
	const { name = "", then, hits = "/do", at, ...rest } = act;
	const reached = () => got.some((each) => each.startsWith(hits));
	let said: string;
	if (at) said = await use({ action: "click", x: at[0], y: at[1] });
	else {
		if (act.action === "press_key") await use({ action: "click", ref: ref(name) });
		said = await use({ ...rest, ...(act.action === "press_key" ? {} : { ref: ref(name) }) });
	}
	if (then) said = await use({ action: "click", ref: ref(then) });
	// The latest of them goes 3 s after the press.
	for (let tries = 0; tries < 45 && asked.length === 0 && !(yes || !ask ? reached() : false); tries++) await pause(100);
	for (let tries = 0; tries < 30 && yes && !reached(); tries++) await pause(100);
	await pause(ask && !yes ? 400 : 100);
	const [hit, asks] = [reached(), asked.length];
	server.closeAllConnections();
	server.close();
	const right = ask ? asks === 1 && hit === yes : hit && asks === 0;
	return right ? null : `${title}${free ? " on Auto" : ""}${yes ? " with a yes" : ""}: ${hit ? "it went" : "nothing went"}, ${asks} questions${asked[0] ? ` (${asked.join("; ")})` : ""}: ${said.slice(0, 200)}`;
}

const all = [
	...asks.map((each) => [each, { ask: true }] as const),
	...asks.filter(([title]) => PAYS(title)).flatMap((each) => [[each, { ask: true, free: true }], [each, { ask: true, yes: true }]] as const),
	...asksNothing.map((each) => [each, { ask: false }] as const),
];
const wrong: string[] = [];
let next = 0;
// One after the other where four at once keep a page from answering in time.
await Promise.all(Array.from({ length: Number(process.env.SMOKE_SLOW_MACHINE_FACTOR ?? 1) > 1 ? 1 : 4 }, async () => {
	while (next < all.length) {
		const [each, how] = all[next++]!;
		const failed = await run(each, how);
		if (failed) wrong.push(failed);
	}
}));
await closeRoomBrowsers();
if (wrong.length > 0) throw new Error(`${wrong.length} of ${all.length} went wrong:\n${wrong.join("\n")}`);
console.log(`✓ ${asks.length} ways to book or pay by opening an address are each asked about once and reach nothing after a no, paying on Auto too, and go after a yes`);
console.log(`✓ ${asksNothing.length} ordinary ones ask nothing: links, searches, filters and the way to a checkout`);
process.exit(0);
