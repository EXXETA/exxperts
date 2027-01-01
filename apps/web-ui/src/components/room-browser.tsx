// The Browser tab, beside the room's files and memory: the room's own browser
// as it is now. With no page open it has the field for an address and the sites
// it was on last; a page has nearly all of the panel (room-browser-page.tsx);
// around it stand the tabs and buttons of any browser, and beside the address the
// one button that takes the page from the room or hands it back. Under the page
// a line comes only while the room waits for the person; a phone has it always.
// What the browser keeps is behind the ⋯ (room-browser-kept.tsx).

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { HowTo } from "../../../web-server/src/room-browser/browser-store";
import type { BrowserView, PersonInput, RoomPointer } from "../../../web-server/src/room-browser/room-browser";
import { apiFetch, fetchJson, serverSentence, ServiceUnreachableError, withoutServiceLine } from "../api";
import { usePageMark } from "../page-marks";
import { browserKept, browserViewKept } from "../panel-ahead";
import { useRemoteClientContext } from "../remote-client-context";
import { browserTabNames } from "../browser-tab-names";
import { readableAddress } from "../readable-address";
import { keysToChat } from "../keys-to-chat";
import { chordHeld, chordWords, isMacPlatform, isTouchScreen } from "../platform";
import { said, t } from "../words";
import { followRoomBrowser } from "../room-browser-live";
import { ownPanelPicture } from "../room-picture";
import { agoOf } from "../home-rooms";
import { formatAbsoluteTime } from "../message-time";
import { openedSites } from "../opened-sites";
import { playMoves } from "../room-browser-moves";
import { askPanelChord } from "./ask-panel";
import { confirmDialog } from "./confirm-dialog";
import { useKeptState } from "./kept-state";
import { BackArrowIcon, ClockIcon, CloseIcon, ExpandIcon, GlobeIcon, InfoIcon, LockIcon, MoreIcon, OpenInProgramIcon, PlayIcon, PlusIcon, ReloadIcon, SpeakerIcon, SpeakerOffIcon } from "./icons";
import { usePhoneWidth } from "../phone-width";
import { panelCovers } from "../sidebar-collapse";
import { EmptyPlace } from "./empty-place";
import { ASKS_IN_CHAT, PanelTabs, PLACE_NAMES, type RoomPanelTab, TurnLine } from "./room-panel";
import { type CompanyOffer, CompanyQuestion } from "./room-browser-company";
import { type BrowserKept, Receipts, SIGN_INS_UNWRITTEN, siteOf, Sites, type TaughtDraft, TaughtForm, Tasks, Watches } from "./room-browser-kept";
import { BrowserPage, PAGE_KEY, PageAsks, type PageKeys, pictureDrawer } from "./room-browser-page";
import { useEscapeKey } from "./use-escape-key";

export interface BrowserState extends BrowserKept {
	available: boolean;
	/** This computer's rules would lead its Chrome or Edge past what keeps websites off the person's network. */
	goesPast?: boolean;
	/** A browser on its way, where this computer has none. */
	download?: { state: "running"; percent: number } | { state: "failed"; said: string } | null;
	on: boolean;
	view: BrowserView;
}
type Drawer = "activity" | "tasks" | "watches" | "sites" | "taught";
const DRAWERS: Record<Drawer, string> = { activity: "Activity", tasks: "Tasks you taught", watches: "Watched pages", sites: "Sites and sign-ins", taught: "Save this task" };
/** Where a page goes on that this browser can't show well, such as a film: some sites play none in it. */
const OPEN_OUTSIDE = "Open in your browser";

const POLL_MS = 5_000, DOWNLOAD_POLL_MS = 1_000;
const DOUBLE_PRESS_MS = 600;
/** So long without a key, and the last one was not on its way into the page. */
const KEYS_REST_MS = 1_000;
/** A page that opens at once shows no waiting; a line that is cut for a moment isn't worth a word. */
const CUT_SHOWN_AFTER_MS = 2_500;

const send = async <T,>(method: string, url: string, body?: unknown): Promise<T> => {
	const res = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const answer = await res.json().catch(() => null) as (T & { error?: string }) | null;
	if (!res.ok || !answer) throw new Error(serverSentence(answer) ?? "That didn't work. Try again.");
	return answer;
};

/** What the room does now, in the words of someone who watches: "Press “Save”" is "Pressing “Save”". */
function doing(did: string): string {
	const [, option, list] = /^Choose “(.+?)” in “(.+)”$/s.exec(did) ?? [];
	if (list) return `Choosing “${option}” in “${list}”`;
	const [, count] = /^Open (\d+) pages$/.exec(did) ?? [], [, opened] = /^Open (.+)$/s.exec(did) ?? [];
	if (count) return `Opening ${count} pages`;
	if (opened) return `Opening ${opened}`;
	const [, key] = /^Press the key (.+)$/s.exec(did) ?? [], [, pressed] = /^Press (“.+)$/s.exec(did) ?? [];
	if (key) return `Pressing the key ${key}`;
	if (pressed) return `Pressing ${pressed}`;
	if (/^Press a place on the page$/.test(did)) return "Pressing a place on the page";
	if (/^Read (?:down|up) the page$/.test(did)) return /down/.test(did) ? "Reading down the page" : "Reading up the page";
	const [, field] = /^Type in (.+)$/s.exec(did) ?? [], [, file] = /^Attach (.+)$/s.exec(did) ?? [];
	return field ? `Typing in ${field}` : file ? `Attaching ${file}` : said(did);
}

