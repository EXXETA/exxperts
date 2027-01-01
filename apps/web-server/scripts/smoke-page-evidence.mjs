// What the pages showed when a wait ran out. The runner (scripts/run-smokes.mjs) loads this into each smoke, and keeps
// what it wrote for a smoke that failed: a check that is red once in twenty runs says why the first time.
//
// The first waits that run out, Playwright's own or one of smoke-wait.ts, each leave a picture and a text of every open
// page: its address, the words on it, its last frames to and from the server, and its console. It only looks:
// a wait that ends in time is not touched.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const folder = process.env.SMOKE_EVIDENCE_DIR;
const MOST = 3;
const LAST_FRAMES = 40;
const LOOK_MS = 3000;
const pages = new Map();
let taken = 0;

const short = (text) => (text.length > 400 ? `${text.slice(0, 400)}… (${text.length})` : text);
function follow(page) {
	if (pages.has(page)) return;
	const lines = [];
	pages.set(page, lines);
	const note = (line) => {
		lines.push(`${new Date().toISOString().slice(11, 23)} ${line}`);
		if (lines.length > LAST_FRAMES) lines.shift();
	};
	page.on("console", (message) => note(`console.${message.type()}: ${short(message.text())}`));
	page.on("pageerror", (error) => note(`page error: ${short(String(error?.stack ?? error))}`));
	page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) note(`went to ${frame.url().replace(/token=[^&#]*/g, "token=…")}`); });
	page.on("websocket", (socket) => {
		note("socket opened");
		socket.on("framesent", ({ payload }) => note(`→ ${short(String(payload))}`));
		socket.on("framereceived", ({ payload }) => note(`← ${short(String(payload))}`));
		socket.on("close", () => note("socket closed"));
	});
	page.on("close", () => pages.delete(page));
}

/** Pictures and words of every open page, for the wait named `what`. Bounded: a page that no longer answers costs three seconds. */
async function look(what) {
	if (taken >= MOST || pages.size === 0) return;
	const at = path.join(folder, `${++taken}`);
	const inTime = (work) => Promise.race([work.catch((error) => `(${String(error.message).split("\n")[0]})`), new Promise((resolve) => setTimeout(resolve, LOOK_MS, "(no answer)").unref())]);
	await Promise.all([...pages].map(async ([page, lines], n) => {
		const words = await inTime(page.evaluate(() => {
			const at = document.activeElement;
			return `${location.href}\nfocus: ${at ? `${at.tagName.toLowerCase()}.${at.className}` : "none"}, ${document.visibilityState}\n\n${document.body?.innerText ?? ""}`;
		}));
		await inTime(page.screenshot({ path: `${at}-page-${n + 1}.png`, timeout: LOOK_MS, animations: "allow", caret: "initial" }));
		fs.writeFileSync(`${at}-page-${n + 1}.txt`, `${what}\n\n${String(words).replace(/token=[^\s&#]*/g, "token=…")}\n\n--- the last ${lines.length} things on the page\n${lines.join("\n")}\n`);
	}));
}

if (folder) {
	globalThis.smokeWaitRanOut = look;
	const { chromium } = createRequire(import.meta.url)("playwright");
	const wrapped = new WeakSet();
	// Each method of a class that gives a promise: one that ran out of time is looked into before the smoke hears of it.
	const watchClass = (prototype) => {
		if (wrapped.has(prototype)) return;
		wrapped.add(prototype);
		for (const name of ["waitFor", "waitForFunction", "waitForSelector", "waitForURL", "waitForLoadState", "waitForEvent", "click", "dblclick", "fill", "press", "hover", "check", "uncheck", "tap", "innerText", "getAttribute", "selectOption", "dragTo", "setInputFiles", "goto"]) {
			const real = prototype[name];
			if (typeof real !== "function") continue;
			prototype[name] = async function (...args) {
				try {
					return await real.apply(this, args);
				} catch (error) {
					if (error?.name === "TimeoutError") await look(error.message);
					throw error;
				}
			};
		}
	};
	const followContext = (context) => {
		context.on("page", (page) => {
			follow(page);
			watchClass(Object.getPrototypeOf(page));
			watchClass(Object.getPrototypeOf(page.locator("body")));
		});
		return context;
	};
	const type = Object.getPrototypeOf(chromium);
	const launch = type.launch;
	type.launch = async function (...args) {
		const browser = await launch.apply(this, args);
		const newContext = browser.newContext;
		browser.newContext = async function (...given) { return followContext(await newContext.apply(this, given)); };
		return browser;
	};
	const launchPersistentContext = type.launchPersistentContext;
	type.launchPersistentContext = async function (...args) { return followContext(await launchPersistentContext.apply(this, args)); };
}
