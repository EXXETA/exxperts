import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { apiFetch } from "../api";
import { usePageTheme } from "../page-theme";
import { t } from "../words";
import { CodeBlock } from "./CodeBlock";
import type { PeekSource } from "./file-peek";
import { chatPage, FIRST_HEIGHT, type InChat, pageInChat } from "./file-previews/chat-page";
import chatFrameUrl from "./file-previews/chat-page-frame.html?url";
import { RUN_PAGE, RUN_PAGE_ASKED } from "./file-previews/file-view-words";
import { keepsList } from "./file-previews/folder-views";
import { finderByKey } from "./finder";
import { RoomOfMessages } from "./job-in-chat";
import pageFrameUrl from "./file-previews/page-frame.html?url";

/**
 * A WEB PAGE A ROOM MADE, RUNNING UNDER ITS ANSWER. It runs in a sealed frame as it does beside the chat, with less: here
 * nobody opened it, so its frame loads nothing from anywhere (chat-page-frame.html). A page that takes tools from the
 * internet, and any page in a browser that can't hold one to that, waits for a press.
 *
 * A chat can hold many pages, and each costs memory and work: one runs only while it is near what is on screen, the last
 * few stay as they are when they leave it, and an older one starts again when it is scrolled back to.
 */

/** So many pages out of sight stay as the person left them. */
const KEPT_RUNNING = 2;
/** A page is asked this often whether it still runs, and may leave so many asks open. The first ones wait for a slow computer. */
const ASK_MS = 1500, OPEN_ASKS = 5, OPEN_ASKS_AT_FIRST = 10;
/** More messages than this between two asks are no page at work. */
const MANY_MESSAGES = 1500;
/** So long after a key the person counts as typing. */
const TYPING_MS = 3000;
/** A page that takes the keyboard so often from a person who writes elsewhere is closed. */
const TAKES = 3;
/** A page may start itself again, as a game's button does. One that does so more often in ten seconds never ends. */
const STARTS = 10, STARTS_MS = 10_000;
/** Word of a press comes from the page's own process: so long it is waited for, and one that comes later still counts so long. */
const WORD_MS = 30, LATE_WORD_MS = 1000;
/** A press in a page counts in the app around it for five seconds, and so does the app's own. */
const PRESS_COUNTS_MS = 5050;
/** In the frame of a room that opens it would start only to start again in the room a moment later: it waits so long there. */
const FRAME_WAITS_MS = 1500;
/** A page that grows each time its frame does would never end. */
const GROWS = 12;

/** The pages that run and are out of sight, the one longest out first. `used` ones go last: the person may have typed in them. */
const waiting: { stop: () => void; used: boolean }[] = [];
function letGo(page: { stop: () => void; used: boolean }): void {
	waiting.push(page);
	while (waiting.length > KEPT_RUNNING) waiting.splice(Math.max(0, waiting.slice(0, -1).findIndex((one) => !one.used)), 1)[0]!.stop();
}
function takeBack(page: { stop: () => void; used: boolean }): void {
	const at = waiting.indexOf(page);
	if (at >= 0) waiting.splice(at, 1);
}

