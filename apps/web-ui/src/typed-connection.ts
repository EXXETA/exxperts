import { completeAddress, looksLikeAddress } from "../../web-server/src/typed-address";
import { apiKeyOwner } from "./api-key-owner";

/**
 * What a person puts into the one field that takes a company's key or
 * somebody's address, read as it is typed and as a whole note is pasted.
 */

/** Whether what is typed so far is on its way to an address, so it is shown in the open and asks for a key beside it. Keys have capitals, or no dot, colon or slash. */
export function isBecomingAddress(text: string): boolean {
	const typed = text.trim();
	return looksLikeAddress(typed) || /^https?:/i.test(typed) || (typed.length < 80 && !/[A-Z\s]/.test(typed) && /^(?:localhost$|\d{1,3}\.|[a-z\d-]+(?:\.[a-z\d-]+)*[.:/])/.test(typed));
}

const bare = (word: string) => word.replace(/^[("'`<[]+|[)"'`>\],;.!]+$/g, "");

/** The words of a pasted text. "Key:abc" is two; "http://…" and "localhost:8080" are one. */
function wordsOf(text: string): Array<{ said: string; bare: string }> {
	return text.trim().split(/\s+/).flatMap((word) => {
		const label = /^(address|url|server|key|token|password)[:=](.+)$/i.exec(word);
		return label ? [`${label[1]}:`, label[2]!] : [word];
	}).map((word) => ({ said: word, bare: bare(word) }));
}

/** The word after "key", "token" or "password", else the only one that looks like a key; "" where that is left open. */
function keyAmong(words: ReturnType<typeof wordsOf>): string {
	const isKey = (word: string) => apiKeyOwner(word) !== null || /^(?=.*\d)(?=.*[a-z])[\w.~+/=-]{8,}$/i.test(word) || /^sk-\S{4,}$/.test(word);
	const label = words.findIndex((word, index) => /^(?:api-?)?(?:key|token|password)[:=]?$/i.test(word.said) && (/[:=]$/.test(word.said) || isKey(words[index + 1]?.bare ?? "")));
	const labelled = label >= 0 ? words[label + 1]?.bare ?? "" : "";
	const candidates = words.filter((word) => isKey(word.bare));
	return labelled || (candidates.length === 1 ? candidates[0]!.bare : "");
}

function addressAmong(words: ReturnType<typeof wordsOf>): ReturnType<typeof wordsOf>[number] | undefined {
	return words.find((word) => /^https?:\/\/./i.test(word.bare)) ?? words.find((word) => looksLikeAddress(word.bare) && /[\d:/]/.test(word.bare)) ?? words.find((word) => looksLikeAddress(word.bare));
}

/**
 * The address and the key in a note such as "Address: http://… Key: abc-123".
 * Null when the text is a single word, or holds no address. The key is "" where
 * the note leaves it open.
 */
export function readConnectionNote(text: string): { address: string; key: string } | null {
	const words = wordsOf(text);
	const at = words.length < 2 ? undefined : addressAmong(words);
	return at ? { address: at.bare, key: keyAmong(words.filter((word) => word !== at)) } : null;
}

/** The key alone, for a field that takes nothing else. Null when the text is a single word, or names no key. */
export function readKeyInNote(text: string): string | null {
	const words = wordsOf(text);
	if (words.length < 2) return null;
	const at = addressAmong(words);
	return keyAmong(words.filter((word) => word !== at)) || null;
}

/** Whether two addresses are one AI's: the "/v1" at the end is left off or added, and it answers at both. */
export function isSameAddress(a: string, b: string): boolean {
	const plain = (address: string) => completeAddress(address).replace(/\/+$/, "").replace(/\/v1$/, "");
	return plain(a) === plain(b);
}
