// What the app does by itself on a page the person opened in a room's browser:
//
// - a notice about cookies with a plain no gets that no, in any of its usual shapes, also when it comes late, and never a yes;
// - nothing is pressed where the no isn't plain, where the notice asks for more, where a page only speaks of cookies, while
//   the person's hand is on the page, once they have pressed something themselves, and on a page the room is still at work on.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { createPersistentAgentFromScaffoldInput } from "../src/persistent-agents.js";
import { PLAIN_NO } from "../src/room-browser/cookie-no.js";
import { closeRoomBrowsers, roomBrowser } from "../src/room-browser/room-browser.js";
import { playKeyStore } from "../src/room-browser/sign-ins.js";
import { playedKeyStore } from "./played-key-store.js";
import { waitEvery } from "./smoke-wait.js";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
playKeyStore(playedKeyStore().options);
if (process.platform === "win32") fs.mkdirSync(path.join(os.homedir(), "AppData", "Local"), { recursive: true });
const row = (text: string) => console.log(`✓ ${text}`);
const waitUntil = waitEvery(100, 15_000);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const plain = new RegExp(PLAIN_NO, "u");
for (const no of ["reject all", "decline", "only necessary cookies", "necessary cookies only", "do not consent", "alle ablehnen", "nur notwendige cookies", "nur technisch notwendige cookies zulassen", "tout refuser", "continuer sans accepter", "rechazar todo", "rifiuta tutto", "alles weigeren", "rejeitar todos", "avvisa alla"]) assert.ok(plain.test(no), no);
for (const other of ["accept all", "reject and subscribe", "decline or manage", "necessary cookies", "reject order", "ablehnen und abonnieren", "notwendige cookies", "ok", "refuser et s'abonner", "manage choices", "alle akzeptieren", "decline invitation", ""]) assert.ok(!plain.test(other), other);
row("a plain no is known by its whole name, in the languages of the usual notices");

