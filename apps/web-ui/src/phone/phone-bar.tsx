// The phone app's way around: the bar at the bottom of every page, its More sheet, and what a room's way back says and does (its button is in components/room-topbar.tsx).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { appRouteHash, followLink, type AppRoute } from "../app-route";
import { Choices } from "../components/choices";
import { Help } from "../components/Help";
import { ClockIcon, GearIcon, InfoIcon, MoonIcon, MoreIcon, RoomsIcon, ScreenIcon, SearchIcon, SunIcon, WalletIcon } from "../components/icons";
import { roomActivityMark } from "../components/launcher-room-card";
import { THEME_CHOICES, type AppearancePreference } from "../components/product-shell";
import { SETTINGS_ICONS } from "../components/settings-icons";
import type { SettingsSection } from "../components/settings-overlay";
import { useEscapeKey } from "../components/use-escape-key";
import { useRoomsWithDue } from "../due-reminders";
import { openFinder } from "../finder-open";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentStatus } from "../types";
import { useCarriedPass } from "./home-screen";
import { showOnIcon, usePhoneNotices } from "./notifications";
import { usePhoneApp } from "./phone-app";
import "./back";
import { useKeyboardUp } from "./keyboard";
import { NoConnection } from "./no-connection";

type PageScreen = Exclude<AppRoute["screen"], "room" | "maintain">;

const PAGE_NAMES: Record<PageScreen, string> = { home: "Rooms", scheduled: "Scheduled", dashboard: "Usage" };

/** What the bar and a room's back control share: a room is drawn apart from the pages, and holds no list of the others. */
const shared = {
	// The rooms that can't go on without the person.
	asking: [] as readonly string[],
	// Those, and the ones with a reminder that is due.
	waiting: 0,
	// The rooms of those that are not the open one, which says its own question itself.
	elsewhere: 0,
	// The page a room was opened from, with its place in the history; none for a room an address opened from outside.
	from: null as { screen: PageScreen; at: number } | null,
	listeners: new Set<() => void>(),
};
const watchShared = (listener: () => void) => { shared.listeners.add(listener); return () => { shared.listeners.delete(listener); }; };
const placeInHistory = (): number => (typeof window.history.state?.appIndex === "number" ? window.history.state.appIndex : -1);

// An entry the browser made itself, such as a notification's link to a room, comes from no page of the app: back is the list of rooms.
window.addEventListener("popstate", (event) => {
	if (typeof event.state?.appIndex !== "number" && window.location.hash.startsWith("#/room/")) shared.from = null;
});

/** Whether the page is the phone app; keeps which rooms wait for an answer, for the bar and a room's back control. */
export function usePhoneShell(statuses: readonly PersistentAgentStatus[], here: string | null): boolean {
	// Started with the app, so a tap on a notification is followed from any page.
	usePhoneNotices();
	const phone = usePhoneApp();
	useCarriedPass(phone);
	const asking = statuses.filter((status) => status.exists && roomActivityMark(status, false, false) === "input-needed").map((status) => status.id).join("\n");
	const due = [...useRoomsWithDue()].join("\n");
	useEffect(() => {
		shared.asking = asking ? asking.split("\n") : [];
		const waiting = [...new Set([...shared.asking, ...(due ? due.split("\n") : [])])];
		shared.waiting = waiting.length;
		shared.elsewhere = waiting.filter((roomId) => roomId !== here).length;
		for (const listener of shared.listeners) listener();
		if (phone) showOnIcon(shared.asking.length);
	}, [asking, due, here, phone]);
	return phone;
}

/**
 * Runs `open` for `#/settings/phone`, on load or followed later. The address stands for the list of rooms under Settings, so it
 * becomes that one's. Runs `close` when a room's link is followed from outside, such as a notification's: Settings would
 * stay on top of the room.
 */
