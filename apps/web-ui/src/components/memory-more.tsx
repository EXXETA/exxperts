// The two ⋯ of the Memory panel: a note's own, and the one in the panel's bar. What each act does is in memory-notes.tsx.

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { ALL_CHANGES_MEANS, NO_TOPIC } from "../memory-panel-words";
import { MEMORY_HISTORY_LABEL, memoryTopicName } from "../memory-surface-copy";
import { showOpenedMenu } from "./attachments-panel";
import { t } from "../words";
import { ArrowRightIcon, BackArrowIcon, BrainIcon, CheckIcon, ClockIcon, MoreIcon } from "./icons";
import { MemoryImportItem } from "./memory-import";

/** A small menu under its button: open, the keyboard is in it, and it closes on Escape, Tab and a press elsewhere. */
function useMenu(open: unknown, close: () => void) {
	const box = useRef<HTMLSpanElement>(null);
	const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled), .topic-pick-menu input, .note-more-about button") ?? [])];
	useEffect(() => {
		if (!open) return;
		const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) close(); };
		document.addEventListener("pointerdown", away);
		showOpenedMenu(box.current?.querySelector<HTMLDivElement>(".topic-pick-menu") ?? null, ".memory-panel-body");
		items()[0]?.focus({ preventScroll: true });
		return () => document.removeEventListener("pointerdown", away);
	}, [open]);
	const onKeyDown = (event: KeyboardEvent) => {
		if (!open) return;
		if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); box.current?.querySelector("button")?.focus(); }
		if (event.key === "Tab") close();
		const all = items(), now = all.indexOf(document.activeElement as HTMLElement), typing = document.activeElement instanceof HTMLInputElement;
		const next = event.key === "ArrowDown" ? now + 1 : event.key === "ArrowUp" ? now - 1 : typing ? null : event.key === "Home" ? 0 : event.key === "End" ? all.length - 1 : null;
		if (next === null) return;
		event.preventDefault();
		all[(next + all.length) % all.length]?.focus();
	};
	return { box, onKeyDown };
}

export type NoteDo = { readonly label: string; readonly means?: string; readonly icon: ReactNode; readonly run: () => void; readonly off?: { disabled?: boolean; title?: string }; /** Stands last, a little apart. */ readonly apart?: boolean };
/** A note's ⋯: all it can do, and under that, quietly, what there is to know `about` it. `topics`: where it can move to. */
export function NoteMore({ name, acts, topic, topics, onMove, about }: { name: string; acts: readonly NoteDo[]; topic: string; topics: readonly string[]; onMove: (topic: string, isNew: boolean) => void; about?: (leave: () => void) => ReactNode }) {
	const [open, setOpen] = useState<"acts" | "topics" | null>(null);
	const [naming, setNaming] = useState("");
	const { box, onKeyDown } = useMenu(open, () => setOpen(null));
	// A topic that has no heading of its own stands with the notes without one.
	const here = topics.includes(topic) ? topic : NO_TOPIC;
	const pick = (work: () => void) => { setOpen(null); setNaming(""); work(); };
	const item = (act: NoteDo) => <button key={act.label} type="button" role="menuitem" title={act.means} {...act.off} className={act.apart ? "room-menu-apart" : undefined} onClick={() => pick(act.run)}>{act.icon}<span>{act.label}</span></button>;
	return (
		<span className={`note-more${open ? " is-open" : ""}`} ref={box} onKeyDown={onKeyDown}>
			{/* The press leaves the keyboard in the open note's words until the menu takes it. */}
			<button type="button" className="note-act is-icon" aria-label={`More for: ${name}`} title="Edit, pin, move, forget" aria-haspopup="menu" aria-expanded={open !== null} onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(open ? null : "acts")}><MoreIcon size={16} /></button>
			{open && (
				<div className="topic-pick-menu" role="menu" aria-label={open === "topics" ? "Move to" : undefined}>
					{open === "acts"
						? <>
							{acts.filter((act) => !act.apart).map(item)}
							<button type="button" role="menuitem" onClick={() => setOpen("topics")}><ArrowRightIcon size={16} /><span>Move to…</span></button>
							{acts.filter((act) => act.apart).map(item)}
							{about && <div className="note-more-about" role="none">{about(() => setOpen(null))}</div>}
						</>
						: <>
							<button type="button" role="menuitem" className="topic-pick-head" aria-label={t("Back from {name}", { name: "Move to" })} onClick={() => setOpen("acts")}><BackArrowIcon size={16} /><span>Move to</span></button>
							{topics.map((each) => <button key={each} type="button" role="menuitemradio" aria-checked={each === here} title={memoryTopicName(each)} onClick={() => pick(() => { if (each !== here) onMove(each, false); })}><span>{memoryTopicName(each)}</span>{each === here && <CheckIcon size={16} />}</button>)}
							<input type="text" placeholder="Name a new topic" aria-label="Name a new topic" value={naming} onChange={(event) => setNaming(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && naming.trim() && !event.nativeEvent.isComposing) { event.preventDefault(); const same = topics.find((each) => memoryTopicName(each).toLowerCase() === naming.trim().toLowerCase()); pick(() => onMove(same ?? naming.trim(), same === undefined)); } }} />
						</>}
				</div>
			)}
		</span>
	);
}

/** The panel's own ⋯, in its bar: what is needed now and then, and not while reading. */
export function PanelMore({ room, onNoteNow, onChanges, buttonRef }: { room: { id: string; name: string }; /** Only while the chat holds something not noted yet. */ onNoteNow?: () => void; onChanges: () => void; buttonRef: React.Ref<HTMLButtonElement> }) {
	const [open, setOpen] = useState(false);
	const { box, onKeyDown } = useMenu(open, () => setOpen(false));
	return (
		<span className={`note-more memory-more${open ? " is-open" : ""}`} ref={box} onKeyDown={onKeyDown}>
			<button type="button" ref={buttonRef} className="rs-btn rs-btn-icon rs-btn-sm" aria-label="More for memory" title={MEMORY_HISTORY_LABEL} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><MoreIcon size={16} /></button>
			{open && (
				<div className="topic-pick-menu" role="menu">
					{onNoteNow && <button type="button" role="menuitem" onClick={() => { setOpen(false); onNoteNow(); }}><BrainIcon size={16} /><span>Take notes now</span></button>}
					<button type="button" role="menuitem" title={ALL_CHANGES_MEANS} onClick={() => { setOpen(false); onChanges(); }}><ClockIcon size={16} /><span>{MEMORY_HISTORY_LABEL}</span></button>
					<MemoryImportItem {...room} onOpened={() => setOpen(false)} />
				</div>
			)}
		</span>
	);
}
