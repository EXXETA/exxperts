import { PassThrough } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";

import { refusedWithoutLookup } from "../../../../pi-package/extensions/fetch_url/index.js";
import { hasPersistentAgentTurnInFlight } from "../persistent-agent-turns.js";
import { openConversation } from "../room-change-line.js";
import { listedRoomsFor } from "../room-routes.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "../room-status.js";
import { app } from "../server-app.js";
import { roomReachesFreely, unprotectedRoomOnAuto } from "../persistent-room-bash-settings.js";
import { readAlsoAllowed } from "../room-box/also-allowed.js";
import { isSharedServer } from "../server-hooks.js";
import { addressFrom } from "./address-line.js";
import { browserDownload, downloadBrowser } from "./browser-download.js";
import { addSignedInSite, addWatch, forgetReceipts, readHowTos, readReceipts, readWatches, receiptPicture, removeHowTo, removeSendingSite, roomBrowserOn, saveHowTo, sendingSites, setRoomBrowserOn, type PageWatch } from "./browser-store.js";
import { isCompanyAddress, NO_WATCH_THERE } from "./company-compartment.js";
import { allowCompany, companyAnswer, companyNameIn, LOOK_ONLY, onPhone, shownCompany, takeBackCompany } from "./company-routes.js";
import { browserGoesPast, pagesUnshielded, roomBrowserRunsHere } from "./engine.js";
import { lookAtWatch, pauseWatch, stopWatch } from "./page-watches.js";
import { type BrowserView, DEFAULT_VIEW, fitRoomBrowser, hearRoomBrowser, keptSites, lookAtRoomBrowser, openRoomBrowser, type PersonInput, roomBrowser, VIEW_LIMITS } from "./room-browser.js";
import { signInsClosed, signInsUnwritten, siteOf } from "./sign-ins.js";

/**
 * The Browser tab's side of a room's browser: the live picture, the person's
 * own hand on it, what they showed the room, and what the room keeps. What the
 * person does here is theirs: nothing of it asks, and nothing they type is
 * kept or logged.
 */

/** Said again this often with nothing new, so a line that has died is noticed on both ends. */
const LIVE_STILL_MS = 10_000;
/** Bytes on their way to a slow device before newer pictures wait: it then gets the newest one, not each one late. */
const LIVE_AHEAD_BYTES = 512 * 1024;
const RECEIPTS_SHOWN = 200;
const TEXT_MAX = 20_000;

const CLOSED: BrowserView = { open: false, control: "room", needs: null, goesOnAlone: false, waitsTo: null, pageAsks: null, url: "", title: "", tabs: [], size: DEFAULT_VIEW, canGoBack: false, canGoForward: false, loading: false, problem: null, pointer: null, cursor: "default", refused: null, busy: null, choices: null, teaching: null, saidNo: false, film: null, sounds: false };

type Handler = (roomId: string, req: FastifyRequest, reply: FastifyReply) => unknown;
/** Every route here: the room is one the person may use, and a shared server has none of them. */
const forRoom = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply) => {
	try {
		if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
		const status = getUsablePersistentAgentStatusForNormalUse(String((req.params as { id?: unknown }).id ?? "").trim());
		return await handler(status.id, req, reply);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
};
const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {});
const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const param = (req: FastifyRequest, name: string): string => String((req.params as Record<string, unknown>)[name] ?? "");

const viewOf = (roomId: string): BrowserView => openRoomBrowser(roomId)?.view() ?? CLOSED;

/** A watch as the tab shows it: without the page's text. */
const shownWatch = ({ seen: _seen, before: _before, heard: _heard, asked: _asked, gone: _gone, told: _told, conversationId: _conversation, ...watch }: PageWatch) => watch;

