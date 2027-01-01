import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { MenuRows, type RoomMenuItem } from "./room-menu";
import { useEscapeKey } from "./use-escape-key";

/**
 * The menu of one row, at a point of the window: where the right button went down, or under the row's own button. It
 * keeps inside the window, and stands over that button (its top is `over`) where there is no room below. The arrows
 * move in it, Escape and a click elsewhere close it.
 */
export function SidebarRowMenu({ label, at, items, onClose }: { label: string; at: { x: number; y: number; over?: number }; items: readonly RoomMenuItem[]; onClose: (byKey: boolean) => void }) {
	const menuRef = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<{ x: number; y: number }>(at);
	useEscapeKey(() => onClose(true));
	useLayoutEffect(() => {
		const box = menuRef.current!.getBoundingClientRect();
		setPlace({ x: Math.max(8, Math.min(at.x, window.innerWidth - box.width - 8)), y: Math.max(8, at.over !== undefined && at.y + box.height > window.innerHeight - 8 ? at.over - box.height - 4 : Math.min(at.y, window.innerHeight - box.height - 8)) });
		menuRef.current!.querySelector("button")?.focus();
	}, [at]);
	useEffect(() => {
		const closeOutside = (event: Event) => {
			// A chat that moves as it is written in leaves the row where it is.
			if (event.type === "scroll" && event.target instanceof Element && !event.target.closest(".sidebar")) return;
			if (!(event.target instanceof Node) || !menuRef.current?.contains(event.target)) onClose(false);
		};
		document.addEventListener("pointerdown", closeOutside);
		// The row it belongs to moves away under it.
		document.addEventListener("scroll", closeOutside, true);
		return () => {
			document.removeEventListener("pointerdown", closeOutside);
			document.removeEventListener("scroll", closeOutside, true);
		};
	}, [onClose]);
	const onKeyDown = (event: ReactKeyboardEvent) => {
		event.stopPropagation();
		if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(true); return; }
		const all = [...menuRef.current!.querySelectorAll("button")], here = all.indexOf(document.activeElement as HTMLButtonElement);
		const to = { ArrowDown: (here + 1) % all.length, ArrowUp: (here + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		all[to]?.focus();
	};
	return (
		<div ref={menuRef} className="room-menu rooms-sidebar-row-menu" role="menu" aria-label={label} style={{ left: place.x, top: place.y }} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
			<MenuRows items={items} picked={() => onClose(false)} />
		</div>
	);
}
