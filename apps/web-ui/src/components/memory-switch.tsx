import { useId } from "react";
import { MEMORY_OFF_LINE, MEMORY_ON_HOVER, MEMORY_SWITCH_LABEL, MEMORY_SWITCH_OFF_LABEL, MEMORY_PAUSED, MEMORY_PAUSED_FIX, MEMORY_SIGN_IN_ON_THE_COMPUTER } from "../memory-surface-copy";

export type MemorySwitchProps = {
	/** Null until the room has said. */
	on: boolean | null;
	/** Why it can't be moved now (the room is answering, a view-only device), or none. */
	disabledReason?: string;
	/** A reason that lasts (a view-only device), said beside the switch as well: a phone has no hover. */
	note?: string;
	/**
	 * On, while the chat's model can't make notes now: what fixes it, and the button's way there, or none where the fix
	 * is on screen already; or a sign-in this device can't make (a paired phone), said with no button.
	 */
	paused?: { fix: keyof typeof MEMORY_PAUSED_FIX; onFix?: () => void } | "sign-in-on-the-computer";
	onToggle: (next: boolean) => void;
};

/**
 * The Memory switch: under the message box on wider screens, in the model's
 * panel on a phone. On, it reads "Learning", or "Learning paused" with the button
 * that fixes why the chat's model can't make notes; on or off, it says what that
 * means in the switch's own description; paused, the button or note says it.
 */
export function MemorySwitch({ on, disabledReason, note, paused, onToggle }: MemorySwitchProps) {
	const promiseId = useId();
	const noteId = useId();
	// Unread, it claims neither on nor off.
	const label = on === false ? MEMORY_SWITCH_OFF_LABEL : on && paused ? MEMORY_PAUSED : MEMORY_SWITCH_LABEL;
	const means = on === false ? MEMORY_OFF_LINE : on && !paused ? MEMORY_ON_HOVER : undefined;
	return (
		<span className="memory-switch-row">
		<label className={on === true && paused ? "memory-switch memory-switch-paused" : "memory-switch"} title={disabledReason ?? means}>
			<input
				className="workspaces-tool-switch memory-switch-toggle"
				type="checkbox"
				role="switch"
				aria-label={MEMORY_SWITCH_LABEL}
				aria-describedby={[means ? promiseId : null, note ? noteId : null].filter(Boolean).join(" ") || undefined}
				checked={on === true}
				disabled={on === null || disabledReason !== undefined}
				onChange={(event) => onToggle(event.target.checked)}
			/>
			<span className="memory-switch-label">{label}</span>
			{means && <span id={promiseId} className="sr-only">{means}</span>}
		</label>
		{on === true && paused === "sign-in-on-the-computer" && <span className="memory-switch-note">{MEMORY_SIGN_IN_ON_THE_COMPUTER}</span>}
		{on === true && paused && paused !== "sign-in-on-the-computer" && paused.onFix && (
			<button type="button" className="memory-switch-fix" onClick={paused.onFix}>
				{MEMORY_PAUSED_FIX[paused.fix]}
			</button>
		)}
		{note && <span id={noteId} className="memory-switch-note">{note}</span>}
		</span>
	);
}
