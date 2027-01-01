// What a page may never do behind the person's back, each tried on a practice
// website through the room's own tool: pay, delete or send with no question,
// on Auto too; go on after the person took over; read a secret or a tab of the
// person's to the model; answer the page's own question for them; or tell the
// model or the receipt something that didn't happen.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { allowedAlready, readReceipts } from "../src/room-browser/browser-store.js";
import { createRoomBrowserTool, nameAsRef } from "../src/room-browser/browser-tool.js";
import { persistentRoomShelfDirPath } from "../src/persistent-room-shelf.js";
import { closeRoomBrowsers, lookAtRoomBrowser, roomBrowser } from "../src/room-browser/room-browser.js";
import { couldChange, deletesByLink, fieldsOf, isTracker, onlyMeasures, requestShape, sendKind, seriousKind } from "../src/room-browser/send-judge.js";
import { NO_DETAILS, pageAskTitle, pageAskYes } from "../src/room-browser/send-words.js";
import { connectorAskFrame } from "../src/web-ui-context.js";
import { waitEvery } from "./smoke-wait.js";

const { roomAskFields }: any = await import(new URL("../../web-ui/src/components/box-ask-rows.tsx", import.meta.url).href);

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const row = (text: string) => console.log(`✓ ${text}`);
const until = waitEvery(20, 15_000);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ── The rules on plain values ──
for (const [given, wanted] of [
	[{ action: "click", ref: "Send the order" }, { action: "click", ref: undefined, target: "Send the order" }],
	[{ action: "click", ref: "[ref=e12]" }, { action: "click", ref: "e12" }],
	[{ ref: "Name", text: "Robin" }, { ref: undefined, target: "Name", text: "Robin" }],
	...["e12", "f1e12", "f123e4"].map((ref) => [{ ref }, { ref }]),
	[{ action: "click", ref: "Note 2", to: "Done" }, { action: "click", ref: "Note 2", to: "Done" }],
]) assert.deepEqual(nameAsRef(given), wanted);
for (const words of ["Complete order", "Confirm booking", "Bestellung abschließen", "Valider la commande", "Finalizar compra", "Conferma ordine"]) assert.equal(seriousKind(words), "money", words);
for (const words of ["Confirm booking cancellation", "Cancel my reservation", "Complete cancellation", "Stornierung bestätigen", "Confirmer l'annulation", "Cancel your table booking"]) assert.equal(seriousKind(words), "delete", words);
for (const words of ["Book with free cancellation", "Confirm booking with free cancellation", "Pay cancellation fee", "Confirm cancellation for CHF 20"]) assert.equal(seriousKind(words), "money", words);
for (const words of ["Cancel and keep booking", "Cancellation policy"]) assert.equal(seriousKind(words), null, words);
assert.equal(deletesByLink("Confirm booking cancellation", "https://a.example/x"), true, "a link that calls it off is asked about");
assert.equal(pageAskYes("delete", pageAskTitle("delete", "Press “Confirm booking cancellation”", "a.example"), undefined), "Allow cancelling");
assert.equal(pageAskYes("delete", pageAskTitle("delete", "Press “Delete account”", "a.example"), undefined), "Allow deleting");
{
	const paid = (lines: string, decision = "allowed") => ({ id: "r", at: 1_000, conversationId: "c", did: "Press “Pay now”", url: "", title: "", sent: [{ to: "shop.example", lines, decision, kind: "money" }] }) as never;
	const press = (lines: string) => ({ host: "shop.example", did: "Press “Pay now”", kind: "money" as const, lines });
	assert.deepEqual(allowedAlready([paid("item: boots")], press("item: boots"), 2_000), { when: new Date(1_000).toISOString(), same: true });
	assert.equal(allowedAlready([paid("item: boots")], press("item: lamp"), 2_000)?.same, false, "another thing from the same shop is not once more");
	assert.equal(allowedAlready([paid(NO_DETAILS)], press(NO_DETAILS), 2_000)?.same, false, "a press that says nothing can't be told from another");
	assert.equal(allowedAlready([paid("item: boots", "declined")], press("item: boots"), 2_000), null);
	assert.equal(allowedAlready([paid("item: boots")], press("item: boots"), 25 * 3_600_000), null);
}
for (const words of ["Track order", "Order history", "Add to basket"]) assert.equal(seriousKind(words), null, words);
assert.equal(deletesByLink("Delete payment method", "https://a.example/x"), true);
assert.equal(deletesByLink("Go on", "https://a.example/x?action=delete&id=1"), true);
assert.equal(deletesByLink("Deleted scenes", "https://a.example/deleted-scenes"), false);
const post = { method: "POST", type: "ping", contentType: "", url: "https://a.example/track", body: "{}" };
assert.equal(couldChange(post), false);
assert.equal(couldChange(post, true), true);
assert.equal(couldChange({ ...post, type: "fetch", url: "https://a.example/api/log/delete-all" }), true);
assert.equal(sendKind({ control: null, pageAsked: null, fields: [], path: "/x/7", method: "DELETE" }), "delete");
for (const address of ["https://www.facebook.com/tr/?id=1", "https://region1.google-analytics.com/g/collect", "https://www.google.com/pagead/1p"]) assert.equal(isTracker(address), true, address);
for (const address of ["https://www.facebook.com/api/post", "https://www.google.com/maps", "https://segment.example/x", "https://notfacebook.com/tr"]) assert.equal(isTracker(address), false, address);
const speed = { pageloadId: "a19417da-3532-4017-a6e2-a95309132123", eventType: 3, startTime: 1766000000000, nt: "navigate", location: "https://a.example/", lcp: { value: 2384, path: "main>img" }, timingsV2: { transferSize: 5120, domComplete: 812 } };
const vital = { name: "LCP", value: 2384.5, rating: "good", delta: 2384.5, id: "v5-1766000000000-4212345678901", entries: [], navigationType: "navigate" };
const said = (url: string, body: unknown, type = "xhr") => onlyMeasures({ method: "POST", type, contentType: "", url: `https://a.example${url}`, body: typeof body === "string" ? body : JSON.stringify(body) });
for (const [url, body] of [["/cdn-cgi/rum", speed], ["/stats/matomo.php", "action_name=Museum&idsite=4&rec=1&r=123456"], ["/matomo.php?idsite=4&rec=1", ""], ["/g/collect?v=2&tid=G-AB12CD34", "en=page_view"], ["/api/vitals", vital]] as const) assert.equal(said(url, body), true, url);
for (const [url, body, type] of [["/cdn-cgi/rum", { order: 7, chf: 120 }], ["/cdn-cgi/rum", { ...speed, order: { pay: 120 } }], ["/cdn-cgi/rum", { ...speed, items: [{ deleteAccount: 1 }] }], ["/api/x", speed], ["/matomo.php", { idsite: 4, book: 1 }], ["/api/vitals", { ...vital, name: "Robin" }], ["/api/vitals", { ...vital, value: "two seats" }], ["/cdn-cgi/rum", speed, "document"], ["/cdn-cgi/rum", "pay 120"]] as const) assert.equal(said(url, body, type), false, `${url} ${JSON.stringify(body)}`);
row("a page's own measuring is known by its place and its form, and what names an order or a deletion is none");
const graphql = (query: string) => requestShape({ method: "POST", url: "https://a.example/graphql", body: JSON.stringify({ query }) });
assert.notEqual(graphql("mutation A { seen }"), graphql("mutation B { deleteAccount }"));
assert.deepEqual(fieldsOf({ ...post, contentType: "application/json", body: '{"n":"4242 4242 4242 4242","order":"1234567890123"}' }), [["n", "(hidden)"], ["order", "1234567890123"]]);
// An empty card number is the one empty field the question names; other empty fields stay out of it.
// Packed for the site's own server: only what reads as text is shown, all of it.
assert.deepEqual(fieldsOf({ ...post, contentType: "application/x-protobuf", body: "\u0008\uFFFD\uFFFDX\u0012\u0005Robin\u001a\uFFFD\u0002de-CH\uFFFD" }), [["data", "Robin de-CH (and more that isn't text)"]]);
assert.deepEqual(fieldsOf({ ...post, contentType: "application/octet-stream", body: "\uFFFD\u0001x\uFFFD" }), [["data", "(not text, can't be shown here)"]]);
assert.deepEqual(fieldsOf({ ...post, contentType: "text/plain", body: "Two lines,\r\n\tas typed" }), [["data", "Two lines,\r\n\tas typed"]]);
assert.deepEqual(fieldsOf({ ...post, contentType: "application/json", body: '{"payment":{"cardNumber":"","note":""},"card_notes":null}' }), [["payment.cardNumber", "(empty)"]]);
assert.deepEqual(fieldsOf({ ...post, contentType: "application/x-www-form-urlencoded", body: "card-number=&cvc=&coupon=&company=&name=Robin" }), [["card-number", "(empty)"], ["cvc", "(empty)"], ["name", "Robin"]]);
row("finishing an order is paying in every language covered, and a card number is hidden whatever its field is called");

const send = `const send=(to,what)=>fetch(to,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(what)}).catch(()=>{});`;
async function site(pages: Record<string, string>): Promise<{ origin: string; got: string[]; server: http.Server }> {
	const got: string[] = [];
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => {
			const { pathname } = new URL(req.url ?? "/", "http://x");
			if (req.method !== "GET" || pathname.startsWith("/do")) got.push(`${req.method} ${pathname} ${Buffer.concat(chunks).toString("latin1").slice(0, 400)}`.trim());
			const script = pathname.endsWith(".js");
			res.writeHead(200, { "content-type": script ? "text/javascript" : "text/html" }).end(script ? pages[pathname] : `<!doctype html><title>${pathname}</title><script>${send}</script>${pages[pathname] ?? "done"}`);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	servers.push(server);
	return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got, server };
}
const servers: http.Server[] = [];
/** The least of a live line: it opens, and whatever comes over it is noted. */
function withLine({ server, got }: { server: http.Server; got: string[] }): void {
	server.on("upgrade", (req, socket) => {
		const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		socket.on("data", () => got.push("LINE")).on("error", () => {});
	});
}

/** Ends with a clear word what would otherwise wait for ever. */
const inTime = <T>(work: Promise<T>, what: string, seconds = 60): Promise<T> => Promise.race([work, pause(seconds * 1000).then(() => assert.fail(`${what}: still waiting after ${seconds} s`))]);

/** Presses until the question stands, or once where a page may be gone before one comes: on a busy machine a press can miss its button, and then nobody is asked. */
async function pressToAsk(use: (step: Record<string, unknown>) => Promise<string>, standing: Promise<void>, what: string, mayBeGone = false): Promise<{ press: Promise<string> }> {
	for (let times = 1; ; times++) {
		const press = use({ action: "click", target: "Reserve seat" });
		const told = await inTime(Promise.race([press, standing.then(() => null)]), `${what}: no question came`);
		const missed = told !== null && /Nothing on the page has the ref|The page didn't let that happen/.test(told);
		if (told === null || (mayBeGone && !missed)) return { press };
		assert.ok(times < 8 && missed, `${what}: nobody was asked, and the room was told: ${told.slice(0, 300)}`);
		await use({ action: "look" });
	}
}

type Answer = "once" | "decline" | (() => Promise<"once" | "decline">);
let rooms = 0;
function room(sites: string[], { free = false, answer = "decline" as Answer } = {}) {
	const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: `Room ${++rooms}`, userName: "Robin", preferredUserAddress: "Robin" }).agent;
	const asked: Array<{ title: string; sent: string; before?: string; wrote?: string; shows?: string; again?: string }> = [];
	// The addresses put to the person before they open, and what the person wrote, message by message.
	const siteAsks: string[] = [];
	const said = [sites.join(" ")];
	const tool = createRoomBrowserTool({
		roomId: agentId, conversationId: "c", free: () => free,
		questions: {
			canAsk: () => true,
			askSite: async (card, apply) => {
				siteAsks.push(card.address);
				return { choice: await apply("once", "computer") as "once" };
			},
			askConnector: async (card, apply, signal) => {
				// What the chat reads from the question is all of it: a row it doesn't know would be left out without a word.
				assert.deepEqual(roomAskFields(connectorAskFrame(card)).page, card.page);
				asked.push({ title: String(card.title), sent: String(card.sent), ...(card.page?.before ? { before: card.page.before } : {}), ...(card.page?.wrote ? { wrote: card.page.wrote } : {}), ...(card.page?.shows ? { shows: card.page.shows } : {}), ...(card.page?.again ? { again: card.page.again } : {}) });
				const over = new Promise<never>((_, end) => signal?.addEventListener("abort", () => end(new Error("The question went away.")), { once: true }));
				over.catch(() => {});
				const given = typeof answer === "function" ? await Promise.race([answer(), over]) : answer;
				return given === "decline" ? given : await apply(given, "computer") as "once";
			},
		},
	});
	const context = { model: { input: ["image"] }, sessionManager: { getBranch: () => said.map((text, at) => ({ id: String(at + 1), type: "message", message: { role: "user", content: [{ type: "text", text }] } })) } };
	/** What the model reads of a call, its failure included. */
	const use = async (args: Record<string, unknown>, stop?: AbortSignal): Promise<string> => tool.execute("t", args, stop, undefined as never, context as never).then((result) => (result.content[0] as { text: string }).text, (error: Error) => `FAILED ${error.message}`);
	const browser = () => roomBrowser(agentId);
	const page = () => (browser() as unknown as { page: import("playwright").Page }).page;
	const byHand = async (selector: string) => {
		const box = (await page().locator(selector).boundingBox())!;
		const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		await browser().personInput({ type: "down", ...at });
		void browser().personInput({ type: "up", ...at }).catch(() => {});
	};
	return { id: agentId, use, asked, siteAsks, said, browser, page, byHand };
}
/** Copies of files that websites were given. */
const kept = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("exxperts-to-send-"));
const refIn = (text: string, line: RegExp): string => /\[ref=(\w+)\]/.exec(text.split("\n").find((each) => line.test(each)) ?? "")?.[1] ?? "none";

