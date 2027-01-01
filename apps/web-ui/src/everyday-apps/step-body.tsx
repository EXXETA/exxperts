import type { ReactNode } from "react";
import { formatAbsoluteTime } from "../message-time";
import type { ChatItem } from "../types";
import { EverydayCall, EverydayWho } from "./call-parts";
import { everydayAnswerShown, everydayStepOf } from "./step-words";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** An everyday app's step, opened: the letter or the change as the question showed it, and what became of it. A look shows only what it found. `answered`: what came back, where the row doesn't say it already. */
export function EverydayStepBody({ item, answered, result }: { item: ToolItem; answered: string; result: (text: string) => ReactNode }) {
	const step = everydayStepOf(item);
	if (!step) return null;
	const done = item.status === "done";
	const back = answered ? everydayAnswerShown(answered) : "";
	return (
		<div className="wk-out everyday-step">
			{step.parts && (
				<>
					{done && <p className="everyday-step-when">{step.tool === "send_mail" ? "Sent" : "Done"}{step.at !== undefined && <>, <time dateTime={new Date(step.at).toISOString()}>{formatAbsoluteTime(step.at)}</time></>}{step.changed && <>. {"You changed it first."}</>}</p>}
					<EverydayWho parts={step.parts} done={done} />
					<EverydayCall parts={step.parts} />
				</>
			)}
			{back && result(back)}
		</div>
	);
}
