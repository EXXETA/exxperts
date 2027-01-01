/**
 * A table looked up by a word someone else chose, such as the tool an AI calls or a tag in a text: only what stands in it
 * is found, never what every object has. A step called "__proto__" stopped the whole page, and "<constructor>" in a
 * text was taken for a tag.
 */
export const byName = <T>(table: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, table);

const says = (value: unknown): boolean => typeof value !== "object" || value === null || (!Object.hasOwn(value, "toString") && !Object.hasOwn(value, "valueOf") && Object.values(value).every(says));
/**
 * What an AI gives a step, without the parts no word can be made of. It can put an object with a "toString" of its own
 * where a path belongs, and writing that one out took the whole chat off the screen each time the room was opened.
 */
export function wordable(given: unknown): Record<string, any> {
	if (!given || typeof given !== "object") return {};
	try { return says(given) ? given as Record<string, any> : Object.fromEntries(Object.entries(given).filter(([key, value]) => key !== "toString" && key !== "valueOf" && says(value))); } catch { return {}; }
}
