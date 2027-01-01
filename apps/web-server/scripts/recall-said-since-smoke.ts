// A search that finds what the person once said shows what they said about the same later (recall-said-since.ts).
//
//   npx tsx scripts/recall-said-since-smoke.ts

import { strict as assert } from "node:assert";
import { buildIndex, search, type SearchDocument } from "../src/memory-search-index.js";
import { ownWordsBeside, ownWordsOf } from "../src/recall-own-words.js";
import { leaveOutForgotten } from "../src/recall-forgotten.js";

const chat = (id: number, date: string, text: string) => ({ id: `segment-1#${id}@c`, source: "conversation", date, text, meta: { began: Date.parse(date) } }) as unknown as SearchDocument;
const OLD = "Dana Meier at Kolb Glazes is our contact there, extension 214.";
const NEW = "Dana Meier has a new extension at Kolb: 241.";
const docs = [
	chat(1, "2026-04-20", `user: ${OLD}\nassistant: Thanks.`),
	chat(2, "2026-05-02", "user: Dana Meier sent the Kolb samples, they look dull.\nassistant: A pity."),
	chat(3, "2026-06-25", `user: What's 62 times 3?\nassistant: 186.\nuser: ${NEW}\nassistant: Alright.`),
	chat(4, "2026-07-01", "user: Dana from the evening course wants to learn throwing.\nassistant: Lovely."),
];
const own = buildIndex(docs.flatMap((doc) => doc.text.split("\n").filter((line) => line.startsWith("user: ")).flatMap((line) => ownWordsOf(line.slice(6))).map((text) => ({ ...doc, text }))));
const index = buildIndex(docs);
const shown = (query: string, filters = {}, forgotten: Parameters<typeof leaveOutForgotten>[1] = []) => {
	const still = (doc: SearchDocument) => leaveOutForgotten([{ doc, score: 0, matched: [] }], forgotten, [], "", docs)[0]?.doc ?? null;
	const matched = leaveOutForgotten(search(index, query, { filters, limit: docs.length }), forgotten, [], query, docs);
	return ownWordsBeside(matched, own, query, filters, 1, docs, still).map((doc) => doc.text).join("\n");
};

const query = "glazes company contact there";
assert(!search(index, query, { limit: 9 }).some((hit) => hit.doc.text.includes("241")), "the question's words don't find the new number, or this proves nothing");
assert(shown(query).includes(NEW) && !shown(query).includes("62 times"), `the newest that names the same two comes along, and nothing beside it, got ${shown(query)}`);
assert(!shown(query).includes("evening course"), "one that shares a single name is somebody else");
assert(!shown(query, { until: "2026-05-01" }).includes("241"), "a search of a time of its own keeps to it");
assert(!shown("birthday present").includes("241"), "what no found words name brings nothing");
const at = Date.parse("2026-08-01");
assert(!shown(query, {}, [{ text: NEW, at }, { text: "Dana Meier's extension at Kolb is 241", at, from: "said" }]).includes("241"), "what the person had the room forget doesn't come back this way");
console.log("recall said since: the new number beside the old one, and nothing forgotten");
