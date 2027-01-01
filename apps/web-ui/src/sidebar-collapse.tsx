import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon, SearchIcon } from "./components/icons";
import { useEscapeKey } from "./components/use-escape-key";
import { openFinder } from "./finder-open";
import { slidePage } from "./open-close";
import { isPhoneWidth, onPhoneWidth, usePhoneWidth } from "./phone-width";
import { useOwnKeyWords } from "./own-keys";
import { isTouchScreen } from "./platform";
import { ANSWER_READY_MARK, roomsWaitWords } from "./turn-running-words";
import { usePageMark } from "./page-marks";

// Sidebar collapse state, shared by the sidebar's own toggle, the top bars'
// Show sidebar and the collapsed-only floating affordance. A module store instead
// of app state so the controls that show and hide it stay ignorant of each other; the
// class on <html> is what the CSS keys off, and localStorage persists it.
const STORAGE_KEY = "exxperts.sidebarCollapsed";
// Phone width: the rail overlays the content (see the mobile block in
// styles/35-sidebar-remote.css), so there it is a drawer that starts closed and is never
// remembered; the stored choice is the wide screen's.
function storedCollapsed(): boolean {
	try {
		return localStorage.getItem(STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}
let collapsed = isPhoneWidth() || storedCollapsed();
document.documentElement.classList.toggle("sidebar-collapsed", collapsed);

const listeners = new Set<() => void>();

/** `slides` is off while an edge is dragged: the sidebar is then where the hand is. */
function setCollapsed(next: boolean, slides = true): void {
	if (collapsed === next) return;
	collapsed = next;
	const change = () => {
		document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
		listeners.forEach((cb) => cb());
	};
	if (isPhoneWidth() || !slides) change(); else slidePage(change);
}

export const sidebarIsShown = (): boolean => !collapsed;
/** As the person has it, open or folded. */
export const useSidebarWidth = (): number => useSyncExternalStore(subscribeWidth, () => width, () => width);

export function toggleSidebar(): void {
	// Asked for where there is room for one of the two: the panel goes, and the sidebar comes back with it.
	if (collapsed && gaveWayTo) {
		try { localStorage.setItem(STORAGE_KEY, "0"); } catch { /* private mode */ }
		gaveWayTo();
		return;
	}
	setCollapsed(!collapsed);
	rememberCollapsed();
}

function rememberCollapsed(): void {
	if (isPhoneWidth() || gaveWay) return;
	try { localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0"); } catch { /* private mode */ }
}

/** The panel beside the chat and the least of a chat that can be read and written in; and a chat whose bar holds the room's name and its buttons. */
const PANEL_AND_CHAT = 300 + 8 + 368, CHAT_ALONE = 480;
/** The folded list's strip of doors. */
const FOLDED = 56;
/** What opens beside the chat lies over it: on a phone, and where even the folded list leaves no room for both. */
export const panelCovers = (): boolean => isPhoneWidth() || window.innerWidth - FOLDED < PANEL_AND_CHAT;
export const usePanelCovers = (): boolean => useSyncExternalStore(subscribeWindow, panelCovers, () => false);
let gaveWayTo: (() => void) | null = null;
/** The window has no room for the list; and the person asked for it where the panel had its place. */
let gaveWay = false, askedFor = false;

/**
 * A window too narrow for the sidebar, the chat and the panel beside it, or for the first two: the sidebar gives its
 * place, or the panel would lie over the message box. It is this window's own state, never the person's kept choice.
 */
export function useSidebarGivesWay(panel: boolean, closePanel: () => void): void {
	const close = useRef(closePanel);
	close.current = closePanel;
	const windowWidth = useSyncExternalStore(subscribeWindow, () => window.innerWidth, () => Infinity);
	const listWidth = useSidebarWidth();
	const phone = usePhoneWidth();
	const gives = !phone && windowWidth - listWidth < (panel ? PANEL_AND_CHAT : CHAT_ALONE);
	useLayoutEffect(() => {
		if (!gives) return;
		gaveWay = true;
		return () => {
			gaveWay = false;
			setCollapsed(isPhoneWidth() || storedCollapsed());
		};
	}, [gives]);
	useLayoutEffect(() => {
		const asked = askedFor;
		askedFor = false;
		if (!gives) return;
		// Also where the person folded the list themselves: opened now, it would push the chat under what stands beside it.
		if (panel) gaveWayTo = () => { askedFor = true; close.current(); };
		setCollapsed(panel || !asked);
		return () => { gaveWayTo = null; };
	}, [gives, panel]);
}
function subscribeWindow(cb: () => void): () => void {
	window.addEventListener("resize", cb);
	return () => window.removeEventListener("resize", cb);
}

/** A dialog opening at phone width closes the drawer, so the dialog is what the person sees. */
export function closeSidebarOnPhone(): void {
	if (isPhoneWidth()) setCollapsed(true);
}

// Narrowing to phone width closes the drawer; widening gives back the wide screen's choice.
// Both change in one step: something drawn in between would see a drawer standing open, and the keys would go into it.
onPhoneWidth(() => setCollapsed(isPhoneWidth() || storedCollapsed()));

// In fullscreen the mac app has no window buttons, and no title bar overlay
// that tells of them (styles/34-desktop-app.css).
function trackMacFullscreen(): void {
	const root = document.documentElement;
	if (!root.classList.contains("desktop-app-mac")) return;
	const { windowControlsOverlay: overlay } = navigator as Navigator & { windowControlsOverlay: EventTarget & { readonly visible: boolean } };
	const update = () => root.classList.toggle("mac-fullscreen", !overlay.visible);
	window.addEventListener("resize", update);
	overlay.addEventListener("geometrychange", update);
	update();
}
// After the entry module has set the desktop classes.
queueMicrotask(trackMacFullscreen);

function subscribe(cb: () => void): () => void {
	listeners.add(cb);
	return () => listeners.delete(cb);
}

// The sidebar's width on a wide screen, as claude.ai sizes its own: dragged at
// its right edge or moved by the arrow keys on that edge, between the limits,
// and remembered on this device. The CSS reads it as --sidebar-width and may
// draw it wider, where the window's own buttons need the room (--side-open);
// the phone's drawer keeps its own width. Dragged well under the least width it
// folds, and the folded one opens when its edge is dragged out.
const WIDTH_KEY = "exxperts.sidebarWidth";
export const SIDEBAR_WIDTH = { min: 220, max: 420, initial: 264, step: 16 } as const;
/** A drag that comes this near to the folded column's width folds the sidebar, and one that leaves it opens it. */
const foldsUnder = (): number => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--side-fold")) + 60;
const clampWidth = (value: number): number => Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, value)));
function storedWidth(): number {
	try {
		const stored = Number(localStorage.getItem(WIDTH_KEY) ?? Number.NaN);
		return Number.isFinite(stored) ? clampWidth(stored) : SIDEBAR_WIDTH.initial;
	} catch {
		return SIDEBAR_WIDTH.initial;
	}
}
let width = storedWidth();
function drawWidth(): void {
	document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
}
drawWidth();
const widthListeners = new Set<() => void>();

