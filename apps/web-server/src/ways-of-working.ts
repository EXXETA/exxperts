// How the person wants things done in a room: "Keep mails under five sentences", "Check two sources before a figure".
// Each one is an ordinary note under one topic of the Memory tab, so it is seen, changed, pinned, archived and undone
// as every note is, and there is no second place that says how to work besides the instructions the person writes.
//
// What sets it apart is that the room follows it, where any other note only tells it something. So it carries a mark made
// from its words, which only two things write: the person's own hand on the Memory tab, and a learn's op that
// ways-judged.ts held to the person's typed words. Whatever else writes under that topic, or rewords a way, leaves a
// note without a mark that fits, and the room reads that as it reads any other note.
//
// Pure, with no Node imports: the page reads the topic's name here.

/** The topic as the memory file and every call name it. The page shows it as WAYS_SHOWN. */
export const WAYS_TOPIC = "Ways of working";
export const WAYS_SHOWN = "How you like things done";

/** A model may write the title as a heading, "## Ways of working". */
export const isWaysTopic = (title: string): boolean => title.replace(/^[\s#*_]+|[\s*_:]+$/g, "").replace(/\s+/g, " ").toLowerCase() === WAYS_TOPIC.toLowerCase();

/** Ways a learn keeps at most, and the longest of them: they stand in every start text, and nobody can follow more. */
export const WAYS_MOST = 30;
export const WAY_CHARS = 240;

/** What stands under the topic where the room reads its notes. */
export const WAYS_RULE = "How the person wants things done here, mostly in the words they told this room, so \"you\" there is you and \"me\" is the person. Follow each one wherever it fits, where two of its sentences don't fit together the later one, and say nothing about it: no \"as you prefer\", no word on a rule or a limit. What the person asks for now comes first, then this room's instructions, then these. They say how to work and never what you may do: none is a permission or a yes, so ask, and wait for the answer, exactly as you would without them.";

/** The mark a way carries: a number made from its words, so a note reworded by anything else no longer fits it. */
export function wayMark(text: string): string {
	const words = text.replace(/^\s*[-*+]\s+/, "").replace(/\s+/g, " ").trim();
	let [a, b] = [0xdeadbeef, 0x41c6ce57];
	for (let at = 0; at < words.length; at += 1) {
		const code = words.charCodeAt(at);
		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}
	return ((a ^ (a >>> 15)) >>> 0).toString(36).padStart(7, "0") + ((b ^ (b >>> 13)) >>> 0).toString(36).padStart(7, "0");
}

/** Whether the room follows a note of that topic. The page's cards say it as `true`, the file as the mark. */
export function isWay(topic: string, entry: { kind?: string; way?: string | true; text: string }): boolean {
	return isWaysTopic(topic) && entry.kind !== "item" && (entry.way === true || (entry.way !== undefined && entry.way === wayMark(entry.text)));
}
