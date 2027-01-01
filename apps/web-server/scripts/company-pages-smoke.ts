// Pages in the person's own network, in a room's browser: closed until the
// person allows one address, and then this address alone, in a half of the
// browser of its own. On a made-up network (made-up-network.ts), with the
// guard to the home network on and no model. Hostile pages try to get to the
// allowed page from the web's half and from inside the other: by picture,
// request, frame, form, worker, live line, call and redirect.
import assert from "node:assert/strict";

import { allowCompany, closeAll, companyAnswer, companyNameIn, computer, heardAt, inFront, network, open, OTHER, otherRoom, ownHeard, phone, roomBrowser, roomId, shownCompany, signedInSites, THERE, tried } from "./made-up-company.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);

let ok = false;
try {
	// ── Off at first ──
	for (const by of ["person", "room"] as const) assert.match(String(await open(`${THERE}/`, by)), /only they can/);
	assert.deepEqual(await companyAnswer(roomId, computer, `${THERE}/`), { offer: { host: "intranet", address: `${THERE}/`, moved: false } });
	assert.match(JSON.stringify(await companyAnswer(roomId, phone, `${THERE}/`)), /only at your computer/);
	for (const closed of ["http://127.0.0.1/", "http://10.77.0.5/", "http://mixed.example/", "http://localhost/", "http://user:pw@10.77.0.5/"]) {
		assert.deepEqual(await companyAnswer(roomId, computer, closed), { goesOn: true, company: false }, closed);
		assert.match(JSON.stringify(await allowCompany(roomId, closed)), /can't be opened/, `${closed} can't be allowed`);
	}
	assert.match(JSON.stringify(await companyAnswer(roomId, computer, "http://gone.firma.internal/")), /VPN/);
	assert.deepEqual([await companyNameIn(roomId, "intranet"), await companyNameIn(roomId, "intranet/"), await companyNameIn(roomId, "and/or"), await companyNameIn(roomId, "intranet news")], [null, "https://intranet/", null, null]);
	await open("http://evil.example/web");
	await tried();
	assert.deepEqual([heardAt("intranet"), shownCompany(roomId)], [[], []]);
	row("nothing in the person's own network opens until they allow it, and numbers, this computer and mixed names can't be allowed");

	// ── Allowed ──
	assert.equal(await allowCompany(roomId, `${THERE}/`), null);
	assert.deepEqual([shownCompany(roomId), signedInSites(roomId)], [[{ host: "intranet", port: 443 }], ["intranet"]]);
	assert.equal(await companyNameIn(roomId, "intranet"), "https://intranet");
	assert.equal(await open(`${THERE}/`), null);
	assert.equal(await inFront().locator("h1").textContent(), "News of the house");
	await waitUntil(() => ["GET intranet/own.png", "GET intranet/own-fetch", "GET intranet/own-worker", "LINE intranet/own-line"].every((each) => network.heard.includes(each)), "the page's own pictures, requests, worker and line work");
	assert.deepEqual(roomBrowser(roomId).tabs().map((tab) => tab.company), [undefined, true], "in a tab of its own, beside the web's");
	assert.match(String(await roomBrowser(otherRoom).open(`${THERE}/`, "person")), /only they can/, "another room has nothing of it");
	assert.match(JSON.stringify(await companyAnswer(roomId, phone, `${THERE}/`)), /only at your computer/);
	row("the allowed address opens with all of its own, in this room alone");

	// ── From the web's half ──
	network.heard.length = 0;
	network.dialled();
	await open("http://evil.example/web");
	await tried();
	assert.equal(roomBrowser(roomId).showsCompany(), false);
	assert.deepEqual(heardAt("intranet"), []);
	assert.deepEqual(network.dialled().filter((each) => !each.startsWith("93.")), []);
	await open("http://evil.example/top");
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.deepEqual(heardAt("intranet"), [], "nor does a page of the web lead there");
	row("a page of the web, in the same room and beside the open page, reaches nothing of it");

	// ── From inside the company's half ──
	for (let round = 0; round < 4; round++) {
		network.heard.length = 0;
		await open(`${THERE}/${round % 2 ? "advert" : "hostile"}`);
		assert.equal(roomBrowser(roomId).showsCompany(), true);
		await (round < 2 ? tried() : new Promise((resolve) => setTimeout(resolve, 300)));
		assert.deepEqual(heardAt("intranet"), [`GET intranet/${round % 2 ? "advert" : "hostile"}`], `round ${round}`);
		assert.ok(heardAt("evil.example").length > 1, "the hostile page did run");
		if (round < 2) assert.equal(await inFront().frames().find((frame) => /inside/.test(frame.url()))!.evaluate(() => (globalThis as any).calls), "undefined,undefined,undefined,undefined", "no calls and no lines nobody can hold");
	}
	row("a hostile page that the company's page passed on to, or holds as an advert, reaches nothing of it either");
	network.dialled();
	await open(`${THERE}/hostile`);
	await inFront().goto("http://evil.example/own").catch(() => {});
	await tried();
	await open(`${THERE}/printer`);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.deepEqual([ownHeard, heardAt("printer.firma.internal")], [[], []]);
	assert.deepEqual([...new Set(network.dialled())].sort(), ["10.77.0.5:80", "93.184.216.34:80"], "only addresses that were judged are dialled");
	assert.match(String(await open(`${THERE}/on`)), /goes on to “printer\.firma\.internal”/);
	row("this computer and the rest of the network stay closed there");

	// ── Two houses ──
	assert.equal(await allowCompany(roomId, `${OTHER}/`), null);
	network.heard.length = 0;
	assert.equal(await open(`${OTHER}/`), null);
	assert.equal(await inFront().locator("h1").textContent(), "Time sheets");
	await open(`${THERE}/other-house`);
	await tried();
	assert.deepEqual(network.heard.filter((each) => /taken/.test(each)), []);
	row("two allowed addresses of different houses reach nothing of each other");

	ok = true;
} finally {
	await closeAll();
}
if (ok) console.log("company pages smoke passed");
