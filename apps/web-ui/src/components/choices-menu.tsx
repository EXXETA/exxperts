// The menu of a row that ends with how it stands: its answers, of which one has the mark, and what else can be done with it.
import { Fragment, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { said, t } from "../words";
import { CheckIcon, MoreIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";

/** What it belongs to: a row of a list, the line under the message box, or the order of Files. */
const ROW = ".list-row, .works-in, .ff-order";

/** One line of a row's menu: an answer to it, of which one is marked, a tick of its own, or something else to do with it. Its words are the app's, in English. */
export interface Choice {
	label: string;
	icon?: ReactNode;
	note?: string;
	/** Words at its end, and what a press does, which stands there instead while it is pointed at or has the keyboard. */
	end?: string;
	does?: string;
	title?: string;
	/** What else can be done with it, behind a ⋯ of its own. */
	more?: readonly Choice[];
	/** Not there now: only its ⋯ works. */
	gone?: boolean;
	/** An answer, and whether it is the one that stands. */
	on?: boolean;
	danger?: boolean;
	/** A line before it. */
	apart?: boolean;
	/** Goes ahead while the room answers too: it takes something away, or changes nothing. */
	always?: boolean;
	pick: () => void;
}

/** The arrow keys go from row to row, and to the right into what else a row has. */
function goByKey(event: KeyboardEvent<HTMLElement>, onLeave: () => void): void {
	if (event.key === "Tab") return onLeave();
	const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled, .rights-more)")], at = rows.indexOf(document.activeElement as HTMLElement);
	const more = rows[at]?.nextElementSibling;
	if (event.key === "ArrowRight" && more instanceof HTMLElement && more.matches(".rights-more")) { event.preventDefault(); return more.click(); }
	const to = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : null;
	if (to === null || rows.length === 0) return;
	event.preventDefault();
	rows[(to + rows.length) % rows.length]!.focus();
}

function Rows({ choices, waits = null, more, onMore, onDone }: { choices: readonly Choice[]; waits?: string | null; /** Whose ⋯ is open. */ more?: Choice; onMore?: (choice: Choice, button: HTMLElement) => void; onDone: () => void }) {
	return choices.map((choice, index) => {
		const answers = choice.on !== undefined, end = choice.end && said(choice.end), does = choice.does && said(choice.does);
		return (
			<Fragment key={`${choice.label} ${choice.note ?? ""} ${choice.title ?? ""}`}>
				<button type="button" title={choice.title} role={answers ? "menuitemradio" : "menuitem"} aria-checked={choice.on} aria-disabled={choice.gone} disabled={waits !== null && !choice.always && !choice.on}
					aria-label={end || does ? [said(choice.label), end, does].filter(Boolean).join(", ") : undefined}
					className={[choice.danger && "danger", choice.gone && "is-gone", (choice.apart || (!answers && index > 0 && choices[index - 1]!.on !== undefined)) && "room-menu-apart"].filter(Boolean).join(" ") || undefined}
					onClick={() => { if (choice.gone) return; onDone(); if (!choice.on) choice.pick(); }}>
					{choice.icon}<span>{said(choice.label)}{choice.note && <small>{said(choice.note)}</small>}</span>
					{(end || does) && <span className="rights-end"><span>{end}</span>{does && <b>{does}</b>}</span>}
					{choice.on && <CheckIcon size={16} />}
				</button>
				{choice.more && <button type="button" tabIndex={-1} className="rights-more" aria-label={t("More for {name}", { name: said(choice.label) })} aria-haspopup="menu" aria-expanded={more === choice} onClick={(event) => onMore!(choice, event.currentTarget)}><MoreIcon size={16} /></button>}
			</Fragment>
		);
	});
}

/** What else can be done with a row, beside the menu it is in, or under the row where there is no room beside. */
function More({ of, button, menu, onClose, onDone }: { of: Choice; button: HTMLElement; menu: RefObject<HTMLDivElement | null>; onClose: () => void; onDone: () => void }) {
	const box = useRef<HTMLDivElement>(null);
	useEscapeKey(onClose);
	useLayoutEffect(() => {
		const row = button.getBoundingClientRect(), list = menu.current!.getBoundingClientRect(), from = menu.current!.closest(ROW)!.getBoundingClientRect(), { width, height } = box.current!.getBoundingClientRect();
		const beside = list.right + 8 + width <= window.innerWidth - 8;
		const top = beside ? row.top - 6 : row.bottom + 4 + height <= window.innerHeight - 8 ? row.bottom + 4 : row.top - 4 - height;
		box.current!.style.left = `${(beside ? list.right + 8 : row.right - width) - from.left}px`;
		box.current!.style.top = `${Math.max(8, Math.min(top, window.innerHeight - 8 - height)) - from.top}px`;
		box.current!.querySelector<HTMLElement>("button")?.focus();
	}, [of]);
	return (
		<div ref={box} className="room-menu rights-menu rights-more-menu" role="menu" aria-label={said(of.label)} onKeyDown={(event) => { if (event.key === "ArrowLeft") { event.preventDefault(); return onClose(); } goByKey(event, onDone); }}>
			<Rows choices={of.more!} onDone={onDone} />
		</div>
	);
}

/** The choices of a row, under it, or over it where the window ends before them. `about`: a quiet line over them. */
export function Choices({ label, about, choices, waits = null, onClose }: { label: string; about?: string; choices: readonly Choice[]; /** Why nothing can be given right now. */ waits?: string | null; onClose: (byKey: boolean) => void }) {
	const menu = useRef<HTMLDivElement>(null);
	const [over, setOver] = useState(false);
	const [more, setMore] = useState<{ of: string; button: HTMLElement } | null>(null);
	const moreOf = more ? choices.find((choice) => (choice.title ?? choice.label) === more.of && choice.more) : undefined;
	const why = useId();
	const held = waits !== null && choices.some((choice) => !choice.always && !choice.on);
	useEscapeKey(() => onClose(true));
	useLayoutEffect(() => {
		const row = menu.current!.closest(ROW)!.getBoundingClientRect();
		const { height } = menu.current!.getBoundingClientRect();
		// In a window that scrolls its edge cuts the menu off, not the page's.
		let around = menu.current!.parentElement;
		while (around && !/auto|scroll/.test(getComputedStyle(around).overflowY)) around = around.parentElement;
		const { top, bottom } = around ? around.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
		setOver(row.bottom + height + 8 > Math.min(bottom, window.innerHeight) && row.top - height - 8 > Math.max(top, 0));
		(menu.current!.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled)') ?? menu.current!.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
	}, []);
	useEffect(() => {
		const closeOutside = (event: PointerEvent) => {
			// Its own row closes it by its press.
			if (!(event.target instanceof Node) || !menu.current?.closest(ROW)?.contains(event.target)) return onClose(false);
			if (event.target instanceof Element && !event.target.closest(".rights-more-menu, .rights-more")) setMore(null);
		};
		document.addEventListener("pointerdown", closeOutside);
		return () => document.removeEventListener("pointerdown", closeOutside);
	}, [onClose]);
	const done = () => onClose(true);
	return (
		<>
			<div ref={menu} className="room-menu rights-menu" data-over={over ? "" : undefined} role="menu" aria-label={label} aria-describedby={held ? why : undefined} onKeyDown={(event) => goByKey(event, () => onClose(false))} onScroll={() => setMore(null)}>
				{about && !held && <p className="rights-waits">{said(about)}</p>}
				{held && <p id={why} className="rights-waits">{said(waits)}</p>}
				<Rows choices={choices} waits={waits} more={moreOf} onMore={(choice, button) => setMore(moreOf === choice ? null : { of: choice.title ?? choice.label, button })} onDone={done} />
			</div>
			{more && moreOf && <More of={moreOf} button={more.button} menu={menu} onClose={() => { setMore(null); (more.button.previousElementSibling as HTMLElement).focus(); }} onDone={done} />}
		</>
	);
}
