// The page's earlier messages (apps/web-ui/src/earlier-parts.ts): after a reconnect the page keeps the parts it holds
// only when they run without a gap up to the newest closed part, and otherwise asks for them again from the newest; a
// reply to an ask made before that, or before the conversation was left and opened again, is not taken, and replies
// merge the same in either order.
//
// Run, from apps/web-server:
//   npx --no tsx scripts/earlier-parts-smoke.ts
const { earlierAfterReconnect } = await import(new URL("../../web-ui/src/earlier-parts.ts", import.meta.url).href);

const failures: string[] = [];
const part = (seq: number) => ({ seq, items: [] });
const held = (seqs: number[], oldest: number | null, more: boolean) => ({ key: "room\0chat", parts: seqs.map(part), oldest, more, generation: 0 });
/** Asked again from the newest, with a generation the page never gave before. */
const isFresh = (answer: { generation: number }, now: { generation: number }) => answer.generation !== now.generation && JSON.stringify({ ...answer, generation: 0 }) === JSON.stringify({ key: "room\0chat", parts: [], oldest: null, more: true, generation: 0 });
const cases: Array<[string, ReturnType<typeof held>, number, "keep" | "again"]> = [
	["every part from the first up to the newest held", held([1, 2, 3], 1, false), 3, "keep"],
	["the newest parts held, more still to ask for below them", held([2, 3], 2, true), 3, "keep"],
	["nothing closed while away", held([1], 1, false), 1, "keep"],
	["a part closed while away, the newest not held", held([1], 1, false), 2, "again"],
	["a part closed while away and a newer one taken before the catch-up answered: part 2 missing", held([1, 3], 1, false), 3, "again"],
	["the same, the catch-up answering with the part missing", held([1, 3], 1, false), 2, "again"],
];
for (const [name, now, newest, expected] of cases) {
	const answer = earlierAfterReconnect(now, newest);
	const got = answer === null ? "keep" : isFresh(answer, now) ? "again" : `other ${JSON.stringify(answer)}`;
	if (got === expected) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: ${got}, expected ${expected}`);
		failures.push(name);
	}
}
// A reply to an ask made before a reconnect asked again from the newest belongs to nothing the page holds now, even
// when the ask was itself for the newest; a reply to an ask the page still waits on is taken.
const { earlierReplyStillWanted } = await import(new URL("../../web-ui/src/earlier-parts.ts", import.meta.url).href);
const replies: Array<[string, boolean]> = [];
{
	const askedFirst = held([], null, true);
	const reset = earlierAfterReconnect(held([1, 3], 1, false), 3)!;
	replies.push(["a first-page reply asked before the reconnect's reset is not taken", earlierReplyStillWanted(reset, askedFirst) === false]);
	replies.push(["a reply asked after the reset is taken", earlierReplyStillWanted(reset, reset) === true]);
	const page = held([3], 3, true);
	replies.push(["a reply to the ask the page still waits on is taken", earlierReplyStillWanted(page, page) === true]);
	replies.push(["a reply for another conversation is not taken", earlierReplyStillWanted({ ...page, key: "room\0other" }, page) === false]);
}
// Leaving a conversation and opening it again starts it afresh: a reply asked under the earlier opening, even one at
// the same place with no reconnect between, is not taken, and the new opening's own is.
const { freshEarlier } = await import(new URL("../../web-ui/src/earlier-parts.ts", import.meta.url).href);
{
	const first = freshEarlier("room\0chat");
	const askedBefore = { ...first, parts: [part(5), part(4), part(3)], oldest: 3 };
	const reopened = freshEarlier("room\0chat");
	replies.push(["a reply asked before the conversation was opened again is not taken", earlierReplyStillWanted(reopened, askedBefore) === false]);
	replies.push(["the reopened conversation's own reply is taken", earlierReplyStillWanted(reopened, reopened) === true]);
	const afterReconnect = earlierAfterReconnect({ ...reopened, parts: [part(1), part(3)], oldest: 1, more: false }, 3)!;
	replies.push(["each start, an opening or a reconnect's, has a generation never given before", new Set([first.generation, reopened.generation, afterReconnect.generation]).size === 3]);
}
// An item a cut left in the chat's own part and in the conversation shows once; an earlier conversation's item keeps its
// place above, though one here has the same id.
const { earlierItemsShown } = await import(new URL("../../web-ui/src/earlier-parts.ts", import.meta.url).href);
{
	const items = [{ kind: "user", id: "u1", text: "Earlier." }, { kind: "tool", id: "tool-call_0", name: "calendar", args: {}, status: "ok" }];
	const live = new Set(["tool-call_0"]);
	const shown = (extra: object) => earlierItemsShown({ seq: 1, items, ...extra }, live).map((item: { id: string }) => item.id).join(" ");
	replies.push(["an item the chat's own part and the conversation both hold shows once", shown({}) === "u1"]);
	replies.push(["an earlier conversation's item shows, though one here has the same id", shown({ adopted: true }) === "u1 tool-call_0"]);
}
// The scroll-back ask and the ask for a part that just closed land through one merge, in either order.
const { earlierWithReply } = await import(new URL("../../web-ui/src/earlier-parts.ts", import.meta.url).href);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
{
	const before = held([], null, true);
	const reset = earlierAfterReconnect(held([1], 1, false), 2)!;
	replies.push(["a closed part's reply asked before the reconnect's reset is not taken", same(earlierWithReply(reset, before, part(1), false), reset)]);
	replies.push(["the reset's own first-page reply is taken, with more to ask for below it", same(earlierWithReply(reset, reset, part(2), true), { ...reset, parts: [part(2)], oldest: 2, more: true })]);
	const whole = { ...before, parts: [part(1), part(2)], oldest: 1, more: false };
	const closedFirst = earlierWithReply(earlierWithReply(before, before, part(2), true), before, part(1), false);
	replies.push(["a part that just closed, then the scroll-back reply for the part below it: both held, nothing more below", same(closedFirst, whole)]);
	const scrollFirst = earlierWithReply(earlierWithReply(before, before, part(1), false), before, part(2), true);
	replies.push(["the same two replies the other way round", same(scrollFirst, whole)]);
	const twoHeld = held([1, 2], 1, true);
	replies.push(["\"none older\" below a part that is no longer the lowest changes nothing", same(earlierWithReply(twoHeld, held([2], 2, true), null, false), twoHeld)]);
	replies.push(["\"none older\" below the lowest part held ends the asking", same(earlierWithReply(twoHeld, twoHeld, null, false), { ...twoHeld, more: false })]);
	replies.push(["a part already held changes nothing", same(earlierWithReply(twoHeld, twoHeld, part(1), false), twoHeld)]);
}
for (const [name, ok] of replies) {
	if (ok) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}`);
		failures.push(name);
	}
}
if (failures.length) {
	console.log(`earlier-parts-smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("earlier-parts-smoke: ok");