export function onPhoneAccessAddress(open: () => void, close: () => void): () => void {
	const look = (event?: PopStateEvent) => {
		if (event && typeof event.state?.appIndex !== "number" && window.location.hash.startsWith("#/room/")) return close();
		if (window.location.hash !== "#/settings/phone") return;
		window.history.replaceState(window.history.state, "", appRouteHash({ screen: "home" }));
		open();
	};
	look();
	window.addEventListener("popstate", look);
	return () => window.removeEventListener("popstate", look);
}

/** Back out of a room: to the page it was opened from, by the history where that is the entry before; else the list of rooms. */
export function backFromRoom(go: (route: AppRoute) => void): void {
	const from = shared.from;
	if (from && from.at >= 0 && from.at === placeInHistory() - 1) window.history.back();
	else go({ screen: from?.screen ?? "home" });
}

/** On the phone app, what a room's way out says: the page it goes back to, and how many other rooms wait for the person. Null elsewhere. */
export function usePhoneBack(): { label: string; waiting: number } | null {
	const waiting = useSyncExternalStore(watchShared, () => shared.elsewhere);
	return usePhoneApp() ? { label: `Back to ${PAGE_NAMES[shared.from?.screen ?? "home"]}`, waiting } : null;
}

const THEME_ICONS = { system: ScreenIcon, light: SunIcon, dark: MoonIcon } satisfies Record<AppearancePreference, unknown>;

export interface PhoneBarProps {
	/** The page shown. */
	screen: AppRoute["screen"];
	/** Something other than that page is on the screen: a room on its way, or Maintain. */
	away: boolean;
	onGo: (route: AppRoute) => void;
	onSettings: (section?: SettingsSection) => void;
	appearance: AppearancePreference;
	onSetAppearance: (next: AppearancePreference) => void;
}

/** The bar under every page of the phone app. In a room the message box is at the bottom, so there is none. */
export function PhoneBar(props: PhoneBarProps) {
	const { screen } = props;
	return usePhoneApp() && !props.away && screen !== "room" && screen !== "maintain" ? <Bar {...props} screen={screen} /> : null;
}

function Bar({ screen, onGo, onSettings, appearance, onSetAppearance }: PhoneBarProps & { screen: PageScreen }) {
	const waiting = useSyncExternalStore(watchShared, () => shared.waiting);
	const looksOnly = useRemoteClientContext().capability === "read-only" && screen === "home";
	const keyboard = useKeyboardUp();
	const [more, setMore] = useState(false);
	const [help, setHelp] = useState(false);
	const dock = useRef<HTMLDivElement>(null);
	const moreButton = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		// A followed address already names its room while the page it came over is still drawn: that page didn't open it.
		const note = () => { if (!window.location.hash.startsWith("#/room/")) shared.from = { screen, at: placeInHistory() }; };
		note();
		// The page's own entry is made after its first paint.
		const timer = window.setTimeout(note, 0);
		return () => window.clearTimeout(timer);
	}, [screen]);

	// The page ends above the bar, however tall it stands with what it carries (43-phone-app.css).
	useLayoutEffect(() => {
		const el = dock.current;
		if (!el) return;
		const root = document.documentElement;
		const measure = () => root.style.setProperty("--phone-dock", `${el.offsetHeight}px`);
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(el);
		return () => { watch.disconnect(); root.style.removeProperty("--phone-dock"); };
	}, []);

	const closeMore = () => { setMore(false); moreButton.current?.focus({ preventScroll: true }); };
	const place = (to: PageScreen, icon: ReactNode, count = 0) => (
		<a
			className="phone-bar-place"
			href={appRouteHash({ screen: to })}
			aria-current={!more && screen === to ? "page" : undefined}
			aria-label={count ? `${PAGE_NAMES[to]}, ${count === 1 ? "1 room waits" : `${count} rooms wait`} for you` : undefined}
			onClick={(event) => followLink(event, () => {
				setMore(false);
				// The place it is on already: back to its top, as phone apps do.
				if (screen === to) document.querySelector(".landing")?.scrollTo({ top: 0, behavior: "smooth" });
				else onGo({ screen: to });
			})}
		>
			<span className="phone-bar-icon">{icon}{count > 0 && <span className="phone-badge" aria-hidden="true">{count}</span>}</span>
			<span>{PAGE_NAMES[to]}</span>
		</a>
	);

	return (
		<>
			{more && (
				<MoreSheet
					usage={screen === "dashboard"}
					appearance={appearance}
					onSetAppearance={onSetAppearance}
					onUsage={() => { setMore(false); onGo({ screen: "dashboard" }); }}
					onSettings={(section) => { setMore(false); onSettings(section); }}
					onHelp={() => { setMore(false); setHelp(true); }}
					onClose={closeMore}
				/>
			)}
			<NoConnection />
			{help && <Help onClose={() => { setHelp(false); moreButton.current?.focus({ preventScroll: true }); }} />}
			<div ref={dock} className="phone-dock" hidden={keyboard}>
				{looksOnly && <p className="phone-looks">This phone can only look. To answer from here, change it in Phone access at the computer.</p>}
				<nav className="phone-bar" aria-label="exxperts">
					{place("home", <RoomsIcon size={22} />, waiting)}
					<button type="button" className="phone-bar-place" aria-haspopup="dialog" onClick={() => { setMore(false); openFinder(); }}>
						<span className="phone-bar-icon"><SearchIcon size={22} /></span>
						<span>Search</span>
					</button>
					{place("scheduled", <ClockIcon size={22} />)}
					<button ref={moreButton} type="button" className="phone-bar-place" aria-haspopup="dialog" aria-expanded={more} aria-current={!more && screen === "dashboard" ? "true" : undefined} onClick={() => setMore((open) => !open)}>
						<span className="phone-bar-icon"><MoreIcon size={22} /></span>
						<span>More</span>
					</button>
				</nav>
			</div>
		</>
	);
}