/** Where each page stands now. A room changes a page, or a long chat brings its earlier part: the newest answer keeps it, the ones above have their card. */
const standing = new Map<string, { place: HTMLElement; leave: () => void }[]>();
function standHere(url: string, place: HTMLElement, leave: () => void): () => void {
	const here = { place, leave };
	const all = [...(standing.get(url) ?? []), here].sort((one, other) => (one.place.compareDocumentPosition(other.place) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
	standing.set(url, all);
	for (const above of all.slice(0, -1)) above.leave();
	return () => {
		const left = standing.get(url)!.filter((one) => one !== here);
		if (left.length) standing.set(url, left); else standing.delete(url);
	};
}

/** What the person let run here, by its place: that text and no other. A room that changes the page can't have the next one run by the same press. */
const letRun = new Map<string, string>();

/** What a page was read as, and how tall it stood, by its save: the chat doesn't move when it is scrolled back to. */
const read = new Map<string, Promise<{ text: string; how: InChat } | null>>(), heights = new Map<string, number>();
const KEPT_READ = 12;

/**
 * The pages that run now, kept outside the window. Some browsers run a page's scripts in the app's own process: there one
 * that never ends stops the whole window, and would again each time the chat is opened. A page still named here as the
 * window starts was running when the last one ended without a goodbye, so it waits for a press.
 */
const RUNNING = "exxperts.pages-running";
function runningNow(): string[] {
	try { const kept = JSON.parse(localStorage.getItem(RUNNING) ?? "[]") as unknown; return Array.isArray(kept) ? kept.filter((one) => typeof one === "string") : []; } catch { return []; }
}
const cutOff = new Set(typeof localStorage === "undefined" ? [] : runningNow());
function noteRunning(url: string, runs: boolean): void {
	const others = runningNow().filter((one) => one !== url), next = runs ? [...others, url].slice(-20) : others;
	try { if (next.length) localStorage.setItem(RUNNING, JSON.stringify(next)); else localStorage.removeItem(RUNNING); } catch { /* it runs unnamed */ }
}
function pageOf(source: PeekSource): Promise<{ text: string; how: InChat } | null> {
	const key = `${source.url}#${source.save}`, known = read.get(key);
	if (known) return known;
	const made = apiFetch(source.url, source.headers ? { headers: source.headers } : undefined)
		.then(async (response) => { if (!response.ok) throw new Error("not read"); const text = await response.text(); return text.trim() ? { text, how: pageInChat(text) } : null; }) // not shown
		.catch(() => { read.delete(key); return null; });
	read.set(key, made);
	if (read.size > KEPT_READ) read.delete(read.keys().next().value as string);
	return made;
}

/** The chat stays at its end where it stood there, when what is above its end grows. */
function keepEnd(element: HTMLElement | null, change: () => void): void {
	const box = element?.closest<HTMLElement>(".messages"), atEnd = box && box.scrollHeight - box.scrollTop - box.clientHeight < 4;
	change();
	if (box && atEnd) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

export function PageInChat({ source, title, view, onApart }: { source: PeekSource; title: string; view: "page" | "code"; /** It can't stand here: its card says what it is. */ onApart: () => void }) {
	const key = `${source.url}#${source.save}`, theme = usePageTheme();
	const [place, setPlace] = useState<HTMLElement | null>(null);
	const [near, setNear] = useState(false), [seen, setSeen] = useState(false);
	const [page, setPage] = useState<{ key: string; text: string; how: InChat } | null>(null);
	const [pressed, setPressed] = useState(() => letRun.get(source.url));
	const [stopped, setStopped] = useState<false | "still" | "takes">(false), [runs, setRuns] = useState(false), [run, setRun] = useState(0);
	const [height, setHeight] = useState(() => heights.get(key) ?? FIRST_HEIGHT);
	// What holds over a page's own new starts: how often it took the keyboard, when it started again, and whether it had the keyboard then.
	const held = useRef({ took: 0, starts: [] as number[], keys: false });
	const afresh = () => { held.current = { took: 0, starts: [], keys: false }; };
	const mine = useRef({ stop: () => setRuns(false), used: false }), inFrame = useContext(RoomOfMessages) !== undefined;
	// A frame and its room hold the same page for a moment: neither takes the other's place.
	useLayoutEffect(() => (place && !inFrame ? standHere(source.url, place, onApart) : undefined), [place, source.url]);

	useEffect(() => {
		if (!place) return;
		const looks = new IntersectionObserver((entries) => { const now = entries.at(-1)!.isIntersecting; setNear(now); if (now) setSeen(true); }, { root: place.closest(".messages"), rootMargin: "300px" });
		looks.observe(place);
		return () => looks.disconnect();
	}, [place]);
	useEffect(() => {
		if (!seen) return;
		let left = false;
		void pageOf(source).then((one) => {
			if (left) return;
			if (!one || one.how === "apart") return onApart();
			afresh();
			setPage({ key, ...one });
			setStopped(false);
		});
		return () => { left = true; };
	}, [seen, key]);

	const asks = page !== null && (page.how === "asks" || !keepsList() || cutOff.has(source.url)) && pressed !== page.text;
	useEffect(() => {
		if (!page || asks || stopped) return setRuns(false);
		if (!near) return letGo(mine.current);
		takeBack(mine.current);
		if (!inFrame) return setRuns(true);
		const timer = window.setTimeout(() => setRuns(true), FRAME_WAITS_MS);
		return () => window.clearTimeout(timer);
	}, [page, asks, stopped, near]);
	useEffect(() => () => takeBack(mine.current), []);
	useEffect(() => {
		if (!runs) return;
		const ends = () => noteRunning(source.url, false);
		noteRunning(source.url, true);
		window.addEventListener("pagehide", ends);
		return () => { window.removeEventListener("pagehide", ends); ends(); };
	}, [runs, source.url]);

	return (
		<div className="page-in-chat" ref={setPlace} style={{ "--page-height": `${height}px` } as CSSProperties}>
			{page && runs && !stopped && (
				<RunningPage key={`${page.key}#${run}`} text={page.text} frameUrl={page.how === "asks" ? pageFrameUrl : chatFrameUrl} title={title} theme={theme} hidden={view === "code"} inSight={near}
					onUsed={() => { mine.current.used = true; }}
					onStopped={setStopped}
					held={held.current}
					onAgain={() => {
						const now = performance.now(), starts = held.current.starts = [...held.current.starts.filter((at) => now - at < STARTS_MS), now];
						if (starts.length > STARTS) setStopped("still"); else setRun((n) => n + 1);
					}}
					onHeight={(tall) => { heights.set(page.key, tall); keepEnd(place, () => setHeight(tall)); }} />
			)}
			{page && view === "code" && <div className="page-in-chat-code"><CodeBlock code={page.text} language="html" fence={undefined} streaming={false} preProps={{}}><code>{page.text}</code></CodeBlock></div>}
			{view === "page" && asks && (
				<div className="page-in-chat-line">
					<p>{!keepsList() ? t(RUN_PAGE_ASKED) : page.how === "asks" ? t("This page takes drawing tools from the internet.") : t("This page was running when exxperts last stopped, so it waits for you.")}</p>
					<button type="button" className="rs-btn rs-btn-sm" onClick={() => { letRun.set(source.url, page.text); cutOff.delete(source.url); setPressed(page.text); }}>{t(RUN_PAGE)}</button>
				</div>
			)}
			{view === "page" && stopped && (
				<div className="page-in-chat-line">
					<p>{stopped === "takes" ? t("This page kept taking the keyboard, so it was closed.") : t("This page stopped answering, so it was closed.")}</p>
					<button type="button" className="rs-btn rs-btn-sm" onClick={() => { afresh(); setRun((n) => n + 1); setStopped(false); }}>{t("Run it again")}</button>
				</div>
			)}
		</div>
	);
}

/** A page made for a wide window is laid out as wide as it wants to be, and drawn smaller, down to a little under half. */
const drawnAt = (wanted: number, across: number): number => (wanted && across ? Math.min(1, Math.max(0.45, across / wanted)) : 1);

/** The frame itself. What the page says is taken as a few plain facts, each held to a limit: a page can say anything. */
function RunningPage({ text, frameUrl, title, theme, hidden, inSight, held, onUsed, onStopped, onAgain, onHeight }: { text: string; frameUrl: string; title: string; theme: string; hidden: boolean; inSight: boolean; onUsed: () => void; held: { took: number; keys: boolean }; onStopped: (why: "still" | "takes") => void; /** The page started itself again. */ onAgain: () => void; onHeight: (height: number) => void }) {
	const frame = useRef<HTMLIFrameElement | null>(null), holder = useRef<HTMLDivElement | null>(null);
	const [drawn, setDrawn] = useState(false), [elsewhere, setElsewhere] = useState(false);
	const [wanted, setWanted] = useState(0), [across, setAcross] = useState(0);
	const scale = drawnAt(wanted, across);
	// Told by the app's script in the page alone (chat-page.ts): the page can say anything, but not this word.
	const [word] = useState(() => crypto.getRandomValues(new Uint32Array(4)).join("-")), told = useRef<(key: boolean) => void>(() => {}), settled = useRef(false), home = useRef<() => void>(() => {});
	const now = useRef({ inSight, hidden, onUsed, onStopped, onAgain, onHeight, scale, wanted });
	now.current = { inSight, hidden, onUsed, onStopped, onAgain, onHeight, scale, wanted };
	useEffect(() => {
		const element = frame.current!;
		let open = 0, messages = 0, sent = false, answered = false, grew = 0, tall = 0, noted = 0, wide = holder.current!.clientWidth;
		setAcross(wide);
		// Each width has its own height, so the count of how often it grew begins anew.
		const widths = new ResizeObserver(() => { const next = holder.current?.clientWidth ?? 0; if (next > 0 && next !== wide) { wide = next; grew = 0; setAcross(next); } });
		widths.observe(holder.current!);
		const heard = (event: MessageEvent) => {
			const said = event.data as { pageFrame?: unknown; pageTall?: unknown; pageWide?: unknown; pageHere?: unknown; pageLink?: unknown; pageKey?: unknown; word?: unknown; key?: unknown; again?: unknown } | null;
			// A page that goes has no window any more to be known by, only the word.
			if (event.source !== element.contentWindow && said?.word !== word) return;
			if (++messages > MANY_MESSAGES) return now.current.onStopped("still");
			if (said?.pageFrame === "ready" || (said?.word === word && said.again === true)) {
				// The first is the empty frame's own. Later the page starts again, or asks for the word: the app says nothing more to
				// it, and gives it a new frame with a new word.
				if (sent) {
					window.removeEventListener("message", heard);
					held.keys = settled.current && document.activeElement === element;
					return now.current.onAgain();
				}
				sent = true;
				element.contentWindow?.postMessage(chatPage(text, word), "*");
			}
			else if (said?.word === word) told.current(said.key === true);
			else if (said?.pageHere === true) { open = 0; answered = true; }
			else if (typeof said?.pageTall === "number" && Number.isFinite(said.pageTall) && typeof said.pageWide === "number") {
				setDrawn(true);
				// Said once, or a page could chase its own width.
				let { scale } = now.current;
				if (!now.current.wanted && wide > 0 && said.pageWide > wide * 1.03) { const want = Math.min(said.pageWide, 4000); setWanted(want); scale = drawnAt(want, wide); }
				const next = Math.round(Math.min(Math.max(said.pageTall, 48), 4000) * scale);
				if (next === tall || now.current.hidden || (next > tall && ++grew > GROWS)) return;
				now.current.onHeight(tall = next);
			}
			else if (said?.pageLink === true && navigator.userActivation?.isActive) { setElsewhere(true); window.clearTimeout(noted); noted = window.setTimeout(() => setElsewhere(false), 5000); }
			else if (said?.pageKey === "find" && document.activeElement === element && navigator.userActivation?.isActive === true) finderByKey();
		};
		window.addEventListener("message", heard);
		const asking = window.setInterval(() => {
			messages = 0;
			if (!now.current.inSight || document.visibilityState !== "visible") { open = 0; return; }
			if (open >= (answered ? OPEN_ASKS : OPEN_ASKS_AT_FIRST)) return now.current.onStopped("still");
			open++;
			element.contentWindow?.postMessage("there?", "*");
		}, ASK_MS);
		element.src = frameUrl;
		return () => { widths.disconnect(); window.removeEventListener("message", heard); window.clearInterval(asking); window.clearTimeout(noted); };
	}, []);
	useEffect(() => {
		// The page may not take the keyboard from a person who writes elsewhere, however long they think between two words: it
		// goes into the page by a press in it or by Tab alone, and back at once where the page took it by itself. Nothing holds
		// a script to that before it happens, so a page that goes on is closed. From anything but a field any way in will do
		// a while after the last key, as a screen reader has its own.
		let tab = false, typed = -Infinity, pressed = performance.now(), pressedIn = -Infinity, givenBack = -Infinity, last: Element | null = document.activeElement, waits = 0;
		const element = frame.current!;
		const writes = (one: Element | null) => one instanceof HTMLElement && (one.isContentEditable || one.matches("textarea, input"));
		// The person's last act was a press in the page. One in a frame of the page's own isn't told, but counts in the app.
		const byPress = () => pressedIn > pressed || (navigator.userActivation?.isActive === true && performance.now() - pressed > PRESS_COUNTS_MS);
		const kept = () => { if (!document.activeElement?.matches("iframe")) { last = document.activeElement; settled.current = false; } };
		const key = (event: KeyboardEvent) => { tab = event.key === "Tab"; typed = pressed = performance.now(); settled.current = false; };
		const press = () => { pressed = performance.now(); settled.current = false; };
		const stays = () => { waits = 0; settled.current = true; now.current.onUsed(); };
		home.current = () => { if (last instanceof HTMLElement && last.isConnected) last.focus({ preventScroll: true }); };
		const goBack = () => {
			window.clearTimeout(waits);
			waits = 0;
			if (document.activeElement !== element) return;
			givenBack = performance.now();
			home.current();
			if (++held.took >= TAKES) now.current.onStopped("takes");
		};
		told.current = (isKey) => {
			// A key that lands in the page meanwhile ends the wait: it costs that letter and no more.
			if (isKey) return void (waits && goBack());
			pressedIn = performance.now();
			if (waits) { window.clearTimeout(waits); stays(); }
			else if (pressedIn - givenBack < LATE_WORD_MS && pressed < givenBack) { held.took--; givenBack = -Infinity; element.focus({ preventScroll: true }); }
		};
		// The window says so before the page knows what has the keyboard now, so it is looked at just after.
		const left = () => window.setTimeout(() => {
			if (document.activeElement !== element || waits) return;
			const free = tab || window.matchMedia("(hover: none)").matches || (!writes(last) && performance.now() - typed > TYPING_MS);
			if (free || byPress()) return stays();
			settled.current = false;
			waits = window.setTimeout(() => { if (byPress()) stays(); else goBack(); }, WORD_MS);
		});
		document.addEventListener("pointerdown", press, true);
		document.addEventListener("keydown", key, true);
		document.addEventListener("focusin", kept, true);
		window.addEventListener("blur", left);
		if (held.keys && document.activeElement === document.body) { element.focus({ preventScroll: true }); settled.current = true; }
		held.keys = false;
		return () => {
			window.clearTimeout(waits);
			document.removeEventListener("pointerdown", press, true);
			document.removeEventListener("keydown", key, true);
			document.removeEventListener("focusin", kept, true);
			window.removeEventListener("blur", left);
		};
	}, []);
	// A frame that goes while it has the keyboard takes it along, and one that is closed for taking it often has it again by then.
	useLayoutEffect(() => () => { if (document.activeElement === frame.current && !settled.current) home.current(); }, []);
	return (
		<div className={`page-in-chat-holder${drawn ? " is-drawn" : ""}`} ref={holder} hidden={hidden}>
			<iframe ref={frame} className="page-in-chat-frame" sandbox="allow-scripts allow-forms" title={title} referrerPolicy="no-referrer"
				style={{ colorScheme: theme, ...(scale < 1 ? { width: across / scale, height: `${100 / scale}%`, transform: `scale(${scale})` } : {}) }} />
			{elsewhere && <p className="page-in-chat-note" role="status">{t("Links to other sites don't open from here.")}</p>}
		</div>
	);
}
