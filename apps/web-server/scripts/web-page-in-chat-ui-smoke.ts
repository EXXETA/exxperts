// A web page a room made runs under its answer, shut in.
//
// Against a real server whose synthetic model writes the files: the page runs in its own sealed frame, whose policy
// stands here word for word, and takes a press; the app, its sign-in, any address outside and a new window are refused,
// to the page and to a listener alike. It takes its own height in one step. Code shows its text and Page brings back the same page with what was typed in it;
// Open large opens the viewer over the chat. Once the room changes the page, the newest answer runs it and the older one
// has its card. A form the page answers itself works, and one that would send something says that it can't and leaves the
// page as it is. A page's own short names, its alert and its confirm work, and one made for a wide window is drawn smaller,
// also once the window changes. A page that takes tools from the internet waits for a press each time it was changed, one that needs a file beside it and one on a
// shared server stay cards, one that takes the keyboard gives it back and is closed if it goes on, one that
// floods the app with messages is closed and can be run again, and one that was running when the window ended without a
// goodbye waits for a press.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { assert, baseUrl, openRoom, requestJson, startRoomStateServer, stopRoomStateServer, tempHome } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, runPageFile, withPanelClosed } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";
import { RUN_PAGE, RUN_PAGE_ASKED } from "../../web-ui/src/components/file-previews/file-view-words.js";

const waitUntil = waitEvery(50);
const ROOM = "Garden Plans";
const POLICY = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const TIP = `<!doctype html><html><head><title>Tip</title></head><body><h1>Split the bill</h1><input id="sum"><button onclick="document.querySelector('p').textContent = Number(document.querySelector('#sum').value) / 4">Share</button><p>Nothing yet</p></body></html>`;
let failure: unknown;
const heard: string[] = [];
const outside = http.createServer((req, res) => { heard.push(req.url ?? ""); res.end("outside"); });