app.get("/api/persistent-agents/:id/browser", forRoom(async (roomId) => ({
	available: await roomBrowserRunsHere(),
	download: browserDownload(),
	...(browserGoesPast() ? { goesPast: true } : {}),
	on: roomBrowserOn(roomId),
	view: viewOf(roomId),
	howTos: readHowTos(roomId),
	watches: readWatches(roomId).map(shownWatch),
	sendingSites: sendingSites(roomId),
	openingSites: [...new Set(readAlsoAllowed(roomId).sites.map((site) => site.host))],
	...(roomReachesFreely(roomId) || unprotectedRoomOnAuto(roomId, "browser") ? { opensPublicSites: true } : {}),
	signedInSites: await keptSites(roomId),
	companyAddresses: shownCompany(roomId),
	...(signInsClosed(roomId) ? { signInsClosed: true } : {}),
	...(signInsUnwritten(roomId) ? { signInsUnwritten: true } : {}),
	receipts: readReceipts(roomId).slice(-RECEIPTS_SHOWN).reverse(),
	...(pagesUnshielded() ? { unshielded: true } : {}),
})));

/** A browser for this computer, where it has none. About 200 MB, so only at a person's press. */
app.post("/api/persistent-agents/:id/browser/program", forRoom(async (_roomId, _req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	if (await roomBrowserRunsHere()) return reply.code(409).send({ error: "There is a browser on this computer already." });
	return { download: downloadBrowser() };
}));

app.put("/api/persistent-agents/:id/browser", forRoom(async (roomId, req, reply) => {
	const { on } = body(req);
	if (typeof on !== "boolean") return reply.code(400).send({ error: "on must be true or false" });
	setRoomBrowserOn(roomId, on);
	if (!on) await openRoomBrowser(roomId)?.close();
	return { on };
}));

/**
 * The page as it is now, for as long as the tab is open: one answer that never
 * ends, of parts that each start with a letter and a length. `V` is the view as
 * JSON, `P` a picture: its number in four bytes, then the JPEG. A picture is sent only while the line keeps up.
 */
app.get("/api/persistent-agents/:id/browser/live", forRoom((roomId, req, reply) => {
	const line = new PassThrough({ highWaterMark: LIVE_AHEAD_BYTES });
	let [viewIsNew, seen, waits] = [true, 0, false];
	const put = (kind: "V" | "P", part: Buffer) => {
		const head = Buffer.alloc(5);
		head.write(kind);
		head.writeUInt32BE(part.length, 1);
		line.write(head);
		waits = !line.write(part);
	};
	const pump = () => {
		if (waits || line.destroyed) return;
		if (viewIsNew) {
			viewIsNew = false;
			put("V", Buffer.from(JSON.stringify(viewOf(roomId))));
		}
		const frame = waits ? null : openRoomBrowser(roomId)?.frameAfter(seen);
		if (!frame) return;
		seen = frame.seq;
		const number = Buffer.alloc(4);
		number.writeUInt32BE(frame.seq);
		put("P", Buffer.concat([number, frame.jpeg]));
	};
	let soon = false;
	const stop = lookAtRoomBrowser(roomId, (what) => {
		if (what === "view") viewIsNew = true;
		if (soon) return;
		soon = true;
		// What one act changes comes as one part.
		setImmediate(() => {
			soon = false;
			// A browser opened anew counts its pictures from the start.
			if (!openRoomBrowser(roomId)) seen = 0;
			pump();
		});
	}, (req as any).exxRemoteDevice === undefined);
	const still = setInterval(() => {
		viewIsNew = true;
		pump();
	}, LIVE_STILL_MS);
	still.unref();
	line.on("drain", () => {
		waits = false;
		pump();
	});
	const end = () => {
		clearInterval(still);
		stop();
		line.destroy();
	};
	reply.raw.on("close", end);
	line.on("error", end);
	pump();
	return reply.header("cache-control", "no-store").header("x-accel-buffering", "no").type("application/octet-stream").send(line);
}));

