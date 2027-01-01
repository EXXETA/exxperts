// When a Memorize or a Review may save on its own, on a shared server with automatic maintenance on
// (web-ui/src/memory-v2-copy.ts): only where nothing in it is for a person to weigh. A note that leaves, one that may
// disagree with memory, an item closed, a conversation dropped, a budget crossed or a run that stopped halfway waits
// for a person. And Save is off only where a save would change nothing.
import assert from "node:assert/strict";
import type { AbsorbRun, AbsorbRunSession, ArchiveRow, ReviewRunChange, ReviewRun, RunBudget, RunDemotion } from "../../web-ui/src/types.js";
import { absorbRunFastPathBlockers, absorbRunNothingToSave, reviewRunFastPathBlockers, reviewRunNothingToSave } from "../../web-ui/src/memory-v2-copy.js";

const AT = "2026-09-13T09:00:00.000Z";
const none = { added: 0, updated: 0, superseded: 0, closed: 0 };
const session = (more: Partial<AbsorbRunSession> = {}): AbsorbRunSession => ({ id: "RC-0007", title: "Nordwind pricing call", date: "2026-07-08", outcome: "folded", attempts: 1, summary: { ...none, added: 2, updated: 1 }, ...more });
const change = (kind: string, more: object = {}) => ({ kind, id: `m-${kind}`, topic: "Pricing", after: "- A note.", ...more }) as NonNullable<AbsorbRunSession["changes"]>[number];
const leaves: ArchiveRow = { id: "m-0031", section: "Deep Memory", topic: "Commercial terms", kind: "fact", saved: "2026-07-08", from: "RC-0007", pinned: false, tokens: 40, text: "- The contract renews annually.", leaving: true, kept: false, instead: false, phase: "after", rank: 0, reason: "" };
const archive = (...entries: ArchiveRow[]): RunDemotion => ({ entries, keepIds: [], keepTopics: [], overageTokens: 0, protectedOpenItems: 0, counts: { leaving: entries.filter((row) => row.leaving).length, kept: entries.filter((row) => row.kept).length, instead: 0 } });
const budget = (more: Partial<RunBudget> = {}): RunBudget => ({ before: 19_000, after: 19_800, budgetTokens: 20_000, savedBudgetTokens: 20_000, overBudgetAfter: false, ceilingTokens: 80_000, ...more });
const stop = (kind: "outage" | "restart") => ({ kind, model: { provider: "openai-compatible", model: "gpt-5.5" }, cause: kind === "restart" ? "restarted" : "not-answering" }) as NonNullable<AbsorbRun["stop"]>;
const candidate = { sourceFingerprint: { algorithm: "sha256", value: "abc" }, estimatedTokens: 19_800 };

const memorize = (more: Partial<AbsorbRun> = {}) => ({ runId: "a1", agentId: "room-1", state: "ready", startedAt: AT, updatedAt: AT, progress: { folded: 1, total: 1 }, sessions: [session()], prepass: { demoted: [] }, budget: budget(), demotion: archive(), candidate, guidance: null, migration: null, warnings: [], ...more }) as AbsorbRun;
const tidied = (kind: ReviewRunChange["kind"]): ReviewRunChange => ({ id: `m-${kind}`, section: "Deep Memory", topic: "Hiring", kind, before: "a", after: "b" });
const review = (more: Partial<ReviewRun> = {}) => ({ runId: "r1", agentId: "room-1", state: "ready", depth: "light", startedAt: AT, updatedAt: AT, progress: { done: 1, total: 1 }, changes: [tidied("shortened"), tidied("moved"), tidied("pinned")], leftAsIs: [], budget: budget(), demotion: archive(), candidate, guidance: null, warnings: [], ...more }) as unknown as ReviewRun;

const changes = (...rows: ReturnType<typeof change>[]) => ({ sessions: [session({ changes: rows })] });
const notTidied = [{ topics: ["Hiring"], reason: "The model could not tidy these notes this time." }];

