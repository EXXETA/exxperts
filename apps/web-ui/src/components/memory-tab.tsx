// The Memory tab, beside the room's files in the panel next to the chat. The
// panel's head holds a strip with the files' name and Memory; the Memory tab
// shows what the room knows, with every change to it behind the one ⋯ in its
// bar. The notes live in memory-notes.tsx, the
// changes in room-memory-entries.tsx; this file only frames them.

import { PanelIcon, panelCovers } from "../sidebar-collapse";
import { useEffect, useRef, useState } from "react";
import type { PersistentAgentStatus } from "../types";
import { CHANGES_SEARCH_PLACEHOLDER, MEMORY_HISTORY_LABEL, MEMORY_TAB_LABEL } from "../memory-surface-copy";
import { SIZE_OVER } from "../memory-panel-words";
import { MemoryLearnLine, useLearning } from "./memory-learn-line";
import { MemoryNotes } from "./memory-notes";
import type { LearnedPlace } from "./learned-line";
import { PanelMore } from "./memory-more";
import { RoomMemoryChangesSection, useMemoryViewOnly } from "./room-memory-entries";
import { BackArrowIcon, SearchIcon } from "./icons";
import { AsksInChat, PanelTabs, type RoomPanelTab } from "./room-panel";

// The panel's tabs are the frame's (room-panel.tsx).
export { keepRoomPanelTab, PanelTabs, readRoomPanelTab, type RoomPanelTab } from "./room-panel";

/**
 * The panel on its Memory tab: the strip, then what the room knows, or every change to it. On a phone it covers the chat.
 * With no `strip` it stands alone over a page that has no files beside it: the Memory page, for a device that may only look.
 */
export function MemoryPanel({ status, answering, learning, at, strip, still = false, onSize, onClose }: { /** Only looked at while its room opens: it reads nothing. */ still?: boolean; status: PersistentAgentStatus; /** Whether the open room is answering, from its own turn. */ answering?: boolean; /** Whether the room learns, as its switch shows it; else the room list's. */ learning?: boolean; /** The notes a line in the chat led to; `n` grows with each press, so one on the same line leads there again. */ at?: LearnedPlace & { n: number }; strip?: { filesLabel: string; onTab: (tab: RoomPanelTab) => void }; /** Opens Room settings, Memory. */ onSize?: () => void; onClose: () => void }) {
	// One part shows at a time, and each is read from the server when it shows: a change made in one is in the other.
	const [view, setView] = useState<"notes" | "changes">("notes");
	// The search over the changes: null while it's closed. A press on a line in the chat closes it, so its save shows alone. The notes keep their own.
	const [query, setQuery] = useState<string | null>(null);
	// Whether what a line in the chat led to is marked: not any more once the person went on from there.
	const [marksSave, setMarksSave] = useState(true);
	useEffect(() => { setView("notes"); setMarksSave(true); if (at) setQuery(null); }, [at]);
	const marked = marksSave ? at : undefined;
	// A line about the room's memory shows in place of the notes: All changes follows them.
	const [lineOnly, setLineOnly] = useState(false);
	const [overLimit, setOverLimit] = useState(false);
	// The notes put their search and Add into the bar.
	const [tools, setTools] = useState<HTMLElement | null>(null);
	const viewOnly = useMemoryViewOnly();
	const changesButton = useRef<HTMLButtonElement>(null);
	const backButton = useRef<HTMLButtonElement>(null);
	// The keyboard goes with the view: to its way back, and from there to the button that opened it.
	const go = (next: "notes" | "changes") => {
		setQuery(null);
		setMarksSave(false);
		setView(next);
		requestAnimationFrame(() => (next === "changes" ? backButton : changesButton).current?.focus());
	};
	const toChat = () => { if (panelCovers()) onClose(); };
	const learns = (learning ?? status.messageBox?.memory?.on) !== false;
	const mayNote = learns && answering !== true && !lineOnly;
	const notesNow = useLearning(status.id, mayNote && !still && view === "notes");
	return (
		<>
			<div className={strip ? "att-backdrop" : "att-backdrop memory-panel-alone-backdrop"} onClick={onClose} aria-hidden="true" />
			<section className={strip ? "attachments-browser attachments-panel memory-panel" : "attachments-browser attachments-panel memory-panel memory-panel-alone"} aria-label={MEMORY_TAB_LABEL}>
				<header className="att-head">
					{view === "changes" && <button type="button" ref={backButton} className="rs-btn rs-btn-icon rs-btn-sm" onClick={() => go("notes")} aria-label="Back to the notes" title="Back to the notes"><BackArrowIcon /></button>}
					{query !== null
						? <input autoFocus type="text" className="memory-head-search" value={query} placeholder={CHANGES_SEARCH_PLACEHOLDER} aria-label={CHANGES_SEARCH_PLACEHOLDER} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setQuery(null); backButton.current?.focus(); } }} onBlur={() => { if (!query) setQuery(null); }} />
						: <>{strip && view === "notes" ? <PanelTabs current="memory" filesLabel={strip.filesLabel} onTab={strip.onTab} onClose={onClose} /> : <h2 className="att-title">{view !== "changes" ? MEMORY_TAB_LABEL : MEMORY_HISTORY_LABEL}</h2>}{view === "notes"
							? null
							: <span className="att-spacer" aria-hidden="true" />}</>}
					{view === "changes" && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Search" title={CHANGES_SEARCH_PLACEHOLDER} aria-expanded={query !== null} onMouseDown={(event) => event.preventDefault()} onClick={() => setQuery(query === null ? "" : null)}><SearchIcon size={16} /></button>}
					{!strip ? <button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label="Close memory" title="Close">
						<span className="panel-right"><PanelIcon /></span>
					</button> : view === "changes" && <PanelTabs bare current="memory" filesLabel={strip.filesLabel} onTab={strip.onTab} onClose={onClose} />}
				</header>
				<div className="memory-panel-body">
					{/* The notes stay, hidden, while All changes shows: a change of a note still on its way lands on them, and refused it keeps her words there. */}
					<div hidden={view !== "notes"}><MemoryNotes status={status} answering={answering} learningOff={!learns} inView={view === "notes"} still={still} onLineOnly={setLineOnly} onOverLimit={setOverLimit} onToChat={toChat} chatHere={strip !== undefined} toolsAt={tools} at={marked} onNoneThere={() => setView("changes")} /></div>
					{view === "changes" && <RoomMemoryChangesSection status={status} answering={answering} query={query ?? ""} at={marked?.saves[0]} atCount={marked?.n} onToLine={toChat} />}
				</div>
				<AsksInChat onShow={onClose} />
				{view === "notes" && (
					<footer className="memory-foot">
						{/* It comes and goes: here it takes its room from the list's end, and no note moves. */}
						{mayNote && <MemoryLearnLine {...notesNow} />}
						{!lineOnly && overLimit && onSize && !viewOnly && <div className="memory-foot-row"><button type="button" className="rs-btn rs-btn-quiet rs-btn-sm memory-foot-size" title="Room settings, Memory" onClick={onSize}><span className="memory-foot-over">{SIZE_OVER}</span></button></div>}
						<div className="side-foot"><span className="memory-tools" ref={setTools} />{!lineOnly && <PanelMore room={{ id: status.id, name: status.displayName ?? status.id }} buttonRef={changesButton} onNoteNow={mayNote && notesNow.state === "soon" && !notesNow.pressed && !viewOnly ? notesNow.learnNow : undefined} onChanges={() => go("changes")} />}</div>
					</footer>
				)}
			</section>
		</>
	);
}