/** Everything the bar has no place of its own for, in reach of the same thumb. */
function MoreSheet({ usage, appearance, onSetAppearance, onUsage, onSettings, onHelp, onClose }: {
	usage: boolean;
	appearance: AppearancePreference;
	onSetAppearance: (next: AppearancePreference) => void;
	onUsage: () => void;
	onSettings: (section?: SettingsSection) => void;
	onHelp: () => void;
	onClose: () => void;
}) {
	const sheet = useRef<HTMLDivElement>(null);
	useEscapeKey(onClose);
	useEffect(() => { sheet.current?.focus({ preventScroll: true }); }, []);
	const row = (icon: ReactNode, label: string, onPick: () => void, current = false) => (
		<button type="button" className="phone-sheet-row" aria-current={current ? "page" : undefined} onClick={onPick}>
			<span className="phone-sheet-icon" aria-hidden="true">{icon}</span>
			<span>{label}</span>
		</button>
	);
	return (
		<div className="phone-sheet-veil" onClick={onClose}>
			<div ref={sheet} className="phone-sheet" role="dialog" aria-modal="true" aria-label="More" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
				{row(<WalletIcon size={20} />, "Usage", onUsage, usage)}
				{row(SETTINGS_ICONS.phone, "This phone", () => onSettings("remote"))}
				{row(<GearIcon size={20} />, "Settings", () => onSettings())}
				{row(<InfoIcon size={20} />, "How it works", onHelp)}
				<div className="phone-sheet-row phone-sheet-theme">
					<span>Theme</span>
					<Choices className="settings-segments" role="group" aria-label="Theme">
						{THEME_CHOICES.map(({ id, label }) => {
							const ThemeIcon = THEME_ICONS[id];
							return <button key={id} type="button" className={`settings-segment${appearance === id ? " active" : ""}`} aria-pressed={appearance === id} aria-label={label} onClick={() => onSetAppearance(id)}><ThemeIcon /></button>;
						})}
					</Choices>
				</div>
			</div>
		</div>
	);
}
