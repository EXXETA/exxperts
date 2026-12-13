// "New" above the first answer that came while the person was away, as the room's
// chat draws it (newFrom in in-room-chat.tsx, from new-since.ts): above a plain
// answer, and above the card a long turn folds into when that answer is one of
// the notes the card holds. Drawn in a page made with JSDOM; no server.
//
// Run: npm run smokes -- new-since-ui   (or tsx this file)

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
// Node 21 and later have a global navigator, which React reads once a window exists; Node 20 has none.
if (!("navigator" in globalThis)) globals.navigator = dom.window.navigator;
globals.IS_REACT_ACT_ENVIRONMENT = true;
// JSDOM lays nothing out and answers no media query: nothing changes size, and the page is a desktop's.
globals.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
(globalThis as any).React = pageRequire("react");
const { createElement, act } = pageRequire("react");
const { createRoot } = pageRequire("react-dom/client");
// Page components (.tsx): loaded at run time, as the server build compiles scripts without JSX, and once the window is there.
const chat: any = await import(new URL("../../web-ui/src/components/in-room-chat.tsx", import.meta.url).href);

const step = (id: string, ts: number) => ({ kind: "tool", id, name: "bash", status: "done", args: { command: "ls" }, result: "notes.md", ts, startedAt: ts - 500 });
const usage = { turns: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, totalTokens: 0 };

/** The chat's blocks in the order the page shows them: "New", a folded turn's card, a step's card, or an answer's words. */
async function drawn(items: Record<string, unknown>[], newFrom: string): Promise<string[]> {
	const container = dom.window.document.createElement("div");
	dom.window.document.body.append(container);
	const root = createRoot(container);
	await act(async () => root.render(createElement(chat.InRoomChatShellView, { sidebar: null, activeDisplay: "Desk", busy: false, usage, connected: true, items, empty: false, onSend: () => true, newFrom })));
	const blocks = [...container.querySelectorAll(".new-since, .wk-card, .msg-body, .bubble")].filter((el) => !el.parentElement?.closest(".wk-card, .msg-body, .bubble")).map((el) => {
		if (el.classList.contains("new-since")) return "New";
		if (el.classList.contains("wk-card")) return "card";
		return (el.textContent ?? "").replace(/\s+/g, " ").trim();
	});
	await act(async () => root.unmount());
	container.remove();
	return blocks;
}

try {
	// A question, a step, a note, a step, the answer: the turn folds into one card that holds the note.
	const folded = [
		{ kind: "user", id: "u1", text: "Look around.", ts: 1_000 },
		step("t1", 2_000),
		{ kind: "assistant", id: "a1", text: "First I listed the folder.", ts: 3_000 },
		step("t2", 4_000),
		{ kind: "assistant", id: "a2", text: "Here is the answer.", ts: 5_000 },
	];
	const foldedShown = await drawn(folded, "a1");
	assert(JSON.stringify(foldedShown) === JSON.stringify(["Look around.", "New", "card", "Here is the answer."]), `the first new answer folded into the turn's card: New stands above the card, got ${JSON.stringify(foldedShown)}`);
	console.log("  ok  an answer that folded into its turn's card has New above that card");

	// The same answer when it is the turn's last: New above its words, once.
	const plainShown = await drawn(folded, "a2");
	assert(JSON.stringify(plainShown) === JSON.stringify(["Look around.", "card", "New", "Here is the answer."]), `the first new answer is the turn's last: New stands above it, got ${JSON.stringify(plainShown)}`);
	console.log("  ok  an answer below its turn's card has New right above its words");
} finally {
	delete globals.window;
	delete globals.document;
	delete globals.localStorage;
	delete globals.IS_REACT_ACT_ENVIRONMENT;
}

console.log("new since ui smoke passed");