const number = (value: unknown, least: number, most: number): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : null);
const KEY = /^(?:(?:Control|Shift|Alt|Meta|ControlOrMeta)\+){0,3}(?:[A-Za-z0-9]|F\d{1,2}|[A-Z][A-Za-z]{2,20})$/;

/** One thing the person's hand did, as the page sent it; null for what isn't one. */
function inputOf(given: unknown): PersonInput | null {
	if (!given || typeof given !== "object") return null;
	const each = given as Record<string, unknown>;
	// A pointer that left the page is just outside it.
	const least = each.type === "move" ? -1 : 0;
	const seen = Number.isInteger(each.seen) ? { seen: each.seen as number } : {};
	const [x, y] = [number(each.x, least, VIEW_LIMITS.most.width), number(each.y, least, VIEW_LIMITS.most.height)];
	switch (each.type) {
		case "move": case "down": case "up": {
			if (x === null || y === null) return null;
			const button = each.button === "right" || each.button === "middle" ? each.button : "left";
			return { type: each.type, x, y, button, clicks: number(each.clicks, 1, 3) ?? 1, ...seen };
		}
		case "wheel": {
			const [dx, dy] = [number(each.dx, -4_000, 4_000), number(each.dy, -4_000, 4_000)];
			return x === null || y === null || dx === null || dy === null ? null : { type: "wheel", x, y, dx, dy };
		}
		case "key": return typeof each.key === "string" && KEY.test(each.key) ? { type: "key", key: each.key, ...seen } : null;
		case "text": return typeof each.text === "string" && each.text.length <= TEXT_MAX ? { type: "text", text: each.text } : null;
		case "choose": return Number.isInteger(each.index) ? { type: "choose", index: each.index as number } : null;
		default: return null;
	}
}

app.post("/api/persistent-agents/:id/browser/input", forRoom(async (roomId, req, reply) => {
	const browser = openRoomBrowser(roomId);
	const { inputs } = body(req);
	if (onPhone(req) && browser?.showsCompany()) return reply.code(409).send({ error: LOOK_ONLY });
	for (const given of Array.isArray(inputs) ? inputs.slice(0, 200) : []) {
		const input = inputOf(given);
		// Before it lands: Enter comes after it, and takes the page away.
		if (browser && input?.type === "text") {
			const site = siteOf(browser.host);
			if (browser.signedInByHand !== site && (await browser.controlInFocus().catch(() => null))?.secret === "sign-in") {
				browser.signedInByHand = site;
				addSignedInSite(roomId, site);
			}
		}
		// A page can go while a key is on its way to it: the next one may still land.
		if (input) await browser?.personInput(input).catch(() => {});
	}
	return { view: viewOf(roomId) };
}));

app.post("/api/persistent-agents/:id/browser/open", forRoom(async (roomId, req, reply) => {
	if (!roomBrowserOn(roomId) || !await roomBrowserRunsHere()) return reply.code(409).send({ error: "The browser is off in this room." });
	const written = words(body(req).address);
	if (!written) return reply.code(400).send({ error: "Write an address first." });
	const named = await companyNameIn(roomId, written);
	const address = named ? { url: named } : addressFrom(written);
	if ("refused" in address) return reply.code(400).send({ error: address.refused });
	const theirs = await companyAnswer(roomId, req, address.url);
	if ("error" in theirs) return reply.code(409).send(theirs);
	if ("offer" in theirs) return { view: viewOf(roomId), company: { ...theirs.offer, guessed: !/^https:/i.test(written) } };
	if (!theirs.company && refusedWithoutLookup(address.url)) return reply.code(400).send({ error: "This address can't be opened here." });
	return openForPerson(roomId, address.url, theirs.company && !/^https:/i.test(written));
}));

