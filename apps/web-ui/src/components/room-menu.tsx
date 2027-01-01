// A ⋯ menu: the room's in its top bar, and a task's in its row; and a menu under a name, such as the AI on Usage.
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ROOM_MENU_LABEL } from "../new-room-from-room-copy";
import { MoreIcon } from "./icons";
import { useFloats, useStaysInside } from "./stays-inside";
import { useEscapeKey } from "./use-escape-key";

export interface RoomMenuItem { label: string; /** Before the label, 16 px. A menu has them on every row or on none. */ icon?: ReactNode; /** What it does, on a line under its name: for one that reads like another that does more. */ note?: string; title?: string; /** A switch at the row's end: a press moves it, and the menu stays open. */ on?: boolean; /** It destroys something: red, under a thin line. */ danger?: boolean; disabled?: boolean; /** Stands under a line, apart from the others. */ apart?: boolean; /** The menu stays open until `close`. */ stays?: boolean; onPick: (close: () => void) => void }

/** The rows of a menu. `picked`: one was pressed, before what it does. */
export function MenuRows({ items, picked }: { items: readonly RoomMenuItem[]; picked: () => void }) {
	const own = useId();
	return items.map(({ label, icon, note, title, on, danger, disabled, apart, stays, onPick }, index) => (
		<button
			key={label}
			type="button"
			role={on === undefined ? "menuitem" : "menuitemcheckbox"}
			aria-checked={on}
			title={title}
			{...(note ? { "aria-label": label, "aria-describedby": `${own}${index}` } : {})}
			disabled={disabled}
			className={danger ? "danger" : apart ? "room-menu-apart" : undefined}
			onClick={() => { if (on === undefined && !stays) picked(); onPick(picked); }}
		>{icon}<span>{label}{note && <small id={`${own}${index}`}>{note}</small>}</span>{on !== undefined && <i className={on ? "workspaces-tool-switch is-on" : "workspaces-tool-switch"} />}</button>
	));
}

/** `face`: what the button shows in place of the ⋯, such as a name, with the menu under its start. `floats`: over the page, whatever box the button is in, under or over it and to this side of it. */
export function RoomMenu({ items, label = ROOM_MENU_LABEL, face, mark, floats, head }: { items: readonly RoomMenuItem[] | (() => readonly RoomMenuItem[]); label?: string; face?: ReactNode; /** Another sign than the ⋯. */ mark?: ReactNode; floats?: "left" | "right"; /** Over the rows, only to read. */ head?: ReactNode }) {
	const [open, setOpen] = useState(false);
	const holderRef = useRef<HTMLSpanElement | null>(null);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	// The tools over an open file begin at its left edge, where a menu that hangs from its button's right edge has no room.
	useStaysInside(menuRef, open && !face && !floats, ".file-edit-bar");
	useFloats(menuRef, buttonRef, open ? floats : undefined);
	useEscapeKey(() => {
		setOpen(false);
		buttonRef.current?.focus();
	}, open);

	useEffect(() => {
		if (!open) return;
		holderRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
		const closeOutside = (event: PointerEvent) => {
			if (!(event.target instanceof Node) || !holderRef.current?.contains(event.target)) setOpen(false);
		};
		// One that floats would hang on alone as its button is scrolled out of sight.
		const closeOnWheel = (event: WheelEvent) => { if (floats && Math.abs(event.deltaY) > 3) setOpen(false); };
		document.addEventListener("pointerdown", closeOutside);
		document.addEventListener("wheel", closeOnWheel, { passive: true });
		return () => { document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("wheel", closeOnWheel); };
	}, [open, floats]);

	/** The arrow keys go through the rows, round and round; Tab leaves the menu, which closes. */
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.key === "Tab") { setOpen(false); return; }
		const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
		const at = rows.indexOf(document.activeElement as HTMLElement);
		const to = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : null;
		if (to === null || rows.length === 0) return;
		event.preventDefault();
		rows[(to + rows.length) % rows.length]!.focus();
	};

	const rows = typeof items === "function" ? (open ? items() : null) : items;
	if (rows?.length === 0) return null;
	return (
		<span className={face ? "room-menu-holder room-name-holder" : "room-menu-holder"} ref={holderRef}>
			<button ref={buttonRef} type="button" className={face ? "rs-btn rs-btn-quiet room-name-button" : "rs-btn rs-btn-icon rs-btn-sm room-menu-button"} {...(face ? { title: label } : { "aria-label": label, title: label })} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
				{face ?? mark ?? <MoreIcon size={18} />}
			</button>
			{open && (
				<div ref={menuRef} className="room-menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
					{/* The button holds focus as a dialog opens, so the dialog gives it back on close: the row goes. */}
					{head}
					<MenuRows items={rows ?? []} picked={() => { setOpen(false); buttonRef.current?.focus(); }} />
				</div>
			)}
		</span>
	);
}
