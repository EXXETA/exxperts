import { useState } from "react";
import { taskWaysOn } from "../task-ways";
import type { PersistentRoomBackgroundRunView } from "../types";
import { WayOnButton } from "./ways-on-buttons";

/** What gets a task on whose AI didn't answer (task-ways.ts). Nothing where it runs again by itself and no other AI is there. */
export function TaskWaysOn({ roomId, jobId, run, onAgain }: { roomId: string; jobId: string; run: PersistentRoomBackgroundRunView; onAgain: () => void }) {
	const [problem, setProblem] = useState<string | null>(null);
	const ways = taskWaysOn(roomId, jobId, run, () => { setProblem(null); onAgain(); }, setProblem);
	if (!ways.main && !ways.other) return null;
	return (
		<div className="task-ways">
			{/* Several tasks may stand here at once, and a page has one main button: each row's are plain, the first the one to press. */}
			{ways.main && <WayOnButton way={ways.main} />}
			{ways.other && <WayOnButton way={ways.other} />}
			{ways.note && <span className="ways-on-note">{ways.note}</span>}
			{problem && <span className="task-problem" role="alert">{problem}</span>}
		</div>
	);
}