/** The server takes no longer text in one piece, and no more pieces in one request than fit into it. */
const TEXT_AT_ONCE = 10_000;
const INPUTS_AT_ONCE = 20;
/** A long paste in pieces, none of which cuts a letter or a line's end in two. */
function pieces(input: PersonInput): PersonInput[] {
	if (input.type !== "text" || input.text.length <= TEXT_AT_ONCE) return [input];
	const out: PersonInput[] = [];
	for (let at = 0; at < input.text.length;) {
		let end = Math.min(at + TEXT_AT_ONCE, input.text.length);
		if (end < input.text.length && /[\uD800-\uDBFF\r]/.test(input.text[end - 1])) end -= 1;
		out.push({ type: "text", text: input.text.slice(at, end) });
		at = end;
	}
	return out;
}

/** Many moves and turns of the wheel that wait together are one: only where they end matters. */
function shorter(inputs: PersonInput[]): PersonInput[] {
	const out: PersonInput[] = [];
	for (const input of inputs) {
		const last = out.at(-1);
		if (input.type === "wheel" && last?.type === "wheel") out[out.length - 1] = { ...input, dx: input.dx + last.dx, dy: input.dy + last.dy };
		else if (input.type === "move" && last?.type === "move") out[out.length - 1] = input;
		else if (input.type === "text" && last?.type === "text" && last.text.length + input.text.length <= TEXT_AT_ONCE) out[out.length - 1] = { type: "text", text: last.text + input.text };
		else out.push(input);
	}
	return out;
}

/** How many steps of a task they did. Where they start is kept as one too, but they did nothing for it. */
const didSteps = (steps: readonly string[]): number => steps.filter((step, at) => at > 0 || !step.startsWith("Go to ")).length;

function SiteMark({ icon, name }: { icon?: string; name: string }) {
	return icon ? <img className="browser-mark" src={icon} alt="" /> : <span className="browser-mark" aria-hidden="true">{/^\p{L}/u.test(name) ? name[0].toUpperCase() : <GlobeIcon size={14} />}</span>;
}

/** Whether the person turned the sound of pages off, in every room. */
const SOUND_KEY = "exxperts.browserSound";
function soundIsOff(): boolean {
	try {
		return localStorage.getItem(SOUND_KEY) === "off";
	} catch {
		return false;
	}
}
function keepSoundOff(off: boolean): void {
	try {
		if (off) localStorage.setItem(SOUND_KEY, "off");
		else localStorage.removeItem(SOUND_KEY);
	} catch {
		// Without storage it holds until the panel goes.
	}
}

export interface BrowserPanelProps {
	roomId: string;
	roomName: string;
	/** What the room does now, as its chat says it (useRoomDoesNow). */
	now?: string;
	/** The room is in the middle of an answer. */
	answering: boolean;
	/** A question of the room waits in the chat. */
	asking: boolean;
	/** The microphone is open here, in a call or to dictate: it would hear the page. */
	talking: boolean;
	/** The panel has the whole window. */
	full: boolean;
	onFull: (full: boolean) => void;
	/** Puts words in the message box, for the person to finish and send. */
	onAsk: (words: string) => void;
	/** Whether the browser is open here, as soon as it is known and before it is painted: the panel is wider for it. */
	onPage: (roomId: string, open: boolean) => void;
	/** Whether the person has the page in the middle of an answer, for the chat to say it. */
	onHeld: (held: boolean) => void;
	onTab: (tab: RoomPanelTab) => void;
	onClose: () => void;
	/** The room runs a command now. */
	runs: boolean;
}