function setWidth(next: number, remember: boolean): void {
	const clamped = clampWidth(next);
	if (clamped !== width) {
		width = clamped;
		drawWidth();
		widthListeners.forEach((cb) => cb());
	}
	if (!remember) return;
	try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* private mode */ }
}

function subscribeWidth(cb: () => void): () => void {
	widthListeners.add(cb);
	return () => widthListeners.delete(cb);
}

/** Back to the width it comes with, and forgotten: a later version's own width then shows too. */
function resetWidth(): void {
	setWidth(SIDEBAR_WIDTH.initial, false);
	try { localStorage.removeItem(WIDTH_KEY); } catch { /* private mode */ }
}

/**
 * The sidebar's right edge: a separator a pointer drags and the arrow keys
 * move; a double click takes it back to where it started, or opens a folded
 * one. A drag is kept when it ends, each key press at once. Hidden at phone
 * width, where the sidebar is a drawer.
 */
export function SidebarResizeHandle() {
	const current = useSidebarWidth();
	const folded = useSidebarCollapsed();
	const dragFrom = useRef<{ pointerId: number; left: number; edge: number; width: number; moved: boolean } | null>(null);
	const end = () => {
		if (!dragFrom.current) return;
		const { moved, width: before } = dragFrom.current;
		dragFrom.current = null;
		document.documentElement.classList.remove("sidebar-resizing");
		// A press that moved nothing chose no width.
		if (!moved) return;
		// Folded on the way in, it opens again as wide as it was.
		setWidth(collapsed ? before : width, true);
		rememberCollapsed();
	};
	// A drag still under way when the handle goes (a screen change) is kept, and the page's resize look ends.
	useEffect(() => end, []);
	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const sidebar = event.currentTarget.parentElement;
		if (!sidebar) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		dragFrom.current = { pointerId: event.pointerId, left: sidebar.getBoundingClientRect().left, edge: event.clientX, width, moved: false };
		document.documentElement.classList.add("sidebar-resizing");
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const drag = dragFrom.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		// The edge is some pixels wide: a hand that trembles on a double click hasn't dragged it.
		if (!drag.moved && Math.abs(event.clientX - drag.edge) < 4) return;
		const wanted = event.clientX - drag.left, folds = wanted < foldsUnder();
		// Folded for the panel's sake it is nobody's choice: dragged out, the panel goes, the sidebar comes back, and the drag is over.
		if (collapsed && gaveWayTo) {
			if (folds) return;
			end();
			gaveWayTo();
			return;
		}
		drag.moved = true;
		setCollapsed(folds, false);
		if (!collapsed) setWidth(wanted, false);
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const by = event.key === "ArrowLeft" ? -SIDEBAR_WIDTH.step : event.key === "ArrowRight" ? SIDEBAR_WIDTH.step : 0;
		if (by === 0) return;
		event.preventDefault();
		if (collapsed ? by > 0 : by < 0 && width === SIDEBAR_WIDTH.min) toggleSidebar();
		else if (!collapsed) setWidth(width + by, true);
	};
	return (
		<div
			className="sidebar-resize"
			role="separator"
			aria-orientation="vertical"
			aria-label="Resize sidebar"
			aria-valuemin={SIDEBAR_WIDTH.min}
			aria-valuemax={SIDEBAR_WIDTH.max}
			aria-valuenow={folded ? SIDEBAR_WIDTH.min : current}
			aria-valuetext={folded ? "Folded" : undefined}
			tabIndex={0}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={end}
			onPointerCancel={end}
			onLostPointerCapture={end}
			onKeyDown={onKeyDown}
			onDoubleClick={() => { if (collapsed) toggleSidebar(); else resetWidth(); }}
			title={folded ? "Drag to open the sidebar" : "Drag to change the width, double click for the usual one"}
		/>
	);
}

