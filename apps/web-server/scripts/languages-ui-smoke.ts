// The app's own words in five languages, against the real server and page: the computer's language first, the choice in
// Settings, General, and the pages that are moved so far, at a desktop's and a phone's width. A language is not offered
// yet: without the switch the page is English on every computer. Pictures go to OUT, if set.
// Serves apps/web-ui/dist, so build that first. Offline: no model is called.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, type BrowserContextOptions, type Page } from "playwright";
import { LANGUAGES, type Language } from "../src/language-choice.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("languages smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-languages-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const pictures = process.env.OUT;
if (pictures) fs.mkdirSync(pictures, { recursive: true });

/** The app's words as its files have them: English, and each language's own. */
const wordsFolder = path.join(repoRoot, "apps", "web-ui", "src", "words");
const catalogue = Object.assign({}, ...fs.readdirSync(wordsFolder).map((file) => JSON.parse(fs.readFileSync(path.join(wordsFolder, file), "utf8")))) as Record<string, Record<Language, string>>;
const own = (english: string, language: Language) => (language === "en" ? english : catalogue[english]![language]);

const languageFile = path.join(tempHome, ".exxperts", "app", "language.json");
const ADDRESS = `${baseUrl}/api/settings/language`;
const kept = async () => ((await (await authedFetch(ADDRESS)).json()) as { language: string }).language;
const choose = (language: unknown) => authedFetch(ADDRESS, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ language }) });