export function BrowserPanel({ roomId, roomName, answering, now, asking, talking, full, onFull, onAsk, onPage, onHeld, onTab, onClose, runs }: BrowserPanelProps) {
	const { remote, capability } = useRemoteClientContext();
	const phone = usePhoneWidth();
	const mayUse = capability === "full";
	const base = `/api/persistent-agents/${encodeURIComponent(roomId)}/browser`;
	// It opens with what it showed last, or what was read as the panel opened (panel-ahead.ts), never empty for a moment.
	const [state, setState] = useKeptState<BrowserState | null>(browserKept(roomId), null);
	const [view, setView] = useKeptState<BrowserView | null>(browserViewKept(roomId), null);
	/** The browser itself has said how it stands since the panel opened: newer than what a read brings. */
	const followed = useRef(false);
	const [pointer, setPointer] = useState<RoomPointer | null>(null);
	const [cut, setCut] = useState(false);
	const [painted, setPainted] = useState(false);
	const [line, setLine] = useState<string | null>(null);
	const [address, setAddress] = useState<string | null>(null);
	const [inAddress, setInAddress] = useState(false);
	const [opening, setOpening] = useState(false);
	const [offer, setOffer] = useState<CompanyOffer | null>(null);
	const [linked, setLinked] = useState(false);
	/** How many lines there were so far. A tab in the background ends its line without a word. */
	const [lines, setLines] = useState(0);
	/** The page whose stopped film the person has read about. */
	const [filmLeft, setFilmLeft] = useState<string | null>(null);
	const [silent, setSilent] = useState(soundIsOff);
	const [drawer, setDrawer] = useState<Drawer | null>(null);
	const [menuOpen, setMenuOpen] = useState(false);
	const [taught, setTaught] = useState<TaughtDraft | null>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const addressField = useRef<HTMLInputElement>(null);
	const panel = useRef<HTMLElement | null>(null);
	const markRef = usePageMark("place", panel);
	const typing = useRef<HTMLTextAreaElement>(null);
	const turnButton = useRef<HTMLButtonElement>(null);
	const [keys, setKeys] = useState<PageKeys>(null);
	// An answer that ended while the browser covered the chat: nothing else says so to who is looking at the page.
	const [answered, setAnswered] = useState(false);
	const wasAnswering = useRef(answering);
	useEffect(() => {
		if (wasAnswering.current !== answering) setAnswered(!answering);
		wasAnswering.current = answering;
	}, [answering]);
	const inputs = useRef<PersonInput[]>([]);
	/** The number of the picture on the screen. */
	const seen = useRef<number | undefined>(undefined);
	const sending = useRef(false);
	const handSent = useRef<Promise<void>>(Promise.resolve());

	const failed = (error: unknown) => setLine(error instanceof Error ? error.message : String(error));
	const load = useCallback(async () => {
		const next = await fetchJson<BrowserState>(base);
		// The server answers: a line saying that it didn't is over.
		setLine(withoutServiceLine);
		setState(next);
		if (!followed.current) setView(next.view);
	}, [base]);

	const downloading = state?.download?.state === "running" && !state.available;
	// Back in the room its page stands as it was left, until the first picture from the browser: never an empty place between.
	useLayoutEffect(() => {
		const left = ownPanelPicture(roomId, "computer")?.querySelector<HTMLCanvasElement>(".browser-sheet canvas"), onto = canvas.current;
		if (!onto || !left?.width) return;
		[onto.width, onto.height] = [left.width, left.height];
		onto.getContext("2d")?.drawImage(left, 0, 0);
		// Older than any picture: a press on it does nothing on a page that has turned since.
		seen.current = 0;
		setPainted(true);
	}, []);

	useEffect(() => {
		let gone = false;
		const ask = () => { if (!document.hidden) void load().catch((error) => { if (!gone && !(error instanceof ServiceUnreachableError)) failed(error); }); };
		ask();
		const timer = setInterval(ask, downloading ? DOWNLOAD_POLL_MS : POLL_MS);
		return () => { gone = true; clearInterval(timer); };
	}, [load, downloading]);

	useEffect(() => {
		let timer: number | undefined;
		const moves = playMoves({ pointer: (at, ms) => setPointer(at && { ...at, ms }), picture: pictureDrawer(() => canvas.current, (picture) => { seen.current = picture.seq; setPainted(true); }) });
		const stop = followRoomBrowser(base, {
			view: (next) => {
				followed.current = true;
				setView(next);
				moves.pointer(next.pointer);
				if (!next.open) setPainted(false);
			},
			picture: moves.picture,
			connected: (yes) => {
				window.clearTimeout(timer);
				setLinked(yes);
				if (yes) setLines((lines) => lines + 1);
				if (yes) setCut(false);
				else timer = window.setTimeout(() => setCut(true), CUT_SHOWN_AFTER_MS);
			},
		});
		return () => {
			window.clearTimeout(timer);
			stop();
			moves.stop();
		};
	}, [base]);

	// Said anew with each line: with the last one gone the page fell silent.
	useEffect(() => {
		if (!linked || remote || !mayUse) return;
		void send("POST", `${base}/do`, { what: "sound", yes: !silent && !talking }).catch(() => {});
	}, [base, linked, lines, remote, mayUse, silent, talking]);

	// It came by itself over the message box the keys were in: they are here now, so that Tab goes on here.
	useEffect(() => {
		const frame = requestAnimationFrame(() => { if (document.activeElement === document.body && !isTouchScreen()) panel.current?.focus({ preventScroll: true }); });
		return () => cancelAnimationFrame(frame);
	}, []);

	// A question can only be answered in the chat, which a panel over the whole window hides.
	useEffect(() => { if (asking && full) onFull(false); }, [asking, full]);

	useEffect(() => {
		if (!menuOpen) return;
		const away = (event: Event) => { if (!(event.target as Element).closest?.(".browser-more")) setMenuOpen(false); };
		const escape = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setMenuOpen(false);
		};
		document.addEventListener("mousedown", away);
		document.addEventListener("keydown", escape, true);
		return () => {
			document.removeEventListener("mousedown", away);
			document.removeEventListener("keydown", escape, true);
		};
	}, [menuOpen]);

	/** There is a page to go to: not the start, nor a list over it. */
	const pageThere = useRef(false);
	// Cmd/Ctrl+. from anywhere in the room: to the page, and from the page to the one button about it, or to the address
	// where there is none. Heard before the page's own keys, which would all go to the website.
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key !== PAGE_KEY || !chordHeld(event) || event.altKey || event.repeat || event.isComposing || document.querySelector('[aria-modal="true"]')) return;
			const field = typing.current;
			const page = pageThere.current ? field : null;
			const to = document.activeElement === field ? turnButton.current ?? addressField.current : page ?? addressField.current;
			if (!to) return;
			event.preventDefault();
			event.stopPropagation();
			to.focus({ preventScroll: true });
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);

	// Back with the room. By the button, the keys are the chat's again, for its question's Allow and Not now. Where the page
	// showed that the person is done, they may still be typing there, a password even: those letters go nowhere, never into
	// the message box. The panel has the keys then, so the question's own still work, and Escape closes it.
	const shown = useRef<BrowserView | null>(null);
	/** The keys were on the button as it was pressed. Under the page it goes with its line, and the browser drops them. */
	const keysOnTurn = useRef(false);
	useEffect(() => {
		const was = shown.current;
		shown.current = view;
		if (was?.control !== "person" || view?.control !== "room" || was.teaching) return;
		const at = document.activeElement;
		if (at === typing.current) typing.current?.blur();
		else if ((at !== turnButton.current && !(at === document.body && keysOnTurn.current)) || keysToChat()) return;
		if (!isTouchScreen()) panel.current?.focus({ preventScroll: true });
	}, [view]);

	/** What the hand did goes in order, everything waiting in one request. */
	const flush = async () => {
		sending.current = true;
		try {
			while (inputs.current.length > 0) {
				const waiting = shorter(inputs.current.splice(0));
				for (let at = 0; at < waiting.length; at += INPUTS_AT_ONCE) await send("POST", `${base}/input`, { inputs: waiting.slice(at, at + INPUTS_AT_ONCE) });
			}
		} catch (error) {
			failed(error);
		} finally {
			sending.current = false;
		}
	};
	const give = (...next: PersonInput[]) => {
		if (!mayUse) return;
		inputs.current.push(...next.flatMap(pieces).map((input) => (input.type === "down" || input.type === "key" ? { ...input, seen: seen.current } : input)));
		if (!sending.current) handSent.current = flush();
	};

	const act = async (what: string, more: Record<string, unknown> = {}) => {
		setLine(null);
		// A key still on its way to the page would take the browser back after it was given, or be missing in the task they showed.
		if (what === "give" || what === "taught") await handSent.current;
		try {
			const answer = await send<{ view: BrowserView; steps?: string[]; text?: string; unwritten?: true }>("POST", `${base}/do`, { what, ...more });
			setView(answer.view);
			return answer;
		} catch (error) {
			failed(error);
			return null;
		}
	};

	const go = async (to: string, yes?: CompanyOffer) => {
		if (!to.trim()) return;
		setLine(null);
		setDrawer(null);
		if (!yes) setOffer(null);
		setOpening(true);
		addressField.current?.blur();
		try {
			const answer = await send<{ view: BrowserView; company?: CompanyOffer; companyAddresses?: BrowserKept["companyAddresses"] }>("POST", `${base}/${yes ? "company" : "open"}`, { address: to.trim(), ...(yes ? { guessed: yes.guessed } : {}) });
			setView(answer.view);
			setOffer(answer.company ?? null);
			if (answer.companyAddresses) setState((shown) => (shown ? { ...shown, companyAddresses: answer.companyAddresses! } : shown));
			if (!answer.company) setAddress(null);
		} catch (error) {
			failed(error);
		} finally {
			setOpening(false);
		}
	};

	const change = async <K extends keyof BrowserKept>(method: string, path: string, body?: unknown) => {
		try {
			const answer = await send<Pick<BrowserKept, K>>(method, `${base}/${path}`, body);
			setState((shown) => (shown ? { ...shown, ...answer } : shown));
			setLine(null);
			return true;
		} catch (error) {
			failed(error);
			return false;
		}
	};
	const saveTaught = async () => {
		if (!taught || !await change<"howTos">("PUT", "how-tos", { id: taught.id, name: taught.name, steps: taught.steps.split("\n") })) return;
		setTaught(null);
		setDrawer("tasks");
	};
	const teach = async () => {
		setDrawer(null);
		// No page yet: the task begins with its address.
		if ((await act("teach"))?.view.url === "") addressField.current?.focus();
	};
	const signOut = async () => {
		if (!await confirmDialog({ title: "Clear the data of every site in this room?", body: "The room's browser closes and forgets its cookies and sign-ins. You can sign in again at any time.", confirmLabel: "Clear all site data", danger: true })) return;
		await act("sign-out");
		void load().catch(failed);
	};
	const switchOn = async (on: boolean) => {
		try {
			await send("PUT", base, { on });
			await load();
		} catch (error) {
			failed(error);
		}
	};

	const closeBrowser = async () => {
		setDrawer(null);
		setAddress(null);
		onFull(false);
		if ((await act("close"))?.unwritten) setLine(t(SIGN_INS_UNWRITTEN));
	};

	const getBrowser = async () => {
		setLine(null);
		try {
			await send("POST", `${base}/program`);
			await load();
		} catch (error) {
			failed(error);
		}
	};
	const download = state?.download;
	const noneHead = download?.state === "running" ? "Downloading a browser" : state?.goesPast ? "Chrome and Edge can't be used here" : "No browser on this computer";
	const noneWords = download?.state === "running" ? `${download.percent > 0 ? `${download.percent} % so far. ` : ""}You can go on chatting.`
		: download?.state === "failed" ? said(download.said) : state?.goesPast ? "This computer's rules would lead them past the protection of your rooms. Download a browser for exxperts, about 200 MB." : "Download one for exxperts, about 200 MB, or install Chrome or Edge.";
	const getButton = !remote && download?.state !== "running" && <button type="button" className="rs-btn rs-btn-primary" onClick={() => void getBrowser()}>{download?.state === "failed" ? "Try again" : "Download"}</button>;

	const pageShows = !!view?.open && view.url !== "";
	const atStart = !!view && !pageShows && !opening;
	/** Nothing is open, or isn't known to be yet: one field to open a website with, and none of what belongs to a page. */
	const atRest = !view || (atStart && !view.open);
	pageThere.current = pageShows && !drawer;
	// Escape goes back to the page first, then closes the browser. A task being written stays until it is saved or discarded.
	useEscapeKey(() => setDrawer(null), pageShows && drawer !== null && drawer !== "taught" && !menuOpen);
	const loading = opening || !!view?.loading;
	// A step held for an answer keeps its page loading, but nothing goes on until the person has answered.
	const moves = loading && !asking;
	const persons = view?.control === "person";
	/** A page of the person's own network. Another device only looks at it. */
	const company = pageShows && view.tabs.some((tab) => tab.current && tab.company);
	const onlyLooks = company && remote;
	const roomWorks = answering && !persons && !!view?.open;
	/** It runs a command now and leaves the page alone: the line under the page tells what, so it isn't said twice, nor does the page light up for it. */
	const elsewhere = runs && !view?.busy;
	const secure = pageShows && /^https:/.test(view.url);
	// At rest the address says where one is; the whole of it shows once one is in the field.
	const shownAddress = address ?? readableAddress(view?.url ?? "");
	// On a phone "http://127.0.0.1:…" was all that fitted. The mark before it says how private it is; the whole address stands there once it is pressed.
	const shortAddress = shownAddress.replace(/^https?:\/\/(?:www\.)?/, "").replace(/^([^/]+)\/$/, "$1");
	useLayoutEffect(() => { if (inAddress) addressField.current?.select(); }, [inAddress]);

	// The question itself stands right beside the page, unless the browser covers the chat.
	const beside = !full && !panelCovers();
	const toChat = () => {
		if (panelCovers()) onClose();
		else if (asking) document.querySelector<HTMLElement>(".ask-panel button")?.focus();
		else onFull(false);
	};
	const taughtSteps = didSteps(view?.teaching?.steps ?? []);
	// Whose turn it is, and the one thing to press about it.
	const whose = !view || !state?.on ? null
		: view.teaching ? { tone: "teach", text: "Do the task as you always do", more: view.teaching.full ? "That is as many steps as a task can hold" : taughtSteps > 0 ? `${taughtSteps === 1 ? "1 step" : `${taughtSteps} steps`} noted, never a password` : "Each step is noted, never a password", label: taughtSteps > 0 || view.teaching.field ? "Done" : "Cancel", primary: taughtSteps > 0 || !!view.teaching.field, run: async () => { const steps = (await act("taught"))?.steps ?? []; if (didSteps(steps) === 0) return; setTaught({ name: "", steps: steps.join("\n") }); setDrawer("taught"); } }
		: view.needs ? { tone: "needs", text: `Your turn: ${/^Fill in “/.test(view.needs) ? said(view.needs) : view.needs}`, more: view.goesOnAlone ? "The room goes on by itself when that is done" : "The room can't see it meanwhile", label: t("I'm done"), primary: true, run: () => act("give") }
		: persons && view.waitsTo !== null ? { tone: "needs", text: view.waitsTo ? `The room waits to open ${view.waitsTo}` : "The room waits to go on", more: "It sees this page once you hand it back", label: "Hand back", primary: true, run: () => act("give") }
		// With no answer under way there is nobody to hand it back to: the next message does that by itself.
		: persons && answering ? { tone: "person", text: "You have control", more: "The room waits before its next step, and sees the page once you hand it back", label: "Hand back", primary: true, run: () => act("give") }
		: asking && beside ? null // the question itself is on the screen
		: asking ? { tone: "asks", text: ASKS_IN_CHAT, more: "", label: "Show me", primary: false, run: toChat }
		: view.busy && view.open ? { tone: "room", text: now || doing(view.busy), more: "", label: "Take over", primary: true, run: () => act("take") }
		// Stop stands in the chat, which this covers.
		: answering && elsewhere && !beside ? { tone: "room", text: "The room runs a command", more: "", label: "Show me", primary: false, run: toChat }
		: roomWorks ? { tone: "room", text: (!elsewhere && now) || "The room is at work", more: "", label: "Take over", primary: true, run: () => act("take") }
		: answered && !beside ? { tone: "idle", text: "The room has finished, see the chat", more: "", label: "Show me", primary: true, run: toChat }
		: phone && pageShows && !drawer && !view.problem ? { tone: "idle", text: view.saidNo ? "Said no to its cookies for you" : "Tap the page to use it yourself", more: "", label: "", primary: false, run: () => {} }
		: null;

	// A form the person sent and the page didn't take: what it says of its field stands where the line about the room did.
	const turn = whose && onlyLooks ? { ...whose, tone: "idle", text: "You can look at this page here", more: "Use it at your computer", label: "", primary: false } : whose && view?.refused && (whose.tone === "needs" || whose.tone === "person") ? { ...whose, more: view.refused } : whose;

	// The room asks, or has finished, in a chat this covers, and the keys were left with the panel as the page went back to
	// the room: they go to the one button there is to press, once no key is still meant for the page.
	const showsTheWay = turn?.run === toChat && turn.label !== "";
	useEffect(() => {
		if (!showsTheWay) return;
		let timer = 0;
		const wait = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => { if (document.activeElement === panel.current) turnButton.current?.focus({ preventScroll: true }); }, KEYS_REST_MS);
		};
		wait();
		document.addEventListener("keydown", wait, true);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("keydown", wait, true);
		};
	}, [showsTheWay]);

	// The button changes under the hand: the second press of a double one was never meant for what stands there then.
	const turnPressedAt = useRef(0);
	const onTurn = () => {
		const again = Date.now() - turnPressedAt.current < DOUBLE_PRESS_MS;
		turnPressedAt.current = Date.now();
		keysOnTurn.current = document.activeElement === turnButton.current;
		if (!again) void turn?.run();
	};

	const keysHint = drawer ? null : keys === "on" ? <small><kbd>{isMacPlatform() ? "↵" : "Enter"}</kbd> {roomWorks ? "takes over" : "uses the page"}</small>
		: keys === "in" ? <small><kbd>{chordWords(PAGE_KEY)}</kbd> comes back here</small> : null;
	const turnPress = turn && mayUse && turn.label && <button ref={turnButton} type="button" className={`rs-btn rs-btn-sm${turn.primary ? " rs-btn-primary" : ""}`} title={`${turn.text}${turn.more ? `. ${turn.more}` : ""}`} onClick={onTurn}>{turn.label}</button>;
	// Taking the page and handing it back needs no words of its own: the chat beside it says what the room does, and that it waits. What the site says of a form does, and so does a chat out of sight.
	const takenByHand = turn?.tone === "person" || (turn?.tone === "needs" && !view?.needs && beside);
	const noLine = !phone && (!turn || (turn.tone === "room" && turn.run !== toChat) || (takenByHand && !view?.refused));
	// Hand back stands where Take over was pressed, also once the line under the page says what the room waits for.
	const pressInBar = noLine || (!phone && (turn?.tone === "person" || (turn?.tone === "needs" && !view?.needs)));
	const turnInBar = pressInBar && <span className="browser-turn-press">{noLine && turn && <span className="sr-only" role="status">{turn.text}</span>}{keysHint}{turnPress}</span>;
	const turnLine = turn && !noLine && <TurnLine tone={turn.tone} text={turn.text} more={turn.more}>{!pressInBar && <>{keysHint}{turnPress}</>}</TurnLine>;

	const menuItem = (icon: ReactNode, label: string, run: () => void, note?: string) => <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); run(); }}>{icon}<span>{label}</span>{note && <small>{note}</small>}</button>;
	const recent = openedSites(state?.receipts ?? [], 6);
	const openedLast = recent.length > 0 && <section><h3 className="pc-heading">Opened by this room</h3><div className="browser-rows browser-visits">{recent.map(({ site, url, title, at }, index) => <button key={site} type="button" disabled={!mayUse} title={`Open ${url}`} onClick={() => void go(url)}><i className="browser-sign">{index === 0 && <ClockIcon size={18} />}</i><span><b>{title || site}</b>{title && <small>{site}</small>}</span><time dateTime={new Date(at).toISOString()} title={formatAbsoluteTime(at)}>{agoOf(at)}</time></button>)}</div></section>;
	const taughtTasks = mayUse && state && state.howTos.length > 0 && <section><h3 className="pc-heading">Tasks you taught</h3><div className="browser-rows">{state.howTos.slice(0, 6).map((howTo) => <button key={howTo.id} type="button" onClick={() => doTask(howTo)}><i className="browser-sign"><PlayIcon size={16} /></i><span><b>{howTo.name}</b></span></button>)}</div></section>;
	const rest = atStart && state && (
		<div className="browser-rest">
			{openedLast}
			{taughtTasks}
			{!openedLast && !taughtTasks && <EmptyPlace icon={<GlobeIcon size={22} />} title="Nothing opened yet" line={mayUse ? "Type an address above, or ask the room to open a website." : "Ask the room to open a website, and watch it here."} />}
		</div>
	);
	function doTask(howTo: HowTo) {
		onFull(false);
		// The page is where it is seen.
		setDrawer(null);
		onAsk(`Do “${howTo.name}” for me.`);
	}

	// Whether there is a browser to show isn't known until the first answer; where there is none, the rest of the computer still is.
	const noBrowser = state ? !state.available || !state.on : line !== null;
	// An empty tab is as wide as a page: opening one and going to a website from it moves nothing.
	const browserOpen = view === null ? undefined : !noBrowser && (view.open || opening);
	useLayoutEffect(() => { if (browserOpen !== undefined) onPage(roomId, browserOpen); }, [browserOpen, roomId, onPage]);
	const held = persons && answering && !view?.teaching;
	useEffect(() => { onHeld(held); return () => onHeld(false); }, [held, onHeld]);
	const unopened = atRest || noBrowser;
	/** The page as the person's own browser can open it. */
	const pageAddress = pageShows && /^https?:/.test(view.url) ? view.url : null;

	const larger = <span className="browser-full"><button type="button" className="rs-btn rs-btn-icon rs-btn-sm" onClick={() => onFull(!full)} aria-label={full ? "Show the chat again" : "Make the browser larger"} title={full ? "Show the chat again" : "Larger"}><ExpandIcon back={full} /></button></span>;

	const more = (
		<div className="browser-more">
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="More for the browser" title="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><MoreIcon /></button>
			{menuOpen && (
				<div className="browser-menu" role="menu">
					{pageAddress && <a role="menuitem" href={pageAddress} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)}><OpenInProgramIcon size={16} /><span>{OPEN_OUTSIDE}</span></a>}
					{/* The + beside the tabs, where one page alone or a low window leaves them out. */}
					{mayUse && view?.open && menuItem(<PlusIcon size={16} />, "New tab", () => { setDrawer(null); void act("new-tab").then(() => addressField.current?.focus()); })}
					{/* A low window has no line under the page that leads there. */}
					{view?.open && <hr />}
					{menuItem(<ClockIcon />, DRAWERS.activity, () => setDrawer("activity"), (state?.receipts ?? []).length > 0 ? String((state?.receipts ?? []).length) : undefined)}
					{menuItem(<PlayIcon />, DRAWERS.tasks, () => setDrawer("tasks"), (state?.howTos ?? []).length > 0 ? String((state?.howTos ?? []).length) : undefined)}
					{menuItem(<ReloadIcon />, DRAWERS.watches, () => setDrawer("watches"), (state?.watches ?? []).length > 0 ? String((state?.watches ?? []).length) : undefined)}
					{menuItem(<GlobeIcon />, DRAWERS.sites, () => setDrawer("sites"))}
				</div>
			)}
		</div>
	);

	return (
		<>
			<div className="att-backdrop" onClick={onClose} aria-hidden="true" />
			<section ref={markRef} tabIndex={-1} className="attachments-browser attachments-panel browser-panel" aria-label={PLACE_NAMES.computer} data-full={full ? "" : undefined} data-start={unopened ? "" : undefined} data-turn={turn?.tone} onKeyDown={(event) => {
				// The question beside the page names this key, so it answers from here too; the page takes its own keys first.
				if (event.key === "Enter" && chordHeld(event.nativeEvent) && !event.shiftKey && !event.altKey && !event.defaultPrevented && askPanelChord(event.repeat)) event.preventDefault();
			}}>
				<header className="att-head">
					<PanelTabs current="computer" filesLabel="Files" onTab={(tab) => { onFull(false); onTab(tab); }} onClose={onClose} />
				</header>
				{state && !state.available && <div className="browser-start"><h2>{noneHead}</h2><p role="status">{remote ? "Download one at the computer itself, in this tab." : noneWords}</p>{getButton}</div>}
				{state?.available && !state.on && (
					<div className="browser-start">
						<h2>The browser is off in this room</h2>
						<p>Turned on, the room can use websites for you, and you see every step.</p>
						{!remote && <button type="button" className="rs-btn rs-btn-primary" onClick={() => void switchOn(true)}>Turn on</button>}
					</div>
				)}
				{state?.available && state.on && (
					<>
						{!atRest && <div className="browser-strip" role="group" aria-label="Open pages">
							{(view?.tabs.length ? view.tabs : [{ id: 0, title: "", url: "", current: true, loading: false, icon: "" }]).map((tab, at, all) => {
								const name = tab.title || siteOf(tab.url) || "New tab";
								return (
									<span key={tab.id} className={`browser-page-tab${tab.current ? " is-current" : ""}`}>
										<button type="button" aria-pressed={tab.current} disabled={!mayUse} onClick={() => { setDrawer(null); if (!tab.current) void act("tab", { tab: tab.id }); }} title={name}>
											{tab.loading && !asking ? <span className="browser-spinner" aria-hidden="true" /> : <SiteMark icon={tab.icon} name={siteOf(tab.url)} />}
											<span>{browserTabNames(all, siteOf)[at]}</span>
										</button>
										{mayUse && tab.id !== 0 && <button type="button" aria-label={`Close ${name}`} title="Close" onClick={() => void act("close-tab", { tab: tab.id })}><CloseIcon size={12} /></button>}
									</span>
								);
							})}
							{mayUse && view?.open && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="New tab" title="New tab" onClick={() => { setDrawer(null); void act("new-tab").then(() => addressField.current?.focus()); }}><PlusIcon size={14} /></button>}
						</div>}
						<form className="browser-bar" data-rest={atRest ? "" : undefined} onSubmit={(event) => { event.preventDefault(); void go(shownAddress); }}>
							{!atRest && <>
								<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" disabled={!view?.canGoBack || !mayUse} onClick={() => void act("back")} aria-label="Go back a page" title="Back"><BackArrowIcon /></button>
								<button type="button" className="rs-btn rs-btn-icon rs-btn-sm browser-forward" disabled={!view?.canGoForward || !mayUse} onClick={() => void act("forward")} aria-label="Go forward a page" title="Forward"><BackArrowIcon /></button>
							</>}
							<div className="browser-where">
								{atRest && <span><GlobeIcon size={16} /></span>}
								{pageShows && address === null && <span title={`${secure ? "The connection to this site is private" : "The connection to this site isn't private"}${view.saidNo ? ". Said no to its cookies for you" : ""}`}>{secure ? <LockIcon size={13} /> : <InfoIcon size={13} />}</span>}
								{company && address === null && <small className="browser-own" title="A page in your own network">Your network</small>}
								<input ref={addressField} type="text" className="browser-address" value={address === null && !inAddress ? shortAddress : shownAddress} title={address === null && !inAddress ? shownAddress : undefined} disabled={!mayUse} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder={atRest ? "Open a website, or search the web" : "Search the web or enter an address"} aria-label="Address" onFocus={() => setInAddress(true)} onChange={(event) => setAddress(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setAddress(null); event.currentTarget.blur(); } }} onBlur={() => { setInAddress(false); if (!opening && !address?.trim()) setAddress(null); }} />
								{view?.sounds && !remote && mayUse && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" disabled={talking} aria-label={silent ? "Turn the sound on" : "Turn the sound off"} title={talking ? "Silent while you talk" : silent ? "Turn the sound on" : "Turn the sound off"} onClick={() => { keepSoundOff(!silent); setSilent(!silent); }}>{silent || talking ? <SpeakerOffIcon /> : <SpeakerIcon />}</button>}
								{!atRest && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" disabled={!pageShows || !mayUse} onClick={() => void act(loading ? "stop" : "reload")} aria-label={loading ? "Stop loading" : "Load the page again"} title={loading ? "Stop" : "Reload"}>{loading ? <CloseIcon /> : <ReloadIcon />}</button>}
							</div>
							{turnInBar}
							{/* Beside the page it makes larger; with no page there is nothing to enlarge. */}
							{(view?.open || full) && larger}
							{more}
							{/* The one way out: the pages go, the panel stays. The sidebar button above only folds the side away. */}
							{mayUse && view?.open && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Close the browser" title="Close the browser" onClick={() => void closeBrowser()}><CloseIcon /></button>}
						</form>
						{!atRest && <div className="browser-progress" data-on={moves ? "" : undefined} aria-hidden="true" />}
						{line && <p className="browser-line" role="alert"><span>{line}</span><button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Close this message" onClick={() => setLine(null)}><CloseIcon size={12} /></button></p>}
						{offer && <CompanyQuestion offer={offer} busy={opening} onOpen={() => void go(offer.address, offer)} onDrop={() => { setOffer(null); setAddress(null); addressField.current?.focus(); }} />}
						<div className="browser-main">
							{view && (
								<BrowserPage view={view} roomName={roomName} pointer={view.control === "room" ? view.pointer && pointer : null} canvas={canvas} typing={typing} keys={keys} onKeys={setKeys} there={pageShows && !drawer} mayUse={mayUse && !onlyLooks} roomWorks={roomWorks} glows={roomWorks && !asking && !elsewhere} onInput={give} onFit={(width, height, sharpness) => { if (mayUse) void send("POST", `${base}/do`, { what: "fit", width, height, sharpness, dark: document.documentElement.dataset.theme !== "light" }).catch(() => {}); }} onTakeOver={() => void act("take")} onCopy={async () => (await act("copy"))?.text ?? ""}>
									{pageShows && !painted && !view.problem && <div className="browser-waits"><span className="browser-spinner" aria-hidden="true" /></div>}
									{pageShows && view.problem && (
										<div className="browser-start browser-problem">
											<GlobeIcon size={28} />
											<h2>{siteOf(view.url)} didn't open</h2>
											<p>{said(view.problem)}</p>
											{mayUse && <button type="button" className="rs-btn" onClick={() => void act("reload")}>Try again</button>}
										</div>
									)}
									{!pageShows && opening && <div className="browser-waits"><span className="browser-spinner" aria-hidden="true" /></div>}
									{view.pageAsks && mayUse && !onlyLooks && <PageAsks key={view.pageAsks.message} asks={view.pageAsks} site={siteOf(view.url)} onAnswer={(yes, text) => void act("answer-page", { yes, text })} />}
									{/* Over the page, where the person looks: the site's own words there say that something went wrong, not what helps. */}
									{view.film === "stopped" && pageAddress && filmLeft !== pageAddress && (
										<section className="browser-stopped" role="status">
											<h3>{siteOf(pageAddress)} stopped the film</h3>
											<p>Some sites play whole films only in your own browser.</p>
											<div>
												<button type="button" className="rs-btn" onClick={() => setFilmLeft(pageAddress)}>Stay here</button>
												<a className="rs-btn rs-btn-primary" href={pageAddress} target="_blank" rel="noopener noreferrer">{OPEN_OUTSIDE}</a>
											</div>
										</section>
									)}
									{cut && <div className="browser-cut" role="status">The live view was cut off. Connecting again…</div>}
								</BrowserPage>
							)}
							{rest}
							{drawer && (
								<div className="browser-drawer">
									<header>
										<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Back to the page" title="Back to the page" onClick={() => { setDrawer(null); setTaught(null); }}><BackArrowIcon /></button>
										<h2>{drawer === "taught" && taught?.id ? "Edit this task" : DRAWERS[drawer]}</h2>
										{drawer === "tasks" && mayUse && !view?.teaching && !answering && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void teach()}>Teach a task</button>}
									</header>
									<div>
										{drawer === "activity" && <Receipts base={base} receipts={state.receipts} mayUse={mayUse} onClear={async () => { if (await confirmDialog({ title: "Delete all activity?", body: "The steps and their pictures go for good.", confirmLabel: "Delete", danger: true })) await change<"receipts">("DELETE", "receipts"); }} />}
										{drawer === "tasks" && <Tasks howTos={state.howTos} mayUse={mayUse} onDo={doTask} onEdit={(draft) => { setTaught(draft); setDrawer("taught"); }} change={change} />}
										{drawer === "taught" && taught && <TaughtForm draft={taught} onDraft={setTaught} onSave={() => void saveTaught()} onDrop={() => { setTaught(null); setDrawer(null); }} />}
										{drawer === "watches" && <Watches watches={state.watches} mayUse={mayUse} here={view?.url ?? ""} change={change} />}
										{drawer === "sites" && <Sites kept={state} mayUse={mayUse} onSignOut={() => void signOut()} onTurnOff={remote ? undefined : () => { setDrawer(null); void switchOn(false); }} change={change} />}
									</div>
								</div>
							)}
						</div>
						{turnLine}
					</>
				)}
			</section>
		</>
	);
}
