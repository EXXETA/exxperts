import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";

export type Choice<Value extends string> = { value: Value; label: string; /** Stands before the label. */ mark?: ReactNode; /** Stands a little apart from the others. */ apart?: boolean };

/** What a menu under a small button does: it stands over everything, arrows move, letters jump to a name, Escape closes it. */
export function usePickMenu(labels: readonly string[], disabled = false, across: "start" | "end" = "start") {
	const root = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<CSSProperties | null>(null);
	const typed = useRef({ text: "", at: 0 });
	const open = place !== null;
	const button = () => root.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]');
	// An open menu closes once its choice can't be changed, as while what it chose is being saved.
	useEffect(() => { if (disabled) setPlace(null); }, [disabled]);
	const close = (back: boolean) => { setPlace(null); if (back) button()?.focus(); };
	useEscapeKey(() => close(true), open);
	const toggle = () => {
		if (open) return close(false);
		const box = button()!.getBoundingClientRect(), below = window.innerHeight - box.bottom - 18, above = box.top - 18, up = below < 220 && above > below;
		const side: CSSProperties = across === "end" ? { left: "auto", right: Math.max(12, Math.min(window.innerWidth - box.right, window.innerWidth - 252)) } : { left: Math.min(box.left, window.innerWidth - 252), right: "auto" };
		setPlace({ ...side, minWidth: Math.max(box.width, 180), maxHeight: Math.min(360, up ? above : below), ...(up ? { top: "auto", bottom: window.innerHeight - box.top + 6 } : { top: box.bottom + 6, bottom: "auto" }) });
	};
	useLayoutEffect(() => {
		if (!open) return;
		const chosen = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector("button");
		chosen?.focus({ preventScroll: true });
		chosen?.scrollIntoView({ block: "nearest" });
		const away = (event: Event) => { if (!root.current?.contains(event.target as Node)) setPlace(null); };
		const gone = () => setPlace(null);
		document.addEventListener("pointerdown", away);
		document.addEventListener("scroll", away, true);
		window.addEventListener("resize", gone);
		return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("scroll", away, true); window.removeEventListener("resize", gone); };
	}, [open]);
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const all = [...(menu.current?.querySelectorAll("button") ?? [])], at = all.indexOf(document.activeElement as HTMLButtonElement);
		const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (to !== undefined) { event.preventDefault(); all[to]?.focus(); return; }
		if (event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(true); return; }
		if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
		const now = Date.now(), so = now - typed.current.at < 800 ? typed.current.text : "";
		// A space inside a name is part of it; alone, it chooses, as Enter does.
		if (event.key === " " && !so) return;
		event.preventDefault();
		typed.current = { text: so + event.key.toLowerCase(), at: now };
		all.find((_, index) => labels[index]?.toLowerCase().startsWith(typed.current.text))?.focus();
	};
	const onButtonKeyDown = (event: ReactKeyboardEvent) => { if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); toggle(); } };
	return { root, open, toggle, close, onButtonKeyDown, menuProps: { ref: menu, style: place ?? undefined, onKeyDown } };
}

/** A small control that opens a menu of choices, one of them chosen. */
export function Pick<Value extends string>({ label, value, choices, empty, onPick, buttonRef, disabled }: { label: string; value: Value | null; choices: readonly Choice<Value>[]; /** Shown while nothing is chosen. */ empty?: string; onPick: (value: Value) => void; buttonRef?: Ref<HTMLButtonElement>; /** Shown, but can't be changed. */ disabled?: boolean }) {
	const { root, open, toggle, close, onButtonKeyDown, menuProps } = usePickMenu(choices.map((one) => one.label), disabled);
	const chosen = choices.find((one) => one.value === value);
	return (
		<div className="sched-pick-root" ref={root}>
			<button type="button" ref={buttonRef} className={`sched-chip sched-pick${chosen ? "" : " is-empty"}`} aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${chosen?.label ?? "not chosen"}`} disabled={disabled} onClick={toggle} onKeyDown={onButtonKeyDown}>
				{chosen?.mark}<span>{chosen?.label ?? empty}</span><ChevronDownIcon size={12} />
			</button>
			{open && (
				<div className="room-menu sched-menu" role="menu" aria-label={label} {...menuProps}>
					{choices.map((one) => (
						<button key={one.value} type="button" role="menuitemradio" aria-checked={one.value === value} className={one.apart ? "room-menu-apart" : undefined} tabIndex={-1} onClick={() => { if (!disabled) onPick(one.value); close(true); }}>
							{one.mark}<span>{one.label}</span>{one.value === value && <CheckIcon size={16} />}
						</button>
					))}
				</div>
			)}
		</div>
	);
}
