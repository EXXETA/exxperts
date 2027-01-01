// A change of rooms is one step: what stood before the press, then the new room as it stays. Every picture the browser
// draws from the press on is looked at (the name, the buttons at the top right, the panel, the messages in view, the
// box): it is the one or the other, never the new room's chat beside the old room's memory, never a button that goes and
// comes back, never a line that moves once it is there.
//
// Run: node scripts/run-smokes.mjs room-change-one-step-ui   (from the repo root)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { closeRoomPanel, openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { writeSegmentedConversation } from "./smoke-segments.js";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
/** So long nothing moved: the room is open, and nothing comes after. A slow computer needs its time before that, and is given it. */
const STILL_MS = 1_200, OPENS_WITHIN_MS = 15_000;
const SLOWER = Number(process.env.SLOWER ?? 1);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-one-step-"));
const home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
const post = async (pathname: string, body: unknown): Promise<void> => {
	const response = await authedFetch(`${baseUrl}${pathname}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	if (!response.ok) throw new Error(`${pathname}: ${response.status} ${await response.text()}`);
};

/** What stands on the page, part by part, with its place; `at`: so long after the press. */
type Look = Record<string, string>;
type Film = Array<{ at: number; look: Look }>;
const camera = () => {
	const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().height > 0;
	const words = (el: Element) => (el instanceof HTMLElement ? el.innerText : "").replace(/\s+/g, " ").trim();
	const place = (el: Element) => { const { left, top, width, height } = el.getBoundingClientRect(); return [left, top, width, height].map(Math.round).join(" "); };
	const look = (): Look => {
		const page = document.querySelector(".page-left") ?? [...document.querySelectorAll(".workbench")].find(shown);
		if (!page) return {};
		// While a panel reads its files, what stood there last lies over it (holdPanelPicture): that is what is seen.
		const over = page.querySelector(".panel-picture"), covered = (el: Element) => !!over && !over.contains(el) && !!over.parentElement?.contains(el) && el !== over.parentElement;
		const all = (what: string) => [...page.querySelectorAll(what)].filter((el) => shown(el) && !covered(el));
		const list = all(".messages").at(-1), view = list?.getBoundingClientRect();
		const read = list && view ? [...list.querySelectorAll("p, li, h2")].filter((el) => { const at = el.getBoundingClientRect(); return shown(el) && at.bottom > view.top && at.top < view.bottom; }) : [];
		return {
			name: all(".topbar .title").map((el) => `${words(el)} ${place(el)}`).join(", "),
			buttons: all(".topbar-actions button, .room-places [role=tab]").map((el) => `${el.getAttribute("aria-label") ?? words(el)} ${place(el)}`).join(", "),
			panel: all(".attachments-panel, .artifact-viewer").map((el) => `${place(el)} ${words(over && el.contains(over) ? over : el)}`).join(" | "),
			"panel's buttons": all(".attachments-panel button, .artifact-viewer button").map((el) => `${el.getAttribute("aria-label") ?? words(el)} ${place(el)}`).join(", "),
			// A small picture that is there but for its drawing is empty.
			"small pictures": all(".file-sign canvas").map((el) => { const { width, height } = el as HTMLCanvasElement, drawn = (el as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, width, height).data.some((value) => value > 0); return `${place(el)} ${drawn ? "drawn" : "empty"}`; }).join(", "),
			"in the chat": list ? [...list.querySelectorAll("img, canvas, .answer-chart-svg, .task-file-chip, .made-card, .chat-needs, .made-picture, .task-offer, .task-line")].filter((el) => shown(el) && el.getBoundingClientRect().bottom > view!.top && el.getBoundingClientRect().top < view!.bottom).map((el) => `${el.getAttribute("class") ?? ""} ${place(el)} ${el.matches("img, canvas") ? getComputedStyle(el).backgroundColor : ""} ${el instanceof HTMLImageElement ? (el.complete && el.naturalWidth > 0 ? "drawn" : "not drawn") : el instanceof HTMLCanvasElement ? "drawn" : el.matches("section") ? words(el) : ""}`).join(", ") : "",
			"web pages": list ? `${list.querySelectorAll(".page-in-chat-holder.is-drawn").length}` : "",
			messages: [...(list ? [...list.querySelectorAll(".bubble.user, .thinking-row, .new-since")].filter((el) => shown(el) && el.getBoundingClientRect().bottom > view!.top && el.getBoundingClientRect().top < view!.bottom) : []), ...read].map((el) => `${place(el)} ${words(el).slice(0, 40)}`).join(" | "),
			"over the box": all(".jobs-dock, .room-workspace-nudge").map((el) => `${place(el)} ${getComputedStyle(el).opacity} ${words(el)}`).join(" | "),
			"to the end": all(".jump-to-latest").map((el) => `${place(el)} ${getComputedStyle(el).opacity}`).join(", "),
			// A copied door still has the colour of its glass, which it finds by a name.
			doors: all("[fill^='url(#']").map((el) => `${place(el)} ${document.getElementById(el.getAttribute("fill")!.slice(5, -1)) ? "coloured" : "without its colour"}`).join(" | "),
			hint: all(".composer-box textarea").map((el) => (el as HTMLTextAreaElement).placeholder).join(),
			box: all(".composer-box, .composer-box button").map((el) => `${place(el)} ${el.classList.contains("stop-btn") ? "stops" : ""}`).join(", "),
			"under the box": all(".composer-under-row button").map((el) => `${words(el)} ${place(el)}`).join(", "),
		};
	};
	const film: Film = [];
	let on = 0, from = 0, movedAt = 0, last = "";
	addEventListener("pointerdown", () => { from = movedAt = performance.now(); }, true);
	const start = () => {
		film.length = 0;
		const mine = on = on + 1;
		from = performance.now();
		const next = () => {
			if (on !== mine) return;
			// After the browser has drawn this picture's page, which is what the person sees.
			const drawn = new MessageChannel();
			drawn.port1.onmessage = () => { const now = look(), said = JSON.stringify(now); if (said !== last) movedAt = performance.now(); last = said; film.push({ at: Math.round(performance.now() - from), look: now }); requestAnimationFrame(next); };
			drawn.port2.postMessage(null);
		};
		requestAnimationFrame(next);
	};
	/** The words in one part of the page, each time they or their places are others: from now on, or from the page's start. How long ago a room was used goes on by itself. */
	const steps: string[] = [];
	const watch = (part: string) => {
		const mine = on = on + 1;
		steps.length = 0;
		const next = () => {
			if (on !== mine) return;
			const said = [...document.querySelectorAll(part)].filter(shown).map((el) => `${words(el).replace(/\bnow\b|\b\d+ min ago\b/g, "·")} ${[...el.querySelectorAll("h1, h2, h3, button")].filter(shown).map((each) => Math.round(each.getBoundingClientRect().top)).join(" ")}`).join(" | ");
			if (said !== (steps.at(-1) ?? "")) steps.push(said);
			requestAnimationFrame(next);
		};
		requestAnimationFrame(next);
	};
	const fromStart = sessionStorage.getItem("watch from the start");
	if (fromStart) watch(fromStart);
	Object.assign(window, { oneStep: { watch, steps: () => { on += 1; return steps; }, start, still: () => performance.now() - movedAt, end: () => { on += 1; return film; } } });
};
/** The words from a little before the first that is not the same. */
const differs = (one = "", other = ""): string => { let at = 0; while (at < one.length && one[at] === other[at]) at++; return one.slice(Math.max(0, at - 40), at + 80); };
/** All the words of the one stand in the other, in their order. */
const within = (one: string, other: string): boolean => { const words = other.split(" "); let at = 0; return one.split(" ").every((word) => { at = words.indexOf(word, at) + 1; return at > 0; }); };
const start = (page: Page) => page.evaluate(() => (window as unknown as { oneStep: { start(): void } }).oneStep.start());
const end = (page: Page) => page.evaluate(() => (window as unknown as { oneStep: { end(): Film } }).oneStep.end());

const failures: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;
let failed: unknown;
// With scroll bars that take room, as on Windows: a chat that gets its bar later breaks its lines anew.
const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const { setOneChat } = await import("../src/one-chat-switch.js");
	const room = async (name: string, turns: number, short = false, before = 0): Promise<string> => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
		setOneChat(agentId, true);
		// Paragraphs that break anew at each width: a chat put in its place at another width stands wrong.
		const live = Array.from({ length: turns }, (_, n) => ({ user: `${name} question ${n}?`, answer: short || (before && n === turns - 1) ? `Yes, ${n}.` : Array.from({ length: 12 }, (_, part) => `${name} ${n}.${part}: ${"the bench by the gate is painted once more before the summer. ".repeat(2 + (part % 4))}`).join("\n\n") }));
		if (turns) await writeSegmentedConversation({ agentId, threadId: `c_${name.toLowerCase()}`, cwd: root, segments: before ? [live.slice(0, before)] : [], live: live.slice(before) });
		return agentId;
	};
	const rooms = { Garden: await room("Garden", 40), Kitchen: await room("Kitchen", 3), Papers: await room("Papers", 3), Blank: await room("Blank", 0), Shopping: await room("Shopping", 30, true), Errands: await room("Errands", 25, true), Attic: await room("Attic", 0), Toolshed: await room("Toolshed", 3), Balcony: await room("Balcony", 3), Orchard: await room("Orchard", 6, true), Meadow: await room("Meadow", 9, true), Gallery: await room("Gallery", 3, true), Cellar: await room("Cellar", 12, false, 12), Stable: await room("Stable", 12), Vineyard: await room("Vineyard", 14), Harbour: await room("Harbour", 14) };
	{
		const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js"), ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
		addPersistentRoomScheduleJob(rooms.Balcony, { name: "Water the ferns", type: "once", schedule: ago(20), prompt: "Remind me to water the ferns.", now: new Date(Date.now() - 5 * 3_600_000) });
		// Every answer has the line of the reminder it set, and the last one a card with a change that waits for a press.
		const file = path.join(agentsRoot, rooms.Orchard, "runtime", "threads", "c_orchard.json"), thread = JSON.parse(fs.readFileSync(file, "utf8"));
		thread.items = (thread.items as Array<{ kind: string }>).flatMap((item, n) => {
			if (item.kind !== "assistant") return [{ ...item, ts: Date.now() - (20 - n) * 60_000 }];
			const job = addPersistentRoomScheduleJob(rooms.Orchard, { name: `Feed the geese ${n}`, type: "once", schedule: ago(-n * 1_440), prompt: "Remind me to feed the geese.", now: new Date() });
			const args = { name: job.name, repeat: "once", date: job.schedule.slice(0, 10), time: "09:00", instructions: job.prompt };
			return [{ kind: "tool", id: `sets${n}`, name: "suggest_task", callId: `call_s${n}`, args, status: "done", result: "ok", details: { set: { ...args, id: job.id } } }, item];
		});
		const daily = addPersistentRoomScheduleJob(rooms.Orchard, { name: "Feed the geese daily", type: "cron", schedule: "0 0 9 * * *", prompt: "Feed the geese.", now: new Date() });
		thread.items.push({ kind: "tool", id: "moves", name: "change_task", callId: "call_moves", args: { time: "10:00" }, status: "done", result: "ok", details: { taskId: daily.id, name: daily.name, updatedAt: daily.updatedAt } });
		fs.writeFileSync(file, JSON.stringify(thread));
	}
	// What an answer shows of its own: a task made with Create, a picture and a web page in the room's folder.
	{
		const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js"), { offerCardId } = await import("../src/offer-card-id.js");
		addPersistentRoomScheduleJob(rooms.Gallery, { name: "Look at the frames", type: "cron", schedule: "0 0 9 * * *", prompt: "Look at the frames.", requestId: offerCardId("call_g0"), now: new Date() });
		const file = path.join(agentsRoot, rooms.Gallery, "runtime", "threads", "c_gallery.json"), thread = JSON.parse(fs.readFileSync(file, "utf8"));
		const made = [{ name: "suggest_task", args: { name: "Look at the frames", repeat: "day", time: "09:00", instructions: "Look at the frames." } }, ...["Chart.png", "Page.html"].map((name) => ({ name: "write", args: { path: name }, details: { path: name, created: true } }))];
		let turn = 0;
		thread.items = (thread.items as Array<{ kind: string }>).flatMap((item, n) => (item.kind === "assistant" ? [{ kind: "tool", id: `makes${turn}`, callId: `call_g${turn}`, status: "done", result: "ok", ...made[turn++] }, item] : [{ ...item, ts: Date.now() - (20 - n) * 60_000 }]));
		fs.writeFileSync(file, JSON.stringify(thread));
	}
	// A picture sent along with the newest question.
	{
		const file = path.join(agentsRoot, rooms.Meadow, "runtime", "threads", "c_meadow.json"), thread = JSON.parse(fs.readFileSync(file, "utf8"));
		thread.items.at(-2).attachments = [{ name: "Shot.svg", bytes: 200, extension: ".svg" }];
		thread.items.at(-1).text += "\n\n```chart\ntype: bar\ntitle: Geese by month\nMonth, Geese\nMay, 12\nJune, 30\n```";
		fs.writeFileSync(file, JSON.stringify(thread));
	}
	// Answers with all that stands around their words: a picture sent along, steps, files made and changed, a note, and at the end the line that asks for a folder.
	{
		const file = path.join(agentsRoot, rooms.Papers, "runtime", "threads", "c_papers.json"), thread = JSON.parse(fs.readFileSync(file, "utf8"));
		const words = (thread.items as Array<{ kind: string; text: string }>).filter((item) => item.kind === "assistant").map((item) => item.text);
		thread.items = words.flatMap((text, n) => [
			{ kind: "user", id: `asks${n}`, text: "What stands here?", attachments: [{ name: "Shot.svg", bytes: 200, extension: ".svg" }, { name: "Plan.md", bytes: 40, extension: ".md" }] },
			{ kind: "assistant", id: `says${n}`, text },
			{ kind: "user", id: `wants${n}`, text: "Make the ending warmer." },
			{ kind: "tool", id: `made${n}`, name: "write", callId: `call_m${n}`, args: { path: "New.md" }, status: "done", result: "ok", details: { path: "New.md", created: true } },
			{ kind: "tool", id: `edit${n}`, name: "edit", callId: `call_e${n}`, args: { path: "Plan.md" }, status: "done", result: "ok", details: { path: "Plan.md", created: false, change: { version: `v${n}`, lines: { added: 2, removed: 1 } } } },
			{ kind: "assistant", id: `did${n}`, text },
			{ kind: "system", id: `note${n}`, text: "Learned: the bench is green.", learned: { saveId: `save-${n}`, note: "The bench is green.", counts: { added: 1, changed: 0, removed: 0, done: 0, fromRead: 0, personal: 0 } } },
		]);
		fs.writeFileSync(file, JSON.stringify(thread));
	}
	// A wide table in the answer before the last. The AI of the one has no key.
	{
		const { writeRoomModels } = await import("../src/room-models.js");
		const models = path.join(agentDir, "models.json"), all = JSON.parse(fs.readFileSync(models, "utf8")) as { providers: Record<string, { models: object[] }> }, one = Object.values(all.providers)[0]!;
		all.providers["fake-out"] = { ...one, models: [{ ...one.models[0], id: "out-model", name: "Out Model" }] };
		fs.writeFileSync(models, JSON.stringify(all));
		fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-out", providerId: "fake-out", label: "Other AI", roomModels: ["out-model"], learnModel: "out-model", reviewMemoryModel: "out-model" }] }), { mode: 0o600 });
		const cells = (what: (column: number) => string) => `| ${Array.from({ length: 12 }, (_, column) => what(column)).join(" | ")} |`;
		const table = [cells((column) => `Column ${column}`), cells(() => "---"), ...Array.from({ length: 45 }, (_, row) => cells((column) => `cell ${row}.${column} with words that may break`))].join("\n");
		for (const name of ["Vineyard", "Harbour"] as const) {
			const file = path.join(agentsRoot, rooms[name], "runtime", "threads", `c_${name.toLowerCase()}.json`), thread = JSON.parse(fs.readFileSync(file, "utf8"));
			thread.items.at(-3).text = `Here it is.\n\n${table}\n\nThat is all.`;
			thread.items.at(-1).text = `Yes, by the gate.\n\n${"The bench there is painted once more before the summer. ".repeat(8)}`;
			if (name === "Harbour") {
				const out = { provider: "fake-out", model: "out-model" };
				writeRoomModels(rooms.Harbour, { conversation: out });
				thread.model = { ...thread.model, ...out, label: "Out Model" };
			}
			fs.writeFileSync(file, JSON.stringify(thread));
		}
	}
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((response) => response.ok).catch(() => false), "the server is ready", 60_000);
	for (const [name, count] of [["Garden", 5], ["Kitchen", 2], ["Papers", 1]] as const) for (let n = 1; n <= count; n++) await post(`/api/persistent-agents/${rooms[name]}/memory/entries`, { kind: "fact", text: `${name} note ${n}: the bench is painted in spring.` });
	for (const name of ["Papers", "Meadow"] as const) await post(`/api/persistent-agents/${rooms[name]}/files`, { filename: "Shot.svg", contentBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7aa"/></svg>').toString("base64") });
	await post(`/api/persistent-agents/${rooms.Papers}/files`, { filename: "Plan.md", contentBase64: Buffer.from("# Plan\n\nThe bench is painted in spring.\n").toString("base64") });
	for (const name of ["Attic", "Toolshed", "Gallery", "Cellar", "Stable", "Harbour"] as const) {
		const folder = path.join(home, `${name} folder`);
		fs.mkdirSync(folder);
		fs.writeFileSync(path.join(folder, "Tools.md"), "# Tools\n");
		if (name === "Toolshed") fs.mkdirSync(path.join(folder, "Letters"));
		if (name === "Toolshed") fs.writeFileSync(path.join(folder, "Letters", "To the school.md"), "# Letter\n");
		if (name === "Gallery") {
			const drawn = await browser.newPage();
			await drawn.setContent("<h1>Rain by month</h1>");
			await drawn.screenshot({ path: path.join(folder, "Chart.png") });
			await drawn.close();
			fs.writeFileSync(path.join(folder, "Page.html"), "<!doctype html><title>Frames</title><h1>Frames</h1><p>Oak and ash.</p>");
		}
		const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${rooms[name]}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
		if (!saved.ok) throw new Error(`${name}'s folder: ${saved.status} ${await saved.text()}`);
	}
	await post(`/api/persistent-agents/${rooms.Toolshed}/files`, { filename: "List.md", contentBase64: Buffer.from("# List\n").toString("base64") });

	const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
	await context.addInitScript("globalThis.__name ??= (given) => given;");
	await context.addInitScript(camera);
	let page = await context.newPage();
	const chat = () => page.locator(".workbench:not(.room-frame) .messages");
	const panel = (name: string) => page.locator(".workbench:not(.room-frame) > .attachments-panel").getByRole("tab", { name, exact: true });
	let row = (name: string) => page.locator(".sidebar").getByText(name, { exact: true }).first();
	/** The room is open for real, and nothing on the page has moved since for a while. */
	const rests = async (name: string) => {
		await page.waitForFunction(({ name, still }) => {
			const open = [...document.querySelectorAll(".workbench:not(.room-frame) .topbar .title")].some((title) => title.textContent === name);
			return open && !document.querySelector(".page-left, .panel-picture") && (window as unknown as { oneStep: { still(): number } }).oneStep.still() > still;
		}, { name, still: STILL_MS }, { timeout: OPENS_WITHIN_MS });
	};
	const goTo = async (name: string) => { await start(page); await row(name).click(); await rests(name); await end(page); };
	/** The pointer comes before the press, and the page asks then whether an empty room has a folder: its suggestions hang on it. */
	const pointAt = async (name: string) => { const known = page.waitForResponse((response) => response.url().includes("workspace-default")); await row(name).hover(); await known; };
	/** One change, filmed from before the press. What the page has to read first (`reads`) may fill its empty place a moment later; nothing that stands there moves. The chat's own place is never empty; only a chat that takes over half a second (`late`) says there that it is on its way. */
	const change = async (what: string, name: string, reads: boolean | "late" = false) => {
		await start(page);
		await page.waitForTimeout(100);
		await row(name).click();
		await rests(name);
		const film = await end(page);
		const before = film[0]!.look, after = film.at(-1)!.look;
		if (!after.name?.startsWith(name)) throw new Error(`${what}: ${name} did not open, "${after.name}" stands there`);
		const same = (one: Look, other: Look) => Object.keys({ ...one, ...other }).filter((part) => one[part] !== other[part]);
		const buttons = (look: Look) => look["panel's buttons"]!.split(", ");
		const filling = new Set<string>();
		if (reads) for (const { look } of film) {
			if (look === before || !look.name?.startsWith(name)) continue;
			if (within(look.panel!, after.panel!) && buttons(look).every((button) => buttons(after).includes(button))) {
				if (look.panel !== after.panel) filling.add(look.panel!);
				if (filling.size < 2) for (const part of ["panel", "panel's buttons"]) look[part] = after[part]!;
			}
			if (reads === "late" && look.messages!.includes("Getting your chat…")) for (const part of ["messages", "in the chat", "doors"]) look[part] = after[part]!;
		}
		// A web page starts anew with the room: it comes a moment later, and only once.
		for (const { look } of film) { if (look["web pages"] === after["web pages"]) break; if (look.name?.startsWith(name) && look["web pages"] === "0") look["web pages"] = after["web pages"]!; }
		const between = film.filter(({ look }) => same(look, before).length > 0 && same(look, after).length > 0);
		// Back at what stood before, once the new room was there.
		const first = film.findIndex(({ look }) => same(look, after).length === 0), again = film.slice(first).filter(({ look }) => same(look, after).length > 0);
		const wrong = [...new Set([...between, ...again])];
		console.log(`  ${wrong.length ? "FAIL" : "ok  "} ${what}: ${film.length} pictures, the new room after ${film[first]!.at} ms`);
		if (!wrong.length) return;
		failures.push(what);
		let last = "";
		for (const { at, look } of wrong) {
			const said = same(look, after).map((part) => `${part}: "${differs(look[part], after[part])}" and then "${differs(after[part], look[part])}"`).join("\n         ");
			if (said !== last) console.log(`       ${at} ms  ${said}`);
			last = said;
		}
	};

	await openAppHome(page, baseUrl);
	if (SLOWER > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: SLOWER });
	await goTo("Kitchen");
	await change("the first visit to a long room", "Garden", true);
	// Somewhere in the middle of an answer, as a person reads.
	await chat().hover();
	await page.mouse.wheel(0, -1_500);
	await page.waitForTimeout(500);
	await change("from a long room to a short one", "Kitchen");
	await change("back to where it was read", "Garden");
	await pointAt("Blank");
	await change("to a room without a word or a note", "Blank");
	await change("and back again", "Garden");

	// A note written anywhere takes away what the page knows of every room's notes.
	await page.getByRole("button", { name: "Add a note", exact: true }).click();
	await page.keyboard.type("The gate is closed at night.");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(1_000);
	await change("after a note was written", "Kitchen", true);

	await closeRoomPanel(page);
	await page.waitForTimeout(500);
	await change("with the panel closed, to a room left with it open", "Garden");
	await openRoomPanel(page, "Memory");
	await page.waitForTimeout(500);
	await change("with the panel open, to a room left with it closed", "Kitchen");

	await closeRoomPanel(page);
	await page.waitForTimeout(500);
	await change("without a panel", "Garden");
	await change("without a panel, back", "Kitchen");
	await change("without a panel, to an empty room", "Blank");
	await change("without a panel, from an empty room", "Garden");
	// Pictures, files and steps around the words, left at the end, in the middle of an answer and under a picture.
	await goTo("Papers");
	for (const [where, up] of [["at its end", 0], ["a little above its end", 60], ["further up", 900], ["far up", 1_700]] as const) {
		await chat().evaluate((el, up) => { el.scrollTop = el.scrollHeight - el.clientHeight - up; }, up);
		await page.waitForTimeout(500);
		await goTo("Kitchen");
		await change(`to a chat with pictures and files, left ${where}`, "Papers");
	}
	await openRoomPanel(page, "Memory");
	await page.waitForTimeout(500);
	await panel("Files").click();
	await page.locator(".attachments-panel").getByText("Plan", { exact: true }).first().click();
	await page.locator(".artifact-viewer").getByText("The bench is painted in spring.").first().or(page.locator(".artifact-viewer iframe")).first().waitFor();
	await page.waitForTimeout(500);
	await change("from an open file", "Garden");
	await change("to the room whose file was open", "Papers");
	await change("from a room's files to a room's memory", "Garden");
	// The line where the last of the chat couldn't be noted is read a while later, and stands all the same.
	await page.route("**/memory/learning", (route) => setTimeout(() => void route.fulfill({ json: { state: "paused" } }).catch(() => {}), 500));
	await goTo("Papers");
	await goTo("Garden");
	await page.getByText("isn't noted yet").waitFor();
	await goTo("Papers");
	await change("back to a room's memory that says what isn't noted yet", "Garden");
	await page.unroute("**/memory/learning");

	// The last few messages don't fill a tall window.
	await page.setViewportSize({ width: 1280, height: 1390 });
	await change("in a tall window, the first visit to a chat of short messages", "Shopping", true);
	await change("in a tall window, to another one", "Errands", true);
	await change("in a tall window, and back", "Shopping");
	// The files sent in the chat stand above those of the folder: both come at once.
	// The old room's pictures stay until the new room is there.
	await goTo("Papers");
	await change("the first visit to a room with files and a folder", "Toolshed", true);
	await pointAt("Attic");
	await change("to an empty room with a folder", "Attic", true);
	// Its room has said it: it is answered under those words, and never stands over the box while the chat is still on its way.
	const chatOf = `**/api/persistent-agents/${rooms.Balcony}/**thread**`;
	await page.route(chatOf, (route) => setTimeout(() => void route.continue().catch(() => {}), 700));
	await change("to a room with a reminder that is due", "Balcony", "late");
	await page.unroute(chatOf);
	await change("away from the reminder", "Toolshed");
	await change("and back to it", "Balcony");
	await goTo("Toolshed");
	await page.locator(".attachments-panel").getByText("Letters", { exact: true }).click();
	await page.locator(".attachments-panel").getByText("To the school", { exact: true }).waitFor();
	await change("from inside a folder", "Balcony");
	await change("and back into the folder", "Toolshed");
	if (await page.locator(".attachments-panel").getByText("To the school", { exact: true }).count() === 0) failures.push("the folder that was open is open");
	// In a cloud folder that takes seconds to answer: the list as it stood stays until then.
	await goTo("Balcony");
	await page.route(/\/folder(\?|$)/, (route) => setTimeout(() => void route.continue().catch(() => {}), 2_800));
	await change("to a room's files in a slow cloud folder", "Toolshed");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await goTo("Balcony");
	// What an answer shows of its own stands there at once, and isn't put up anew as the room comes.
	await goTo("Gallery");
	await chat().locator(".made-picture:not(.is-coming)").waitFor();
	// A browser older than the app's own runs a page only once it is asked to (keepsList in folder-views.tsx).
	const drawn = chat().locator(".page-in-chat-holder.is-drawn"), run = chat().getByRole("button", { name: "Run this page" });
	await drawn.or(run).first().waitFor();
	if (await run.isVisible()) await run.click();
	await drawn.waitFor();
	await goTo("Balcony");
	await change("back to a task, a picture and a web page an answer made", "Gallery");
	// A slow computer: the task's line stands though its task is read a good while later.
	await goTo("Balcony");
	await page.route("**/schedules", (route) => setTimeout(() => void route.continue().catch(() => {}), 900));
	await change("and once more, with its tasks read late", "Gallery");
	await page.unroute("**/schedules");
	// The small pictures of a room's files stand in its panel too.
	await panel("Files").click();
	await page.locator(".attachments-panel .file-sign canvas").first().waitFor();
	await goTo("Garden");
	await change("back to the small pictures in Files", "Gallery");
	// The newest answer is in sight, though a line became a card or a picture came after it.
	const atItsEnd = async (when: string, cards = 0) => {
		const above = await chat().evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop)), there = await chat().getByRole("region", { name: "Feed the geese" }).count();
		console.log(`  ${above > 2 || there < cards ? "FAIL" : "ok  "} ${when}: the chat stands ${above} above its end, with ${there} cards`);
		if (above > 2 || there < cards) failures.push(when);
	};
	await page.setViewportSize({ width: 1280, height: 800 });
	await change("to a room with reminder cards", "Orchard", true);
	await atItsEnd("the newest answer over its cards", 7);
	await change("away from the cards", "Balcony");
	await change("and back to the cards", "Orchard");
	await atItsEnd("the newest answer, back at the cards", 7);
	await page.route("**/*Shot*", (route) => setTimeout(() => void route.continue().catch(() => {}), 500));
	await page.reload();
	await start(page);
	await rests("Orchard");
	await atItsEnd("the newest answer after a fresh start", 7);
	await goTo("Meadow");
	await chat().locator("img").waitFor();
	await atItsEnd("the newest answer under a picture that comes late");
	await page.unroute("**/*Shot*");
	await goTo("Orchard");
	await change("back to a chart and a picture sent along", "Meadow");

	// Rooms whose folder is gone: that line, and the others that may stand over the box, are there with the room, however long
	// they take to be read again. The newest part of the one's chat is a single turn, under a long one from before.
	for (const name of ["Cellar", "Stable", "Harbour"] as const) fs.rmSync(path.join(home, `${name} folder`), { recursive: true });
	await goTo("Kitchen");
	// The part before it comes a while after it, as on a busy computer.
	await page.route(/\/earlier$/, (route) => setTimeout(() => void route.continue().catch(() => {}), 250));
	await change("the first visit to a chat whose newest part is short", "Cellar", "late");
	await page.unroute(/\/earlier$/);
	await chat().getByText("Cellar 0.0:").waitFor({ state: "attached" });
	await change("to a room whose folder is gone", "Stable", true);
	await atItsEnd("the newest answer over the line about the folder");
	const line = (id: string, words: string) => ({ json: { offers: id === rooms.Stable ? [{ roomId: id, jobId: "geese", name: "Feed the geese", why: "unread", count: 3, updatedAt: "" }] : [], notice: { level: "near", key: words, text: words } } });
	await page.route(/\/api\/report-offers\?|\/spending$/, (route) => setTimeout(() => void route.fulfill(line(/room=([\w-]+)/.exec(route.request().url())?.[1] ?? "", "Most of this month's limit is used.")).catch(() => {}), 500));
	await page.route("**/workspace-default", (route) => setTimeout(() => void route.continue().catch(() => {}), 500));
	for (const name of ["Cellar", "Stable"]) { await goTo(name); await panel("Memory").click(); }
	await change("back to a chat whose newest part is short, with lines over the box", "Cellar");
	await atItsEnd("the newest answer over the lines");
	await change("and back to three lines over the box", "Stable");
	await atItsEnd("the newest answer over three lines");
	if (await page.locator(".workbench:not(.room-frame) .room-workspace-nudge").count() !== 3) failures.push("three lines stand over the box");
	// Beside the room's files, which say it themselves, the lines give way from the start.
	await panel("Files").click();
	await goTo("Cellar");
	await change("and back beside its files", "Stable");
	await page.unrouteAll({ behavior: "ignoreErrors" });

	// The chat stands at its end over a wide table, which is measured more than once. Where the AI has no key either, its
	// line stands over the box from the start, not the one about the folder first.
	await panel("Memory").click();
	await change("the first visit to a chat with a wide table", "Vineyard", true);
	await atItsEnd("the newest answer under a wide table");
	await change("to a room whose AI has no key", "Harbour", true);
	await atItsEnd("the newest answer under a wide table and over the line about the key");
	await change("from it to the other one", "Vineyard");
	await change("and back to it", "Harbour");
	/** What `part` of the page says from here on, step by step. */
	const steps = async (what: string, part: string, most: number, act: () => Promise<unknown>) => {
		await page.evaluate((part) => (window as unknown as { oneStep: { watch(part: string): void } }).oneStep.watch(part), part);
		await page.waitForTimeout(100);
		await act();
		await page.waitForTimeout(STILL_MS);
		const seen = (await page.evaluate(() => (window as unknown as { oneStep: { steps(): string[] } }).oneStep.steps())).filter(Boolean);
		console.log(`  ${seen.length === most ? "ok  " : "FAIL"} ${what}: ${seen.length} of ${most}`);
		if (seen.length === most) return;
		failures.push(what);
		for (const each of seen) console.log(`       "${each.slice(0, 200)}"`);
	};
	const overBox = ".workbench:not(.room-frame) .room-workspace-nudge";
	await page.locator(overBox).getByText("Other AI has no key saved.").waitFor();
	await steps("the line stays as the window comes to the front", overBox, 1, () => page.evaluate(() => { dispatchEvent(new Event("blur")); dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); }));
	await steps("another AI for now takes the line away at once", overBox, 2, () => page.locator(overBox).getByRole("button", { name: /for now$/ }).click());
	await page.locator(overBox).getByText("was not found on this computer").waitFor();

	// A room that writes, and one whose new answer is longer than the window: the message, and "New", stand where they stay.
	await goTo("Kitchen");
	await goTo("Garden");
	let letGo = () => {};
	gateway.answers = new Promise<void>((resolve) => { letGo = resolve; });
	gateway.words.push(Array.from({ length: 40 }, (_, n) => `Verse ${n} of the poem.`).join("\n\n"));
	await page.locator(".workbench:not(.room-frame) .composer textarea").fill("Write a poem about the garden");
	await page.keyboard.press("Enter");
	await page.locator(".workbench:not(.room-frame) .stop-btn").waitFor();
	await page.waitForTimeout(1_200);
	await goTo("Kitchen");
	await change("to a room that is writing", "Garden");
	await change("away from it", "Kitchen");
	await change("and to it once more", "Garden");
	await goTo("Kitchen");
	const itsChat = `**/api/persistent-agents/${rooms.Garden}/**thread**`;
	await page.route(itsChat, (route) => setTimeout(() => void route.continue().catch(() => {}), 700));
	await change("to a room that is writing, read late", "Garden");
	await page.unroute(itsChat);
	await goTo("Kitchen");
	letGo();
	await waitUntil(async () => {
		const all = await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ id: string; unseenLandedAnswer?: unknown }>;
		return all.some(({ id, unseenLandedAnswer }) => id === rooms.Garden && unseenLandedAnswer);
	}, "the answer has come");
	// The page's own list has read it too.
	await page.waitForTimeout(6_000);
	// It opens slowly, as on a busy computer: its frame has the line "New" where the room has it.
	const opens = /\/threads\/[^/]+$/;
	await page.route(opens, (route) => setTimeout(() => void route.continue().catch(() => {}), route.request().method() === "PUT" ? 700 : 0));
	await change("to a room with a new long answer", "Garden", true);
	await page.unroute(opens);
	if (await chat().getByText("New", { exact: true }).count() === 0) failures.push("New stands over the answer");
	// The panel says that notes will be taken a while after the answer was opened.
	await page.waitForTimeout(3_000);
	await change("away from the new answer", "Kitchen");
	await change("and back to it", "Garden");

	// On a page that knows none of them: a room comes with its files, not with an empty place for them.
	await page.reload();
	await goTo("Kitchen");
	await openRoomPanel(page, "Memory");
	await panel("Files").click();
	await page.waitForTimeout(800);
	await page.route("**/api/persistent-agents/**", (route) => setTimeout(() => void route.continue().catch(() => {}), 60));
	await change("the first visit to a room beside its files", "Toolshed");
	await change("and to one without a file", "Garden");
	await page.unrouteAll({ behavior: "ignoreErrors" });

	// Its chat takes a while to be read: what was left stands until then, never an empty chat.
	await page.reload();
	await goTo("Kitchen");
	await page.route(/\/threads\/[^/]+$/, (route) => setTimeout(() => void route.continue().catch(() => {}), 450));
	await change("a first visit to a long chat that takes a while", "Orchard", "late");
	await change("a first visit to a short chat that takes a while", "Errands", "late");
	await page.unrouteAll({ behavior: "ignoreErrors" });

	// Left before its panel had read anything: an empty panel is no picture of it.
	for (const [tab, reads] of [["Memory", /garden\/memory/], ["Files", /garden\/(files|room-folder|workspace)/]] as const) {
		await goTo("Garden");
		await openRoomPanel(page, "Memory");
		await panel(tab).click();
		await page.waitForTimeout(800);
		await page.route(reads, (route) => setTimeout(() => void route.continue().catch(() => {}), 800));
		await page.reload();
		await panel(tab).waitFor();
		await goTo("Kitchen");
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await page.waitForTimeout(1_000);
		await change(`back to a room left before its ${tab} was read`, "Garden");
	}
	await panel("Memory").click();
	await page.waitForTimeout(500);

	// As the app starts, All rooms comes with its rooms and the reminder over them: not first as if there were no rooms.
	await page.route("**/api/**", (route) => setTimeout(() => void route.continue().catch(() => {}), route.request().url().endsWith("/room-order") ? 160 : 80));
	await page.evaluate(() => { sessionStorage.setItem("watch from the start", ".home-page :is(.due-on-top, .room-rows)"); location.hash = "#/rooms"; });
	await page.reload();
	await page.locator(".home-page").getByText("Water the ferns").first().waitFor();
	await page.waitForTimeout(STILL_MS);
	const atStart = (await page.evaluate(() => (window as unknown as { oneStep: { steps(): string[] } }).oneStep.steps())).filter((each) => each.replace(/[\s\d|]/g, ""));
	console.log(`  ${atStart.length === 1 ? "ok  " : "FAIL"} the rooms at the start: ${atStart.length} of 1`);
	if (atStart.length !== 1) { failures.push("the rooms at the start"); for (const each of atStart) console.log(`       "${each.slice(0, 200)}"`); }
	await page.evaluate(() => sessionStorage.clear());
	// Settings opened by their key: every page comes whole, though none was read before.
	await page.keyboard.press("ControlOrMeta+Comma");
	const settings = page.locator(".settings-overlay");
	await settings.waitFor();
	for (const name of ["AI models", "Usage", "Skills", "Connectors", "Voice", "Phone access"]) await steps(`Settings, ${name}`, ".settings-overlay", 2, () => settings.getByRole("button", { name, exact: true }).or(settings.getByRole("tab", { name, exact: true })).first().click());
	await page.unrouteAll({ behavior: "ignoreErrors" });

	// On a phone a room is opened from the list.
	const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
	await phone.addInitScript("globalThis.__name ??= (given) => given;");
	await phone.addInitScript(camera);
	page = await phone.newPage();
	row = (name) => page.getByRole("link", { name: `Open ${name}`, exact: true }).filter({ visible: true }).first();
	await openAppHome(page, baseUrl);
	const list = async (next: string) => { await page.evaluate(() => { location.hash = "#/rooms"; }); await row(next).waitFor(); };
	for (const [name, next] of [["Garden", "Blank"], ["Blank", "Papers"], ["Papers", "Garden"]] as const) { await goTo(name); await list(next); }
	for (const [what, name, next] of [["a long room", "Garden", "Blank"], ["an empty one", "Blank", "Papers"], ["pictures and files", "Papers", "Garden"]] as const) {
		await change(`on a phone, back to ${what}`, name);
		await list(next);
	}
} catch (error) {
	failed = error;
	console.log(output.join("").slice(-1500));
} finally {
	await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
if (failed) throw failed;
if (failures.length) throw new Error(`more than one step: ${failures.join("; ")}`);
console.log("room change one step ui smoke passed");
