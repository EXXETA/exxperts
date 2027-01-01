/**
 * What `read` finds in an item's text, found once for as long as somebody holds the item. A page asks what stands over its
 * answers at each drawing of the chat, and an answer coming in draws it many times a second: read anew each time, the
 * texts of a long chat hold it up. Nothing is kept once the item is gone, and another text is read anew.
 */
export function onceByText<T>(read: (text: string) => T): (item: object, text: string) => T {
	const before = new WeakMap<object, { text: string; found: T }>();
	return (item, text) => {
		const known = before.get(item);
		if (known?.text === text) return known.found;
		const found = read(text);
		before.set(item, { text, found });
		return found;
	};
}
