import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MAIL_WAIT_LIMITS, readMailWait } from "../../../web-server/src/everyday-apps/mail-wait-offer";
import { containTab } from "../components/contain-tab";
import { CloseIcon } from "../components/icons";
import { TaskWaits } from "../components/task-waits";
import { useEscapeKey } from "../components/use-escape-key";
import { FieldMicrophone } from "../components/voice-field";
import { type MailWaitAsk, troubleOf } from "./mail-wait-store";
import { TaskNeeds } from "./task-needs";
import { said } from "../words";

/* WHAT A ROOM DOES WHEN A MAIL COMES, written or changed. In the look of the window for a scheduled task. */

export function MailWaitWindow({ start, made, roomId, roomName, onSave, onClose }: { start: MailWaitAsk; /** It is there already. */ made: boolean; roomId: string; roomName: string; onSave: (ask: MailWaitAsk) => Promise<void>; onClose: () => void }) {
	const [first] = useState({ name: start.name, from: start.from.join(", "), subject: start.subject, instructions: start.instructions });
	const [now, setNow] = useState(first);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [kept, setKept] = useState(false);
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
	const write = (more: Partial<typeof first>) => { setNow({ ...now, ...more }); setProblem(null); setKept(false); };
	const save = async () => {
		const ask = readMailWait({ ...now, from: now.from.split(/[,;\n]/) });
		if (busy) return;
		if ("problem" in ask) return setProblem(said(ask.problem));
		setBusy(true);
		try {
			await onSave(ask);
			onClose();
		} catch (error) {
			setProblem(troubleOf(error));
			setBusy(false);
		}
	};
	const title = made ? "When a mail comes" : "New task when a mail comes";
	return createPortal(
		<div className="room-settings-overlay sched-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget && !touched && !busy) onClose(); }}>
			<form ref={form} className="sched-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}
				onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } else containTab(event, form.current); }}>
				<header>
					<h2>{title}</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields">
					<label className="sched-field"><span>Name</span><input className="sched-input" type="text" value={now.name} maxLength={MAIL_WAIT_LIMITS.name} autoComplete="off" onChange={(event) => write({ name: event.target.value })} /></label>
					<label className="sched-field"><span>From</span><input className="sched-input" type="text" value={now.from} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="office@school.org, @school.org or a name" onChange={(event) => write({ from: event.target.value })} /></label>
					<label className="sched-field"><span>Words in the subject</span><input className="sched-input" type="text" value={now.subject} maxLength={MAIL_WAIT_LIMITS.subject} autoComplete="off" placeholder="Any" onChange={(event) => write({ subject: event.target.value })} /></label>
					<label className="sched-field">
						<span>Instructions</span>
						<span className="composer sched-box"><span className="composer-box"><textarea ref={words} rows={5} value={now.instructions} maxLength={MAIL_WAIT_LIMITS.instructions} placeholder="What should the room do with the mail?" onChange={(event) => write({ instructions: event.target.value })} /></span></span>
					</label>
					<FieldMicrophone of={words} />
					<TaskWaits prompt={now.instructions} />
					<TaskNeeds mailComes prompt={`mail ${now.instructions}`} roomId={roomId} roomName={roomName} />
					<p className="sched-hint">Looks for new mail every few minutes, while your computer is awake and exxperts is open.</p>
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
