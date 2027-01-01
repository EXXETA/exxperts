import { fetchJson } from "../api";
import type { ChatItem } from "../types";
import { partHeard } from "./answer-aloud";

/** So little was said that the first question says it all. */
const SHORT = 25;

/** What came of a call, in a line by the room's AI; null where the call's own words do. `said`: its messages. */
export async function titleOfCall(roomId: string, said: readonly ChatItem[], model: { provider: string; model: string }): Promise<string | null> {
	const words = said.flatMap((item) => {
		if (item.kind !== "user" && item.kind !== "assistant") return [];
		// What was only for reading stands in the chat by itself.
		return [{ mine: item.kind === "user", text: item.kind === "assistant" ? partHeard(item.text) : item.text }];
	});
	if (words.filter((one) => one.mine).length < 2 && words.reduce((sum, one) => sum + one.text.split(/\s+/).length, 0) < SHORT) return null;
	return (await fetchJson<{ title: string | null }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/call-title`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ said: words, model }) })).title;
}
