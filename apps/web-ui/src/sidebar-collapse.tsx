import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useEscapeKey } from "./components/use-escape-key";
import { slidePage } from "./open-close";
import { PHONE_MEDIA } from "./phone-viewport";
import { ANSWER_READY_MARK, INPUT_NEEDED_DOT } from "./turn-running-words";

// Sidebar collapse state, shared by the sidebar's own toggle, the top bars'
// Show sidebar and the collapsed-only floating affordance. A module store instead
// of app state so the controls that show and hide it stay ignorant of each other; the
// class on <html> is what the CSS keys off, and localStorage persists it.
const STORAGE_KEY = "exxperts.sidebarCollapsed";
// Phone width: the rail overlays the content (see the mobile block in
// styles/35-sidebar-remote.css), so there it is a drawer that starts closed and is never
// remembered; the stored choice is the wide screen's.
const phoneQuery = window.matchMedia(PHONE_MEDIA);
function storedCollapsed(): boolean {
	try {
		return localStorage.getItem(STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}
let collapsed = phoneQuery.matches || storedCollapsed();
document.documentElement.classList.toggle("sidebar-collapsed", collapsed);

const listeners = new Set<() => void>();

function setCollapsed(next: boolean): void {
	if (collapsed === next) return;
	collapsed = next;
	const change = () => {
		document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
		listeners.forEach((cb) => cb());
	};
	if (phoneQuery.matches) change(); else slidePage(change);
}

export function toggleSidebar(): void {
	setCollapsed(!collapsed);
	if (phoneQuery.matches) return;
	try { localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0"); } catch { /* private mode */ }
}

/** A dialog opening at phone width closes the drawer, so the dialog is what the person sees. */
export function closeSidebarOnPhone(): void {
	if (phoneQuery.matches) setCollapsed(true);
}

// Narrowing to phone width closes the drawer; widening gives back the wide screen's choice.
phoneQuery.addEventListener("change", () => setCollapsed(phoneQuery.matches || storedCollapsed()));

// The mac app's top row is set in window points. Outside fullscreen the CSS
// reads them from the window's title bar overlay (styles/34-desktop-app.css).
// Fullscreen has no overlay, so the page gives the CSS the zoom there: the
// window fills the screen, whose width does not change with zoom or lag behind
// a window animation, as the window's own outer size does. DevTools docked in
// the window or a split screen shrinks the page along one axis only, so the
// smaller ratio is the zoom. A zoom change is a resize, and the overlay reports
// going and coming back after the last resize.
function trackMacFullscreen(): void {
	const root = document.documentElement;
	if (!root.classList.contains("desktop-app-mac")) return;
	const { windowControlsOverlay: overlay } = navigator as Navigator & { windowControlsOverlay: EventTarget & { readonly visible: boolean } };
	const update = () => {
		root.classList.toggle("mac-fullscreen", !overlay.visible);
		if (!overlay.visible) root.style.setProperty("--window-zoom", String(Math.min(window.screen.width / window.innerWidth, window.screen.height / window.innerHeight)));
	};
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
// and remembered on this device. The CSS reads it as --sidebar-width; the
// phone's drawer keeps its own width.
const WIDTH_KEY = "exxperts.sidebarWidth";
export const SIDEBAR_WIDTH = { min: 232, max: 420, initial: 260, step: 16 } as const;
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
document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
const widthListeners = new Set<() => void>();

function setWidth(next: number, remember: boolean): void {
	const clamped = clampWidth(next);
	if (clamped !== width) {
		width = clamped;
		document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
		widthListeners.forEach((cb) => cb());
	}
	if (!remember) return;
	try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* private mode */ }
}

function subscribeWidth(cb: () => void): () => void {
	widthListeners.add(cb);
	return () => widthListeners.delete(cb);
}

/**
 * The sidebar's right edge: a separator a pointer drags and the arrow keys
 * move. A drag is kept when it ends, each key press at once. Hidden at phone
 * width, where the sidebar is a drawer.
 */
export function SidebarResizeHandle() {
	const current = useSyncExternalStore(subscribeWidth, () => width);
	const dragFrom = useRef<{ pointerId: number; left: number } | null>(null);
	const end = () => {
		if (!dragFrom.current) return;
		dragFrom.current = null;
		document.documentElement.classList.remove("sidebar-resizing");
		setWidth(width, true);
	};
	// A drag still under way when the handle goes (a screen change) is kept, and the page's resize look ends.
	useEffect(() => end, []);
	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const sidebar = event.currentTarget.parentElement;
		if (!sidebar) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		dragFrom.current = { pointerId: event.pointerId, left: sidebar.getBoundingClientRect().left };
		document.documentElement.classList.add("sidebar-resizing");
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const drag = dragFrom.current;
		if (drag && drag.pointerId === event.pointerId) setWidth(event.clientX - drag.left, false);
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const by = event.key === "ArrowLeft" ? -SIDEBAR_WIDTH.step : event.key === "ArrowRight" ? SIDEBAR_WIDTH.step : 0;
		if (by === 0) return;
		event.preventDefault();
		setWidth(width + by, true);
	};
	return (
		<div
			className="sidebar-resize"
			role="separator"
			aria-orientation="vertical"
			aria-label="Resize sidebar"
			aria-valuemin={SIDEBAR_WIDTH.min}
			aria-valuemax={SIDEBAR_WIDTH.max}
			aria-valuenow={current}
			tabIndex={0}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={end}
			onPointerCancel={end}
			onLostPointerCapture={end}
			onKeyDown={onKeyDown}
		/>
	);
}

/** A room's dot: it needs the person's input (orange), or its answer finished while they were elsewhere (lilac). */
export type RoomDotMark = "input-needed" | "answer-ready";
const ROOM_DOT_WORDS: Record<RoomDotMark, string> = { "input-needed": INPUT_NEEDED_DOT, "answer-ready": ANSWER_READY_MARK };

/** The dot, its words as name and tooltip; `title` says more where there is more to say. */
export function RoomDot({ mark, className = "", title }: { mark: RoomDotMark; className?: string; title?: string }) {
	return <span className={`room-dot is-${mark}${className ? ` ${className}` : ""}`} role="img" aria-label={ROOM_DOT_WORDS[mark]} title={title ?? ROOM_DOT_WORDS[mark]} />;
}

// The dot of the rooms the person's own sidebar lists, the more pressing one
// when both are there: the sidebar sets it from its rows' marks, and the button
// that shows a hidden sidebar (the phone's drawer button too) carries it.
let listedDot: RoomDotMark | null = null;
const listedDotListeners = new Set<() => void>();
function subscribeListedDot(cb: () => void): () => void {
	listedDotListeners.add(cb);
	return () => listedDotListeners.delete(cb);
}
function setListedDot(next: RoomDotMark | null): void {
	if (listedDot === next) return;
	listedDot = next;
	listedDotListeners.forEach((cb) => cb());
}
/** Called by the sidebar with what its rows show, and cleared as it goes. */
export function useSidebarDot(dot: RoomDotMark | null): void {
	useEffect(() => setListedDot(dot), [dot]);
	useEffect(() => () => setListedDot(null), []);
}

function useSidebarCollapsed(): boolean {
	return useSyncExternalStore(subscribe, () => collapsed);
}

// Phone width, reactive: the drawer backdrop must appear/disappear when a
// rotation or window resize crosses the breakpoint, not just on mount.
function subscribePhone(cb: () => void): () => void {
	phoneQuery.addEventListener("change", cb);
	return () => phoneQuery.removeEventListener("change", cb);
}
export function usePhoneWidth(): boolean {
	return useSyncExternalStore(subscribePhone, () => phoneQuery.matches);
}

/** A panel at the window's left edge; the one at its right is this icon mirrored (.attachments-entry). */
export function PanelIcon({ size = 16 }: { size?: number } = {}) {
	return (
		<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
			<rect x="1.5" y="2.5" width="13" height="11" rx="2" />
			<line x1="6" y1="2.5" x2="6" y2="13.5" />
		</svg>
	);
}

// The in-header toggle: first in the sidebar header, before the logo, but
// fixed on exactly the floating affordance's spot (styles/35-sidebar-remote.css), so hiding and
// showing the sidebar are two clicks in one place. The headers' existing
// no-drag rules cover it in the desktop app.
export function SidebarToggleButton() {
	return (
		<button
			className="sidebar-toggle"
			aria-label="Hide sidebar"
			aria-expanded={true}
			title="Hide sidebar"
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
	useEscapeKey(toggleSidebar, open);
	if (!open) return null;
	return <div className="sidebar-drawer-backdrop" aria-hidden="true" onClick={toggleSidebar} />;
}

// The collapsed-state home: the header toggle disappears with the sidebar,
// so a small floating affordance takes over on the same spot. Rendered only
// while collapsed; in the mac app it paints above the drag strip and opts out
// of it, or the drag region would eat its clicks.
export function SidebarCollapsedAffordance() {
	const isCollapsed = useSidebarCollapsed();
	const dot = useSyncExternalStore(subscribeListedDot, () => listedDot);
	if (!isCollapsed) return null;
	return (
		<button
			className="sidebar-toggle sidebar-toggle-floating"
			// A named button's dot is not read out, so its words join the name.
			aria-label={dot ? `Show sidebar. ${ROOM_DOT_WORDS[dot]}` : "Show sidebar"}
			aria-expanded={false}
			title="Show sidebar"
			onClick={toggleSidebar}
		>
			<PanelIcon />
			{dot && <RoomDot mark={dot} />}
		</button>
	);
}
