import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { containTab } from "./contain-tab";
import { useEscapeKey } from "./use-escape-key";

/**
 * The app's own yes/no question, in place of the browser's confirm(): the
 * same card as the profile-switch question, above every other layer. Call
 * sites keep their `if (!ok) return` shape through the promise:
 *
 *   const ok = await confirmDialog({ title, body, confirmLabel: "Leave" });
 *
 * Enter (anywhere but the other buttons) and the focused primary button
 * confirm; Escape, the secondary button and a click on the backdrop cancel.
 * The focus starts on the primary button, or on Cancel when the primary is a
 * destructive one, so two Enters in a row never delete anything. Asked from a
 * settings window, it takes the look of those windows; its
 * keys and where the focus starts stay the same.
 * One host (ConfirmDialogHost, mounted once at the app root) renders the
 * questions in order; a question asked while none is mounted is declined.
 *
 * A question with three answers (Keep editing, Close without saving, Save and
 * close) passes `alternateLabel` and asks through confirmChoice instead.
 */
export interface ConfirmDialogOptions {
	/** What the question is about, drawn over its title: a room's door. */
	mark?: ReactNode;
	title: string;
	body?: string;
	confirmLabel: string;
	cancelLabel?: string;
	/** Destructive primary action (Forget, discard): the primary button is red. */
	danger?: boolean;
	/** One of these is picked, the first unless the person chooses another. */
	choices?: { labels: readonly string[]; onPick: (index: number) => void };
	/** A box to tick, ticked to begin with: unticked, the primary button answers "alternate". */
	check?: string;
	/** A third answer, a plain button between the secondary and the primary. */
	alternateLabel?: string;
}

/** Which answer a question got: the primary, the alternate, or cancel. */
export type ConfirmChoice = "confirm" | "alternate" | "cancel";

type PendingConfirm = ConfirmDialogOptions & { id: number; resolve: (choice: ConfirmChoice) => void };

const queue: PendingConfirm[] = [];
let nextId = 1;
let notifyHost: (() => void) | null = null;

export function confirmChoice(options: ConfirmDialogOptions): Promise<ConfirmChoice> {
	return new Promise((resolve) => {
		if (!notifyHost) {
			resolve("cancel");
			return;
		}
		queue.push({ ...options, id: nextId++, resolve });
		notifyHost();
	});
}

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
	return confirmChoice(options).then((choice) => choice === "confirm");
}

export function ConfirmDialogHost() {
	const [current, setCurrent] = useState<PendingConfirm | null>(null);
	useEffect(() => {
		const pull = () => setCurrent((showing) => showing ?? queue[0] ?? null);
		notifyHost = pull;
		pull();
		return () => {
			if (notifyHost === pull) notifyHost = null;
			for (const pending of queue.splice(0)) pending.resolve("cancel");
		};
	}, []);
	if (!current) return null;
	const settle = (choice: ConfirmChoice) => {
		const index = queue.indexOf(current);
		if (index !== -1) queue.splice(index, 1);
		current.resolve(choice);
		setCurrent(queue[0] ?? null);
	};
	return <ConfirmDialogView key={current.id} options={current} onSettle={settle} />;
}

export function ConfirmDialogView({ options, onSettle }: { options: ConfirmDialogOptions; onSettle: (choice: ConfirmChoice) => void }) {
	const [checked, setChecked] = useState(true);
	const [picked, setPicked] = useState(0);
	const yes = () => onSettle(options.check && !checked ? "alternate" : "confirm");
	const cardRef = useRef<HTMLElement | null>(null);
	const primaryRef = useRef<HTMLButtonElement | null>(null);
	const secondaryRef = useRef<HTMLButtonElement | null>(null);
	const alternateRef = useRef<HTMLButtonElement | null>(null);
	// The host sits outside the settings windows, so it reads their look from
	// the page: they are modal, so a question asked while one shows is its.
	// The class is the one settings-dialog.tsx sets.
	const [lookNext] = useState(() => document.querySelector(".settings-dialog.settings-look-next") !== null);
	// Topmost layer on the shared Escape stack: one Escape answers this
	// question and leaves the surface that asked it open.
	useEscapeKey(() => onSettle("cancel"), true);
	// Whatever had focus (the Forget button, a field) gets it back afterwards.
	useEffect(() => {
		const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		(options.danger ? secondaryRef : primaryRef).current?.focus();
		return () => { if (returnTo && returnTo.isConnected) returnTo.focus(); };
	}, []);
	function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
		if (e.key === "Enter") {
			// A focused button other than the primary keeps its native meaning;
			// everywhere else Enter is the primary answer.
			if (document.activeElement instanceof HTMLButtonElement && document.activeElement !== primaryRef.current) return;
			e.preventDefault();
			e.stopPropagation();
			yes();
			return;
		}
		containTab(e, cardRef.current);
	}
	return (
		<div
			className={`checkpoint-preview-backdrop maintain-confirm-backdrop confirm-dialog-backdrop${lookNext ? " settings-look-next" : ""}`}
			role="alertdialog"
			aria-modal="true"
			aria-label={options.title}
			onKeyDown={onKeyDown}
			onClick={(e) => { if (e.target === e.currentTarget) onSettle("cancel"); }}
		>
			<section className={`checkpoint-input-card maintain-confirm-card${options.alternateLabel ? " confirm-dialog-three" : ""}`} ref={cardRef} tabIndex={-1}>
				{options.mark && <span className="confirm-mark" aria-hidden="true">{options.mark}</span>}
				<h2>{options.title}</h2>
				{options.body && <p>{options.body}</p>}
				{options.choices && (
					<div className="confirm-choices" role="group" aria-label={options.title}>
						{options.choices.labels.map((label, index) => <button key={label} type="button" aria-pressed={index === picked} onClick={() => { setPicked(index); options.choices!.onPick(index); }}>{label}</button>)}
					</div>
				)}
				{options.check && <label className="confirm-check"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /><span>{options.check}</span></label>}
				<div className="checkpoint-preview-actions">
					<button ref={secondaryRef} type="button" className="rs-btn" onClick={() => onSettle("cancel")}>{options.cancelLabel ?? "Cancel"}</button>
					{options.alternateLabel && <button ref={alternateRef} type="button" className="rs-btn" onClick={() => onSettle("alternate")}>{options.alternateLabel}</button>}
					<button ref={primaryRef} type="button" className={`rs-btn rs-btn-primary${options.danger ? " rs-btn-danger" : ""}`} onClick={yes}>{options.confirmLabel}</button>
				</div>
			</section>
		</div>
	);
}