/** `eitherWay`: they wrote no https, and a company's page often has none. */
async function openForPerson(roomId: string, address: string, eitherWay = false): Promise<{ view: BrowserView; failed?: string }> {
	roomBrowser(roomId).personSteers(hasPersistentAgentTurnInFlight(roomId));
	let failed = await roomBrowser(roomId).open(address, "person");
	if (failed && eitherWay && /^https:/i.test(address) && viewOf(roomId).problem) failed = await roomBrowser(roomId).open(address.replace(/^https:/i, "http:"), "person");
	return { view: viewOf(roomId), ...(failed ? { failed } : {}) };
}

/** The person's yes to one address in their own network, for this room. */
app.post("/api/persistent-agents/:id/browser/company", forRoom(async (roomId, req, reply) => {
	if (onPhone(req)) return reply.code(403).send({ error: LOOK_ONLY });
	if (!roomBrowserOn(roomId) || !await roomBrowserRunsHere()) return reply.code(409).send({ error: "The browser is off in this room." });
	const { address, guessed } = body(req);
	const refused = await allowCompany(roomId, words(address));
	if (refused) return reply.code(400).send(refused);
	return { ...await openForPerson(roomId, words(address), guessed === true), companyAddresses: shownCompany(roomId) };
}));
app.delete("/api/persistent-agents/:id/browser/company/:item", forRoom(async (roomId, req, reply) => {
	if (onPhone(req)) return reply.code(403).send({ error: LOOK_ONLY });
	await takeBackCompany(roomId, param(req, "item"));
	return { companyAddresses: shownCompany(roomId), signedInSites: await keptSites(roomId) };
}));

app.post("/api/persistent-agents/:id/browser/do", forRoom(async (roomId, req, reply) => {
	const { what, tab, width, height, sharpness, dark, yes, text } = body(req);
	const browser = openRoomBrowser(roomId);
	if (onPhone(req) && browser?.showsCompany() && ["back", "forward", "reload", "answer-page", "teach"].includes(String(what))) return reply.code(409).send({ error: LOOK_ONLY });
	let more: { steps?: string[]; text?: string; unwritten?: true } = {};
	switch (what) {
		case "take": browser?.takeControls(); break;
		case "give": browser?.giveBack(); break;
		case "back": case "forward": case "reload": browser?.personSteers(hasPersistentAgentTurnInFlight(roomId)); await browser?.travel(what); break;
		case "stop": await browser?.stopLoading(); break;
		// The room the tab has for the page. Said before a page is open too, so the first one is laid out right at once.
		case "fit": {
			const [wide, high] = [number(width, 1, 10_000), number(height, 1, 10_000)];
			if (wide === null || high === null) return reply.code(400).send({ error: "width and height must be numbers" });
			await fitRoomBrowser(roomId, wide, high, number(sharpness, 1, 4) ?? 1, dark === true);
			break;
		}
		// Heard at this computer alone, so only a page there may say so.
		case "sound": if ((req as any).exxRemoteDevice === undefined) hearRoomBrowser(roomId, yes === true); break;
		case "copy": more = { text: await browser?.marked() ?? "" }; break;
		case "new-tab": case "teach":
			if (!roomBrowserOn(roomId) || !await roomBrowserRunsHere()) return reply.code(409).send({ error: "The browser is off in this room." });
			roomBrowser(roomId).personSteers(hasPersistentAgentTurnInFlight(roomId));
			// A task is shown on a page: where none is open yet, on an empty one, and it begins with the address they give.
			if (what === "new-tab" || !roomBrowser(roomId).hasPage) await roomBrowser(roomId).newTab();
			if (what === "teach") roomBrowser(roomId).startTeaching();
			break;
		case "tab": browser?.personSteers(hasPersistentAgentTurnInFlight(roomId)); await browser?.switchTo(Number(tab)); break;
		case "close-tab": browser?.personSteers(hasPersistentAgentTurnInFlight(roomId)); await browser?.closeTab(Number(tab)); break;
		case "close": await browser?.close(); if (browser && signInsUnwritten(roomId)) more = { unwritten: true }; break;
		case "answer-page": await browser?.answerPage(yes === true, typeof text === "string" ? text.slice(0, 10_000) : undefined); break;
		case "taught": more = { steps: await browser?.endTeaching() ?? [] }; browser?.giveBack(); break;
		// Where no browser is open the kept sign-ins still go.
		case "sign-out": await (browser ?? roomBrowser(roomId)).signOutEverywhere(); break;
		default: return reply.code(400).send({ error: "Unknown action" });
	}
	return { view: viewOf(roomId), ...more };
}));