// What the button that shows a hidden sidebar (the phone's drawer button too) says of the rooms listed there: how many
// wait for the person, as a number, since a dot says too little to weak eyes; else the dot of a new answer. The sidebar
// sets it from its rows' marks: 0 is nothing, -1 a new answer.
const NEW_ANSWER = -1;
let listedNews = 0;
const listedNewsListeners = new Set<() => void>();
function subscribeListedNews(cb: () => void): () => void {
	listedNewsListeners.add(cb);
	return () => listedNewsListeners.delete(cb);
}
function setListedNews(next: number): void {
	if (listedNews === next) return;
	listedNews = next;
	listedNewsListeners.forEach((cb) => cb());
}
/** Called by the sidebar with what its rows show, and cleared as it goes. */
export function useSidebarNews(waiting: number, newAnswer: boolean): void {
	const news = waiting > 0 ? waiting : newAnswer ? NEW_ANSWER : 0;
	useEffect(() => setListedNews(news), [news]);
	useEffect(() => () => setListedNews(0), []);
}

export function useSidebarCollapsed(): boolean {
	return useSyncExternalStore(subscribe, () => collapsed);
}

/** A panel at the window's left edge. Its lines are on half pixels, so on a plain screen none is two pale ones. */
export function PanelIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<Icon size={size}>
			<rect x="1.5" y="2.5" width="13" height="11" rx="2.5" />
			<path d="M6.5 2.5v11" />
		</Icon>
	);
}

