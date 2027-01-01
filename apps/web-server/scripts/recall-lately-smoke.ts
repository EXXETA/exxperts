// In a room with years of chat, what was said lately and what fits best by its words come in turns (recall-lately.ts).
//
//   npx tsx scripts/recall-lately-smoke.ts

import { strict as assert } from "node:assert";
import { buildIndex, search, type SearchDocument, type SearchHit } from "../src/memory-search-index.js";
import { latelyInTurns } from "../src/recall-lately.js";

const year = (y: number, n: number, text: string) => ({ id: `${y}#${n}`, source: "conversation", date: `${y}-03-0${n}`, text }) as unknown as SearchDocument;
// Four older years say the same in more of the question's words than this year does.
const docs = [2022, 2023, 2024, 2025].flatMap((y) => [1, 2, 3].map((n) => year(y, n, `user: The glaze supplier raised the glaze price, order ${y}${n}.`)));
docs.push(year(2026, 1, "user: Our glaze supplier is Corvin now, and his price holds until the order in autumn, as he told us on the phone."));
const hits = search(buildIndex(docs), "glaze supplier price", { limit: docs.length });
assert(hits.findIndex((hit) => hit.doc.id === "2026#1") >= 10, "by its words alone it comes after ten of the older ones, or this proves nothing");
const turns = latelyInTurns(hits);
assert(turns.findIndex((hit) => hit.doc.id === "2026#1") < 6, "this year's is among the first");
assert.equal(turns[1], hits[0] === turns[0] ? hits[1] : hits[0], "the best by its words alone stays in front too");
assert(turns.length === hits.length && new Set(turns).size === hits.length, "each once, none left out");

const oneDay = hits.map((hit) => ({ ...hit, doc: { ...hit.doc, date: "2026-03-01" } }));
assert.deepEqual(latelyInTurns(oneDay), oneDay, "as they came where all is of one time");
const noted: SearchHit[] = [{ doc: { id: "n", source: "note", date: "2019-01-01", text: "The glaze supplier is Corvin." }, score: 9, matched: [] }, ...oneDay];
assert.equal(latelyInTurns(noted)[0]!.doc.id, "n", "a note has no age: what memory holds now holds");
const undated = [{ ...hits[0]!, doc: { ...hits[0]!.doc, date: "" } }, ...oneDay.slice(1)];
assert.equal(latelyInTurns(undated).length, undated.length, "one without a day is kept");
assert.deepEqual(latelyInTurns([]), []);
console.log("recall lately: this year's detail among four older years, the best by words beside it, notes without age");
