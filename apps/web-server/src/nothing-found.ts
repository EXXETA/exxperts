// What a look at a text found nothing in, for the next time the same text comes by.
//
// Every learn reads the whole chat, and put each message of it to all the patterns for secrets and for asks to forget
// again: in a room with a year of chat that was most of a learn's own work. A message's words don't change, and in nearly
// all of them there is nothing to find. Only that is kept, as a fingerprint made with this process's own random key,
// never a word: a message that is forgotten or deleted leaves nothing here to read. Where something was found, the look
// is taken again each time.

import crypto from "node:crypto";

const KEY = crypto.randomBytes(32);
/** Years of chat in many rooms; then it begins anew. */
const MOST = 100_000;

/** `look` with its "nothing here" kept: true for a text it once found nothing in, without looking again. */
export function nothingFoundIn(look: (text: string) => boolean): (text: string) => boolean {
	const clean = new Set<string>();
	return (text) => {
		const print = crypto.createHmac("sha256", KEY).update(text).digest("base64");
		if (clean.has(print)) return true;
		if (look(text)) return false;
		if (clean.size >= MOST) clean.clear();
		clean.add(print);
		return true;
	};
}