let server: ChildProcessWithoutNullStreams | undefined;
try {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_ACCOUNT_NAME: "Dana Keller" }) as NodeJS.ProcessEnv });
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	// A new app takes the computer's language, and tomorrow, with rooms in it, isn't taken for one from before the languages.
	assert(await kept() === "auto" && fs.existsSync(languageFile), "nothing chosen: the computer's own language, and that is kept");
	const agents = await import("../src/persistent-agents.js");
	agents.createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Dana Keller", preferredUserAddress: "Dana" });
	await markWhatsNewSeen(baseUrl);

	assert(await kept() === "auto", "nothing chosen: the computer's own language");
	for (const wrong of ["pt", "DE", 3, null]) assert((await choose(wrong)).status === 400, `${JSON.stringify(wrong)} is refused`);
	assert(await kept() === "auto", "a refused choice changes nothing");
	console.log("  ok  the app starts with the computer's language and refuses one it doesn't have");

	const browser = await chromium.launch();
	try {
		const open = async (look: BrowserContextOptions, offered = true): Promise<Page> => {
			const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", serviceWorkers: "block", ...look })).newPage();
			page.setDefaultTimeout(15_000);
			await page.addInitScript((on) => { (globalThis as unknown as { __name: unknown }).__name = (target: unknown) => target; if (on) localStorage.setItem("exxperts.languages", "try"); }, offered);
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.locator(".landing").first().waitFor();
			await page.evaluate(async () => { await document.fonts.ready; });
			return page;
		};
		const spoken = (page: Page) => page.evaluate(() => document.documentElement.lang);
		/** Settings by their key, which is the same in every language. */
		const openSettings = async (page: Page) => { await page.keyboard.press("ControlOrMeta+,"); await page.locator(".settings-overlay").waitFor(); };
		const field = (page: Page) => page.locator('.settings-overlay select:has(option[value="auto"])');
		const to = async (page: Page, section: string) => {
			await page.locator(`.settings-dialog-nav-item[data-section="${section}"]`).click();
			await page.locator(".settings-dialog-pane .settings-rows, .settings-dialog-pane .look-group").first().waitFor();
		};
		/** Every word and spoken name in the window. */
		const shown = (page: Page) => page.locator(".settings-overlay").evaluate((window) => {
			const all: string[] = [], walk = document.createTreeWalker(window, NodeFilter.SHOW_TEXT);
			while (walk.nextNode()) all.push(walk.currentNode.textContent!.trim());
			for (const element of window.querySelectorAll("[aria-label], [title]")) all.push(element.getAttribute("aria-label") ?? "", element.getAttribute("title") ?? "");
			return all.filter(Boolean);
		});
		/** What runs out of its place, or lies over its neighbour in a row. */
		const outside = (page: Page) => page.locator(".settings-overlay").evaluate((window) => {
			const out: string[] = [], seen = (element: Element) => element.getClientRects().length > 0;
			for (const element of window.querySelectorAll<HTMLElement>(".settings-dialog-nav-item, .settings-foot-row, .settings-row-label, .settings-row-sub, .settings-segment, .look-choice-name, .settings-dialog-pane button, .settings-dialog-pane, h1, h2")) {
				if (seen(element) && element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== "inline") out.push(`${element.className || element.tagName}: ${element.textContent!.slice(0, 60)}`);
			}
			// A page's name keeps to one line, and the words beside a control to three.
			for (const [words, most] of [[".settings-dialog-nav-item, .settings-foot-row, .settings-segment, h1, h2", 1], [".settings-row-sub", 3]] as const) for (const element of window.querySelectorAll<HTMLElement>(words)) {
				const range = document.createRange();
				range.selectNodeContents(element);
				const lines = new Set([...range.getClientRects()].filter((box) => box.width > 1 && box.height > 8).map((box) => Math.round(box.bottom / 12)));
				if (seen(element) && lines.size > most) out.push(`${lines.size} lines: ${element.textContent!.slice(0, 60)}`);
			}
			for (const row of window.querySelectorAll(".settings-row, .look-choices")) {
				const parts = [...row.children].filter(seen).map((part) => part.getBoundingClientRect());
				for (const [at, part] of parts.entries()) for (const other of parts.slice(at + 1)) {
					if (Math.min(part.right, other.right) - Math.max(part.left, other.left) > 1 && Math.min(part.bottom, other.bottom) - Math.max(part.top, other.top) > 1) out.push(`one over the other: ${row.textContent!.slice(0, 80)}`);
				}
			}
			return out;
		});
		/** No English is left on the page where its translation differs. */
		const allIn = (texts: string[], language: Language, where: string) => {
			if (language === "en") return;
			const left = texts.filter((text) => catalogue[text] && catalogue[text][language] !== text);
			assert(left.length === 0, `${where}: still in English: ${left.join(" | ")}`);
			const words = new Set(Object.values(catalogue).map((each) => each[language]));
			assert(texts.filter((text) => words.has(text)).length > 15, `${where}: its words are there, got ${texts.join(" | ")}`);
		};

		// Not offered yet: a German computer sees English, and no choice.
		const before = await open({ locale: "de-DE" }, false);
		await openSettings(before);
		assert(await spoken(before) === "en" && await field(before).count() === 0 && await before.getByRole("heading", { name: "Settings", exact: true }).count() > 0, "without the switch the page is English and offers no language");
		await before.context().close();
		console.log("  ok  until every screen is moved, no other language is offered");

		// scripts/move-words.mjs moves the page files all at once: until then another language is half a page, and there is nothing more to see.
		if (!fs.readFileSync(path.join(repoRoot, "apps", "web-ui", "src", "App.tsx"), "utf8").includes('t("Privacy and data")')) {
			console.log("  --  the other languages wait until the page files are moved");
		} else {
			for (const { id, name } of LANGUAGES) {
				const locale = { en: "en-GB", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT" }[id];
				for (const [width, look] of [["desktop", {}], ["phone", { ...devices["iPhone 13"], defaultBrowserType: undefined }]] as const) for (const colorScheme of ["light", "dark"] as const) {
					if (colorScheme === "dark" && !pictures) continue;
					const page = await open({ locale, colorScheme, ...look, ...(pictures ? { deviceScaleFactor: 2 } : {}) });
					assert(id === "en" || await spoken(page) === locale, `a computer in ${name}: the page is ${await spoken(page)}`);
					await openSettings(page);
					for (const section of ["general", "appearance"]) {
						const where = `${name}, ${width}, ${section}`;
						if (width === "desktop") await to(page, section);
						else {
							const back = page.locator(".settings-dialog-back").filter({ visible: true });
							if (await back.count() > 0) await back.click();
							if (pictures && section === "general") await page.screenshot({ path: path.join(pictures, `${id}-${width}-${colorScheme}-list.png`) });
							await to(page, section);
						}
						if (section === "general") {
							await page.locator(".settings-row", { hasText: own("Stay awake while a room works", id) }).waitFor();
							await page.locator(".your-name-now").waitFor();
						}
						allIn(await shown(page), id, where);
						const out = await outside(page);
						if (out.length > 0 && pictures) await page.screenshot({ path: path.join(pictures, "out.png") });
						assert(out.length === 0, `${where}: runs out of its place: ${out.join(" | ")}`);
						if (pictures) await page.screenshot({ path: path.join(pictures, `${id}-${width}-${colorScheme}-${section}.png`) });
					}
					await page.context().close();
				}
				console.log(`  ok  ${name}: a computer set to it gets it, nothing is left in English, and everything fits, on a phone too`);
			}

			// An English computer: the choice loads the page again in it, back at the same place, and holds for the next window.
			const page = await open({ locale: "en-US" });
			await openSettings(page);
			await field(page).selectOption("de");
			await page.waitForFunction(() => document.documentElement.lang === "de");
			await page.locator(".settings-overlay").getByRole("heading", { name: "Allgemein" }).waitFor();
			await waitUntil(() => field(page).evaluate((select) => select === document.activeElement), "the keys are back on the choice");
			assert(await field(page).inputValue() === "de" && await kept() === "de", "Deutsch is chosen and kept by the app");
			const other = await open({ locale: "fr-FR" });
			assert(await spoken(other) === "de", "another device follows the choice before its own language");
			await other.context().close();
			await page.route("**/api/settings/language", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, json: { error: "no" } }) : route.continue()));
			await field(page).selectOption("it");
			await page.getByRole("alert").filter({ hasText: "nicht gespeichert" }).waitFor();
			assert(await field(page).inputValue() === "de" && await spoken(page) === "de" && await kept() === "de", "a choice that wasn't saved goes back");
			await page.unroute("**/api/settings/language");
			await field(page).selectOption("en");
			await page.waitForFunction(() => document.documentElement.lang === "en");
			await page.locator(".settings-overlay").getByRole("heading", { name: "General" }).waitFor();
			await page.keyboard.press("Escape");
			await page.reload();
			await page.locator(".landing").first().waitFor();
			assert(await page.locator(".settings-overlay").count() === 0, "Settings opens by itself once, not at every start");
			await page.context().close();
			console.log("  ok  a choice counts at once and everywhere, a failed one goes back");

			// An app that was there before the other languages: English stays, and All rooms asks once.
			const update = () => fs.rmSync(languageFile, { force: true });
			const offer = (page: Page) => page.locator(".home-offers .is-offer").filter({ has: page.getByRole("button", { name: "Keep English" }) });
			for (const { id } of LANGUAGES) {
				update();
				const locale = { en: "en-GB", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT" }[id], known = await open({ locale });
				await known.evaluate(() => { location.hash = "#/rooms"; });
				await known.locator(".home-page").first().waitFor({ state: "attached" });
				assert(await spoken(known) === "en", `${id}: an update turns the app to no other language, it is ${await spoken(known)}`);
				if (id === "en") {
					await known.waitForTimeout(1_500);
					assert(await offer(known).count() === 0, "an English computer is asked nothing");
					await known.context().close();
					continue;
				}
				await offer(known).waitFor();
				if (pictures) await known.screenshot({ path: path.join(pictures, `offer-${id}.png`) });
				await known.reload();
				await offer(known).waitFor();
				if (id === "fr") {
					await offer(known).getByRole("button", { name: "Keep English" }).click();
					await offer(known).waitFor({ state: "detached" });
					await known.reload();
					await known.locator(".landing").first().waitFor();
					assert(await kept() === "en" && await spoken(known) === "en", "English is kept once it is chosen");
				} else {
					await offer(known).locator("button").first().click();
					await known.waitForFunction((tag) => document.documentElement.lang === tag, locale);
					assert(await kept() === id, `${id}: a yes is kept by the app`);
				}
				await known.waitForTimeout(1_000);
				assert(await offer(known).count() === 0, `${id}: it is asked once`);
				await known.context().close();
			}
			console.log("  ok  after an update the app stays in English and asks once, in the computer's language");

			await choose("auto");
			const swiss = await open({ locale: "de-CH" });
			await openSettings(swiss);
			await to(swiss, "appearance");
			const texts = await shown(swiss);
			assert(texts.includes("Textgrösse in Chats") && !texts.join("").includes("ß"), "Switzerland writes no ß");
			await swiss.context().close();
			console.log("  ok  German in Switzerland is written as it is there");
		}
	} finally {
		await browser.close();
	}
	console.log("languages smoke passed");
} finally {
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