app.put("/api/persistent-agents/:id/browser/how-tos", forRoom((roomId, req, reply) => {
	const { id, name, steps } = body(req);
	const saved = saveHowTo(roomId, { ...(typeof id === "string" ? { id } : {}), name: words(name), steps: Array.isArray(steps) ? steps.filter((step): step is string => typeof step === "string") : [] });
	return typeof saved === "string" ? reply.code(400).send({ error: saved }) : { howTos: readHowTos(roomId) };
}));
app.delete("/api/persistent-agents/:id/browser/how-tos/:item", forRoom((roomId, req) => {
	removeHowTo(roomId, param(req, "item"));
	return { howTos: readHowTos(roomId) };
}));

/** Every page the rooms watch, for Scheduled: what runs without the person stands in one place. */
app.get("/api/page-watches", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	return { rooms: (await listedRoomsFor(req)).flatMap(({ id, displayName }) => {
		const watches = readWatches(id).map(shownWatch);
		return watches.length > 0 ? [{ id, name: displayName, on: roomBrowserOn(id), watches }] : [];
	}) };
});

app.post("/api/persistent-agents/:id/browser/watches", forRoom((roomId, req, reply) => {
	const given = body(req);
	const address = addressFrom(words(given.url));
	const task = words(given.task).slice(0, 600);
	if (!words(given.url) || !task) return reply.code(400).send({ error: "Give the page's address and what the room should do when it changes." });
	if ("refused" in address) return reply.code(400).send({ error: address.refused });
	const { url } = address;
	if (refusedWithoutLookup(url)) return reply.code(400).send({ error: "This address can't be opened here." });
	if (isCompanyAddress(roomId, url)) return reply.code(400).send({ error: NO_WATCH_THERE });
	const watch = addWatch(roomId, { url, task, near: words(given.near).slice(0, 120), everyMinutes: Number(given.everyMinutes) || 60, conversationId: openConversation(roomId)?.threadId ?? "" });
	if (!watch) return reply.code(409).send({ error: "This room watches as many pages as it can. Stop one first." });
	void lookAtWatch(roomId, watch).catch(() => {});
	return { watches: readWatches(roomId).map(shownWatch) };
}));
app.patch("/api/persistent-agents/:id/browser/watches/:item", forRoom((roomId, req) => {
	const paused = body(req).paused === true;
	pauseWatch(roomId, param(req, "item"), paused);
	return { watches: readWatches(roomId).map(shownWatch) };
}));
app.delete("/api/persistent-agents/:id/browser/watches/:item", forRoom((roomId, req) => {
	stopWatch(roomId, param(req, "item"));
	return { watches: readWatches(roomId).map(shownWatch) };
}));

app.delete("/api/persistent-agents/:id/browser/sites/:item", forRoom((roomId, req) => {
	removeSendingSite(roomId, param(req, "item"));
	return { sendingSites: sendingSites(roomId) };
}));

app.delete("/api/persistent-agents/:id/browser/receipts", forRoom((roomId) => {
	forgetReceipts(roomId);
	return { receipts: [] };
}));
app.get("/api/persistent-agents/:id/browser/receipts/:item", forRoom((roomId, req, reply) => {
	const picture = receiptPicture(roomId, param(req, "item").replace(/\.jpg$/, ""));
	if (!picture) return reply.code(404).send({ error: "Not found" });
	return reply.header("cache-control", "private, max-age=86400, immutable").type("image/jpeg").send(picture);
}));