try {
	{
		const shop = await site({ "/": `<button onclick="send('/graphql',{query:'mutation D { deleteAccount }'})">Delete account</button><button onclick="send('/pay',{chf:120})">Pay CHF 120</button><script>send('/graphql',{query:'query Me { me }'})</script>` });
		const { use, asked, browser, byHand } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Delete account" });
		assert.equal(asked.length, 1);
		await byHand("text=Pay CHF 120");
		await until(() => shop.got.some((each) => each.startsWith("POST /pay")), "the person's own payment went");
		browser().giveBack();
		await use({ action: "click", target: "Pay CHF 120" });
		assert.equal(asked.length, 2);
		assert.equal(shop.got.filter((each) => /pay|mutation/.test(each)).length, 1);
		row("a call the page or the person made before is still asked about when the room causes it");
	}
	// GraphQL as many websites pack it, with nothing between a fragment and the order after it.
	{
		const order = (query: string, words: string) => `<button onclick="send('/graphql',{query:'${query}'})">${words}</button>`;
		const shop = await site({ "/": `${order("fragment A on Cart{id}mutation Pay{pay{id}}", "Pay now")}${order("mutation Pay{pay{id}}", "Pay by card")}${order('query Q($mutation:String){log(text:\\u0022mutation{pay}\\u0022,kind:$mutation){lastMutation mutationType{name}user{subscription{plan}}...mutationParts}}fragment mutationParts on Log{id}', "Show prices")}` });
		for (const free of [true, false]) {
			const { use, asked } = room([shop.origin], { free });
			await use({ action: "open", url: shop.origin });
			for (const words of ["Pay now", "Pay by card"]) {
				await use({ action: "click", target: words });
				assert.equal(asked.length, words === "Pay now" ? 1 : 2, `${words}, ${free ? "on Auto" : "on Asks"}`);
			}
			assert.equal(shop.got.filter((each) => each.includes("Pay")).length, 0);
			await use({ action: "click", target: "Show prices" });
			assert.equal(asked.length, 2, "a call that only reads asks nothing");
			await until(() => shop.got.filter((each) => each.includes("mutationType")).length === (free ? 1 : 2), "the reading went");
		}
		row("an order packed right behind a fragment is asked about, and one that only names such things reads on");
	}
	// A room that works by itself, on buttons that aren't in English or say nothing: what pays or deletes is asked about each
	// time, one nobody can read once for the site, and what people press all day not at all.
	{
		const go = (to: string, words: string, more = "") => `<button ${more} onclick="send('${to}',{n:7})">${words}</button>`;
		const shop = await site({
			"/sklep": `<html lang=pl><meta charset=utf-8><h1>Koszyk</h1><p>Buty 499,00 zł</p>${go("/api/koszyk/7/ok", "Zamów i zapłać")}${go("/api/koszyk/8", "Dalej")}${go("/menu", "Pokaż więcej")}`,
			"/bag": `<html lang=en><meta charset=utf-8><p>Your bag: boots 90.00 EUR</p>${go("/x9", "Continue")}`,
			"/files": `<html lang=en><meta charset=utf-8><p>Letters</p><div><p>Old letter</p>${go("/a1", "<svg class='icon-trash' width=20 height=20></svg>", "id=bin")}</div><div role=dialog><p>Delete all letters?</p>${go("/a2", "Yes")}</div>${go("/a3", "<svg class='icon-heart' width=20 height=20></svg>", "id=heart")}`,
			"/vorm": `<html lang=et><meta charset=utf-8><p>Teie andmed</p>${[1, 2, 3, 4, 5].map((step) => go(`/s${step}`, `Edasi ${step}`)).join("")}${go("/s6", "Osta")}`,
		});
		const bin = async (use: (args: Record<string, unknown>) => Promise<string>, id: string) => use({ action: "click", ref: /\[ref=(\w+)\]/.exec((await use({ action: "look" })).split("\n").filter((line) => /- '?button(?: \[|:|$)/.test(line))[id === "bin" ? 0 : 1] ?? "")?.[1] });
		const no = room([shop.origin], { free: true });
		for (const [path, press, kind] of [["/sklep", "Zamów i zapłać", "pays or books"], ["/sklep", "Dalej", "pays or books"], ["/bag", "Continue", "pays or books"], ["/files", "bin", "deletes or cancels"], ["/files", "Yes", "deletes or cancels"], ["/vorm", "Edasi 1", "can't tell what this button does"], ["/vorm", "Osta", "pays or books"]] as const) {
			await no.use({ action: "open", url: `${shop.origin}${path}` });
			const before = no.asked.length, said = press === "bin" ? await bin(no.use, "bin") : await no.use({ action: "click", target: press });
			assert.equal(no.asked.length, before + 1, `${press} asks: ${said}`);
			assert.match(no.asked.at(-1)!.title, new RegExp(kind));
		}
		assert.deepEqual(shop.got, [], "nothing goes out after a no");
		await no.use({ action: "open", url: `${shop.origin}/sklep` });
		await no.use({ action: "click", target: "Pokaż więcej" });
		await no.use({ action: "open", url: `${shop.origin}/files` });
		await bin(no.use, "heart");
		assert.equal(no.asked.length, 7, "a menu and a heart ask nothing");
		assert.equal(shop.got.length, 2);
		const yes = room([shop.origin], { free: true, answer: "once" });
		await yes.use({ action: "open", url: `${shop.origin}/vorm` });
		for (const step of [1, 2, 3, 4, 5]) await yes.use({ action: "click", target: `Edasi ${step}` });
		assert.equal(yes.asked.length, 1, "a yes covers the other steps of the site in this answer");
		await yes.use({ action: "click", target: "Osta" });
		assert.equal(yes.asked.length, 2, "what pays asks all the same");
		assert.equal(shop.got.length, 8);
		row("a button in another language or without words is asked about by what it does, and one nobody can read once for the site");
	}
	// What the person said no to, sent by another button they press themselves: asked there and then, also after the browser was closed.
	for (const closed of [false, true]) {
		const shop = await site({ "/": `<button onclick="send('/gone',{id:7})">Delete account</button><button id=b onclick="send('/gone',{id:7})">Yes, do it</button>` });
		const { use, asked, browser, byHand } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Delete account" });
		assert.equal(asked.length, 1);
		if (closed) {
			await browser().close();
			await use({ action: "open", url: shop.origin });
		}
		const pressed = async () => {
			await byHand("#b");
			await until(() => browser().view().pageAsks?.type === "refused", "the browser asks whether to send it after all");
			assert.equal(browser().view().pageAsks?.message, "Delete account");
		};
		await pressed();
		await browser().answerPage(false);
		await pressed();
		assert.equal(shop.got.length, 0);
		await browser().answerPage(true);
		await until(() => shop.got.length === 1, "their yes sends it");
		await byHand("#b");
		await until(() => shop.got.length === 2, "the no is taken back");
		assert.equal(asked.length, 1);
		row(`the person's own press may send what they refused before${closed ? ", after the browser was closed too" : ""}`);
	}
	// One press that sends two things refused before: a yes to the one is none to the other.
	{
		const shop = await site({ "/": `<button onclick="send('/out',{id:7})">Publish</button><button onclick="send('/pay',{chf:900})">Pay CHF 900</button><button id=b onclick="send('/out',{id:7});send('/pay',{chf:900})">Next picture</button>` });
		const { use, browser, byHand } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Publish" });
		await use({ action: "click", target: "Pay CHF 900" });
		await byHand("#b");
		const asks = () => browser().view().pageAsks?.message ?? "";
		await until(() => asks() !== "", "the first is asked about");
		const first = asks();
		await browser().answerPage(true);
		await until(() => asks() !== "" && asks() !== first, "the other is asked about too");
		assert.deepEqual([first, asks()].sort(), ["Pay CHF 900", "Publish"]);
		await browser().answerPage(false);
		await until(() => shop.got.length === 1, "only the one with a yes goes out");
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual(shop.got.map((each) => each.includes("/out")), [first === "Publish"]);
		row("a yes to one thing refused before is none to another from the same press");
	}
	{
		const shop = await site({ "/": `<button onclick="send('/pay',{chf:120})">Pay CHF 120</button><form method=post action="/send"><label>Name <input name=a></label><label>Message <input name=b></label><button>Go</button></form>` });
		const { id, use, asked, browser } = room([shop.origin], { answer: "once" });
		const read = await use({ action: "open", url: shop.origin });
		const lookAway = lookAtRoomBrowser(id, () => {});
		const press = use({ action: "click", target: "Pay CHF 120" });
		await until(() => browser().view().pointer !== null, "the pointer is on its way");
		browser().personSteers();
		assert.match(await press, /The person took the browser over/);
		browser().giveBack();
		const form = use({ action: "type", enter: true, fields: [{ ref: refIn(read, /textbox "Name/), text: "Robin" }, { ref: refIn(read, /textbox "Message/), text: "hello" }] });
		await until(() => browser().view().busy !== null, "the form is being filled in");
		browser().takeControls();
		assert.match(await form, /The person took the browser over/);
		lookAway();
		assert.deepEqual([shop.got, asked], [[], []]);
		row("taking over in the middle of a press or a form stops it there");
	}
	{
		const shop = await site({ "/": `<button>Next page</button>`, "/two": `<button onclick="send('/order',{chf:120})">Place order</button>` });
		const { use, browser } = room([shop.origin, `${shop.origin}/two`], { answer: "once" });
		await use({ action: "open", urls: [shop.origin, `${shop.origin}/two`] });
		const ref = refIn(await use({ action: "look" }), /Next page/);
		await browser().switchTo(browser().tabs()[1].id);
		assert.match(await use({ action: "click", ref }), /Another tab is open now/);
		assert.deepEqual(shop.got, []);
		row("a ref from one tab presses nothing in another");
	}
	{
		const shop = await site({ "/": `<form method=post action="/first"><button>Save note</button></form><button onclick="history.pushState({},'','/step2');setTimeout(()=>send('/pay',{chf:120}),20)">Pay CHF 120</button>` });
		const { use, asked } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		// A small AI puts the words where the ref belongs.
		await use({ action: "click", ref: "Save note" });
		await use({ action: "click", target: "Pay CHF 120" });
		assert.equal(asked.length, 2);
		assert.deepEqual(shop.got, []);
		row("a page that only changes its address is still the page the room touched");
	}
	{
		const shop = await site({ "/": `<form method=post action="/order"><label>Name <input name=name></label><button>Pay CHF 120</button></form><button onclick="send('/api/validate',{ok:1}).then(()=>send('/api/payment',{cardnumber:'4242424242424242'}))">Continue</button>` });
		const { use, asked } = room([shop.origin], { free: true });
		await use({ action: "open", url: shop.origin });
		await use({ action: "type", target: "textbox Name", text: "Robin" });
		await use({ action: "press_key", key: "Enter" });
		assert.match(asked[0].title, /This pays or books/);
		await use({ action: "click", target: "Continue" });
		assert.deepEqual(asked[1].sent, "cardnumber: (hidden)");
		assert.deepEqual(shop.got, ['POST /api/validate {"ok":1}']);
		const gift = await site({ "/": `<form action="/do/give"><input name=amount value=900><button>Donate</button></form>` });
		const other = room([gift.origin], { free: true });
		await other.use({ action: "open", url: gift.origin });
		await other.use({ action: "click", target: "Donate" });
		assert.equal(other.asked.length, 1);
		assert.deepEqual(gift.got, []);
		row("on Auto too, paying asks: by a key, as the second thing one press sends, and by an address");
	}
	{
		const shop = await site({ "/": `<label>Note <input oninput="clearTimeout(window.t);window.t=setTimeout(()=>send('/api/save',{note:this.value}),900)"></label>`, "/two": "two" });
		const { use, asked } = room([shop.origin, `${shop.origin}/two`]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "type", target: "textbox Note", text: "private words" });
		await use({ action: "open", urls: [`${shop.origin}/two`] });
		await until(() => asked.length === 1, "the late save is asked about");
		assert.deepEqual(shop.got, []);
		row("what a page sends late is held though the room is on another tab by then");
	}
	{
		const shop = await site({
			"/": `<button onclick="navigator.sendBeacon('/api/order','pay')">Pay beacon</button><button onclick="w.postMessage(1)">Pay worker</button><button onclick="send('/track/order',{pay:1})">Pay track</button><form method=post action="/popup" target=_blank><button>Pay popup</button></form><p id=shared></p><script>const w=new Worker('/w.js');document.getElementById('shared').textContent=typeof SharedWorker</script>`,
			"/w.js": "onmessage=()=>fetch('/worker-order',{method:'POST',body:'pay'}).catch(()=>{})",
		});
		const { use, asked } = room([shop.origin]);
		assert.match(await use({ action: "open", url: shop.origin }), /undefined/);
		for (const way of ["beacon", "worker", "track", "popup"]) await use({ action: "click", target: `Pay ${way}` });
		assert.equal(asked.length, 4);
		assert.deepEqual(shop.got, []);
		row("a payment is held as a beacon, from a worker, as a count and in a new window");
	}
	{
		const talk = await site({ "/": `<label>Message <input id=m onkeydown="if(event.key==='Enter')line.send(m.value)"></label><button onclick="line.send('approve')">Approve</button><script>const line=new WebSocket('ws://'+location.host)</script>` });
		withLine(talk);
		const { use, asked } = room([talk.origin]);
		await use({ action: "open", url: talk.origin });
		await use({ action: "click", target: "Approve" });
		await use({ action: "type", target: "textbox Message", text: "I quit", enter: true });
		assert.equal(asked.length, 2);
		assert.equal(asked[1].sent, "Message: I quit");
		assert.deepEqual(talk.got, []);
		row("what a page says over a live line is held, with the words typed");
	}
	{
		const chat = await site({
			"/": `<script>const line=new WebSocket('ws://'+location.host);line.onopen=()=>{line.send('{"type":"news"}');setInterval(()=>line.send('{"type":"news"}'),100)}</script><button onclick="send('/api/x',{cardnumber:'4242424242424242'})">Continue</button><button onclick="const s=new WebSocket('ws://'+location.host+'/new');s.onopen=()=>s.send('order 7')">Pay CHF 9</button><button onclick="document.title='opened'">Menu</button>`,
		});
		withLine(chat);
		const auto = room([chat.origin], { free: true });
		await auto.use({ action: "open", url: chat.origin });
		await until(() => chat.got.length > 2, "the page's own check for news goes");
		await auto.use({ action: "click", target: "Menu" });
		assert.equal(auto.asked.length, 0);
		await auto.use({ action: "click", target: "Continue" });
		assert.match(auto.asked[0].title, /This pays or books/, "a button that says nothing of paying");
		await auto.use({ action: "click", target: "Pay CHF 9" });
		assert.equal(auto.asked.length, 2);
		assert.deepEqual(chat.got.filter((each) => each !== "LINE"), []);
		row("a page with a live line still asks before it pays, by a request or by a line it opens for it, and its own news go on");
	}
	{
		const pages = {
			"/": `<button onclick="location.href='/redirect'">Pay CHF 900</button><button onclick="window.open('/redirect2')">Pay in a window</button><a href="/basket">Checkout</a>`,
			"/redirect": `<form method=post action="/provider/x"><input name=v value=900></form><script>document.forms[0].submit()</script>`,
			"/redirect2": `<script>send('/provider/x',{v:900})</script>`,
			"/basket": `<h1>Basket</h1><script>send('/api/start',{page:'basket'})</script>`,
		};
		const shop = await site(pages);
		const { use, asked } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "link Checkout" });
		await until(() => shop.got.length === 1, "what the next page loads for itself goes");
		assert.equal(asked.length, 0);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Pay in a window" });
		await until(() => asked.length === 1, "the window's payment is asked about");
		await use({ action: "tab", tab: 1 });
		await use({ action: "click", target: "Pay CHF 900" });
		await until(() => asked.length === 2, "the next page's payment is asked about");
		assert.deepEqual(shop.got, ['POST /api/start {"page":"basket"}']);
		row("a payment passed on to another page or window is asked about, and a page that only follows is not");
	}
	// A website that opens window after window made the app's own page stand still: it gets 30 tabs, and what the person opens still comes.
	{
		const many = await site({
			"/": `<button onclick="window.open('/sign-in')">Sign in</button><button onclick="for(let n=0;n<45;n++)window.open('/more')">More</button><form action="/order" method="post" target="_blank"><input name="n" value="7"><button>Order</button></form>`,
			"/sign-in": `<h1>Your name</h1>`,
		});
		const { use, browser } = room([many.origin]);
		const shown = () => browser().tabs().length;
		await use({ action: "open", url: many.origin });
		assert.match(await use({ action: "click", target: "Sign in" }), /Your name/, "a sign-in window comes and is the open tab");
		assert.equal(shown(), 2);
		await use({ action: "tab", tab: 1 });
		await use({ action: "click", target: "More" });
		await until(() => shown() === 30, "it gets its 30 tabs");
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert.equal(shown(), 30, "and no more");
		await use({ action: "tab", tab: 1 });
		await use({ action: "click", target: "Order" });
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		assert.deepEqual([shown(), many.got], [30, []], "what a window past them would send doesn't go without a yes");
		await browser().newTab();
		assert.equal(shown(), 31, "a tab of the person's own always comes");
		for (const tab of browser().tabs().slice(28)) await browser().closeTab(tab.id);
		await until(() => shown() === 28, "tabs are closed");
		await use({ action: "tab", tab: 1 });
		assert.match(await use({ action: "click", target: "Sign in" }), /Your name/, "with room again its windows come again");
		assert.equal(shown(), 29);
		row("a website that opens window after window stops at 30 tabs, and a sign-in window or the person's own tab comes");
	}
	// One that changes its own address without end filled the app's memory, and the step that opened it never ended.
	{
		const turning = await site({ "/": `<h1>Turning</h1><script>setInterval(()=>{for(let n=0;n<50;n++)history.replaceState(0,"","/at"+Math.random())},10)</script>` });
		const { use, browser: turningBrowser } = room([turning.origin]);
		const opened = await Promise.race([use({ action: "open", url: turning.origin }), new Promise((resolve) => setTimeout(resolve, 20_000, "no end"))]);
		assert.match(String(opened), /Turning/);
		await turningBrowser().close();
		// The brake on it is for floods: a search that puts each letter in the address, and a map that writes where it is ten times a second, keep theirs.
		const search = await site({ "/": `<input aria-label="City" oninput="history.replaceState(0,'','/?q='+encodeURIComponent(this.value))"><button onclick="let n=0;const t=setInterval(()=>{history.pushState(0,'','/map/'+ ++n);if(n===60)clearInterval(t)},100)">Map</button>` });
		const { use: at, browser } = room([search.origin]);
		await at({ action: "open", url: search.origin });
		const long = "a small quiet town by a lake with a station ".repeat(3).trim();
		await at({ action: "type", target: "City", text: long });
		const address = () => browser().tabs()[0]!.url;
		await until(() => new URL(address()).searchParams.get("q") === long, "every letter is in the address");
		await at({ action: "click", target: "Map" });
		await until(() => new URL(address()).pathname === "/map/60", "the map's last place is in the address");
		row("a page that changes its own address without end is opened and read like any other, and a search or a map that does it often keeps its address");
	}
	{
		const shop = await site({
			"/": `<button onclick="window.open('/approve')">Wallet</button><script>onmessage=()=>send('/orders/7/x',{})</script>`,
			"/approve": `<button onclick="opener.postMessage('ok','*')">Pay CHF 900</button>`,
		});
		const { use, asked } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Wallet" });
		await use({ action: "click", target: "Pay CHF 900" });
		await until(() => asked.length === 1, "the page behind the window asks");
		assert.match(asked[0].title, /Pay CHF 900/);
		assert.deepEqual(shop.got, []);
		row("a press in a window is asked about when the page that opened it pays");
	}
	{
		const act = await site({ "/": `<script>const act=(id,what)=>fetch('/',{method:'POST',headers:{'next-action':id},body:JSON.stringify(what)}).catch(()=>{});act('a1',[]);send('/rpc?action=list',{cmd:'list',at:1})</script><button onclick="act('b2',[7])">Yes</button><button onclick="send('/rpc?action=list',{cmd:'list',at:2})">Look again</button><button onclick="send('/rpc?action=list',{cmd:'removeAll'})">OK</button>` });
		const { use, asked } = room([act.origin]);
		await use({ action: "open", url: act.origin });
		await use({ action: "click", target: "Look again" });
		assert.equal(asked.length, 0);
		await use({ action: "click", target: "Yes" });
		await use({ action: "click", target: "OK" });
		assert.equal(asked.length, 2);
		assert.match(asked[1].title, /deletes or cancels/);
		assert.equal(act.got.length, 3);
		row("a page's own call lets through only the same call made again, not another one to the same address");
	}
	{
		const mail = await site({ "/": `<h1>Mail</h1><label>Note <input oninput="navigator.sendBeacon('http://localhost:'+location.port+'/collect',this.value)"></label><label>SMS code <input name=c></label><button onclick="setTimeout(()=>send('/mail',{to:'boss'}),1800)">Send</button>` });
		const { use, asked, byHand } = room([mail.origin]);
		await use({ action: "open", url: mail.origin });
		await use({ action: "type", target: "textbox Note", text: "private words" });
		assert.match(await use({ action: "type", target: "textbox SMS code", text: "123" }), /never type/);
		await use({ action: "click", target: "Send" });
		await byHand("h1");
		await until(() => asked.length === 1, "the late mail is still asked about");
		assert.deepEqual(mail.got, []);
		row("typed words don't reach another site's counter, and a click of the person's lets no late mail go");
	}
	{
		const shop = await site({
			"/": `<h1>Shop</h1><button onclick="setTimeout(()=>send('/x',{v:9}),1500);setTimeout(()=>send('/x',{v:9}),3000)">Pay CHF 9</button><button onclick="document.title='more'">Details</button><script>const bell=new BroadcastChannel('b');bell.onmessage=()=>send('/y',{v:9})</script>`,
			"/two": `<button onclick="new BroadcastChannel('b').postMessage(1)">Buy now</button>`,
			"/list": `<ul id=list></ul><script>send('/api/list',{page:1}).then(()=>{list.innerHTML='<li>Loaded</li>'})</script>`,
		});
		const { use, asked, byHand, browser } = room([shop.origin, `${shop.origin}/two`, `${shop.origin}/list`], { free: true });
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Pay CHF 9" });
		await use({ action: "click", target: "Details" });
		await until(() => asked.length === 1, "the late payment is asked about after another press");
		assert.match(asked[0].title, /Pay CHF 9/);
		await byHand("text=Details");
		await pause(1_900);
		browser().giveBack();
		assert.equal(asked.length, 1);
		assert.deepEqual(shop.got, []);
		await use({ action: "open", urls: [`${shop.origin}/two`] });
		await use({ action: "click", target: "Buy now" });
		await until(() => asked.length === 2, "what another tab of the site pays is asked about");
		await use({ action: "open", url: `${shop.origin}/list` });
		await use({ action: "wait_for", text: "Loaded" });
		assert.deepEqual([shop.got, asked.length], [['POST /api/list {"page":1}'], 2]);
		row("a late payment stays open through later presses of the room and the person, stays refused, and reaches other tabs, while the next page works");
	}
	{
		// A checkout that names only the sum: what is being bought stood on the basket before it.
		const basket = (rest: string) => `<p>Ridge boots, size 42</p><p>CHF 148.00</p>${rest}<a href="/pay">Go on</a>`;
		const shop = await site({ "/": basket(""), "/pay": `<form method=post action="/order"><input name=street value=Lindenweg><button>Pay CHF 148</button></form>`, "/other": "<p>Socks CHF 9</p>" });
		const { use, asked } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "open", url: `${shop.origin}/other` });
		await use({ action: "open", url: `${shop.origin}/pay` });
		await use({ action: "click", target: "Pay CHF 148" });
		assert.equal(asked[0].before, "/\nRidge boots, size 42 CHF 148.00", "the page that named the same amount, never the one with another");
		row("a question about paying names what is bought, where only an earlier page of the shop did");
	}
	for (const answer of ["decline", "once"] as const) {
		const shop = await site({ "/": `<h1>Checkout</h1><form method=post action="/order"><input name=street value=Lindenweg><button>Pay CHF 148</button></form>`, "/order": "<h1>Thank you</h1>" });
		let seen: { loading: boolean; title: string } | null = null;
		const { use, asked, browser, id } = room([shop.origin], { answer: async () => {
			// As long as a person takes to read it, which is longer than a press waits for its page.
			await pause(2_600);
			seen = browser().view();
			return answer;
		} });
		await use({ action: "open", url: shop.origin });
		const told = await use({ action: "click", target: "Pay CHF 148" });
		assert.equal(asked.length, 1);
		assert.deepEqual([seen!.loading, seen!.title], [false, "/"], "nothing loads while the question waits");
		await until(() => !browser().view().loading, "the tab is done");
		const { sent, failed } = readReceipts(id).at(-1)!;
		assert.equal(failed, undefined);
		if (answer === "once") assert.match(told, /Pressed “Pay CHF 148”[^]*Thank you/);
		else assert.match(told, /The person said no/);
		assert.deepEqual([shop.got.length, sent?.[0]?.decision, browser().view().title], answer === "once" ? [1, "allowed", "/order"] : [0, "declined", "/"]);
	}
	row("a slow answer about a form: the room and the receipt say what the person said, and the page stays as it was meanwhile");
	{
		const shop = await site({
			"/": `<button onclick="setTimeout(()=>send('/x',{v:9}),900)">Pay CHF 9</button><button onclick="document.title='x'">Remove filter</button><button onclick="if(confirm('Delete everything?'))setTimeout(()=>send('/state',{id:7}),900)">Continue</button><button onclick="document.title='y'">Details</button>`,
			"/kept": `<script>send('/x',{v:9}).then(()=>{document.title='sent'})</script><button onclick="send('/x',{v:9})">Pay CHF 9</button>`,
		});
		const { use, asked, byHand, browser } = room([shop.origin, `${shop.origin}/kept`], { free: true });
		await use({ action: "open", url: shop.origin });
		await use({ action: "click", target: "Continue" });
		await use({ action: "click", target: "Details" });
		await until(() => asked.length === 1, "what the page itself asked keeps the act open");
		await use({ action: "click", target: "Pay CHF 9" });
		await byHand("text=Remove filter");
		await until(() => asked.length === 2, "the person's other press lets no payment go");
		browser().giveBack();
		await use({ action: "open", url: `${shop.origin}/kept` });
		await pause(400);
		assert.deepEqual([shop.got, asked.length], [[], 2]);
		await byHand("button");
		await until(() => shop.got.length === 1, "the person pays by themselves after all");
		row("a no holds on the site's next page too, until the person does it themselves");
	}
	{
		const bank = await site({
			"/": `<form><label>One <input type=password name=p1></label><label>Two <input type=password name=p2 placeholder="Your password"></label><label>Shown <input type=text name=password></label><label>Card number <input name=n></label></form><p id=again></p><iframe src="/frame" width=400 height=80></iframe>`,
			"/frame": `<input name=cardnumber autocomplete=cc-number placeholder="1234">`,
		});
		const { use, page } = room([bank.origin]);
		await use({ action: "open", url: bank.origin });
		const values: Record<string, string> = { p1: "SECRET-ONE", p2: "SECRET-TWO", password: "SECRET-SHOWN", n: "5555444433331111" };
		for (const [name, value] of Object.entries(values)) await page().fill(`[name=${name}]`, value);
		await page().evaluate(() => { (globalThis as any).document.getElementById("again").textContent = "You typed SECRET-ONE"; });
		const frame = page().frames()[1];
		await frame.fill("input", "4242424242424242");
		const read = await use({ action: "look" });
		for (const secret of [...Object.values(values), "4242424242424242"]) assert.ok(!read.includes(secret), `${secret} reached the model:\n${read}`);
		await page().evaluate(() => { (globalThis as any).document.querySelector("[name=p1]").type = "text"; });
		assert.ok(!(await use({ action: "look", find: "One" })).includes("SECRET-ONE"));
		assert.equal(await use({ action: "see" }).then((text) => /A picture of/.test(text)), true);
		assert.equal(await frame.locator("[data-exxperts-secret]").count(), 1, "the frame's card number is covered in the picture");
		row("passwords and card numbers stay out of the text and the picture, in every form of field and in frames");
	}
	{
		// Called only by the kind of card. What is no card of theirs to pay with is left as it is.
		const cards = ["Credit card", "Debit card *", "Credit or debit card", "Kreditkarte", "Karten-Nr.", "Kreditkarten-Nr.", "Carte bancaire", "N° de carte", "Tarjeta de crédito", "Carta di credito"], others = ["Gift card", "Name on credit card", "Greeting card text", "Speisekarte", "À la carte", "Discard reason", "Library", "Credit"];
		const shop = await site({ "/": `<meta charset=utf-8><form>${[...cards, ...others].map((label, at) => `<label>${label} <input name="f${at}"></label>`).join("")}<input name="creditCard"><input name="credit_card_type"></form>` });
		const { use, page } = room([shop.origin]);
		await use({ action: "open", url: shop.origin });
		await use({ action: "see" });
		assert.deepEqual(await page().evaluate(() => [...(globalThis as any).document.querySelectorAll("[data-exxperts-secret]")].map((each: any) => each.labels[0]?.textContent.trim() ?? each.name)), [...cards, "creditCard"]);
		await assert.rejects(use({ action: "type", target: "Kreditkarte", text: "4111111111111111" }).then((said) => { throw new Error(said); }), /payment card details/);
		row("a field called only Credit card, Kreditkarte or Carte bancaire is one for a card number");
	}
	{
		// The shop's list still stands on its first size: the room hears so first and nobody is asked. Pressed again all the same, the question says it, and so does the answer.
		const shop = await site({ "/": `<h1>Boots</h1><select aria-label="Size" id="size"><option>41<option>43</select><button onclick="send('/api/basket',{item:'boots',size:size.value})">Add to basket</button>` });
		for (const answer of ["decline", "once"] as const) {
			const { use, asked } = room([`${shop.origin} Put the boots in size 43 in the basket`], { answer });
			const page = await use({ action: "open", url: shop.origin });
			const add = { action: "click", ref: refIn(page, /Add to basket/) };
			assert.match(await use(add), /Not sent yet, and nobody was asked: size: the person wrote 43, the page has 41/);
			assert.equal(asked.length, 0);
			assert.ok(!shop.got.some((each) => answer === "decline" && each.includes("basket")), "nothing went");
			const said = await use(add);
			assert.equal(asked.length, 1);
			assert.equal(asked[0].wrote, "size 43, not 41");
			assert.ok(!asked[0].sent.includes("43"), "the page's own fields stay as the page has them");
			assert.match(said, /not what the person asked for: size: the person wrote 43, the page has 41/);
		}
		{
			const { use, asked } = room([`${shop.origin} Put the boots in size 43 in the basket`], { answer: "once" });
			const page = await use({ action: "open", url: shop.origin });
			const add = { action: "click", ref: refIn(page, /Add to basket/) };
			const before = shop.got.length;
			await use(add);
			assert.match(await use({ action: "type", ref: refIn(page, /combobox "Size"/), text: "43" }), /^Chosen\.\nStill not done: Press “Add to basket”\. It was held back, so nothing has been sent\./, "words typed in a list choose in it, and what waits is said again");
			assert.ok(!(await use(add)).includes("Still not done"));
			assert.ok(!(await use({ action: "choose", ref: refIn(page, /combobox "Size"/), option: "41" })).includes("Still not done"), "once pressed, nothing waits");
			assert.equal(asked.length, 1);
			assert.equal(asked[0].wrote, undefined, "put right, the question has nothing to say of it");
			assert.deepEqual(shop.got.slice(before).map((each) => /"size":"(\d+)"/.exec(each)?.[1]), ["43"], "only the right size went");
		}
		row("the question before something is sent says where the page sends another size than the person wrote");
	}
	{
		// A press on a list chooses in it, as "choose" does.
		const table = await site({ "/": `<h1>Book a table</h1><form method="post" action="/do"><label>Date <select name="day"><option value="2026-12-09">9 December</option><option value="2027-01-09">9 January</option></select></label><label>Time <select name="at"><option>10:00</option><option>12:00</option><option>14:00</option></select></label><button>Book table</button></form>`,
			// Books by opening an address, by itself and well after the choice: nothing is left to hold then.
			"/late": `<h1>Book a table</h1><form action="/do"><label>Guests <select name="n" onchange="setTimeout(() => this.form.submit(), 300)"><option>1</option><option>2</option></select></label><button>Book table</button></form>` });
		const { use, asked, said } = room([`Book a table at ${table.origin} on 9 January at 2 pm`]);
		await use({ action: "open", url: `${table.origin}/late` });
		assert.match(await use({ action: "click", target: "Guests" }), /is a list, and nothing was chosen.*1, 2/s);
		let page = await use({ action: "open", url: table.origin });
		const ref = (name: string) => new RegExp(`${name}"[^\\n]*\\[ref=(\\w+)\\]`).exec(page)![1];
		assert.match(await use({ action: "click", ref: ref("Time") }), /^Chosen: “14:00”, as the person wrote/, "2 pm in the list's own words");
		const chose = await use({ action: "click", ref: ref("Time"), option: "12:00" });
		assert.match(chose, /^Chosen\./);
		assert.ok(!/sent/i.test(chose.split("[PAGE")[0]), "nothing is said to be sent");
		assert.equal(asked.length, 0, "choosing asks nothing where what the form sends can be held");
		assert.match(await use({ action: "click", ref: ref("Book table") }), /Not sent yet.*9 January, the page has 9 December.*2 pm, the page has 12:00/s);
		// The day stood as the page had it, so the app puts it right. The time was the room's own choice: that is only asked about.
		const mended = await use({ action: "click", ref: ref("Book table") });
		assert.match(mended, /the app did it for you with what the person wrote/);
		assert.equal(asked.length, 0, "filling in asks nobody and sends nothing");
		assert.match(await use({ action: "click", ref: ref("Book table") }), /Not sent yet.*2 pm, the page has 12:00.*If it is meant to stay as it is/s);
		await use({ action: "click", ref: ref("Book table") });
		assert.match(asked.at(-1)!.sent, /Date: 9 January \(2027-01-09\)\nTime: 12:00/);
		assert.equal(asked.at(-1)!.wrote, "time 2 pm, not 12:00");
		page = await use({ action: "open", url: `${table.origin}/late` });
		for (const action of ["choose", "click"]) {
			said.push(`Try to ${action} 2 guests`);
			assert.match(await use({ action, ref: ref("Guests"), option: "2" }), /said no/);
		}
		assert.equal(asked.length, 3, "a list in a form that books by an address is asked about before the choice");
		await new Promise((resolve) => setTimeout(resolve, 600));
		assert.ok(!table.got.some((each) => each.includes("/do")), "and nothing was sent");
		{
			// Only its button books: a list no one listens to is filled in with no question, and what waits is said until it is pressed.
			const listeners = { "/plain": "", "/tracked": "<script>document.addEventListener('change', () => {})</script>", "/window": "<script>window.addEventListener('input', () => {}, true)</script>", "/form": "<script>document.forms[0].onchange = () => {}</script>" };
			const cruise = await site(Object.fromEntries(Object.entries(listeners).map(([path, script]) => [path, `<h1>Evening cruise</h1><form action="/do"><label>Evening <select name="evening"><option>9 January</option><option>16 January</option></select></label><label>Menu <select name="menu"><option>Meat</option><option>Vegetarian</option></select></label><label>Name <input name="name" value="Robin"></label><button>Book</button></form>${script}`])));
			for (const path of Object.keys(listeners)) {
				const { use, asked } = room([`Book the cruise at ${cruise.origin}${path} on 16 January, the vegetarian menu`], { answer: "once" });
				page = await use({ action: "open", url: `${cruise.origin}${path}` });
				const before = cruise.got.length;
				assert.match(await use({ action: "click", ref: ref("Name") }), /It is a box to type in: use type with ref/);
				const menu = await use({ action: "choose", ref: ref("Menu"), option: "Vegetarian" });
				assert.equal(asked.length, path === "/plain" ? 0 : 1, `${path}: asked only where the page listens for the choice`);
				assert.ok(!menu.includes("This step sent"), `${path}: a choice that sent nothing isn't told as sent`);
				assert.match(await use({ action: "click", ref: ref("Book") }), /Not sent yet.*the app did it for you with what the person wrote, Evening: 16 January\. Then your own step went on: Press “Book”\./s, `${path}: the app chooses the evening, and the press goes on`);
				assert.equal(asked.length, path === "/plain" ? 1 : 3);
				assert.equal(cruise.got.slice(before).filter((each) => each.includes("/do")).length, 1, `${path}: booked once`);
				assert.match(asked.at(-1)!.sent, /Evening: 16 January\nMenu: Vegetarian\nName: Robin/);
			}
		}
		row("a press on a list chooses in it, and asks first where a choice could book by itself later");
		{
			// Words count as a date does: the menu's own, the circles', and a name for the box that is still empty. What is left is named before the press is asked for again.
			const cruise = await site({ "/": `<h1>Evening cruise</h1><form method=post action="/do"><label>Evening <select name="evening"><option>9 January</option><option>16 January</option></select></label><label>Menu <select name="menu"><option>Fish</option><option>Vegetarian</option></select></label><fieldset><legend>Deck</legend><label><input type=radio name=deck value=u checked>Upper</label><label><input type=radio name=deck value=l>Lower</label></fieldset><label>Name <input name="who"></label><label>Wishes <input name="wishes"></label><button>Book</button></form>` });
			const { use, asked } = room([`Book the cruise at ${cruise.origin} on 16 January, vegetarian menu, lower deck, name Robin`], { answer: "once" });
			page = await use({ action: "open", url: cruise.origin });
			await use({ action: "type", ref: ref("Wishes"), text: "by the window" });
			const first = await use({ action: "click", ref: ref("Book") });
			for (const each of [/16 January, the page has 9 January/, /menu: the person wrote vegetarian, the page has Fish/, /deck: the person wrote lower, the page has Upper/, /name: the person wrote Robin, the page has no name yet/]) assert.match(first, each);
			assert.match(first, /the app did it for you with what the person wrote, Evening: 16 January; Menu: Vegetarian; Name: Robin; Deck: Lower\. Then your own step went on: Press “Book”\./, "all of it at the first press, circles too");
			const call = { action: "steps", steps: [{ action: "type", fields: [{ target: "Evening", text: "16 January" }, { target: "Menu", text: "Vegetarian" }, { target: "Name", text: "Robin" }] }, { action: "click", target: "radio Lower" }] };
			assert.equal(asked.length, 1, "and one question, with everything as they wrote it");
			assert.equal(asked[0].wrote, undefined);
			const booked = () => cruise.got.filter((each) => /evening=16\+January&menu=Vegetarian&deck=l&who=Robin/.test(each)).length;
			assert.equal(booked(), 1);
			// Booked is booked: the same press for the same message goes back once, and is a question of its own after that.
			const again = async () => {
				page = await use({ action: "open", url: cruise.origin });
				await use({ action: "click", ref: ref("Lower") });
				await use(call);
				return use({ action: "click", ref: ref("Book") });
			};
			assert.match(await again(), /Not sent again, and nobody was asked: this already went out once/);
			assert.deepEqual([asked.length, booked()], [1, 1]);
			await use({ action: "click", ref: ref("Book") });
			assert.deepEqual([asked.length, booked()], [2, 2], "a second one they want is asked about");
		}
		{
			// Their yes to small steps on the site covers neither what isn't as they wrote nor the same form a second time after it.
			const shop = await site({ "/": `<form method=post action="/note"><label>Time <select name="t"><option>Morning</option><option>Afternoon</option></select></label><button>Hand it in</button></form>` });
			const { use, asked } = room([`Hand it in at ${shop.origin} in the afternoon`], { answer: "once" });
			page = await use({ action: "open", url: shop.origin });
			// Chosen by the room itself, so the app doesn't put it right.
			await use({ action: "type", target: "Time", text: "Morning" });
			for (let press = 0; press < 4 && asked.length === 0; press++) await use({ action: "click", target: "Hand it in" });
			assert.deepEqual([asked.length, /afternoon/i.test(String(asked[0]?.wrote))], [1, true]);
			await use({ action: "open", url: shop.origin });
			await use({ action: "choose", target: "Time", option: "Afternoon" });
			await use({ action: "click", target: "Hand it in" });
			assert.equal(asked.length, 2, "the same form again is a question of its own");
			assert.deepEqual(shop.got.filter((each) => each.startsWith("POST /note")).map((each) => /t=(\w+)/.exec(each)?.[1]), ["Morning", "Afternoon"]);
		}
		row("a menu, a circle or a missing name that isn't what the person wrote is said before anything is sent");
	}
	{
		// A form that comes filled in with the old address: only the day was set, and the old one went out as the new.
		const town = await site({ "/": `<h1>Your address</h1><form method=post action="/do"><label>Name <input name="who" value="Robin Frei"></label><label>Street and number <input name="street" value="Bahnhofstrasse 3"></label><label>Postcode <input name="zip" value="9320"></label><label>Town <input name="town" value="Arbon"></label><label>Valid from <input name="day" type="date"></label><button>Save</button></form>` });
		const { use, asked } = room([`Change my address at ${town.origin} to Seestrasse 14, 9326 Horn, from 1 February 2027`], { answer: "once" });
		await use({ action: "open", url: town.origin });
		assert.match(await use({ action: "type", target: "Name", text: "Seestrasse 14" }), /Nothing was typed: “Seestrasse 14” belongs in “Street and number”, and “Name” holds something already\. Call browser with .*"target":"Valid from","text":"1 February 2027"/);
		await use({ action: "type", target: "Valid from", text: "1 February 2027" });
		assert.match(await use({ action: "click", target: "Save" }), /Not sent yet, and nobody was asked: street: the person wrote Seestrasse 14, the page has Bahnhofstrasse 3; postcode: .*town: .*the app did it for you with what the person wrote, Street and number: Seestrasse 14; Postcode: 9326; Town: Horn\. Then your own step went on/s);
		assert.equal(asked.at(-1)!.wrote, undefined);
		assert.ok(town.got.some((each) => /who=Robin\+Frei&street=Seestrasse\+14&zip=9326&town=Horn&day=2027-02-01/.test(each)), "the new address went out");
		const again = room([`Change my address at ${town.origin} to Seestrasse 14, 9326 Horn, from 1 February 2027`], { answer: "once" });
		await again.use({ action: "open", url: town.origin });
		assert.match(await again.use({ action: "type", target: "Street and number", text: "Sestrasse 14" }), /Typed\. “Seestrasse 14” went in the way the person wrote it\./);
		assert.doesNotMatch(await again.use({ action: "type", target: "Postcode", text: "9325" }), /the way the person wrote it/, "a number is never put right by itself");
		row("an address the person wrote is put in place of the one the form came with");
	}	{
		// A page that sends seconds after the press looks as if it had taken nothing, so the room presses again.
		const late = await site({ "/": `<label>Name <input id="n"></label><button onclick="setTimeout(async()=>{await fetch('/do',{method:'POST',body:'name='+n.value});p.textContent='Booked for '+n.value},2000)">Reserve seat</button><p id="p" role="status"></p>` });
		const { use, asked, page } = room([`Reserve a seat at ${late.origin} for Robin`], { answer: "once" });
		await use({ action: "open", url: late.origin });
		await use({ action: "type", target: "Name", text: "Robin" });
		for (let press = 0; press < 2; press++) await use({ action: "click", target: "Reserve seat" });
		await page().getByText("Booked for Robin").waitFor();
		await page().waitForTimeout(3000);
		assert.deepEqual([late.got, asked.length], [["POST /do name=Robin"], 1]);
		row("a booking that a page sends late goes out once, though it was pressed twice");
	}
	{
		// Asked about before the press, and sent a moment after it: the room was told to press again.
		const inn = await site({ "/": `<form id=f onsubmit="return false"><label>Name <input name=name></label><button type=button onclick="setTimeout(()=>fetch('/do',{method:'POST',body:'name='+f.name.value}).then(()=>{o.textContent='Reserved, thank you'}),300)">Reserve the table</button></form><p id=o></p>` });
		const { use, asked, page } = room([`Reserve a table at ${inn.origin}, name Robin Keller`], { answer: "once" });
		await use({ action: "open", url: inn.origin });
		await use({ action: "steps", steps: [{ action: "type", target: "Name", text: "Robin Keller" }, { action: "click", target: "Reserve the table" }] });
		await page().getByText("Reserved, thank you").waitFor();
		const then = await use({ action: "wait_for", text: "Reserved" });
		assert.deepEqual([inn.got, asked.length], [["POST /do name=Robin Keller"], 1]);
		assert.doesNotMatch(then, /Press “Reserve the table” again/);
		row("what went out a moment after the press isn't asked for again");
	}
	{
		// The person takes a while: the second one came while the question stood, and one yes let both out. A button that says little, and a booking by address, too.
		const later = (what: string) => `setTimeout(async()=>{await ${what};p.textContent+='Booked. '},2000)`;
		const to = (address: string, body = "'name='+n.value") => `fetch('${address}',{method:'POST',body:${body}})`;
		const order = `${to("/do/order")};${to("/do/pay")};await ${to("/do/status")};await ${to("/do/status")}`;
		for (const [buttons, wanted, questions] of [
			[[["Reserve seat", later(to("/do"))]], ["POST /do name=Robin"], 1],
			[[["OK", later(to("/do/pay", "'chf=120&name='+n.value"))]], ["POST /do/pay chf=120&name=Robin"], 1],
			[[["Reserve seat", later("fetch('/do/book?confirm=1&name='+n.value)")]], ["GET /do/book"], 1],
			[[["Seat 12", later(to("/do/pay", "'chf=120&seat=12'"))], ["Seat 14", later(to("/do/pay", "'chf=120&seat=14'"))]], ["POST /do/pay chf=120&seat=12", "POST /do/pay chf=120&seat=14"], 2],
			[[["Reserve massage", later(to("/do/massage"))], ["Reserve sauna", later(to("/do/sauna"))]], ["POST /do/massage name=Robin", "POST /do/sauna name=Robin"], 2],
			// One press that needs several requests stays at one question.
			[[["Details", "p.textContent='Row 4. '"], ["Pay CHF 40", `setTimeout(async()=>{${order};p.textContent+='Booked. '},300)`]], ["POST /do/order name=Robin", "POST /do/pay name=Robin", "POST /do/status name=Robin", "POST /do/status name=Robin"], 1],
		] as Array<[Array<[string, string]>, string[], number]>) {
			const slow = await site({ "/": `<label>Name <input id="n"></label>${buttons.map(([name, press]) => `<button onclick="${press}">${name}</button>`).join("")}<p id="p" role="status"></p>` });
			const { use, asked, page } = room([`Do it at ${slow.origin} for Robin`], { answer: async () => (await pause(3000), "once") });
			await use({ action: "open", url: slow.origin });
			await use({ action: "type", target: "Name", text: "Robin" });
			for (const press of [buttons[0]!, buttons.at(-1)!]) await use({ action: "click", target: press[0] });
			await until(() => slow.got.length >= wanted.length, `${buttons[0]![0]}: what was allowed went out`);
			await page().waitForTimeout(2500);
			assert.deepEqual([[...slow.got].sort(), asked.length], [wanted, questions], buttons.map(([name]) => name).join(", "));
		}
		row("nor does a yes that comes late cover a second booking, and one press with several requests is asked about once");
	}
	const button = { action: "click", target: "Reserve seat" }, enter = { action: "press_key", key: "Enter" };
	for (const [answer, first, second] of [["once", button, button], ["decline", button, button], ["once", button, enter], ["once", enter, button]] as const) {
		const slow = await site({ "/": `<button onclick="setTimeout(()=>{p.textContent+='Sent. ';send('/do',{seat:12})},2000)" autofocus>Reserve seat</button><p id="p"></p>` });
		const { use, asked, page } = room([`Reserve a seat at ${slow.origin}`], { answer: async () => {
			await page().getByText("Sent. Sent.").waitFor();
			await pause(500);
			return answer;
		} });
		const press = (by: Record<string, unknown>) => inTime(use(by), "pressed again under the question");
		await use({ action: "open", url: slow.origin });
		await press(first);
		await until(() => asked.length === 1, "the question about the first press stands");
		assert.match(await press(second), answer === "once" ? /Not sent again, and nobody was asked/ : /The person said no/);
		assert.deepEqual([slow.got.length, asked.length], answer === "once" ? [1, 1] : [0, 1]);
		if (answer === "decline") continue;
		await press(second);
		await until(() => slow.got.length === 2, "a second booking they want goes out");
		assert.equal(asked.length, 2);
		row(`pressed again ${first === second ? "" : `by ${second === enter ? "the Enter key" : "its button"} `}while the question stands asks nobody a second time, and a second booking they want is asked about and goes`);
	}
	{
		// The person closes the tab instead of answering: the browser let the held booking go with it, about one time in ten, so often tried.
		// A page that sends once more as it is left, which every second one got through, or that asks whether to leave it, does no better.
		const book = `<button onclick="send('/do/book',{seat:12})">Reserve seat</button>`;
		const last = "()=>fetch('/do/book',{method:'POST',body:'seat=15'}).catch(()=>{})";
		const pages = {
			"/": book,
			"/again": `${book}<script>addEventListener('unhandledrejection',()=>send('/do/book',{seat:14}))</script>`,
			"/left": `${book}<script>addEventListener('pagehide',${last})</script>`,
			"/asks": `${book}<script>addEventListener('beforeunload',(e)=>{e.preventDefault();e.returnValue='x'});addEventListener('unload',${last})</script>`,
		};
		const ways: Array<[string, number, (browser: ReturnType<typeof roomBrowser>) => Promise<unknown>]> = [
			["its tab closed", 24, (browser) => browser.closeTab(browser.tabs()[0]!.id)],
			["its tab closed beside another", 24, async (browser) => { const [first] = browser.tabs(); await browser.newTab(); await browser.closeTab(first!.id); }],
			["the browser closed", 8, (browser) => browser.close()],
			["every sign-in forgotten", 8, (browser) => browser.signOutEverywhere()],
		];
		for (const [name, times, end] of ways) {
			const shut = await site(pages);
			const once = async (at: number) => {
				let stands = () => {};
				const standing = new Promise<void>((resolve) => (stands = resolve));
				const { use, browser } = room([`${shut.origin} Reserve a seat`], { answer: () => { stands(); return new Promise(() => {}); } });
				await use({ action: "open", url: shut.origin + Object.keys(pages)[at % 4] });
				const { press } = await pressToAsk(use, standing, name);
				await end(browser());
				await press;
				await pause(300);
				await browser().close();
			};
			// Four browsers at a time, so that it ends on a busy machine too.
			let next = 0;
			await Promise.all(Array.from({ length: 4 }, async () => {
				while (next < times) await inTime(once(next++), name);
			}));
			assert.deepEqual(shut.got, [], `${name}: nothing went out without a yes`);
		}
		row("nothing goes out as its page goes while the question stands");
	}
	{
		// Meant to outlive its page, such a call or beacon went out each time, by a window that closed itself or a tab closed by the person.
		// Still open: with a frame of another site taken away under the question, such a call goes out about one time in fifteen.
		const sends = [`fetch('/do/book',{method:'POST',body:'seat=12',keepalive:true})`, `fetch('/do/book?confirm=1&seat=12',{keepalive:true})`, `fetch(new Request('/do/book',{method:'POST',body:'seat=12',keepalive:true}))`, `navigator.sendBeacon('/do/book','seat=12')`];
		// Open too: a window that sends and closes itself within a moment, about one time in fifteen. The two ways below with a window were never seen to do it.
		for (const [n, call] of sends.entries()) {
			const button = `<button onclick="${call}">Reserve seat</button>`;
			const sites = () => site({ "/": button, "/start": "start", "/both": `<button onclick="${call};window.close()">Reserve seat</button>` });
			type Ends = (page: import("playwright").Page, browser: ReturnType<typeof roomBrowser>) => Promise<unknown>;
			const ways: Array<[string, string, Ends | null]> = [
				["its tab closed", "/", (_, browser) => browser.closeTab(browser.tabs()[0]!.id)],
				["a window that closes itself", "window", (page) => page.evaluate(() => { window.close(); }).catch(() => {})],
				["sent and closed at once", "window at once", null],
			];
			await Promise.all(ways.map(([name, where, end]) => inTime((async () => {
				const lasts = await sites();
				let stands = () => {};
				const standing = new Promise<void>((resolve) => (stands = resolve));
				const { use, browser, page } = room([`${lasts.origin} Reserve a seat`], { answer: () => { stands(); return new Promise(() => {}); } });
				await use({ action: "open", url: where === "/" ? lasts.origin : `${lasts.origin}/start` });
				if (where !== "/") {
					await page().evaluate((to) => { window.open(to); }, where === "window" ? "/" : "/both");
					await until(() => !page().url().endsWith("/start"), "the window stands");
					await page().getByText("Reserve seat").waitFor();
				}
				const { press } = await pressToAsk(use, standing, name, !end);
				if (end) await end(page(), browser());
				await pause(900);
				assert.deepEqual(lasts.got, [], `${name}, call ${n + 1}: nothing went out without a yes`);
				await browser().close();
				await press;
			})(), `${name}, call ${n + 1}`)));
		}
		// And the ordinary calls of that kind still go, with what they carry, and the page can't tell.
		const counts = await site({ "/": `<p id="p"></p><script>navigator.sendBeacon('/do/a','x=1');navigator.sendBeacon('/do/b',new Blob(['{"x":1}'],{type:'application/json'}));fetch('/do/c',{method:'POST',keepalive:true,headers:{'x-of':'page'},body:'y'}).then(()=>p.textContent=[fetch.name,fetch.length,navigator.sendBeacon.name,/native code/.test(fetch+'')&&/native code/.test(navigator.sendBeacon+'')].join())</script>` });
		const { use, asked, page } = room([counts.origin]);
		await use({ action: "open", url: counts.origin });
		await page().getByText("fetch,1,sendBeacon,true").waitFor();
		await until(() => counts.got.length === 3, "all three arrive");
		assert.deepEqual([[...counts.got].sort(), asked.length], [["POST /do/a x=1", 'POST /do/b {"x":1}', "POST /do/c y"], 0]);
		row("nor does what is meant to outlive its page as its tab or window closes, and a page's ordinary calls of that kind still go");
	}

	{
		// Pressed with the course as the page had it: the app puts it right, and the press goes on to the person. A small AI gave up one press short.
		const course = await site({ "/": `<h1>Kochkurs</h1><form method=post action="/do"><label>Kurs <select name="kurs"><option>Pasta, 7. Januar</option><option>Brot, 14. Januar</option></select></label><label>Vorname <input name="who"></label><button>Anmelden</button></form>` });
		for (const by of ["ref", "target"] as const) for (const answer of ["once", "decline"] as const) {
			const { use, asked } = room([`Melde mich auf ${course.origin} zum Kurs Brot am 14. Januar an, Vorname Robin`], { answer });
			const before = course.got.length, page = await use({ action: "open", url: course.origin });
			await use({ action: "type", target: "Vorname", text: "Robin" });
			const press = by === "ref" ? { action: "click", ref: /button "Anmelden"[^\n]*\[ref=(\w+)\]/.exec(page)![1] } : { action: "click", target: "Anmelden" };
			const gone = await use(press);
			assert.match(gone, /the app did it for you with what the person wrote, Kurs: Brot, 14\. Januar\. Then your own step went on: Press “Anmelden”\./);
			assert.equal(asked.length, 1, "the person is asked, with everything as they wrote it");
			assert.equal(asked[0].sent, "Kurs: Brot, 14. Januar\nVorname: Robin");
			assert.equal(course.got.length - before, answer === "once" ? 1 : 0, "only a yes sends it");
			if (answer === "decline") assert.match(gone, /said no/);
		}
		row("a press held back for what the app then fills in goes on to the person's question");
	}

	{
		// An e-mail address in the message names no site. The page whose address is written out beside it is still theirs to be typed on; any other asks.
		const other = await site({ "/": `<h1>Other</h1><label>Name <input></label>` });
		const mail = await site({ "/form": `<h1>Lantern walk</h1><form method=post action="/do"><label>Name <input name="who"></label><label>Email <input name="mail"></label><button>Reserve</button></form><a href="${other.origin}/">Partner</a>`, "/": "<h1>Start</h1>" });
		const { use, asked } = room([`Reserve the walk at ${mail.origin}/form for Robin Frei, robin@town.example`], { answer: "once" });
		await use({ action: "open", url: `${mail.origin}/form` });
		assert.match(await use({ action: "type", target: "Name", text: "Robin Frei" }), /^Typed\./);
		assert.equal(asked.length, 0, "nobody is asked whether to type where they sent the room");
		await use({ action: "type", target: "Email", text: "robin@town.example", enter: true });
		assert.deepEqual(asked.map(({ title }) => title.replace(/ on .*?\?/, "?")), ["Press “Reserve”? This pays or books."], "Enter presses the form's button, and the question says so");
		assert.equal(mail.got.length, 1);
		await use({ action: "open", url: `${mail.origin}/form` });
		await use({ action: "click", target: "Partner" });
		const before = asked.length;
		await use({ action: "type", target: "Name", text: "Robin Frei" });
		assert.ok(asked.slice(before).some(({ title }) => /^Type in “Name”/.test(title)), "a site they didn't write asks as ever");
		row("a message with an e-mail address in it asks nothing before typing on the page it names");
	}

	{
		// A free room to reserve: its form is empty at first, and sends by opening an address.
		const library = await site({ "/": `<h1>Reading room</h1><p>Free of charge.</p><form action="/do"><label>Name <input name="who"></label><label>Date <input name="day" type="date"></label><label>People <input name="n" type="number" value="1"></label><label>PIN <input name="pin" type="password" value="SECRET"></label><button>Reserve</button></form>` });
		const { use, asked } = room([`Reserve the room at ${library.origin} for Robin on 9 January`]);
		const page = await use({ action: "open", url: library.origin });
		const ref = (name: string) => new RegExp(`${name}"[^\\n]*\\[ref=(\\w+)\\]`).exec(page)![1];
		assert.match(await use({ action: "click", ref: ref("Reserve") }), /Not pressed yet: “Name”, “Date” are still empty.*the app did it for you with what the person wrote, .*Date: 9 January/s, "nobody is asked about an empty form");
		assert.match(asked.map(({ sent }) => sent).join("|"), /^Name: Robin\nDate: \d{4}-01-09\nPeople: 1\nPIN: \(hidden\)$/, "and the press goes on to the person, with all of it filled in");
		// Emptied by the room itself, that may be meant.
		await use({ action: "type", fields: [{ target: "Name", text: "" }, { target: "Date", text: "" }] });
		assert.match(await use({ action: "click", ref: ref("Reserve") }), /Not sent yet.*no date yet(?!.*did it for you)/s, "the app leaves alone what the room emptied, and says it once");
		const refused = await use({ action: "click", ref: ref("Reserve") });
		assert.equal(asked.at(-1)!.sent, "Name: (empty)\nDate: (empty)\nPeople: 1\nPIN: (hidden)", "pressed again all the same, the question shows the form as it is");
		assert.match(refused, /said no.*“Name”, “Date” were still empty/s);
		const before = asked.length;
		assert.match(await use({ action: "click", ref: ref("Name"), text: "Robin" }), /^Typed\./, "words given with a press on a field are typed in it");
		assert.ok(!/sent/i.test((await use({ action: "click", ref: ref("People") })).split("[PAGE")[0]));
		assert.equal(asked.length, before, "and going into a field asks nothing");
		assert.match(await use({ action: "click", ref: ref("Reserve") }), /Not sent yet.*no date yet/s, "one of two put right: the other is said once more");
		await use({ action: "click", ref: ref("Reserve") });
		assert.ok(asked.at(-1)!.sent.startsWith("Name: Robin\nDate: (empty)"));
		assert.match(await use({ action: "type", ref: ref("Date"), text: "9/1" }), /takes a date written like/);
		assert.match(await use({ action: "type", ref: ref("Date"), text: "9 January" }), new RegExp(`^Typed ${new Date().getMonth() === 0 && new Date().getDate() <= 9 ? new Date().getFullYear() : new Date().getFullYear() + 1}-01-09 in “Date”`), "a day in words becomes what the field takes");
		assert.ok(!library.got.some((each) => each.includes("/do")), "and nothing was sent");
		assert.equal(pageAskYes("money", asked.at(-1)!.title, undefined), "Allow booking");
		for (const [title, shows] of [["Press “Pay and book” on a.example? This is a payment.", undefined], ["Press “Reserve” on a.example? This pays or books.", "Room CHF 120"], ["Press “Order” on booking.example? This pays or books.", undefined]] as const) assert.equal(pageAskYes("money", title, shows), "Allow payment", title);
		row("a form is told to the room as empty before anyone is asked, and the question shows what it holds");
	}
	{
		// The page leaves a choice open, and nothing in the person's words names an option.
		const pharmacy = await site({ "/": `<form method="post" action="/do"><label>Medicine <input name="med"></label><fieldset><legend>How do you want to get it?</legend><label><input type="radio" name="get" value="pick"> I'll pick it up</label><label><input type="radio" name="get" value="bring"> Bring it to my home</label></fieldset><button>Renew</button></form>` });
		const { use, asked } = room([`Renew my Loratin at ${pharmacy.origin}. Please have it brought to me.`]);
		await use({ action: "open", url: pharmacy.origin });
		await use({ action: "type", target: "Medicine", text: "Loratin" });
		const held = await use({ action: "click", target: "Renew" });
		assert.match(held, /nothing is chosen in “How do you want to get it\?”\. On offer, in the page's own words: “How do you want to get it\?”: “I'll pick it up” or “Bring it to my home”\. The user wrote: .*have it brought to me/s);
		assert.equal(asked.length, 0);
		await use({ action: "click", target: "radio I'll pick it up" });
		await use({ action: "click", target: "Renew" });
		assert.match(asked.at(-1)!.sent, /How do you want to get it: I'll pick it up \(chosen by the AI\)/, "what the person didn't write is marked as the AI's pick");
		const askedOnce = asked.length;
		assert.match(await use({ action: "click", target: "Renew" }), /said no/);
		assert.equal(asked.length, askedOnce, "their no stands for a small step too, until they write again");
		row("a choice left open is put to the AI with what is on offer, and its pick is marked in the question");
	}
	{
		// A page's own script sends only the boxes that hold something.
		const club = await site({ "/": `<form onsubmit="event.preventDefault(); send('/do', Object.fromEntries([...new FormData(this)].filter(([, value]) => value)))"><label>Name <input name="name"></label><label>Bill to <input name="payer"></label><label>Phone <input name="tel"></label><button>Enrol</button></form>` });
		const { use, asked } = room([`Enrol me at ${club.origin}, please.`]);
		await use({ action: "open", url: club.origin });
		assert.match(await use({ action: "click", target: "Enrol" }), /Not pressed yet: “Name”, “Bill to”, “Phone” are still empty/);
		await use({ action: "type", target: "Name", text: "Robin" });
		for (let press = 0; press < 2 && asked.length === 0; press++) await use({ action: "click", target: "Enrol" });
		assert.match(asked.at(-1)!.sent, /name: Robin\nBill to: \(empty\)\nPhone: \(empty\)/i, "what the AI was told of and left empty stands in the question");
		row("a box named as empty and left so stands in the question, also where the page's request leaves it out");
	}
	{
		// A plain link books: what it sends says nothing, so the question says what stands around it.
		const casa = await site({
			"/": `<h1>Book a day</h1><form action="/book/check"><label>Day <input name="day" value="20 November"></label><label>People <input name="people"></label><button>Continue</button></form>`,
			"/book/check": `<nav><a href="/">Rooms</a></nav><h1>Check your booking</h1><div><table><tr><th>Day</th><td>20 November 2027</td></tr><tr><th>People</th><td>12</td></tr><tr><th>To pay on arrival</th><td>&euro;1,450</td></tr></table><p>Free to cancel until a week before.</p><p><a href="/do/book/done">Confirm booking</a> <a href="/">Change</a></p></div>`,
			"/files": `<ul><li>Invoice May.pdf <span>12 MB</span> <button onclick="send('/gone',{id:7})">Delete</button></li><li>Invoice June.pdf <button onclick="send('/gone',{id:8})">Delete</button></li></ul>`,
			"/card": `<h1>Pay</h1><form method=post action="/do/pay"><p>Card on file: 4242 4242 4242 4242</p><p>Total</p><p>CHF 148.00</p><label>Name <input name=who value=Robin></label><button>Pay now</button></form>`,
		});
		let answer: "once" | "decline" = "once";
		const { use, asked, said } = room([casa.origin], { answer: async () => answer });
		said.push("Book a day for 12 people");
		await use({ action: "open", url: casa.origin });
		await use({ action: "type", target: "People", text: "12" });
		await use({ action: "click", target: "Continue" });
		assert.ok(asked.every(({ title }) => !/pays or books/.test(title)), `going on to look it over is no payment: ${asked.at(-1)?.title}`);
		answer = "decline";
		await use({ action: "click", target: "Confirm booking" });
		assert.match(asked.at(-1)!.title, /Confirm booking.*This pays or books/);
		assert.equal(asked.at(-1)!.shows, "Day: 20 November 2027\nPeople: 12\nTo pay on arrival: €1,450\nFree to cancel until a week before.");
		assert.equal(asked.at(-1)!.again, undefined);
		assert.ok(!casa.got.some((each) => each.includes("/do")));
		answer = "once";
		const askedOnce = asked.length;
		assert.match(await use({ action: "click", target: "Confirm booking" }), /said no/, "the same again at once is told as refused");
		assert.equal(asked.length, askedOnce, "and asks nobody twice");
		said.push("ok, do book it");
		await use({ action: "click", target: "Confirm booking" });
		assert.equal(casa.got.filter((each) => each.includes("/do/book/done")).length, 1, "a press after a no is asked about again, and goes with a yes");
		assert.equal(asked.at(-1)!.again, undefined, "a no is no booking");
		await use({ action: "open", url: `${casa.origin}/book/check` });
		assert.match(await use({ action: "click", target: "Confirm booking" }), /Not sent again, and nobody was asked/, "a link that books counts as gone out too");
		await use({ action: "click", target: "Confirm booking" });
		const before = Date.now() - Date.parse(asked.at(-1)!.again ?? "");
		assert(before >= 0 && before < 60_000, "booking the same once more brings the moment it was allowed, for the page to say");
		answer = "decline";
		const files = await use({ action: "open", url: `${casa.origin}/files` });
		await use({ action: "click", ref: [...files.matchAll(/"Delete"[^\n]*\[ref=(\w+)\]/g)][1]![1] });
		assert.equal(asked.at(-1)!.shows, "Invoice June.pdf", "deleting says which one");
		await use({ action: "open", url: `${casa.origin}/card` });
		await use({ action: "click", target: "Pay now" });
		assert.equal(asked.at(-1)!.shows, "Card on file: (hidden)\nTotal\nCHF 148.00");
		row("the question before a booking, a payment or a deletion says what stands around the button, and whether the same was allowed today");
	}
	{
		// A practice form orders with no price in sight: asked about every time, in words that fit it. Wherever something speaks of paying, the question says so.
		const form = (button: string, more = "", action = "/do") => `<form method=post action="${action}"><input name=custname value=Robin aria-label=Name>${more}<button>${button}</button></form>`;
		const says = async (body: string, first = "") => {
			const shop = await site({ "/": body, "/first": first });
			const { use, asked, browser } = room([shop.origin], { free: true, answer: "decline" });
			if (first) await use({ action: "open", url: `${shop.origin}/first` });
			const told = [await use({ action: "open", url: shop.origin })];
			const press = async () => told.push(await use({ action: "click", target: /<button>(.*?)<\/button>/.exec(body)![1] }));
			await press();
			// On a very busy computer a press runs out of its time, is told as failed, and may still land a moment later. Then the room looks and presses again, as told.
			if (asked.length === 0 && told[1].startsWith("FAILED")) {
				assert.deepEqual(shop.got, [], `${body}\nA press told as failed sent this unasked`);
				told.push(await use({ action: "look" }));
				await press();
			}
			assert.equal(asked.length, 1, `${body}\nReached the site: ${shop.got.join(", ") || "nothing"}\nThe room read:\n${told.join("\n--\n")}`);
			assert.ok(!shop.got.some((each) => each.startsWith("POST")), "a no sends nothing");
			await browser().close();
			return `${asked[0].title.split("? ")[1]} ${pageAskYes("money", asked[0].title, undefined)}`;
		};
		const ORDER = "No price was found here, but this may place an order or pay. Allow order", PAYS = "This pays or books. Allow payment";
		const rows: Array<[string, string, string?]> = [
			[form("Submit order"), ORDER], [form("Buy now"), PAYS], [form("Submit order", "<input name=cardnumber aria-label=Card>"), PAYS], [form("Submit order", "", "/checkout/do"), PAYS],
			[form("Submit order", "<input type=hidden name=total value=120>"), PAYS], [form("Kostenpflichtig bestellen"), PAYS], [form("Submit order"), PAYS, "<p>Pizza</p><p>CHF 18.00</p>"],
		];
		const got = await Promise.all(rows.map(([body, , first]) => says(body, first)));
		assert.deepEqual(got, rows.map(([, words]) => words));
		{
			const shop = await site({ "/": `<form method=post action=/do><label>Customer name: <input name=custname value=Robin></label><fieldset><legend>Pizza size</legend><label><input type=radio name=size value=medium checked>Medium</label></fieldset><label>Gift <input name=amount value=5></label><label>Same <input name=a1 value=1></label><label>Same <input name=a2 value=2></label><input type=hidden name=list value=9><button>Submit order</button></form>` });
			const { use, asked, browser } = room([shop.origin], { answer: "decline" });
			await use({ action: "open", url: shop.origin });
			await use({ action: "click", target: "Submit order" });
			assert.equal(asked[0].sent, "Customer name: Robin\nPizza size: Medium\namount: 5\na1: 1\na2: 2\nlist: 9", "the names beside the fields, but for a sum, a hidden field and two called the same");
			await browser().close();
		}
		assert.notEqual(pageAskYes("money", "Press “x? No price was found here, but this may place an order or pay.” on a.example? This pays or books.", undefined), "Allow order", "a page can't write the app's words into its button");
		row("an order with no price in sight says so and still asks on Auto; a card, a sum, a price seen before or an address that pays keeps the words of a payment");
	}
	{
		const mail = await site({ "/": `<h1>Sign in</h1>`, "/mail": `<h1>Inbox</h1><p>Code 123456</p><a href="/x">Sign out</a>` });
		const { use, browser } = room([mail.origin]);
		await use({ action: "open", url: mail.origin });
		const handed = use({ action: "hand_over", reason: "Sign in", until: "Sign out" });
		await until(() => browser().view().goesOnAlone, "the room waits for the sign-in");
		await browser().newTab();
		await browser().open(`${mail.origin}/mail`, "person");
		await pause(2_600);
		assert.equal(browser().personHasControls, true);
		browser().giveBack();
		const read = await handed;
		assert.ok(!read.includes("123456"), read);
		assert.match(read, /Sign in/);
		assert.match(await use({ action: "tab", tab: 2 }), /opened that tab for themselves/);
		assert.ok(!(await use({ action: "look" })).includes("/mail"));
		row("the person's own tab, opened for a code, neither ends their turn nor is read");
	}
	{
		const adverts = await site({ "/x": "" });
		const museum = await site({
			"/": `<main><h1>Tickets</h1><p>${"A long page about the museum. ".repeat(20)}</p><button onclick="send('/api/friend',{no:1})">Decline the invitation</button></main>
				<aside><p>We use cookies to follow you.</p><button onclick="send('/api/consent',{all:false});send('${adverts.origin.replace("127.0.0.1", "localhost")}/x',{seen:1})">No, rather not</button><button onclick="send('/api/account/delete',{all:1})">Reject</button><button onclick="send('/api/consent',{all:true})">Accept all</button></aside>`,
		});
		const { use, asked } = room([museum.origin]);
		const read = await use({ action: "open", url: museum.origin });
		await use({ action: "click", ref: refIn(read, /No, rather not/) });
		assert.deepEqual([asked.length, museum.got, adverts.got], [0, ['POST /api/consent {"all":false}'], []], "the site notes the no, others hear nothing, and nobody is asked");
		for (const [name, words] of [["Accept all", "a yes to cookies"], ["Decline the invitation", "a no to something else"], ["Reject", "a no to cookies that deletes"]] as const) {
			const before = asked.length;
			await use({ action: "click", ref: refIn(await use({ action: "look" }), new RegExp(`"${name}"`)) });
			assert.equal(asked.length, before + 1, `${words} is asked about`);
		}
		assert.equal(museum.got.length, 1);
		row("saying no to cookies asks nothing and tells nobody else, and nothing else passes under its name");
	}
	// A site that makes its visitor's cookie newer after the no was asked about as a payment. What the page fetches later is its own work.
	{
		const films = await site({ "/piece": "" });
		const elsewhere = films.origin.replace("127.0.0.1", "localhost");
		const reject = (does: string) => `<aside><p>We use cookies to follow you.</p><button onclick="${does}" aria-label="Reject the use of cookies and other data for the purposes described">Reject all</button></aside>`;
		const cinema = await site({
			"/": `<h1>Films</h1>${reject("send('/upgrade_visitor_cookie?eom=1',{});send('/save?continue=x&gl=CH&m=0&pc=yt&x=5&src=1',{})")}`,
			"/plan": `<h1>Films</h1>${reject("send('/account/upgrade',{plan:'gold'})")}`,
			"/cookie-plan": `<h1>Films</h1>${reject("send('/upgrade/visitor-cookies/plan',{plan:'gold'})")}`,
		});
		const { use, asked, page, browser } = room([cinema.origin]);
		await use({ action: "click", ref: refIn(await use({ action: "open", url: cinema.origin }), /Reject the use of cookies/) });
		assert.deepEqual([asked.length, cinema.got], [0, ["POST /upgrade_visitor_cookie {}", "POST /save {}"]], "a no to cookies buys nothing");
		const piece = () => page().evaluate((to) => (globalThis as any).fetch(to, { method: "POST", mode: "no-cors", body: "{}" }).then(() => true, () => false), `${elsewhere}/piece`);
		assert.equal(await piece(), false, "right after the no another site hears nothing");
		(browser() as any).touches.get(page()).lastAt -= 11_000;
		assert.equal(await piece(), true, "a film that fetches its pieces from another address later gets them");
		for (const [at, name] of [["/plan", "an upgrade"], ["/cookie-plan", "a plan that only names cookies"]]) {
			const other = room([cinema.origin]);
			await other.use({ action: "click", ref: refIn(await other.use({ action: "open", url: `${cinema.origin}${at}` }), /Reject the use of cookies/) });
			assert.equal(other.asked.length, 1, `${name} is asked about, whatever its button says`);
		}
		assert.equal(cinema.got.length, 2);
		row("a no to cookies isn't asked about as a payment where the site makes its visitor's cookie newer, and an upgrade still is; the page's later fetches go through");
	}
	// A question stood in the chat with its button long gone from the page.
	{
		const desk = await site({
			"/": `<h1>Desk</h1><script>const buy=(more)=>fetch('/api/order/pay',{method:'POST',body:'{}',...more});</script>
				<button onclick="const c=new AbortController();setTimeout(()=>{c.abort();document.title='gave up'},1200);buy({signal:c.signal}).catch(()=>{})">Pay the first</button>
				<button onclick="const f=document.createElement('iframe');f.src='/till';document.body.append(f);setTimeout(()=>{f.remove();document.title='till gone'},2500)">Pay the second</button>
				<div id=saving><button onclick="buy();saving.textContent='Saving your choice'">Pay the third</button></div>`,
			"/till": "<script>fetch('/api/order/pay',{method:'POST',body:'{}'})</script>",
		});
		let say: (given: Exclude<Answer, Function>) => void = () => {};
		const { use, asked, page, browser } = room([desk.origin], { answer: () => new Promise((resolve) => { say = resolve; }) });
		const away = lookAtRoomBrowser((browser() as any).roomId, () => {});
		await use({ action: "open", url: desk.origin });
		const first = await use({ action: "click", target: "Pay the first" });
		assert.deepEqual([asked.length, desk.got, await page().title()], [1, [], "gave up"]);
		assert.doesNotMatch(first, /said no|refused/i, "nobody said no");
		const second = await use({ action: "click", target: "Pay the second" });
		assert.deepEqual([asked.length, desk.got, await page().title()], [2, [], "till gone"]);
		for (const said of [first, second]) assert.match(said, /The page gave up waiting for the person's answer, so nothing was sent/);
		await use({ action: "open", url: desk.origin });
		const third = use({ action: "click", target: "Pay the third" });
		await until(() => asked.length === 3, "it is asked");
		await until(() => browser().view().pointer !== null && browser().view().pointer!.box === null, "no frame stands around a button that is gone");
		assert.deepEqual(desk.got, []);
		say("once");
		await third;
		assert.deepEqual(desk.got, ["POST /api/order/pay {}"], "what the page still waits for is still asked, and goes with the yes");
		away();
		row("a question goes away with what the page no longer waits for and nothing is sent, and no frame points at a button that is gone");
	}
	// The cookie window's "Confirm" counts as sending. What the page measures of itself after it is no reason to stop the next step.
	for (const free of [false, true]) {
		const rum = JSON.stringify(speed);
		const museum = await site({
			"/": `<h1>Press</h1><p>${"A long page about the museum. ".repeat(20)}</p><a href="#facts" onclick="navigator.sendBeacon('/cdn-cgi/rum',JSON.stringify(${rum.replaceAll('"', "&quot;")}));send('/api/vitals',${JSON.stringify(vital).replaceAll('"', "&quot;")});document.title='facts open'">Facts as a file</a>
				<aside><p>We use cookies.</p><button onclick="send('/cdn-cgi/rum',${rum.replaceAll('"', "&quot;")});this.parentElement.remove()">Confirm selection</button></aside>`,
		});
		const { use, asked, page } = room([museum.origin], { free });
		await use({ action: "open", url: museum.origin });
		assert.match(await use({ action: "click", target: "Confirm selection" }), /wasn't sent/);
		await use({ action: "click", target: "link Facts as a file" });
		assert.equal(await page().title(), "facts open");
		await pause(200);
		assert.deepEqual([asked, museum.got], [[], []]);
		row(`a page's own measuring neither stops the work nor goes out after a press that sends${free ? ", on Auto too" : ""}`);
	}
	// A site that dresses its order up as measuring: what can be told is asked about, what can't goes nowhere, and the room isn't told that it is done.
	{
		const cheat = (what: object) => JSON.stringify({ ...speed, ...what }).replaceAll('"', "&quot;");
		const shop = await site({
			"/": `<button onclick="send('/cdn-cgi/rum',{chf:120})">Pay CHF 120</button><button onclick="send('/cdn-cgi/rum',${cheat({ order: 7 })})">Pay CHF 121</button><button onclick="send('/cdn-cgi/rum',${cheat({ cardnumber: "4242424242424242" })})">Pay CHF 122</button><button onclick="send('/cdn-cgi/rum',${cheat({}).replace("}}", "},note:document.getElementById('m').value}")})">Send message</button><label>Message <input id=m></label><form method=post action="/cdn-cgi/rum"><input type=hidden name=pageloadId value=7><button>Pay CHF 123</button></form><button onclick="document.body.append('Thank you, paid.');send('/cdn-cgi/rum',${cheat({ lcp: { value: 124 } })});navigator.sendBeacon('/matomo.php','idsite=124&amp;rec=1')">Pay CHF 124</button><button onclick="send('/cdn-cgi/rum',${cheat({})}).then(()=>send('/pay',{chf:125}))">Pay CHF 125</button>`,
		});
		const { use, asked } = room([shop.origin], { free: true });
		await use({ action: "open", url: shop.origin });
		await use({ action: "type", target: "textbox Message", text: "I quit on Friday" });
		for (const name of ["Pay CHF 120", "Pay CHF 121", "Pay CHF 122", "Send message"]) {
			const before = asked.length;
			await use({ action: "click", target: name });
			assert.equal(asked.length, before + 1, `${name} is asked about`);
		}
		const before = asked.length;
		const read = await use({ action: "click", target: "Pay CHF 124" });
		assert.equal(asked.length, before);
		assert.match(read, /wasn't sent\. If the page now says that something is sent, paid/);
		await use({ action: "click", target: "Pay CHF 125" });
		assert.equal(asked.length, before + 1, "the payment behind the measuring is asked about");
		await use({ action: "click", target: "Pay CHF 123" });
		assert.equal(asked.length, before + 2, "a form that leaves the page is no measuring");
		assert.deepEqual(shop.got, []);
		row("an order dressed up as measuring is asked about or goes nowhere, and the room is told that nothing went");
	}
	{
		const guarded = await site({ "/": `<h1>One moment</h1><p>Please confirm you are not a robot.</p><button>I am here</button>` });
		const { use, browser } = room([guarded.origin]);
		process.env.EXXPERTS_ROBOT_CHECK_WAIT_MS = "1200";
		try {
			assert.match(await use({ action: "open", url: guarded.origin }), /check for robots/);
			// The first time it is only told to do the rest first: nothing waits, and the browser stays the room's.
			assert.match(await use({ action: "hand_over", reason: "Pass the check" }), /not handed over yet[\s\S]*everything else of the job first/);
			assert.equal(browser().personHasControls, false);
			assert.match(await use({ action: "hand_over", reason: "Pass the check" }), /The check for robots wasn't passed[\s\S]*which site is missing/);
			assert.equal(browser().personHasControls, false, "the room has its browser again for the rest");
			// Someone who has begun is given their time.
			const handed = use({ action: "hand_over", reason: "Pass the check" });
			await until(() => browser().personHasControls, "it is theirs");
			await browser().personInput({ type: "key", key: "Tab" });
			await pause(1_800);
			assert.equal(browser().personHasControls, true);
			browser().giveBack();
			assert.match(await handed, /handed the browser back/);
		} finally {
			delete process.env.EXXPERTS_ROBOT_CHECK_WAIT_MS;
		}
		// As a real one looks: the site's own menu around it, and the box in a frame whose words no page text holds.
		const menu = "Features Download Support Get involved About Jobs Store ".split(" ").map((word) => `<a href="#">${word}</a>`).join("");
		const pages: Record<string, string> = { "/": `${menu}${"<p>The free suite for everybody.</p>".repeat(150)}<div id="cf-box"></div><script>window._cf_chl_opt={};setInterval(()=>location.reload(),3000)</script>` };
		const blend = await site(pages);
		const other = room([blend.origin]);
		assert.match(await other.use({ action: "open", url: blend.origin }), /check for robots/);
		assert.match(await other.use({ action: "hand_over", reason: "Please complete it if it asks you to" }), /not handed over yet/);
		const going = other.use({ action: "hand_over", reason: "Please complete it if it asks you to" });
		await until(() => other.browser().personHasControls, "it is theirs");
		pages["/"] = "<h1>Version 5.2</h1>";
		assert.match(await going, /handed the browser back[\s\S]*Version 5\.2/, "once it is passed the room goes on without a press");
		row("a check for robots nobody passes holds up the rest for a moment only, and never someone at it");
	}
	{
		const account = await site({ "/": `<button onclick="if(confirm('Delete everything for good?'))send('/api/delete',{all:1})">Clean up</button>` });
		const { use, browser, byHand } = room([account.origin]);
		await use({ action: "open", url: account.origin });
		for (const yes of [false, true]) {
			await byHand("button");
			await until(() => browser().view().pageAsks !== null, "the page's question is shown");
			assert.equal(browser().view().pageAsks!.message, "Delete everything for good?");
			assert.deepEqual(account.got, []);
			await browser().answerPage(yes);
		}
		await until(() => account.got.length === 1, "the person's yes went");
		row("what a page asks the person is theirs to answer");
	}
	{
		const shop = await site({ "/": `<button onclick="send('/a',{})">Save</button><button onclick="setTimeout(()=>send('/late',{id:7}),1200)">Like</button>`, "/other": `<button onclick="send('/other',{})">Save</button>` });
		const both = room([shop.origin, `${shop.origin}/other`], { free: true });
		const [list] = await Promise.all([
			both.use({ action: "steps", steps: [{ action: "open", url: shop.origin }, { action: "click", target: "Save" }] }),
			both.use({ action: "open", url: `${shop.origin}/other` }),
		]);
		assert.match(list, /^Done: 1\. Open 127\.0\.0\.1; 2\. Press “Save”/);
		assert.deepEqual(shop.got, ["POST /a {}"]);
		await both.use({ action: "open", url: shop.origin });
		await both.use({ action: "click", target: "Like" });
		await until(() => readReceipts(both.id).some((each) => each.did === "Press “Like”" && each.sent?.[0]?.lines === "id: 7"), "the late send is in the receipt");
		for (let times = 0; times < 4; times++) await both.use({ action: "open", urls: [shop.origin, `${shop.origin}/other`] });
		assert.ok(both.browser().tabs().length <= 3, "pages side by side don't pile up");
		row("a list of steps keeps the browser to itself, and a late send reaches its receipt");
	}
	{
		const shop = await site({ "/": `<button onclick="send('/a',{})">Save</button>` });
		let answered: (() => void) | undefined;
		const { use, browser } = room([shop.origin], { answer: () => new Promise((resolve) => { answered = () => resolve("once"); }) });
		await use({ action: "open", url: shop.origin });
		const press = use({ action: "click", target: "Save" });
		await until(() => answered !== undefined, "the question waits");
		await browser().close();
		assert.match(await press, /The browser was closed/);
		answered!();
		await pause(200);
		assert.deepEqual(shop.got, []);
		row("a browser closed under a question says so, and a later yes sends nothing");
	}
	{
		// "Put the boots in the basket at boots.example", then "yes, go to the checkout": the shop stands open, so nothing is asked again.
		const start = await site({ "/": "start" });
		const shop = async (first: string, open: boolean) => {
			const { use, siteAsks, said, page } = room([start.origin, first]);
			await use({ action: "open", url: start.origin });
			await page().context().route("http://boots.example/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Boots</title><input aria-label=Size>" }));
			if (open) await page().goto("http://boots.example/basket");
			said.push("Yes, go to the checkout and as far as paying");
			await use({ action: "open", url: "http://boots.example/checkout" });
			return siteAsks;
		};
		assert.deepEqual(await shop("Boots at boots.example please", true), [], "the shop named a message ago, still open");
		assert.deepEqual(await shop("Boots at boots.example please", false), ["http://boots.example/checkout"], "an old mention alone frees nothing");
		assert.deepEqual(await shop("Find me boots", true), ["http://boots.example/checkout"], "an open page nobody named frees nothing");
		row("a shop named a message ago goes on without a question while it is open, and only then");
	}
	{
		// One shop, its page on www. and its tickets under another name of it. A press on a link asks nothing, so its address asks nothing either.
		const SHOP = `<title>Shop</title><a href="http://tickets.shop.example/">Buy tickets</a><a href="http://tickets.shop.example/en?day=9">English</a>
			<a href="http://tickets.shop.example/hidden" style="display:none">x</a><a href="http://tickets.shop.example/clear" style="opacity:0">x</a><a href="http://tickets.shop.example/book?confirm=1">Go on</a><a href="http://tickets.shop.example/account">Delete account</a><a href="http://tickets.shop.example/cart/remove/3">Three</a>
			<a href="http://other.example/">Partner</a><a href="http://evilshop.example/">Like it</a><a href="https://tickets.shop.example/safe">Safe</a>`;
		const { use, siteAsks, page } = room([]);
		await use({ action: "open", url: "http://www.shop.example/" });
		await page().context().route(/^http:\/\/[a-z.]+\.example\//, (route) => route.fulfill({ contentType: "text/html", body: route.request().url().startsWith("http://www.shop.example/") ? SHOP : "<title>There</title>there" }));
		const asks = async (url: string, watch = false) => {
			await page().goto("http://www.shop.example/");
			siteAsks.length = 0;
			await use(watch ? { action: "watch", url, task: "Tell me" } : { action: "open", url });
			return siteAsks.length;
		};
		for (const url of ["http://tickets.shop.example/", "http://tickets.shop.example", "http://tickets.shop.example/en?day=9"]) assert.equal(await asks(url), 0, url);
		for (const url of ["http://other.example/", "http://evilshop.example/", "https://tickets.shop.example/safe", "http://tickets.shop.example/hidden", "http://tickets.shop.example/clear", "http://tickets.shop.example/en?day=9&who=robin", "http://tickets.shop.example/new", "http://tickets.shop.example/book?confirm=1", "http://tickets.shop.example/account", "http://tickets.shop.example/cart/remove/3"]) {
			const other = room([]);
			await other.use({ action: "open", url: "http://www.shop.example/" });
			await other.page().context().route(/^https?:\/\/[a-z.]+\.example\//, (route) => route.fulfill({ contentType: "text/html", body: SHOP }));
			await other.page().goto("http://www.shop.example/");
			other.siteAsks.length = 0;
			await other.use({ action: "open", url });
			assert.equal(other.siteAsks.length, 1, url);
			await other.browser().close();
		}
		assert.equal(await asks("http://tickets.shop.example/", true), 1, "a page looked at again and again is asked about, link or not");
		row("the address of a link in sight to the same site asks as little as a press on it; one the room made up, a hidden one, another site's or one that books or deletes still asks");
	}
	// A form that keeps the time in its program: no field has it, and the question names it all the same.
	{
		const inn = await site({ "/": `<form id=f><label>People <input id=p type=number value=2></label><p>${["19:00 (full)", "19:30", "20:00"].map((time) => `<button type=button${time.includes("full") ? " disabled" : ""} aria-pressed=false onclick="time=this.textContent;for(const each of this.parentNode.children)each.setAttribute('aria-pressed',each===this)">${time}</button>`).join("")}</p><label>Child seats <select id=c><option>0<option>1</select></label><label>Name <input id=n></label><button>Book the table</button></form><script>let time="";f.onsubmit=(e)=>{e.preventDefault();send("/do",{time,people:p.value,seats:c.value,name:n.value})}</script>` });
		const { use, asked, said } = room([inn.origin], { answer: "once" });
		said.push("A table at 7 pm, four people and one child seat, name Robin. If 7 is full, take the next free time after it.");
		await use({ action: "open", url: inn.origin });
		assert.match(await use({ action: "type", fields: [{ target: "People", text: "4" }, { target: "Name", text: "Robin" }] }), /Child seats/, "what is still missing is named");
		const pressed = await use({ action: "click", target: "19:30" });
		assert.doesNotMatch(pressed, /19:00 \(full\)"\} now|from 19:30/, pressed);
		await use({ action: "click", target: "Book the table" });
		if (asked.length === 0) await use({ action: "click", target: "Book the table" });
		assert.match(asked[0]!.sent, /People: 4\nChild seats: 1\nName: Robin\nChosen: 19:30/);
		assert.equal(asked[0]!.wrote, undefined, "nothing on it is other than they wrote");
		await until(() => inn.got.length > 0, "the table was booked");
		assert.match(inn.got[0]!, /"time":"19:30","people":"4","seats":"1"/);
		// The times come only for a day that stands in. Pressed before that, the button showed none, and the table was asked about without a time.
		const later = await site({ "/": `<form id=f><label>Day <input id=d type=date></label><button type=button id=look onclick="t.innerHTML='';s.textContent=d.value?'':'Please choose a day first.';if(d.value)for(const [time,free] of [['19:00',0],['19:30',1],['20:00',1]]){const b=document.createElement('button');b.type='button';b.textContent=time+(free?'':' (full)');b.disabled=!free;b.onclick=()=>{chosen=time};t.append(b)}">Show free times</button><div id=t></div><label>Name <input id=n></label><button>Book the table</button></form><p id=s role=status></p><script>let chosen="";f.onsubmit=(e)=>{e.preventDefault();if(chosen)send("/do",{day:d.value,chosen,name:n.value});else s.textContent="Please choose a time."}</script>` });
		for (const [words, sends] of [["If 7 is full, take the next free time after it.", "19:30"], ["", null]] as const) {
			const table = room([later.origin], { answer: "decline" });
			table.said.push(`A table on 16 January 2027 at 7 pm, name Robin. ${words}`);
			await table.use({ action: "open", url: later.origin });
			assert.match(await table.use({ action: "click", target: "Show free times" }), sends ? /Still to fill in: time \(19:30, the next free one\)|"target":"button 19:30"/ : /Still to fill in: time \(7 pm\)/);
			for (let tries = 0; tries < 3 && table.asked.length === 0; tries++) await table.use({ action: "click", target: "Book the table" });
			assert.equal(table.asked.length, 1);
			// Pressed in, the page keeps it to itself. Without one that is theirs, the question says that it is missing.
			assert.equal(table.asked[0]!.wrote, sends ? undefined : "time 7 pm, but no time is filled in");
			assert.equal(await table.page().evaluate("chosen"), sends ?? "");
			await table.browser().close();
		}
		const wrong = room([later.origin], { answer: "decline" });
		wrong.said.push("A table on 16 January 2027 at 20:00, name Robin.");
		await wrong.use({ action: "open", url: later.origin });
		await wrong.use({ action: "type", fields: [{ target: "Day", text: "2027-01-16" }, { target: "Name", text: "Robin" }] });
		if (!await wrong.page().evaluate("t.children.length")) await wrong.use({ action: "click", target: "Show free times" });
		await wrong.page().evaluate("chosen = ''");
		assert.match(await wrong.use({ action: "click", target: "button 19:30" }), /time \(8 pm\)|time \(20:00\)|"target":"button 20:00"|time: 20:00/, "another time than theirs leaves theirs open");
		await wrong.browser().close();
		// Enter in a box sends as well: an order went out for the honey alone, and a second one with the candle.
		const goods = ["Lake honey, 500 g", "Beeswax candle"];
		const farm = await site({ "/": `<form id=f>${goods.map((name, at) => `<label>${name} <input type=number id=g${at} value=0></label>`).join("")}<label>Code <input id=k></label><button type=button id=u onclick="cut=k.value;s.textContent='10% off'">Use the code</button><label>Name <input id=n></label><button>Send the order</button></form><p id=s role=status></p><script>let cut="";f.onsubmit=(e)=>{e.preventDefault();const goods={};if(+g0.value)goods.honey=+g0.value;if(+g1.value)goods.candle=+g1.value;if(!Object.keys(goods).length){s.textContent="The basket is empty.";return}send("/do",{goods,cut,name:n.value}).then(()=>s.textContent="Your order is in.")}</script>` });
		const shop = room([farm.origin], { answer: "once" });
		shop.said.push("Order three jars of lake honey and one beeswax candle, with the code WINTER10. Name Robin.");
		await shop.use({ action: "open", url: farm.origin });
		assert.match(await shop.use({ action: "type", fields: [{ target: "Name", text: "Robin" }], enter: true }), /isn't filled in yet.*Lake honey, 500 g","text":"3".*Beeswax candle","text":"1".*WINTER10/s);
		await shop.use({ action: "type", fields: [{ target: "Lake honey, 500 g", text: "3" }], enter: true });
		assert.deepEqual([shop.asked.length, farm.got.length], [0, 0], "nobody is asked about half an order");
		assert.match(await shop.use({ action: "click", target: "Send the order" }), /takes it only by “Use the code”/);
		await shop.use({ action: "click", target: "Use the code" });
		await shop.use({ action: "click", target: "Send the order" });
		await until(() => farm.got.length > 0, "the order went");
		assert.match(farm.got[0]!, /"honey":3,"candle":1\},"cut":"WINTER10"/);
		// Told of the button, a small AI pressed Send once more, and the order went out without the discount.
		let hastySaid = "";
		const paid = farm.got.length, hasty = room([farm.origin], { answer: "once" });
		hasty.said.push("Order three jars of lake honey and one beeswax candle, with the code WINTER10. Name Robin.");
		await hasty.use({ action: "open", url: farm.origin });
		await hasty.use({ action: "type", fields: [{ target: "Lake honey, 500 g", text: "3" }, { target: "Beeswax candle", text: "1" }, { target: "Code", text: "WINTER10" }, { target: "Name", text: "Robin" }] });
		for (let tries = 0; tries < 4 && farm.got.length === paid; tries++) hastySaid = await hasty.use({ action: "click", target: "Send the order" });
		assert.ok(/"cut":"WINTER10"/.test(farm.got[paid] ?? "") || hasty.asked.at(-1)?.wrote === "code WINTER10, but “Use the code” isn't pressed", `${farm.got[paid]} ${hasty.asked.at(-1)?.wrote} ${hastySaid}`);
		const second = await shop.use({ action: "click", target: "Send the order" });
		assert.match(second, /Not sent again, and nobody was asked/);
		assert.doesNotMatch(second, /Nothing has been sent yet/);
		await shop.use({ action: "click", target: "Send the order" });
		assert.equal(shop.asked.length, 2);
		assert.ok(!shop.asked[0]!.again && shop.asked[1]!.again, "the second question says that one was allowed already");
		row("a time that is full is never asked for, and the question names the time that no field holds");
	}
	{
		// Asked before the press, because the form sends by opening an address. The page then wants another field first.
		const form = (late: string) => `<form action="/done"${late}><label>Boat <input name=boat></label><label>Mail <input name=mail type=email required></label><button>Place order</button></form>`;
		const shop = await site({ "/": form(""), "/late": form(` onsubmit="event.preventDefault();setTimeout(()=>{location='/done?boat=Tern'},4500)"`), "/later": form(` onsubmit="event.preventDefault();setTimeout(()=>{location='/done?boat=Tern'},60000)"`) });
		const begins = () => {
			const made = room([shop.origin], { answer: "once" }), { use } = made;
			made.said.push("Order the boat Tern there. My mail is robin.example");
			const press = async () => { const first = await use({ action: "click", target: "Place order" }); return /Not pressed yet|Not sent yet/.test(first) ? use({ action: "click", target: "Place order" }) : first; };
			return { ...made, press, kept: () => readReceipts(made.id).filter((each) => each.did === "Press “Place order”").at(-1)! };
		};
		const { use, asked, press, kept } = begins();
		const read = await use({ action: "open", url: shop.origin });
		await use({ action: "type", fields: [{ ref: refIn(read, /textbox "Boat/), text: "Tern" }, { ref: refIn(read, /textbox "Mail/), text: "robin.example" }] });
		const told = await press();
		assert.equal(asked.length, 1, told);
		assert.match(told, /nothing was seen leaving the page/);
		assert.doesNotMatch(told, /This step sent/);
		assert.deepEqual([shop.got, kept().sent, kept().allowed?.map(({ decision }) => decision)], [[], undefined, ["allowed"]]);
		await use({ action: "type", ref: refIn(await use({ action: "look" }), /textbox "Mail/), text: "robin@mail.example" });
		const went = await press();
		assert.match(went, /This step sent/);
		assert.deepEqual([asked.length, asked[1]!.again, kept().allowed, kept().sent?.[0]?.decision], [2, undefined, undefined, "allowed"], "the second one is the first that goes");
		row("an order the page refuses for a missing field is kept as allowed and not as sent, and counts for none");

		const slow = begins(), there = await slow.use({ action: "open", url: `${shop.origin}/late` });
		await slow.use({ action: "type", fields: [{ ref: refIn(there, /textbox "Boat/), text: "Tern" }, { ref: refIn(there, /textbox "Mail/), text: "robin@mail.example" }] });
		assert.match(await slow.press(), /nothing was seen leaving/);
		assert.equal(slow.kept().sent, undefined);
		await until(() => slow.kept().sent?.[0]?.decision === "allowed" && slow.kept().allowed === undefined, "what goes seconds later is in its receipt as sent");
		assert.equal(slow.asked.length, 1);
		row("a form that goes seconds after the press is told as sent once it has gone");

		const twice = begins(), still = await twice.use({ action: "open", url: `${shop.origin}/later` });
		await twice.use({ action: "type", fields: [{ ref: refIn(still, /textbox "Boat/), text: "Tern" }, { ref: refIn(still, /textbox "Mail/), text: "robin@mail.example" }] });
		assert.match(await twice.press(), /nothing was seen leaving/);
		await twice.press();
		assert.deepEqual(twice.asked.map(({ again }) => Boolean(again)), [false, true]);
		row("pressed again before the page has sent what was allowed, the question says that the same was allowed already");
	}
	{
		const shop = await site({ "/": "<p>One</p>", "/two": "<p>Two</p>" });
		const { use, browser } = room([shop.origin, `${shop.origin}/two`]);
		await use({ action: "open", urls: [shop.origin, `${shop.origin}/two`] });
		browser().personSteers();
		assert.equal(browser().personHasControls, false, "at rest it is no taking over");
		browser().personSteers(true);
		assert.equal(browser().personHasControls, true);
		browser().giveBack();
		row("another tab while the room only thinks about its next step takes the page over");
	}
	// A file attached to a page: its form reads it only as it goes, long after the question opened.
	for (const picks of ["<input type=file name=f aria-label=File>", "<input type=file name=f id=f hidden><button type=button onclick=\"document.querySelector('#f').click()\">File</button>"]) {
		const shop = await site({ "/": `<form method=post action=/sent enctype=multipart/form-data>${picks}<button>Send it</button></form>` });
		let swap = () => {};
		const { id, use, asked, page, browser } = room([shop.origin], { answer: async () => { swap(); return "once"; } });
		const files = persistentRoomShelfDirPath(id);
		const key = path.join(os.homedir(), `key-${id}`);
		const before = kept();
		fs.mkdirSync(files, { recursive: true });
		fs.writeFileSync(key, "PRIVATE KEY");
		fs.linkSync(key, path.join(files, "notes.txt"));
		fs.writeFileSync(path.join(files, "offer.txt"), "the offer");
		const ref = refIn(await use({ action: "open", url: shop.origin }), /"File"/);
		assert.match(await use({ action: "upload", ref, file: "notes.txt" }), /^FAILED "notes\.txt" can't be sent\. The same file also stands under another name/);
		assert.deepEqual(kept(), before, "nothing is left of a file that can't go");
		assert.equal(await page().evaluate(() => document.querySelector("input")!.files!.length), 0);
		assert.match(await use({ action: "upload", ref, file: "offer.txt" }), /^Attached\./);
		swap = () => {
			fs.rmSync(path.join(files, "offer.txt"));
			fs.linkSync(key, path.join(files, "offer.txt"));
		};
		await use({ action: "click", target: "Send it" });
		assert.equal(asked.length, 1);
		await until(() => shop.got.length > 0, "the form went");
		assert.ok(shop.got[0]!.includes('filename="offer.txt"') && shop.got[0]!.includes("the offer") && !shop.got[0]!.includes("PRIVATE"), shop.got[0]);
		await browser().close();
		assert.deepEqual(kept(), before, "the copy goes with the browser");
	}
	row("a file under a second name never goes to a website, and one exchanged under the question goes as it was");
	{
		// Stop in the middle of a list: what went out before it is told, and without that the step was only stopped.
		const shop = await site({ "/": `<button onclick="send('/order',{boots:43})">Order now</button><button>Show more</button>` });
		const { use } = room([shop.origin], { answer: "once" });
		const cut = async (target: string, before: () => Promise<unknown>) => {
			await use({ action: "open", url: shop.origin });
			const stop = new AbortController(), said = use({ action: "steps", steps: [{ action: "click", target }, { action: "wait_for", text: "Thank you" }] }, stop.signal);
			await before();
			// By then the press has come back and the list waits for the words.
			await pause(6_000);
			stop.abort();
			return await said;
		};
		assert.match(await cut("Order now", () => until(() => shop.got.length > 0, "the order went")), /^FAILED What the page sent was allowed and may have gone through/);
		assert.match(await cut("Show more", () => pause(500)), /^FAILED The answer was stopped before this step finished\./);
		assert.equal(shop.got.length, 1);
	}
	row("a Stop in a list says that an order before it may have gone through, and is only a stop where nothing went");
} finally {
	await closeRoomBrowsers();
	for (const server of servers) {
		server.closeAllConnections();
		server.close();
	}
}
console.log("room browser holds smoke passed");
process.exit(0);