// The in-header toggle, beside Search and New room; in the narrow window's drawer
// on exactly the floating affordance's spot (styles/35-sidebar-remote.css). The
// headers' existing no-drag rules cover it in the desktop app.
export function SidebarToggleButton() {
	const keys = useOwnKeyWords("sidebar");
	return (
		<button
			className="sidebar-toggle"
			aria-label="Hide sidebar"
			aria-expanded={true}
			title={isTouchScreen() ? "Hide sidebar" : `Hide sidebar (${keys})`}
			onClick={toggleSidebar}
		>
			<PanelIcon />
		</button>
	);
}

// Phone-only: at the breakpoint the sidebar is a drawer over the screen, so an
// open drawer dims what it covers; tapping the dim (or Escape, via the shared
// stack so modals above it keep their own Escape) closes it.
export function SidebarDrawerBackdrop() {
	const isCollapsed = useSidebarCollapsed();
	const isPhone = usePhoneWidth();
	const open = isPhone && !isCollapsed;
	const markRef = usePageMark("drawer");
	useEscapeKey(toggleSidebar, open);
	// Open, it is a window over the page like any other, so window-focus.ts gives it the keys, keeps them in it and hands
	// them back. Said here and at every drawing: a page that brings a sidebar of its own while the drawer is open has it too.
	useLayoutEffect(() => {
		const sidebar = open ? document.querySelector<HTMLElement>(".rooms-sidebar") : null;
		if (!sidebar) return;
		const says = { role: "dialog", "aria-modal": "true", "aria-label": "Rooms and pages" };
		for (const [name, value] of Object.entries(says)) sidebar.setAttribute(name, value);
		return () => { for (const name of Object.keys(says)) sidebar.removeAttribute(name); };
	});
	// The button that opened it was gone meanwhile, so it is a new one that takes the keys back.
	useEffect(() => {
		if (!open) return;
		return () => {
			if (isTouchScreen()) return;
			requestAnimationFrame(() => {
				// A button of the closed drawer still counts as having them until the page is next drawn.
				if (!(document.activeElement === document.body || document.activeElement?.closest(".rooms-sidebar"))) return;
				[...document.querySelectorAll<HTMLElement>(".sidebar-toggle-floating, .topbar-home-btn")].find((one) => one.getClientRects().length > 0)?.focus({ preventScroll: true });
			});
		};
	}, [open]);
	if (!open) return null;
	return <div ref={markRef} className="sidebar-drawer-backdrop" aria-hidden="true" onClick={toggleSidebar} />;
}

/** The name of the button that opens the list, with what there is to see in it: what a named button holds is not read out. */
export function useShowSidebarName(): string {
	const news = useSyncExternalStore(subscribeListedNews, () => listedNews);
	return news === 0 ? "Show sidebar" : `Show sidebar. ${news === NEW_ANSWER ? ANSWER_READY_MARK : roomsWaitWords(news)}`;
}

// The closed drawer's way back in a narrow window, on the spot of the button that
// closed it (a wide window's folded list has its own in the foot). Rendered only
// while collapsed; in the mac app it paints above the drag strip and opts out
// of it, or the drag region would eat its clicks.
export function SidebarCollapsedAffordance() {
	const isCollapsed = useSidebarCollapsed();
	const news = useSyncExternalStore(subscribeListedNews, () => listedNews), name = useShowSidebarName(), keys = useOwnKeyWords("sidebar");
	if (!isCollapsed) return null;
	return (
		<>
			<button
				className="sidebar-toggle sidebar-toggle-floating"
				aria-label={name}
				aria-expanded={false}
				title={isTouchScreen() ? "Show sidebar" : `Show sidebar (${keys})`}
				onClick={toggleSidebar}
			>
				<PanelIcon />
				{news > 0 ? <span className="sidebar-waiting" aria-hidden="true">{news}</span> : news === NEW_ANSWER && <span className="room-dot is-answer-ready" aria-hidden="true" />}
			</button>
			{/* The rest of a phone's bar over a page (35-sidebar-remote.css): drawn there alone. */}
			<div className="page-bar">
				<span className="page-bar-name" role="img" aria-label="exxperts" />
				<button type="button" className="rs-btn rs-btn-quiet rs-btn-icon" aria-label="Search" title="Search" onClick={() => openFinder()}><SearchIcon size={18} /></button>
			</div>
		</>
	);
}
