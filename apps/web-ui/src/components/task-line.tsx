import type { ReactNode, Ref } from "react";
import { appRouteHash } from "../app-route";
import { ClockIcon } from "./icons";
import { LineUndo } from "./memory-line";

/* WHAT IS DONE WITH A TASK, A REMINDER OR A NEW ROOM, said as a learned note is: one quiet line in the middle of the chat. A
   press on it opens the thing itself, where it is changed and deleted. A card stands only where a press is needed. */

export function TaskLine({ at, label, made = false, sign, opens, undo, busy = false, children, said }: { at?: Ref<HTMLElement>; /** Its name for who doesn't see it. */ label: string; /** It is made or changed, and holds. */ made?: boolean; sign?: ReactNode; /** The words. */ said: ReactNode; /** What a press does; without it the line is its words alone. */ opens?: () => void; /** Only where what a press opens has no way back. */ undo?: () => void; busy?: boolean; children?: ReactNode }) {
	const words = <span className="memory-line-words is-whole"><span className="memory-line-sign" aria-hidden="true">{sign ?? <ClockIcon size={15} />}</span>{said}</span>;
	return (
		<section ref={at} className="learned-lines quiet-line task-line" aria-label={label} data-made={made ? "" : undefined}>
			<div className="learned-line learned-note">
				<div className="learned-note-row" role="status">
					{opens ? <button type="button" className="learned-line-head" onClick={opens}>{words}</button> : <span className="learned-line-head">{words}</span>}
					{undo && <LineUndo about={label} busy={busy} onUndo={undo} />}
				</div>
				{children}
			</div>
		</section>
	);
}

/** A task by its name and when it comes. */
export const named = (name: string, when = ""): ReactNode => <><b>{name}</b>{when && `, ${when}`}</>;

/** A wait for a mail or a file has its place among all tasks. */
export const openScheduled = (): void => { window.location.hash = appRouteHash({ screen: "scheduled" }); };