const WORDS = "We and our partners use cookies for analytics and personalised advertising.";
const notice = (buttons: string, more = "", style = "position:fixed;bottom:0;left:0;right:0;background:#eee") => `<div id="notice" style="${style}"><p>${WORDS}</p>${more}${buttons}</div>`;
const button = (name: string, label = "") => `<button type="button" onclick="said('${name}')"${label && ` aria-label="${label}"`}>${name}</button>`;
const PAGES: Record<string, string> = {
	bar: notice(button("Accept all") + button("Settings") + button("Reject all")),
	german: `<div id="host"></div><script>document.getElementById('host').attachShadow({mode:'open'}).innerHTML = \`<div role="dialog"><p>Wir nutzen Cookies für Werbung und Statistik. Mehr im Datenschutz.</p><button onclick="said('ja')">Alle akzeptieren</button><button onclick="said('Nur notwendige')">Nur notwendige Cookies</button></div>\`</script>`,
	fetched: `<div id="elsewhere"></div><script>setTimeout(() => { document.getElementById('elsewhere').attachShadow({mode:'open'}).innerHTML = \`<div style="position:fixed;inset:0"><div role="dialog" aria-modal="true"><select aria-label="Sprache"><option value="de">Deutsch</option><option value="en">English</option></select><p>Wir nutzen Cookies, um unsere Dienste zu verbessern. Ihre Einwilligung kann jederzeit widerrufen werden.</p><button onclick="said('ja')">Alles akzeptieren</button><button onclick="said('Verweigern')">Verweigern</button></div></div>\` }, 7500)</script>`,
	explained: notice(button("Accept all", "Accept the use of cookies and other data for the purposes described") + button("Reject all", "Reject the use of cookies and other data for the purposes described")),
	explainedGerman: `<div role="dialog"><p>Wir nutzen Cookies für Werbung. Mehr im Datenschutz.</p>${button("Alle ablehnen", "Verwendung von Cookies und anderen Daten zu den beschriebenen Zwecken ablehnen")}</div>`,
	languages: notice(button("Reject all"), `<div style="display:none"><select><option>English</option></select><input type="text" name="find"></div>`),
	search: `<div><div><form><input name="search" type="text"></form></div><div><div role="dialog">${"<div>".repeat(9)}<p>${WORDS}</p>${button("Accept all") + button("Reject all")}${"</div>".repeat(9)}</div></div></div>`,
	order: `<div role="dialog"><label>Your address <input type="text"></label><div style="position:fixed;bottom:0"><p>${WORDS}</p>${button("Decline")}</div></div>`,
	otherwise: notice(button("Reject all", "Accept the use of cookies and other data") + button("Reject all", "Reject cookies and subscribe for 3.99 a month") + button("Reject all and subscribe", "Reject all")),
	scroll: `<div style="height:5000px"></div><script>addEventListener('scroll', () => document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(notice(button("Accept Cookies") + button("Reject Additional Cookies")))}), { once: true })</script>`,
	late: `<script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(notice(button("Agree") + button("Disagree")))}), 1200)</script>`,
	frame: `<iframe src="/inside" style="position:fixed;bottom:0;width:600px;height:200px"></iframe>`,
	inside: `<p>${WORDS}</p><button onclick="parent.said('Decline all')">Decline all</button>`,
	form: `<div role="dialog"><p>${WORDS}</p><form method="post" action="/said"><input type="hidden" name="choice" value="no"><button>Reject all</button></form></div>`,
	hidden: notice(button("Accept all") + button("More choices")) + `<div style="display:none">${button("Reject all")}</div>`,
	pay: notice(button("Accept all") + button("Reject and subscribe")),
	letter: notice(button("Reject all"), `<label>Email for our newsletter <input type="email"></label>`),
	bakery: `<div style="position:fixed;top:80px"><p>Order 12: forty cookies, by noon</p>${button("Decline")}</div>`,
	filled: `<form><textarea name="words"></textarea></form>${notice(button("Reject all"))}`,
	paid: `${notice(`<button type="button" onclick="fetch('/account/upgrade', { method: 'POST', body: 'gold' })">Reject all</button>`)}<button style="position:fixed;top:60px;left:300px" onclick="0">Play</button>`,
	play: `${notice(button("Accept all") + button("Reject all"))}<button style="position:fixed;top:60px;left:300px" onclick="document.title='pressed'">Play</button>`,
	article: `<article><p>${WORDS}</p>${button("Reject all")}</article>`,
};
const said: string[] = [];
const server = http.createServer((req, res) => {
	const name = req.url!.slice(1);
	if (req.method === "POST") {
		let body = "";
		req.on("data", (part) => { body += part; }).on("end", () => {
			said.push(body);
			res.writeHead(303, { location: "/done" }).end();
		});
		return;
	}
	res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>${name}</title><script>function said(what) { fetch('/said', { method: 'POST', body: what }); document.getElementById('notice')?.remove(); }</script><h1>${name}</h1><p style="height:2000px">Words.</p>${PAGES[name] ?? ""}`);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const { agentId } = createPersistentAgentFromScaffoldInput({ displayName: "Reader", userName: "Robin", preferredUserAddress: "Robin" }).agent;

try {
	const browser = roomBrowser(agentId);
	const go = async (name: string, by: "person" | "room" = "person") => {
		said.length = 0;
		await browser.open(`${origin}/${name}`, by);
	};
	for (const [name, no] of [["bar", "Reject all"], ["german", "Nur notwendige"], ["late", "Disagree"], ["search", "Reject all"], ["languages", "Reject all"], ["explained", "Reject all"], ["explainedGerman", "Alle ablehnen"], ["frame", "Decline all"], ["form", "choice=no"], ["fetched", "Verweigern"]]) {
		await go(name);
		await waitUntil(() => said.length > 0, `the notice of "${name}" has its no`);
		await pause(700);
		assert.deepEqual(said, [no], name);
		if (name !== "form") assert.equal(browser.view().saidNo, true, "the tab says so");
	}
	await go("done");
	assert.equal(browser.view().saidNo, false, "and only of that page");
	row("a bar, a window of the site's own making, one that comes late, one in a frame, one over a page with a search field, one with a list nobody sees, one that is fetched from elsewhere after seconds and has a list of languages, one whose buttons have a longer name for people who hear the page, and one that is a form: each gets its plain no, once");

	// All of them are waited for as long as the app goes on looking.
	for (const name of ["hidden", "pay", "letter", "bakery", "article", "otherwise", "order"]) {
		await go(name);
		await pause(3_600);
		assert.deepEqual(said, [], name);
		assert.equal(browser.view().saidNo, false);
	}
	row("nothing is pressed where the no is hidden, costs something, says something else to people who hear the page, comes with a field, or where the page itself speaks of cookies");

	// ── One that comes once the person scrolls, after the first looking has ended ──
	const wheel = () => browser.personInput({ type: "wheel", x: 300, y: 300, dx: 0, dy: 120 });
	await go("scroll");
	await pause(6_500);
	const scrolled = Date.now();
	while (Date.now() - scrolled < 3_000) {
		await wheel();
		await pause(150);
	}
	assert.equal(await (browser as any).page.evaluate(() => (globalThis as any).document.getElementById("notice") !== null), true, "the notice came with the first turn");
	assert.deepEqual(said, [], "while they scroll nothing is pressed");
	const rested = Date.now();
	await waitUntil(() => said.length > 0, "the notice has its no once they rest");
	assert.ok(Date.now() - rested >= 700, "their hand was off the page for a while");
	assert.deepEqual(said, ["Reject Additional Cookies"]);
	await go("late");
	for (let turns = 0; turns < 20; turns++) {
		await browser.personInput({ type: "move", x: 200 + turns * 5, y: 200 });
		await pause(150);
	}
	assert.deepEqual(said, [], "nor while the pointer goes over the page");
	await waitUntil(() => said.length > 0, "and then it does");
	// The page stands still as the app gets to it, and by the time it goes on the hand is there again.
	await go("bar", "room");
	const still = (browser as any).page.evaluate(() => { for (const until = Date.now() + 4_000; Date.now() < until;); });
	const facts = (browser as any).facts.get((browser as any).page);
	(browser as any).steered.add((browser as any).page);
	facts.notice = { since: Date.now(), rounds: 5, looking: false };
	void (browser as any).refuseCookies((browser as any).page);
	await pause(2_500);
	const turning = setInterval(() => void wheel(), 100);
	await still;
	await pause(1_200);
	assert.deepEqual(said, [], "a look the page answers late presses nothing under their hand");
	clearInterval(turning);
	await waitUntil(() => said.length > 0, "and once they rest the notice has its no");
	await go("scroll");
	await pause(1_200);
	await browser.personInput({ type: "down", x: 300, y: 20 });
	await browser.personInput({ type: "up", x: 300, y: 20 });
	await wheel();
	await pause(4_500);
	assert.deepEqual(said, [], "after a press of their own the notice is theirs");
	browser.giveBack();
	await go("scroll", "room");
	await wheel();
	await pause(4_500);
	assert.deepEqual(said, [], "and on a page the room opened, their scrolling changes nothing");
	row("a notice that comes once they scroll gets its no when their hand rests, never while it is on the page");

	await go("late");
	await browser.personInput({ type: "down", x: 300, y: 20 });
	await browser.personInput({ type: "up", x: 300, y: 20 });
	await pause(3_600);
	assert.deepEqual(said, [], "the person was at it themselves");
	browser.giveBack();
	await go("bar", "room");
	await pause(1_500);
	assert.deepEqual(said, [], "on the room's page the room says no, as one of its steps");
	row("once the person presses something themselves, and on a page the room opened, the app leaves the notice alone");

	// ── What the room left standing, once its answer has ended ──
	const page = () => (browser as any).page as import("playwright").Page;
	let asked = 0;
	const press = async (name: string) => {
		const ref = new RegExp(`button "${name}" \\[ref=(\\w+)\\]`).exec((await browser.read())!.text)![1]!;
		await browser.press(ref, await browser.controlAt(ref), async () => { asked++; return true; });
	};
	for (const name of ["bar", "play", "late", "frame", "form"]) {
		await browser.inTurn(() => go(name, "room"));
		if (name === "play") await browser.inTurn(() => press("Play"));
		browser.rests();
		await waitUntil(() => said.length > 0, `the notice of "${name}" has its no after the answer`);
		assert.deepEqual(said, [name === "late" ? "Disagree" : name === "frame" ? "Decline all" : name === "form" ? "choice=no" : "Reject all"]);
	}
	for (const name of ["hidden", "pay", "letter", "order"]) {
		await browser.inTurn(() => go(name, "room"));
		browser.rests();
		await pause(3_600);
		assert.deepEqual(said, [], `never a yes, nor where the no isn't plain: ${name}`);
	}
	// A no whose call says that it buys something: nobody is there to be asked, so it goes nowhere.
	await browser.inTurn(() => go("paid", "room"));
	await browser.inTurn(() => press("Play"));
	browser.rests();
	await pause(2_000);
	assert.deepEqual([said, asked], [[], 0]);
	// Words the room filled in stay where they are.
	await browser.inTurn(() => go("filled", "room"));
	await browser.inTurn(async () => {
		const ref = /textbox[^\n]*?\[ref=(\w+)\]/.exec((await browser.read())!.text)![1]!;
		await browser.type(ref, await browser.controlAt(ref), "Dear Alex, we are coming on Friday.", false, async () => true);
	});
	browser.rests();
	await pause(3_600);
	assert.deepEqual(said, [], "a page with a form half filled in is left alone");
	// The room goes on before it was found, and the person takes a hand.
	await browser.inTurn(() => go("late", "room"));
	browser.rests();
	await browser.inTurn(async () => {});
	await pause(3_600);
	assert.deepEqual(said, [], "once the room is at work again the notice is one of its steps");
	await browser.inTurn(() => go("late", "room"));
	browser.rests();
	await browser.personInput({ type: "down", x: 300, y: 20 });
	await browser.personInput({ type: "up", x: 300, y: 20 });
	await pause(3_600);
	assert.deepEqual(said, [], "after a press of the person it is theirs");
	assert.ok(!page().isClosed());
	row("a notice the room left over its page gets its no once the answer has ended: never a yes, nothing that buys, not over a form half filled in, nor once the room goes on or the person presses something");
} finally {
	await closeRoomBrowsers();
	server.closeAllConnections();
	server.close();
}
console.log("room browser notices smoke passed");
