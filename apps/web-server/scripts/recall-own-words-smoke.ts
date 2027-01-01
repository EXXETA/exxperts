// What a person said in passing is found beside the long texts of the same chats (recall-own-words.ts).
//
//   npx tsx scripts/recall-own-words-smoke.ts

import { strict as assert } from "node:assert";
import { buildIndex, search, type SearchDocument } from "../src/memory-search-index.js";
import { ownWordsBeside, ownWordsOf } from "../src/recall-own-words.js";
import { forgottenIn, leaveOutForgotten } from "../src/recall-forgotten.js";

const paste = (n: number) => `This agreement with number ${n} covers the delivery of plates to the hotel. ${"The supplier states the delivery date, the order, the price and the reason for any later delivery in writing. ".repeat(9)}Signed in two copies.`;
assert.deepEqual(ownWordsOf("Their floor isn't done."), ["Their floor isn't done."]);
assert.deepEqual(ownWordsOf(`Seeblick wants this signed. ${paste(1)} What do you think?`), ["Seeblick wants this signed.", "This agreement with number 1 covers the delivery of plates to the hotel.", "Signed in two copies.", "What do you think?"], "of a long message the start and the end");
assert.deepEqual(ownWordsOf("x".repeat(900)), [], "one endless word is nobody's sentence");
assert.deepEqual(ownWordsOf("  "), []);

const said = "The Seeblick moved the delivery to 28 March, their floor isn't done.";
const texts = [
	...Array.from({ length: 30 }, (_, n) => `user: ${paste(n)}\nassistant: The delivery of the order is late for a reason you should ask for in writing.`),
	`user: Tell me a joke about trains.\nassistant: It cracked in the kiln.\nuser: ${said}\nassistant: Good to know. ${"I would plan the kiln around it. ".repeat(20)}\nuser: Split 64 francs between three people.\nassistant: 21.35 each.`,
];
const docs = texts.map((text, at) => ({ id: `segment-1#${at + 1}@c`, source: "conversation", date: "2026-02-06", text, meta: { began: at + 1 } })) as unknown as SearchDocument[];
const index = buildIndex(docs);
const own = buildIndex(docs.flatMap((doc) => doc.text.split(/\n(?=(?:user|assistant): )/).filter((part) => part.startsWith("user: ")).flatMap((part) => ownWordsOf(part.slice(6))).map((text) => ({ ...doc, text }))));
const query = "hotel order delivery later date price reason why";
const matched = search(index, query, { limit: docs.length });
assert(!matched.slice(0, 10).some((hit) => hit.doc.text.includes(said)), "the pastes push the sentence out of the ranking, or this proves nothing");
const beside = ownWordsBeside(matched, own, query, {}, 10, docs);
const found = beside.find((doc) => doc.text.includes(said));
assert(found && found.text.startsWith(`user: ${said}\nassistant: Good to know.`) && found.text.endsWith("…") && found.text.length < 420 && !found.text.includes("joke"), `it comes with the start of its answer, and nothing beside it, got ${found?.text}`);
assert(beside.length <= 15 && new Set(beside.map((doc) => doc.id)).size === beside.length && !beside.some((doc) => matched.slice(0, 10).some((hit) => hit.doc.id === doc.id)), "one for each place that isn't there already, half as many again at most");

// What they had the room forget is not found this way either; what a later ask may mean stands with the ask.
const after = (typed: string) => {
	const forgotten = forgottenIn([{ role: "user", content: typed, timestamp: 99 }, { role: "assistant", content: "Sure.", stopReason: "stop" }], { over: true });
	return ownWordsBeside(leaveOutForgotten(matched, forgotten, [], query, docs), own, query, {}, 10, docs).map((doc) => doc.text).join("\n");
};
assert(!after("Forget the Seeblick floor.").includes("floor isn't done"), "a forgotten sentence stays out");
assert(after("Forget the Seeblick floor, we deliver to the shed.").includes("The user wrote later:"), "one that may be a choice keeps the word on it");
console.log("recall-own-words smoke: PASS");
