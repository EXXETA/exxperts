import { onAltAlone } from "./alt-alone";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CheckIcon, CloseIcon, MenuIcon } from "../components/icons";
import { Help } from "../components/Help";
import { RoomDoor, type RoomDoorLight } from "../components/room-door";
import { useEscapeKey } from "../components/use-escape-key";
import { useCopiedFlag } from "../components/CopyButton";
import { isMacPlatform } from "../platform";
import { pickMenu, showMenuWindow, useMenus, useMenuWindow } from "./app-menu";
import { isLine, type AppMenu, type MenuEntry } from "./app-menu-list";
import { inSmallWindow, shell } from "./shell";

const APP_VERSION = typeof __APP_VERSION__ === "undefined" ? "unknown" : __APP_VERSION__;

/** What a room does, as a row's door says it. */
const LIGHT: Partial<Record<string, RoomDoorLight>> = { works: "answering", news: "answer-ready", waits: "input-needed" };

/** Electron's writing of a key as Windows writes one. */
const keyWords = (keys: string): string => keys.replace("CmdOrCtrl", "Ctrl").replace(/\+Plus$/, "++");

/**
 * The menus on Windows: one button at the start of the window's first line. A press lays their names out on that line,
 * as a Mac has them at the top of the screen, with the first one open; Alt alone does the same. Going along the names,
 * by pointer or arrow key, changes the open one.
 */
function MenuBar() {
	const menus = useMenus();
	const [open, setOpen] = useState<number | null>(null);
	const barRef = useRef<HTMLDivElement>(null);
	const from = useRef<HTMLElement | null>(null);
	// A press with the mouse gives the button the keys before it opens anything: what had them is seen as the press begins.
	const pressedFrom = useRef<Element | null>(null);
	const show = (at: number) => { if (open === null) from.current = (pressedFrom.current ?? document.activeElement) as HTMLElement | null; pressedFrom.current = null; setOpen(at); };
	const close = () => { setOpen(null); from.current?.focus(); };
	useEscapeKey(close, open !== null);

	const toggle = useRef(() => {});
	toggle.current = () => (open === null ? show(0) : close());
	useEffect(() => onAltAlone(() => toggle.current()), []);
	useEffect(() => {
		if (open === null) return;
		const outside = (event: Event) => { if (!(event.target instanceof Node) || !barRef.current?.contains(event.target)) setOpen(null); };
		const away = () => setOpen(null);
		document.addEventListener("pointerdown", outside);
		window.addEventListener("blur", away);
		return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("blur", away); };
	}, [open === null]);

	const pick = (entry: MenuEntry) => { close(); pickMenu(entry); };
	const onKeyDown = (event: ReactKeyboardEvent) => {
		if (open === null) return;
		const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
		if (by !== 0) { event.preventDefault(); event.stopPropagation(); setOpen((open + by + menus.length) % menus.length); }
		if (event.key === "Tab") { event.preventDefault(); close(); }
	};
	if (menus.length === 0) return null;
	return (
		<div ref={barRef} className={`app-menu${open !== null ? " shows-names" : ""}`} onKeyDown={onKeyDown}>
			<button type="button" className="app-menu-button" aria-label="Menu" title="Menu (Alt)" aria-haspopup="menu" aria-expanded={open !== null} onPointerDown={() => { pressedFrom.current = open === null ? document.activeElement : null; }} onClick={() => (open === null ? show(0) : close())}><MenuIcon size={16} /></button>
			{open !== null && (
				<div className="app-menu-names" role="menubar" aria-label="Menu">
					{menus.map((menu, at) => (
						<div key={menu.id} className="app-menu-place">
							<button
								type="button" role="menuitem" aria-haspopup="menu" aria-expanded={open === at} className="app-menu-name"
								onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); if (open === at) close(); else show(at); }}
								onPointerEnter={() => setOpen(at)}
								onClick={(event) => { if (event.detail === 0) show(at); }}
							>{menu.label}</button>
							{open === at && <MenuList menu={menu} onPick={pick} />}
						</div>
					))}
				</div>
			)}
		</div>
	);
}

function MenuList({ menu, onPick }: { menu: AppMenu; onPick: (entry: MenuEntry) => void }) {
	const ref = useRef<HTMLDivElement>(null);
	const ticks = menu.items.some((item) => !isLine(item) && item.on !== undefined && !item.room);
	const doors = menu.items.some((item) => !isLine(item) && item.room);
	useLayoutEffect(() => { ref.current?.focus(); }, []);
	const onKeyDown = (event: ReactKeyboardEvent) => {
		const rows = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")], at = rows.indexOf(document.activeElement as HTMLElement);
		const to = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? (at < 0 ? -1 : at - 1) : event.key === "Home" ? 0 : event.key === "End" ? -1 : null;
		if (to === null || rows.length === 0) return;
		event.preventDefault();
		rows[(to + rows.length) % rows.length]!.focus();
	};
	return (
		<div ref={ref} tabIndex={-1} className={`room-menu app-menu-list${ticks || doors ? " has-marks" : ""}`} role="menu" aria-label={menu.label} onKeyDown={onKeyDown}>
			{menu.items.map((item, at) => isLine(item) ? <hr key={at} /> : (
				<button key={item.id} type="button" role={item.on === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={item.on} disabled={item.off} className={item.room && item.on ? "is-open" : undefined}
					onPointerEnter={(event) => event.currentTarget.focus({ preventScroll: true })} onClick={() => onPick(item)}>
					{(ticks || doors) && <span className="app-menu-mark">{item.room ? <RoomDoor id={item.room.id} name={item.room.name} size={22} light={LIGHT[item.room.door]} /> : item.on ? <CheckIcon size={14} /> : null}</span>}
					<span className="app-menu-words">{item.label}{item.room?.says && <small>{item.room.says}</small>}</span>
					{item.keys && <span className="app-menu-keys">{keyWords(item.keys)}</span>}
				</button>
			))}
		</div>
	);
}

/** What stands in a mail for help: which exxperts this is, and on what. */
const versionWords = (): string => {
	const system = isMacPlatform() ? "macOS" : navigator.userAgent.includes("Windows") ? "Windows" : "Linux";
	return `exxperts ${APP_VERSION}, ${system}`;
};

function About() {
	const [copied, markCopied] = useCopiedFlag();
	const close = () => showMenuWindow(null);
	useEscapeKey(close);
	return (
		<div className="help-overlay" role="dialog" aria-modal="true" aria-label="About exxperts" onClick={close}>
			<div className="help-modal about-app" onClick={(event) => event.stopPropagation()}>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm about-app-close" onClick={close} aria-label="Close"><CloseIcon size={16} /></button>
				<img src="/brand/icon-192.png" width={72} height={72} alt="" />
				<h2>exxperts</h2>
				<p>Version {APP_VERSION}</p>
				<button type="button" className="rs-btn" aria-live="polite" onClick={() => void navigator.clipboard.writeText(versionWords()).then(markCopied).catch(() => {})}>{copied ? "Copied" : "Copy version"}</button>
			</div>
		</div>
	);
}

/** The drawn menus on Windows, and the windows a menu opens on every system. */
export function AppMenuHost() {
	const shown = useMenuWindow();
	if (!shell() || inSmallWindow()) return null;
	return (
		<>
			{document.documentElement.classList.contains("desktop-app-win") && <MenuBar />}
			{shown === "how" && <Help onClose={() => showMenuWindow(null)} />}
			{shown === "about" && <About />}
		</>
	);
}
