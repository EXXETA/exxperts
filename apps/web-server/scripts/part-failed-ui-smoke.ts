// One part of the page that can't be drawn (PartBoundary in app-error-boundary.tsx): it says so in its own place, and the
// rest stays. In the room's chat the words of every message still show, the message box still takes words, and the next
// message draws the chat anew. Drawn in a page made with JSDOM; no server.
//
// Run: npm run smokes -- part-failed-ui   (or tsx this file)

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const pageRequire = (await import("node:module")).createRequire(new URL("../../web-ui/package.json", import.meta.url));
const { JSDOM } = pageRequire("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
const globals = globalThis as any;
globals.window = dom.window;
globals.document = dom.window.document;
globals.localStorage = dom.window.localStorage;
globals.MutationObserver = dom.window.MutationObserver;
// Node 21 and later have a global navigator, which React reads once a window exists; Node 20 has none.
if (!("navigator" in globalThis)) globals.navigator = dom.window.navigator;
globals.IS_REACT_ACT_ENVIRONMENT = true;
// JSDOM lays nothing out and answers no media query: nothing changes size, and the page is a desktop's.
globals.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
(globalThis as any).React = pageRequire("react");
// The page's build puts the version in; here nothing builds it.
(globalThis as any).__APP_VERSION__ = "0.0.0";
const { createElement, act } = pageRequire("react");
const { createRoot } = pageRequire("react-dom/client");
// Page components (.tsx): loaded at run time, as the server build compiles scripts without JSX, and once the window is there.
const chat: any = await import(new URL("../../web-ui/src/components/in-room-chat.tsx", import.meta.url).href);

const { AppErrorBoundary, PartBoundary }: any = await import(new URL("../../web-ui/src/components/app-error-boundary.tsx", import.meta.url).href);

const usage = { turns: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, totalTokens: 0 };
const container = dom.window.document.createElement("div");
dom.window.document.body.append(container);
const words = () => (container.textContent ?? "").replace(/\s+/g, " ").trim();
// What React and the boundary say of the parts broken here on purpose; anything else is shown.
const said: string[] = [];
const { error } = console;
console.error = (...all: unknown[]) => { said.push(all.map(String).join(" ")); };

try {
	const chatOf = (items: Record<string, unknown>[]) => createElement(chat.InRoomChatShellView, { sidebar: createElement("nav", null, "The rooms"), activeDisplay: "Desk", busy: false, usage, connected: true, items, empty: false, onSend: () => true });
	const good = [{ kind: "user", id: "u1", text: "Look around.", ts: 1_000 }, { kind: "assistant", id: "a1", text: "I listed the folder.", ts: 2_000 }];
	const root = createRoot(container);
	await act(async () => root.render(chatOf([...good, { kind: "assistant", id: "no-text", ts: 3_000 }])));
	assert(/Part of this chat can't be shown right now/.test(words()), `the chat says that a part can't be shown, got ${JSON.stringify(words())}`);
	assert(/The rooms/.test(words()) && /Look around\./.test(words()) && /I listed the folder\./.test(words()) && container.querySelector("textarea"), `the list, what was said and the message box stay, got ${JSON.stringify(words())}`);
	assert(said.some((line) => line.startsWith("Part of this chat can't be shown:")), "the console says what went wrong");
	console.log("  ok  a chat that can't be drawn keeps its words, its box and the list of rooms");

	await act(async () => root.render(chatOf(good)));
	assert(!/can't be shown/.test(words()) && /I listed the folder\./.test(words()), `new messages draw the chat anew, got ${JSON.stringify(words())}`);
	console.log("  ok  the next message draws it anew");
	await act(async () => root.unmount());

	// A panel: Try again draws it, Close leaves it, another one shows at once.
	let breaks = true, closed = 0;
	const Panel = () => { if (breaks) throw new Error("broken on purpose"); return createElement("p", null, "The files"); };
	const panel = createRoot(container);
	const panelOf = (tab: string) => createElement(PartBoundary, { what: "This room's files", drawnFrom: tab, onClose: () => { closed += 1; } }, tab === "files" ? createElement(Panel) : createElement("p", null, "The notes"));
	const press = (label: string) => act(async () => { [...container.querySelectorAll("button")].find((button: any) => button.textContent === label).click(); });
	await act(async () => panel.render(panelOf("files")));
	assert(/This room's files can't be shown right now/.test(words()), `the panel says so in its place, got ${JSON.stringify(words())}`);
	await press("Close");
	await press("Try again");
	assert(closed === 1 && /can't be shown/.test(words()), "Close closes, and a part still broken says so again");
	await act(async () => panel.render(panelOf("memory")));
	assert(words() === "The notes", `another tab shows at once, got ${JSON.stringify(words())}`);
	await act(async () => panel.render(panelOf("files")));
	breaks = false;
	await press("Try again");
	assert(words() === "The files", `Try again draws it once it can be, got ${JSON.stringify(words())}`);
	await act(async () => panel.unmount());
	console.log("  ok  a panel says so in its own place, with Try again and Close");

	// The whole page: one plain screen with the way back, and nothing of what went wrong on it.
	breaks = true;
	const page = createRoot(container);
	await act(async () => page.render(createElement(AppErrorBoundary, null, createElement(Panel))));
	assert(words() === "This page stopped workingYour rooms and what they know are safe. Reloading usually fixes it.Reload", `the whole page says so, got ${JSON.stringify(words())}`);
	assert(container.querySelector("[role=alert] button.rs-btn-primary")?.textContent === "Reload", "Reload is the one way on");
	await act(async () => page.unmount());
	console.log("  ok  a page that can't be drawn at all says so, with Reload");
} finally {
	console.error = error;
	delete globals.window;
	delete globals.document;
	delete globals.localStorage;
	delete globals.IS_REACT_ACT_ENVIRONMENT;
}

console.log("part failed ui smoke passed");
