// The Memory tab, beside the room's files in the panel next to the chat. The
// panel's head holds a strip with the files' name and Memory; the Memory tab
// shows the room's Notes and, beside them, its Changes. The parts themselves
// live in room-memory-entries.tsx; this file only frames them.

import { PanelIcon } from "../sidebar-collapse";
import { useEffect, useState } from "react";
import type { PersistentAgentStatus } from "../types";
import { CHANGES_SEARCH_PLACEHOLDER, MEMORY_HISTORY_LABEL, MEMORY_TAB_LABEL, NOTES_SEARCH_PLACEHOLDER } from "../memory-surface-copy";
import { MemoryNotes } from "./memory-notes";
import { PHONE_MEDIA } from "../phone-viewport";
import { RoomMemoryChangesSection } from "./room-memory-entries";
import { BackArrowIcon, ClockIcon, FolderIcon, MemoryIcon, SearchIcon } from "./icons";

/** Which tab the panel beside the chat shows. */
export type RoomPanelTab = "files" | "memory";

const PANEL_TAB_KEY = "exxperts.room-panel-tab";

/** The tab last used, on this device: a convenience, so a failed read is the files. */
export function readRoomPanelTab(): RoomPanelTab {
	try {
		return localStorage.getItem(PANEL_TAB_KEY) === "memory" ? "memory" : "files";
	} catch {
		return "files";
	}
}

export function keepRoomPanelTab(tab: RoomPanelTab): void {
	try {
		localStorage.setItem(PANEL_TAB_KEY, tab);
	} catch { /* not kept: the panel opens on the files next time */ }
}

/** The strip in the panel's head: the files under their own name, and Memory. */
export function PanelTabs({ current, filesLabel, onTab }: { current: RoomPanelTab; filesLabel: string; onTab: (tab: RoomPanelTab) => void }) {
	const tab = (value: RoomPanelTab, label: string, icon: JSX.Element) => (
		<button type="button" role="tab" className={`panel-tab${current === value ? " panel-tab-on" : ""}`} aria-selected={current === value} onClick={() => { if (current !== value) onTab(value); }}>
			{icon}{label}
		</button>
	);
	return (
		<div className="panel-tabs" role="tablist" aria-label="Panel">
			{tab("files", filesLabel, <FolderIcon size={16} />)}
			{tab("memory", MEMORY_TAB_LABEL, <MemoryIcon size={16} />)}
		</div>
	);
}

/**
 * The panel on its Memory tab: the strip, then Notes or Changes. On a phone it covers the chat as the files do.
 * With no `strip` it stands alone over a page that has no files beside it: the Memory page, for a device that may only look.
 */
export function MemoryPanel({ status, answering, learning, at, atCount, strip, onClose }: { /** Grows with each See, so one for the same save opens it again. */ atCount?: number; status: PersistentAgentStatus; /** Whether the open room is answering, from its own turn. */ answering?: boolean; /** The room's Learning as its own switch shows it; else the room list's. */ learning?: boolean; /** A save to open Changes at (a learn's line's See). */ at?: string; strip?: { filesLabel: string; onTab: (tab: RoomPanelTab) => void }; onClose: () => void }) {
	// One part shows at a time, and each is read from the server when it shows: a change made in one is in the other.
	const [view, setView] = useState<"notes" | "changes">(at ? "changes" : "notes");
	// The search over what shows: null while it's closed. Each See closes it, so its save shows alone.
	const [query, setQuery] = useState<string | null>(null);
	useEffect(() => { setView(at ? "changes" : "notes"); if (at) setQuery(null); }, [at, atCount]);
	const [count, setCount] = useState(0);
	// A line about the room's memory shows in place of the notes: History follows them, as the search does by their count.
	const [lineOnly, setLineOnly] = useState(false);
	return (
		<>
			<div className={strip ? "att-backdrop" : "att-backdrop memory-panel-alone-backdrop"} onClick={onClose} aria-hidden="true" />
			<section className={strip ? "attachments-browser attachments-panel memory-panel" : "attachments-browser attachments-panel memory-panel memory-panel-alone"} aria-label={MEMORY_TAB_LABEL}>
				<header className="att-head">
					{view === "changes" && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" onClick={() => { setQuery(null); setView("notes"); }} aria-label="Back to the notes" title="Back"><BackArrowIcon /></button>}
					{query !== null
						? <input autoFocus type="text" className="memory-head-search" value={query} placeholder={view === "notes" ? NOTES_SEARCH_PLACEHOLDER : CHANGES_SEARCH_PLACEHOLDER} aria-label={view === "notes" ? NOTES_SEARCH_PLACEHOLDER : CHANGES_SEARCH_PLACEHOLDER} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setQuery(null); } }} onBlur={() => { if (!query) setQuery(null); }} />
						: <>{strip && view === "notes" ? <PanelTabs current="memory" filesLabel={strip.filesLabel} onTab={strip.onTab} /> : <h2 className="att-title">{view === "changes" ? MEMORY_HISTORY_LABEL : MEMORY_TAB_LABEL}</h2>}<span className="att-spacer" aria-hidden="true" /></>}
					{(view === "changes" || count > 0 || query !== null) && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Search" title="Search" aria-expanded={query !== null} onMouseDown={(event) => event.preventDefault()} onClick={() => setQuery(query === null ? "" : null)}><SearchIcon size={16} /></button>}
					{view === "notes" && !lineOnly && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={MEMORY_HISTORY_LABEL} title={MEMORY_HISTORY_LABEL} onClick={() => { setQuery(null); setView("changes"); }}><ClockIcon size={16} /></button>}
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label="Close memory" title="Close">
						<span className="panel-right"><PanelIcon /></span>
					</button>
				</header>
				<div className="memory-panel-body">
					{/* The notes stay, hidden, while History shows: a change of a note still on its way lands on them, and refused it keeps her words there. */}
					<div hidden={view !== "notes"}><MemoryNotes status={status} answering={answering} learningOff={(learning ?? status.messageBox?.memory?.on) === false} inView={view === "notes"} query={view === "notes" ? query ?? "" : ""} onCount={setCount} onLineOnly={setLineOnly} /></div>
					{view === "changes" && <RoomMemoryChangesSection status={status} answering={answering} query={query ?? ""} at={at} atCount={atCount} onToLine={() => { if (window.matchMedia(PHONE_MEDIA).matches) onClose(); }} />}
				</div>
			</section>
		</>
	);
}
