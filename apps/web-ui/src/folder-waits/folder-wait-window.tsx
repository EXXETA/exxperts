import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FOLDER_WAIT_LIMITS, readFolderWait } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { TaskNeeds } from "../everyday-apps/task-needs";
import { containTab } from "../components/contain-tab";
import { ChevronDownIcon, CloseIcon } from "../components/icons";
import { momentWords } from "../components/scheduled-tasks";
import { TaskWaits } from "../components/task-waits";
import { useEscapeKey } from "../components/use-escape-key";
import { FieldMicrophone } from "../components/voice-field";
import { askOf, FolderWaitFields, newFolderFields } from "./folder-wait-fields";
import { type FolderWaitAsk, type FolderWaitOffer, type FolderWaitShown, troubleOf } from "./folder-wait-store";
import { said } from "../words";

/* WHAT A ROOM DOES WHEN A FILE ARRIVES, once it is there or was filled in by the chat. In the look of the window for a scheduled task. */

export function FolderWaitWindow({ start, made, roomId, roomName, onSave, onClose }: { start: FolderWaitOffer & { folder?: string }; /** The one that is there already, with what it ran with. */ made?: FolderWaitShown; roomId: string; roomName: string; onSave: (ask: FolderWaitAsk, start: boolean) => Promise<void>; onClose: () => void }) {
	const [first] = useState({ name: start.name, instructions: start.instructions, ...newFolderFields({ folder: start.folder ?? "", kind: start.kind, words: start.words.join(", ") }) });
	const [now, setNow] = useState(first);
	const [busy, setBusy] = useState(false), [needed, setNeeded] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [kept, setKept] = useState(false), [ranOpen, setRanOpen] = useState(false);
	const form = useRef<HTMLFormElement>(null), words = useRef<HTMLTextAreaElement>(null);
	const touched = JSON.stringify(now) !== JSON.stringify(first);
	useEscapeKey(() => {
		if (busy) return;
		if (touched && !kept) setKept(true);
		else onClose();
	});
	useEffect(() => {
		const from = document.activeElement as HTMLElement | null;
		words.current?.focus();
		return () => from?.focus?.();
	}, []);
	const write = (more: Partial<typeof first>) => { setNow((before) => ({ ...before, ...more })); setProblem(null); setKept(false); };
	const save = async () => {
		if (busy) return;
		if (!now.folder) return setNeeded(true);
		const ask = readFolderWait({ name: now.name, instructions: now.instructions, ...askOf(now) });
		if ("problem" in ask) return setProblem(said(ask.problem));
		setBusy(true);
		try {
			await onSave(ask, now.start);
			onClose();
		} catch (error) {
			setProblem(troubleOf(error));
			setBusy(false);
		}
	};
	const title = made ? "When a file arrives" : "New task when a file arrives";
	return createPortal(
		<div className="room-settings-overlay sched-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget && !touched && !busy) onClose(); }}>
			<form ref={form} className="sched-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}
				onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } else containTab(event, form.current); }}>
				<header>
					<h2>{title}</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields">
					<div className="sched-field">
						<span className="composer sched-box"><span className="composer-box"><textarea ref={words} rows={5} aria-label="Instructions" value={now.instructions} maxLength={FOLDER_WAIT_LIMITS.instructions} placeholder="What should the room do with the file?" onChange={(event) => write({ instructions: event.target.value })} /></span></span>
					</div>
					<FieldMicrophone of={words} />
					<label className="sched-field is-line"><span>Name</span><input className="sched-input" type="text" value={now.name} maxLength={FOLDER_WAIT_LIMITS.name} autoComplete="off" onChange={(event) => write({ name: event.target.value })} /></label>
					<FolderWaitFields roomId={roomId} now={now} onChange={write} made={made !== undefined} needed={needed} />
					<TaskWaits prompt={now.instructions} />
					<TaskNeeds prompt={now.instructions} roomId={roomId} roomName={roomName} />
					{made && made.times > 0 && (
						<div>
							<button type="button" className="sched-fold" aria-expanded={ranOpen} onClick={() => setRanOpen(!ranOpen)}>{made.times === 1 ? "Ran once" : `Ran ${made.times} times`}<ChevronDownIcon size={12} /></button>
							{ranOpen && <ul className="folder-ran" aria-label="What it ran with">{made.ran.map(({ at, files }) => <li key={at}><span>{momentWords(at)}</span><span title={files.join("\n")}>{files.join(", ")}</span></li>)}</ul>}
						</div>
					)}
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{kept && <p className="sched-line" role="status">Your changes aren't saved. {document.documentElement.classList.contains("phone-app") ? "Go back" : "Press Esc"} again to leave without saving.</p>}
				</div>
				<footer>
					<button type="button" className="rs-btn" disabled={busy} onClick={onClose}>Cancel</button>
					<button type="submit" className="rs-btn rs-btn-primary" disabled={busy}>{made ? "Save" : "Create task"}</button>
				</footer>
			</form>
		</div>, document.body);
}