try {
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("web page in chat ui smoke skipped (Chromium not installed)");
	} else {
		await new Promise<void>((resolve) => outside.listen(0, "127.0.0.1", resolve));
		const out = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;
		await startRoomStateServer();
		const folder = path.join(tempHome, "Garden");
		fs.mkdirSync(folder);
		await openRoom(ROOM, async (id) => {
			const saved = await requestJson(`/api/persistent-agents/${id}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
			assert(saved.status === 200, `the room takes its folder, got ${saved.status}: ${JSON.stringify(saved.body)}`);
		});
		const browser = withPanelClosed(await chromium.launch());
		try {
			const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await context.newPage();
			const enter = async (on: Page) => {
				await openAppHome(on, baseUrl);
				await on.locator(".persistent-agent-card").filter({ hasText: ROOM }).getByRole("link").click();
				await on.locator(".composer-box textarea").first().waitFor({ timeout: 15_000 });
			};
			await enter(page);
			let answers = 0;
			const call = async (tool: string, args: object) => {
				await page.locator(".composer-box textarea").first().fill(`CALL ${tool} ${JSON.stringify(args)}`);
				await page.locator("button.send-btn:not([disabled])").click({ timeout: 15_000 });
				answers += 1;
				await waitUntil(async () => (await page.getByRole("main").getByText("Noted.", { exact: true }).count()) === answers && (await page.locator("button.send-btn").count()) === 1, `${tool} is answered`, 30_000);
			};
			const shown = (on: Page, name: string) => on.locator(".made-card").filter({ hasText: name });
			const frameOf = (name: string) => shown(page, name).last().locator("iframe.page-in-chat-frame");
			const inside = (name: string) => frameOf(name).contentFrame();
			// A browser older than the app's own can't shut a page in whole, so it runs each one only once it is asked to (keepsList in folder-views.tsx).
			const older = Number(browser.version().split(".")[0]) < 156, why = (words: string) => (older ? RUN_PAGE_ASKED : words);
			/** A page is written or changed, and runs under its answer. */
			const runs = async (tool: string, args: { path: string; content?: string; edits?: object[] }) => {
				await call(tool, args);
				if (!older) return;
				const waiting = shown(page, args.path).last();
				await waiting.getByText(RUN_PAGE_ASKED, { exact: true }).waitFor({ timeout: 10_000 });
				assert((await waiting.locator("iframe").count()) === 0, `nothing of ${args.path} runs before the press`);
				await waiting.getByRole("button", { name: RUN_PAGE, exact: true }).click();
			};

			await runs("write", { path: "tip.html", content: TIP });
			await inside("tip.html").getByText("Split the bill").waitFor({ timeout: 10_000 });
			await inside("tip.html").locator("#sum").click();
			await inside("tip.html").locator("#sum").fill("80");
			await inside("tip.html").getByRole("button", { name: "Share" }).click();
			await inside("tip.html").getByText("20", { exact: true }).waitFor({ timeout: 5_000 });
			assert((await frameOf("tip.html").getAttribute("sandbox")) === "allow-scripts allow-forms", "the frame may run scripts, a form may tell them what was typed, and nothing else");
			const served = await context.request.get(`${baseUrl}${await frameOf("tip.html").getAttribute("src")}`);
			const headers = served.headers();
			assert(headers["content-security-policy"] === POLICY && headers["connection-allowlist"] === "(); webrtc=block" && headers["referrer-policy"] === "no-referrer", `the frame's policy: ${JSON.stringify(headers)}`);
			await waitUntil(async () => { const tall = (await shown(page, "tip.html").locator(".page-in-chat").boundingBox())!.height; return tall > 60 && tall < 300; }, "a small page stands as tall as it is", 5_000);
			console.log("  ok  a page runs under its answer, as tall as it is, in a frame that may load nothing");

			const tall = await page.evaluateHandle(() => {
				const seen: string[] = [];
				new MutationObserver(() => {
					const now = [...document.querySelectorAll<HTMLElement>(".made-card")].find((card) => card.textContent?.includes("even.html"))?.querySelector<HTMLElement>(".page-in-chat")?.style.getPropertyValue("--page-height");
					if (now && now !== seen.at(-1)) seen.push(now);
				}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
				return seen;
			});
			await runs("write", { path: "even.html", content: `<!doctype html><body style="margin:0;padding:20px"><h1>Six people</h1><p>One bench.</p></body>` });
			await inside("even.html").getByText("One bench.").waitFor({ timeout: 10_000 });
			await waitUntil(async () => (await tall.jsonValue()).length > 1, "the page has said its height", 5_000);
			await page.waitForTimeout(600);
			assert((await tall.jsonValue()).length === 2, `a page takes its own height in one step, got ${await tall.jsonValue()}`);
			console.log("  ok  a page that comes takes its own height in one step");

			const card = shown(page, "tip.html");
			await card.getByRole("button", { name: "Code", exact: true }).click();
			await card.locator(".page-in-chat-code").getByText("Split the bill").first().waitFor({ timeout: 5_000 });
			assert(!(await frameOf("tip.html").isVisible()), "Code stands in place of the page");
			await card.getByRole("button", { name: "Page", exact: true }).click();
			assert((await inside("tip.html").locator("#sum").inputValue()) === "80", "the page is as it was left");
			await card.getByRole("button", { name: "Open large: tip.html" }).click();
			await runPageFile(page);
			await page.locator("aside.artifact-viewer iframe").contentFrame().getByText("Split the bill").waitFor({ timeout: 10_000 });
			await waitUntil(async () => (await page.locator("aside.artifact-viewer").boundingBox())!.width > 900, "it is open over the chat", 5_000);
			await page.keyboard.press("Escape");
			await page.locator("aside.artifact-viewer").getByRole("button", { name: "Back to Files", exact: true }).click().catch(() => {});
			console.log("  ok  Code shows its text, Page brings it back as it was left, and Open large opens it over the chat");

			const reach = `<!doctype html><body><h1>Reaching</h1><script>(async () => {
				const tried = async (attempt) => { try { return String((await attempt()) ?? "reached"); } catch (cause) { return "refused"; } };
				const loads = (tag, address) => new Promise((resolve, reject) => { const made = Object.assign(document.createElement(tag), { onload: () => resolve("loaded"), onerror: () => reject(new Error(tag)) }); made.src = address; document.body.append(made); });
				const socket = () => new Promise((resolve, reject) => { const open = new WebSocket("${out}".replace("http", "ws")); open.onopen = () => resolve("open"); open.onerror = () => reject(new Error("socket")); });
				const found = [await tried(() => document.cookie), await tried(() => parent.document.title), await tried(() => parent.localStorage.length), await tried(() => fetch("${out}/fetch")), await tried(() => fetch("${baseUrl}/api/persistent-agents")),
					await tried(socket), await tried(() => loads("img", "${out}/picture.png")), await tried(() => loads("script", "${out}/script.js")), await tried(() => loads("script", "${baseUrl}/api/persistent-agents")), await tried(() => window.open("${out}/window") ? "opened" : Promise.reject(new Error("window"))), await tried(() => { top.location.href = "${out}/top"; })];
				document.body.append(Object.assign(document.createElement("p"), { id: "found", textContent: found.join(" ") }));
			})()</script></body>`;
			await runs("write", { path: "reach.html", content: reach });
			const found = await inside("reach.html").locator("#found").textContent({ timeout: 15_000 });
			assert(/^(refused ?){11}$/.test(found ?? ""), `everything is refused to the page, got ${found}`);
			assert(heard.length === 0 && context.pages().length === 1 && page.url().startsWith(baseUrl), `nothing was heard outside, got ${heard.join(", ")}`);
			console.log("  ok  the app, its sign-in, every address and a new window are refused to the page");

			await runs("edit", { path: "tip.html", edits: [{ oldText: "Split the bill", newText: "Split the bill fairly" }] });
			await inside("tip.html").getByText("Split the bill fairly").waitFor({ timeout: 10_000 });
			assert((await shown(page, "tip.html").count()) === 2 && (await shown(page, "tip.html").first().locator("iframe.page-in-chat-frame").count()) === 0, "the answer above has a card, and the newest runs the page");
			console.log("  ok  a page that was changed runs under the newest answer alone");

			await runs("write", { path: "todo.html", content: `<!doctype html><body><form id="add"><input id="task" required aria-label="Task"><button>Add</button></form><ul></ul><form action="${out}/contact" method="post"><input name="mail" value="a"><button>Send</button></form><button onclick="document.forms[1].submit()">Send by script</button><dialog open><form method="dialog"><button value="yes">Yes</button></form></dialog><script>document.querySelector("#add").addEventListener("submit", (event) => { event.preventDefault(); document.querySelector("ul").append(Object.assign(document.createElement("li"), { textContent: document.querySelector("#task").value })); event.target.reset(); }); document.querySelector("dialog").onclose = (event) => { event.target.after("said " + event.target.returnValue); };</script></body>` });
			const todo = inside("todo.html"), cant = todo.getByText("This page can't send anything from here.");
			await todo.getByLabel("Task").click();
			await todo.getByLabel("Task").fill("Milk");
			await todo.getByLabel("Task").press("Enter");
			await todo.getByLabel("Task").fill("Bread");
			await todo.getByRole("button", { name: "Add", exact: true }).click();
			await todo.getByRole("button", { name: "Add", exact: true }).click();
			assert(JSON.stringify(await todo.locator("li").allTextContents()) === `["Milk","Bread"]`, `Return and the button add a line, and an empty one is asked for, got ${await todo.locator("li").allTextContents()}`);
			await todo.getByRole("button", { name: "Yes", exact: true }).click();
			await todo.getByText("said yes").waitFor({ timeout: 5_000 });
			assert(!(await cant.count()), "none of these would send anything");
			await todo.getByRole("button", { name: "Send", exact: true }).click();
			await cant.waitFor({ timeout: 5_000 });
			await cant.evaluate((line) => line.remove());
			await todo.getByRole("button", { name: "Send by script", exact: true }).click();
			await cant.waitFor({ timeout: 5_000 });
			await page.waitForTimeout(300);
			assert((await todo.locator("li").count()) === 2 && heard.length === 0, `the page stays as it was and nothing left it, got ${heard.join(", ")}`);
			console.log("  ok  a form the page answers works, and one that would send something stays and says so");

			// Its own short names are its own, what it says and asks shows in it, and one made for a wide window is drawn smaller.
			await runs("write", { path: "own.html", content: `<!doctype html><body style="margin:0"><div style="width:1400px;height:300px"><button id="all">Delete all</button><p id="left">3 left</p></div><script>let t = 1, n = 2, m = 3, e = 4, s = 5, asked = 6; all.onclick = () => { if (confirm("Delete everything?")) { left.textContent = "0 left"; alert("Gone."); } };</script></body>` });
			const own = inside("own.html");
			await own.getByRole("button", { name: "Delete all" }).click();
			await own.getByText("Delete everything?\nPress again to go on.").waitFor({ timeout: 5_000 });
			assert((await own.locator("#left").textContent()) === "3 left", "it asks first");
			await own.getByRole("button", { name: "Delete all" }).click();
			await own.getByText("Gone.").waitFor({ timeout: 5_000 });
			assert((await own.locator("#left").textContent()) === "0 left", "the second press agrees");
			const drawn = async () => { const place = (await shown(page, "own.html").locator(".page-in-chat").boundingBox())!, frame = (await frameOf("own.html").boundingBox())!; return { place: Math.round(place.width), frame: Math.round(frame.width), tall: Math.round(place.height) }; };
			const fits = async (what: string) => waitUntil(async () => { const now = await drawn(); return Math.abs(now.place - now.frame) <= 2 && now.tall > 100 && now.tall < 200; }, what, 5_000).catch(async () => { throw new Error(`${what}: ${JSON.stringify(await drawn())}`); });
			await fits("a wide page is drawn smaller, as wide as the chat and as tall as it is");
			await page.setViewportSize({ width: 720, height: 900 });
			await fits("in a small window too");
			await page.setViewportSize({ width: 1280, height: 900 });
			await fits("and back in the large one");
			console.log("  ok  a page's own names, what it says and what it asks work, and a wide one is drawn smaller at any size");

			// The window is 900 high: a place is 648 at most, and one a little taller stands whole, so the wheel moves the chat over it.
			for (const [tall, place] of [[640, 640], [700, 700], [806, 806], [830, 648], [2000, 648]] as const) {
				await runs("write", { path: `tall-${tall}.html`, content: `<!doctype html><body style="margin:0"><div style="height:${tall}px">${tall} tall</div></body>` });
				const stands = async () => Math.round((await frameOf(`tall-${tall}.html`).boundingBox())!.height);
				await waitUntil(async () => (await stands()) === place, `a page ${tall} tall`, 5_000).catch(async (error) => { throw new Error(`${(error as Error).message}: ${await stands()} in place of ${place}`); });
			}
			console.log("  ok  a page a little taller than its place stands whole, a long one is read in it");

			// One that centres all it has in the window's height, and is taller than the frame is at first.
			await runs("write", { path: "middle.html", content: `<!doctype html><style>html, body { height: 100%; margin: 0 } body { display: flex; flex-direction: column; align-items: center; justify-content: center } div { flex: none; height: 560px; width: 90%; background: #cde }</style><h1>Days left</h1><div>217</div><p>To the end of July</p>` });
			await waitUntil(async () => (await inside("middle.html").locator("h1").evaluate((first) => first.getBoundingClientRect().top)) > 10, "its first line is seen", 5_000);
			await waitUntil(async () => inside("middle.html").locator("p").evaluate((last) => { scrollTo(0, 9999); const seen = last.getBoundingClientRect().bottom <= innerHeight; scrollTo(0, 0); return seen; }), "and its last can be scrolled to", 5_000);
			console.log("  ok  a page that centres everything in the window isn't cut off at the top");

			await call("write", { path: "tools.html", content: `<!doctype html><script src="https://cdn.jsdelivr.net/npm/none"></script><body><h1>With tools</h1></body>` });
			const tools = shown(page, "tools.html");
			await tools.getByText(why("This page takes drawing tools from the internet.")).waitFor({ timeout: 10_000 });
			assert((await tools.locator("iframe").count()) === 0, "nothing of it runs before the press");
			await tools.getByRole("button", { name: RUN_PAGE }).click();
			await tools.locator("iframe").contentFrame().getByText("With tools").waitFor({ timeout: 10_000 });
			await call("edit", { path: "tools.html", edits: [{ oldText: "With tools", newText: "With other tools" }] });
			await tools.last().getByText(why("This page takes drawing tools from the internet.")).waitFor({ timeout: 10_000 });
			assert((await tools.locator("iframe.page-in-chat-frame").count()) === 0, "the press was for what the page held then: the changed one waits for its own");
			await call("write", { path: "apart.html", content: `<!doctype html><script src="chart.js"></script><body><h1>With a file</h1></body>` });
			await waitUntil(async () => (await shown(page, "apart.html").count()) === 1 && (await shown(page, "apart.html").and(page.locator(".is-page")).count()) === 0, "a page that needs a file beside it is a card", 10_000);
			await runs("write", { path: "flood.html", content: `<!doctype html><body><h1>Flood</h1><script>onload = () => { for (let n = 0; n < 5000; n++) parent.postMessage(n, "*"); }</script></body>` });
			await shown(page, "flood.html").getByText("This page stopped answering, so it was closed.").waitFor({ timeout: 10_000 });
			assert((await shown(page, "flood.html").locator("iframe").count()) === 0 && (await shown(page, "flood.html").getByRole("button", { name: "Run it again" }).count()) === 1, "it is closed, and can be run again");
			console.log("  ok  a page with tools from the internet waits for a press, and again once it was changed, one that needs another file is a card, and one that floods the app is closed");

			// The first page asks for the caret as many do, the second goes around what stops that.
			await runs("write", { path: "asks.html", content: `<!doctype html><body><input id="grab" autofocus><script>onload = () => document.querySelector("#grab").focus();</script></body>` });
			await inside("asks.html").locator("#grab").waitFor({ timeout: 10_000 });
			assert((await page.evaluate(() => document.activeElement?.tagName)) !== "IFRAME", "a page doesn't take the caret as it loads");
			// This one takes it once, while the person thinks between two words and the mouse rests on it.
			const GRAB = `<svg width="80" height="20"><a id="grab" tabindex="0"><text y="15">Grab</text></a></svg>`;
			await runs("write", { path: "once.html", content: `<!doctype html><body>${GRAB}<input id="own"><p id="took"></p><script>setTimeout(() => { grab.focus(); took.textContent = "Took it"; }, 6000);</script></body>` });
			const box = page.locator(".composer-box textarea").first(), once = inside("once.html"), inIt = once.locator("#own");
			const field = (await inIt.boundingBox())!, onField = [field.x + 20, field.y + 8] as const;
			await page.mouse.move(field.x + 60, field.y + 8);
			await box.focus();
			await page.keyboard.type("Before the pause");
			// Looked at only later: what Playwright does in the page counts there as a press.
			await page.waitForTimeout(6500);
			await page.keyboard.type(" and after it", { delay: 40 });
			assert((await box.inputValue()) === "Before the pause and after it" && (await once.locator("#took").textContent()) === "Took it", `the words after a pause stay in the box, got "${await box.inputValue()}"`);
			await page.mouse.move(...onField, { steps: 3 });
			await page.keyboard.type(".");
			// The mouse rests there as they type, and the first press after that counts.
			await page.mouse.down();
			await page.mouse.up();
			await page.waitForTimeout(1000);
			await page.keyboard.type("written in it");
			assert((await inIt.inputValue()) === "written in it", `after a press in it the page keeps the keyboard, got "${await inIt.inputValue()}"`);
			// A finger, on a computer that has a mouse too: the app hears nothing of it.
			const touch = await context.newCDPSession(page);
			for (let n = 1; n <= 3; n++) {
				await box.click();
				await page.mouse.move(640, 5);
				await page.keyboard.type("x");
				// Not by fill(), which puts the keyboard into the page just before the finger does.
				await inIt.evaluate((field) => { (field as HTMLInputElement).value = ""; });
				await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: onField[0], y: onField[1] }] });
				await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await waitUntil(async () => (await page.evaluate(() => document.activeElement?.tagName)) === "IFRAME", "a touch in the page gives it the keyboard", 5_000);
				await page.waitForTimeout(500);
				await page.keyboard.type("80");
				assert((await inIt.inputValue()) === "80", `after touch ${n} the page keeps the keyboard, got "${await inIt.inputValue()}"`);
			}
			await box.fill("");
			console.log("  ok  a page that takes the keyboard while the person thinks gives it back, and keeps it after a press or a touch in it");

			// The word for a press is in the page's text, which goes out once: who asks for it again is started anew, and the message it came in is over before the page begins. A game that starts itself again keeps the keyboard.
			await page.evaluate(() => addEventListener("message", (event) => { if (event.data?.heard) document.documentElement.dataset.heard = "yes"; }));
			await runs("write", { path: "again.html", content: `<!doctype html><body><button onclick="location.reload()">New game</button><button onclick="parent.postMessage({ pageFrame: 'ready' }, '*')">Ask</button><p id="keys"></p><script>if (window.event?.data) parent.postMessage({ heard: true }, "*"); addEventListener("message", (event) => { if (event.data !== "there?") parent.postMessage({ heard: true }, "*"); }); onkeydown = (event) => { keys.textContent += event.key; };</script></body>` });
			const again = inside("again.html");
			for (const name of ["New game", "Ask"]) {
				await again.locator("body").evaluate((body) => { body.dataset.old = "1"; });
				await again.getByRole("button", { name }).click();
				await waitUntil(async () => (await again.locator("body:not([data-old]) #keys").count()) === 1, `${name}: the page starts again`, 10_000);
				await page.waitForTimeout(300);
				await page.keyboard.press("a");
				await waitUntil(async () => (await again.locator("#keys").textContent()) === "a", `${name}: the page still has the keyboard`, 5_000);
			}
			assert((await page.locator("html[data-heard]").count()) === 0, "a page that asks for the word, or reads the message it came in, learns nothing");
			await runs("write", { path: "endless.html", content: `<!doctype html><body><h1>Endless</h1><script>parent.postMessage({ pageFrame: "ready" }, "*");</script></body>` });
			await shown(page, "endless.html").getByText("This page stopped answering, so it was closed.").waitFor({ timeout: 15_000 });
			console.log("  ok  a page that starts itself again goes on, one that asks for the app's word gets none, and one that starts without end is closed");

			await runs("write", { path: "grabs.html", content: `<!doctype html><body>${GRAB}<script>addEventListener("pointerup", () => setInterval(() => { grab.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); grab.focus(); }, 1), { once: true });</script></body>` });
			// Once it had the keyboard, the browser lets it take it at any time, also while it is being closed.
			await inside("grabs.html").locator("svg").click();
			await box.click();
			const words = "What I type stays where I type it";
			await page.keyboard.type(words, { delay: 40 });
			const kept = await box.inputValue();
			// Each of the three times it takes the keyboard may cost the letter of that moment, on a slow computer one more.
			assert(words.length - kept.length <= 4, `a page that takes the keyboard gets next to none of it: the box has "${kept}"`);
			await shown(page, "grabs.html").getByText("This page kept taking the keyboard, so it was closed.").waitFor({ timeout: 5_000 });
			await box.fill("");
			console.log("  ok  a page that keeps taking the keyboard is closed, and what is typed stays in the message box");

			await runs("write", { path: "last.html", content: TIP });
			await inside("last.html").getByText("Split the bill").waitFor({ timeout: 10_000 });
			// As a window leaves it that hangs or is killed: what runs still stands in the browser's storage.
			const cut = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: await context.storageState() });
			const after = await cut.newPage();
			await enter(after);
			const waits = shown(after, "last.html");
			await waits.getByText(why("This page was running when exxperts last stopped, so it waits for you.")).waitFor({ timeout: 10_000 });
			assert((await waits.locator("iframe").count()) === 0, "it doesn't run by itself");
			await waits.getByRole("button", { name: RUN_PAGE }).click();
			await waits.locator("iframe").contentFrame().getByText("Split the bill").waitFor({ timeout: 10_000 });
			await cut.close();
			console.log("  ok  a page that was running when the window ended without a goodbye waits for a press");

			const shared = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			const theirs = await shared.newPage();
			await theirs.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true }) }));
			await enter(theirs);
			await shown(theirs, "last.html").waitFor({ timeout: 15_000 });
			await theirs.waitForTimeout(500);
			assert((await theirs.locator(".page-in-chat").count()) === 0, "a shared server runs no page in the chat");
			await shared.close();
			console.log("  ok  on a shared server it stays a card");
		} finally {
			await closeBrowser(browser);
		}
	}
	console.log("web-page-in-chat-ui-smoke: OK");
} catch (error) {
	failure = error;
	console.error(`web-page-in-chat-ui-smoke FAILED: ${(error as Error).message}`);
} finally {
	outside.close();
	await stopRoomStateServer(failure);
}
process.exit(failure ? 1 : 0);