const savesAlone: Array<[string, string[]]> = [
	["a Memorize that adds and rewords", absorbRunFastPathBlockers(memorize())],
	["one whose rows add, reword and pin", absorbRunFastPathBlockers(memorize(changes(change("added"), change("updated"), change("pinned"))))],
	["one with the engine's own warnings", absorbRunFastPathBlockers(memorize({ warnings: ["no memory has been written"] }))],
	["one whose leaving note the person kept", absorbRunFastPathBlockers(memorize({ demotion: archive({ ...leaves, leaving: false, kept: true }) }))],
	["one that leaves a conversation for next time", absorbRunFastPathBlockers(memorize({ sessions: [session(), session({ id: "RC-0008", outcome: "failed" }), session({ id: "RC-0009", outcome: "pending" })] }))],
	["a Review that shortens, moves and pins", reviewRunFastPathBlockers(review())],
	["one that left a topic as it was", reviewRunFastPathBlockers(review({ leftAsIs: notTidied }))],
];
for (const [what, blockers] of savesAlone) assert.deepEqual(blockers, [], `${what} may save on its own`);

const waits: Array<[string, string[]]> = [
	["a Memorize the model stopped", absorbRunFastPathBlockers(memorize({ stop: stop("outage") }))],
	["one a restart stopped", absorbRunFastPathBlockers(memorize({ stop: stop("restart") }))],
	["one that sends a note to the archive", absorbRunFastPathBlockers(memorize({ demotion: archive(leaves) }))],
	["one that leaves memory over its budget", absorbRunFastPathBlockers(memorize({ budget: budget({ after: 21_000, overBudgetAfter: true }) }))],
	["one with a note against a pinned one", absorbRunFastPathBlockers(memorize(changes(change("added", { beside: "pinned" }))))],
	["one with a note against another", absorbRunFastPathBlockers(memorize(changes(change("added", { beside: "may-disagree" }))))],
	["one where the person chose Replace", absorbRunFastPathBlockers(memorize(changes(change("added", { beside: "pinned", choice: "replace" }))))],
	["one whose note read again may disagree", absorbRunFastPathBlockers(memorize({ rereads: [session({ id: "m-0101", changes: [change("added", { beside: "may-disagree" })] })] }))],
	["one that drops a conversation", absorbRunFastPathBlockers(memorize({ sessions: [session(), session({ id: "RC-0008", outcome: "dropped" })] }))],
	["one that closes an item, by its counts", absorbRunFastPathBlockers(memorize({ sessions: [session({ summary: { ...none, closed: 1 } })] }))],
	["one that closes an item, by its rows", absorbRunFastPathBlockers(memorize(changes(change("closed"))))],
	["a Review the model stopped", reviewRunFastPathBlockers(review({ stop: stop("outage") as ReviewRun["stop"] }))],
	["one that sends a note to the archive for the budget", reviewRunFastPathBlockers(review({ demotion: archive(leaves) }))],
	["one that leaves memory over its budget", reviewRunFastPathBlockers(review({ budget: budget({ after: 21_000, overBudgetAfter: true }) }))],
	...(["archived", "merged", "closed"] as const).map((kind): [string, string[]] => [`one that has a note ${kind}`, reviewRunFastPathBlockers(review({ changes: [tidied(kind)] }))]),
];
for (const [what, blockers] of waits) assert.equal(blockers.length, 1, `${what} waits for a person, for one reason: ${JSON.stringify(blockers)}`);

const unread = { stop: stop("outage"), sessions: [session({ outcome: "pending", summary: none })] };
const save: Array<[string, boolean, boolean]> = [
	["a Memorize that read nothing", absorbRunNothingToSave(memorize(unread)), true],
	["one with a conversation left out", absorbRunNothingToSave(memorize({ ...unread, sessions: [...unread.sessions, session({ id: "RC-0002", outcome: "skipped" })] })), false],
	["one with a note leaving", absorbRunNothingToSave(memorize({ ...unread, demotion: archive(leaves) })), false],
	["one with a budget raised on the card", absorbRunNothingToSave(memorize({ ...unread, budget: budget({ budgetTokens: 24_000 }) })), false],
	["a Review whose every tidy failed", reviewRunNothingToSave(review({ changes: [], leftAsIs: notTidied })), true],
	["one tidied in part", reviewRunNothingToSave(review({ leftAsIs: notTidied })), false],
	["one with a note leaving", reviewRunNothingToSave(review({ changes: [], leftAsIs: notTidied, demotion: archive(leaves) })), false],
	["one with a budget raised on the card", reviewRunNothingToSave(review({ changes: [], leftAsIs: notTidied, budget: budget({ budgetTokens: 30_000 }) })), false],
];
for (const [what, nothing, expected] of save) assert.equal(nothing, expected, `${what} has ${expected ? "nothing" : "something"} to save`);
console.log(`memory-saves-by-itself smoke passed: ${savesAlone.length} may save alone, ${waits.length} wait for a person`);
