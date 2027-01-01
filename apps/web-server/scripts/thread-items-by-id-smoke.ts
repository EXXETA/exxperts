import { withAnswersKept, applyCuts, cutAnswerPart, isShared, itemsAsShown, keyOfId, landTurnItems, legacyInsertIndex, mergeSaveById, pickAnswerPart, readRemovedIds, readShownPrompt, readTurnKey, REMOVED_IDS_CAP, SERVER_ID_FORMS, storedFailureOwner, type ThreadItem, type TurnPlace, withFailureLinesOf } from "../src/thread-items-by-id.js";
import { STOP_CUT_ANSWER_FIRST, STOP_CUT_ANSWER_SENTENCE } from "../src/turn-ended-by.js";
import { createTurnStepLog, withFrameIds } from "../src/persistent-room-turn-steps.js";
import { createTurnFrameCoalescer } from "../src/turn-frame-coalescer.js";
import { createWebClientEventProjector } from "../src/web-client-event-projection.js";

// The rules for items the page and the server name alike, without a server:
// the checks on what a page sends, the landing by id, the merge of a save by
// id, the pick rule for a stopped part, the old merge's limit in a mixed
// thread, the accepted cuts, and the keyed step log (parts, ids, echo,
// order).

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const ids = (items: readonly unknown[]): string => items.map((item: any) => item.id).join(",");
const byId = (items: readonly unknown[], id: string): any => items.find((item: any) => item.id === id);
const failed: string[] = [];
function row(name: string, run: () => void): void {
	try {
		run();
		console.log(`ok ${name}`);
	} catch (error) {
		failed.push(`${name}: ${(error as Error).message}`);
		console.log(`FAIL ${name}: ${(error as Error).message}`);
	}
}

const q = (id: string, text: string): ThreadItem => ({ kind: "user", id, text, ts: 1 });
const a = (id: string, text: string, extra: ThreadItem = {}): ThreadItem => ({ kind: "assistant", id, text, streaming: false, ts: 2, ...extra });
const step = (id: string, status: string, result?: string, extra: ThreadItem = {}): ThreadItem => ({ kind: "tool", id, name: "bash", args: { command: "ls" }, status, ...(result !== undefined ? { result } : {}), ...extra });
const took = (id: string, text: string): ThreadItem => ({ kind: "user", id, text, ts: 3, steered: true });
const none = new Set<string>();
const always = () => true;
const place = (key: string, recentKeys: string[], startAnchorId: string | null | undefined = undefined, continued = false): TurnPlace => ({ key, continued, startAnchorId, recentKeys });

// --- What a page sends, checked where it enters.
row("limits: a turn key is letters, digits and _ up to 80, no hyphen", () => {
	assert(readTurnKey("m1abc_2") === "m1abc_2", "a plain key is taken");
	for (const bad of ["m1-a", "", "x".repeat(81), 12, null, "m1 a", "m1.a"]) assert(readTurnKey(bad) === undefined, `refused: ${JSON.stringify(bad)}`);
	assert(readTurnKey("x".repeat(80)) !== undefined, "80 characters are taken");
});
row("limits: server-named ids read back to their key; page ids are not shared", () => {
	assert(keyOfId("k1-a2") === "k1" && keyOfId("k1-t3") === "k1" && keyOfId("k1-p1") === "k1" && keyOfId("k1-partial") === "k1" && keyOfId("k1-failure") === "k1" && keyOfId("k1-declined-2") === "k1", "every server form has its key");
	assert(keyOfId("k1") === undefined && keyOfId("k1-x") === undefined && keyOfId("k1-a") === undefined, "other forms have none");
	assert(isShared({ id: "k1-a1" }) && isShared({ id: "x", landed: true }), "a server form or the mark is shared");
	assert(!isShared({ id: "detached-assistant-turn_1" }) && !isShared({ id: "m1abc" }) && !isShared(null), "old landings and page ids are not");
});
row("limits: removed ids are checked one by one and capped", () => {
	const raw = ["k1", "k1-a1", 7, "", "with space", "x".repeat(201), "k1", ...Array.from({ length: 300 }, (_, n) => `r${n}`)];
	const read = readRemovedIds(raw);
	assert(read[0] === "k1" && read[1] === "k1-a1" && read[2] === "r0", `bad entries dropped alone and repeats once, got ${read.slice(0, 3)}`);
	assert(read.length === REMOVED_IDS_CAP, `capped at ${REMOVED_IDS_CAP}, got ${read.length}`);
	assert(readRemovedIds("k1").length === 0 && readRemovedIds(undefined).length === 0, "no list is none");
});
row("shown keeps every well-formed file chip and drops a bad one alone", () => {
	const files = Array.from({ length: 21 }, (_, n) => ({ name: `f${n}.txt`, bytes: n, extension: "txt" }));
	const shown = readShownPrompt({ text: "", files });
	assert(shown && shown.text === "" && shown.files.length === 21, `21 chips kept, got ${shown?.files.length}`);
	const bad = readShownPrompt({ text: "Look", files: [...files.slice(0, 20), { name: "", bytes: -1, extension: 3 }] });
	assert(bad && bad.files.length === 20 && bad.text === "Look", `the bad chip goes alone, got ${bad?.files.length}`);
	assert(readShownPrompt("text") === undefined && readShownPrompt([]) === undefined, "a shown that is no object is none");
});

// --- The landing by id.
row("a landing stamps the question the page saved and adds the turn after it", () => {
	const file = [q("k0", "Earlier"), a("k0-a1", "Earlier answer", { landed: true }), q("k1", "Run it")];
	const landed = landTurnItems(file, [q("k1", "Run it"), step("k1-t1", "done", "ok")], place("k1", ["k0", "k1"]), none);
	assert(ids(landed) === "k0,k0-a1,k1,k1-t1", `in order, got ${ids(landed)}`);
	assert(byId(landed, "k1").landed === true && byId(landed, "k1-t1").landed === true, "both carry the mark");
	// An older save from before the question: the question and its step come back.
	const merged = mergeSaveById(landed, [q("k0", "Earlier"), a("k0-a1", "Earlier answer")], none, always);
	assert(ids(merged) === "k0,k0-a1,k1,k1-t1", `the older save keeps them, got ${ids(merged)}`);
	// A save naming the question removed keeps it out.
	const handedBack = mergeSaveById(landed, [q("k0", "Earlier"), a("k0-a1", "Earlier answer")], new Set(["k1"]), always);
	assert(ids(handedBack) === "k0,k0-a1,k1-t1", `a removed question stays out, got ${ids(handedBack)}`);
});
row("a files-only question the page never saved lands with its chips, where its turn goes", () => {
	const file = [q("k0", "Earlier"), a("k0-a1", "Fine", { landed: true })];
	const own = [{ kind: "user", id: "k1", text: "", attachments: [{ name: "a.pdf", bytes: 1, extension: "pdf" }, { name: "b.pdf", bytes: 2, extension: "pdf" }] }, a("k1-a1", "Both read.")];
	const landed = landTurnItems(file, own, place("k1", ["k0", "k1"], "k0-a1"), none);
	assert(ids(landed) === "k0,k0-a1,k1,k1-a1" && byId(landed, "k1").attachments.length === 2, `the question with both chips, then the answer, got ${ids(landed)}`);
});
row("a question the page never saved lands after what the conversation ended on when it was sent", () => {
	// A line the page added under the turn before: the new question goes after it, not between the two.
	const file = [q("k0", "Earlier"), a("k0-a1", "Cut", { landed: true }), { kind: "system", id: "m9", text: "Stopped.", level: "error" }];
	const landed = landTurnItems(file, [q("k1", "Next"), a("k1-a1", "Done.")], place("k1", ["k0", "k1"], "m9"), none);
	assert(ids(landed) === "k0,k0-a1,m9,k1,k1-a1", `after the page's line, got ${ids(landed)}`);
	// The turn before landed more after the message was sent: the new question goes after all of it.
	const later = [q("k0", "Earlier"), a("k0-a1", "Part one", { landed: true }), a("k0-a2", "Part two", { landed: true })];
	const after = landTurnItems(later, [q("k1", "Next")], place("k1", ["k0", "k1"], "k0-a1"), none);
	assert(ids(after) === "k0,k0-a1,k0-a2,k1", `after the turn before's last part, got ${ids(after)}`);
});
row("on a shared server a stale save keeps what another page saved and the server landed, but not what it removed", () => {
	const file = [q("k1", "One"), a("k1-a1", "One answer", { landed: true }), q("i_other", "Saved by another page"), q("i_gone", "Removed on purpose")];
	const stale = [q("k1", "One")];
	const kept = mergeSaveById(file, stale, new Set(["i_gone"]), always, true);
	assert(ids(kept) === "k1,k1-a1,i_other", `the other page's item and the landing stay, the removed one goes, got ${ids(kept)}`);
	const desktop = mergeSaveById(file, stale, new Set(["i_gone"]), always);
	assert(ids(desktop) === "k1,k1-a1", `on the desktop only landed items come back, got ${ids(desktop)}`);
});

row("what a scheduled run said comes back to a page that read the conversation before it ended", () => {
	const asked = { kind: "user", id: "scheduled-user-run_1", text: "Look after the money." };
	const step = { kind: "tool", id: "scheduled-step-run_1-1", name: "edit", status: "done" };
	const answer = { kind: "assistant", id: "scheduled-assistant-run_1", text: "The flights went up." };
	const file = [q("i_old", "Before"), asked, step, answer];
	for (const [read, saved] of [["before it began", [q("i_old", "Before"), q("k2", "Next")]], ["while it ran", [q("i_old", "Before"), asked, q("k2", "Next")]]] as const) {
		const kept = ids(mergeSaveById(file, saved, none, always));
		assert(kept === "i_old,scheduled-user-run_1,scheduled-step-run_1-1,scheduled-assistant-run_1,k2", `read ${read}, got ${kept}`);
	}
	const deleted = ids(mergeSaveById(file, [q("i_old", "Before")], new Set([asked.id, step.id, answer.id]), always));
	assert(deleted === "i_old", `what the person deleted stays out, got ${deleted}`);
});

// What the server makes under each of its own forms of id (SERVER_ID_FORMS), written by hand: the kind, null where
// nothing has one yet, and whether a page draws it while its answer runs, before the server's own is stored.
const SERVER_MADE: ReadonlyArray<readonly [id: string, kind: string | null, drawn: boolean]> = [
	["k1-a1", "assistant", true], ["k1-t1", "tool", true], ["k1-p1", "tool", true], ["k1-partial", "system", true], ["k1-failure", "system", true], ["k1-declined-1", "system", true], ["connector-0-k1", "system", false],
	["out-m1", "user", false],
	["detached-user-turn_1", "user", false], ["detached-assistant-turn_1", "assistant", false], ["detached-step-turn_1-1", "tool", false], ["detached-partial-turn_1", "system", false], ["detached-failure-turn_1", "system", false], ["detached-declined-turn_1-1", "system", false], ["detached-new-turn_1", null, false],
	["scheduled-user-run_1", "user", false], ["scheduled-assistant-run_1", "assistant", false], ["scheduled-step-run_1-1", "tool", false], ["scheduled-failure-run_1", "system", false], ["scheduled-declined-run_1-1", "system", false], ["connector-0-scheduled-user-run_1", "system", false], ["scheduled-new-run_1", null, false],
	["sched_run_1", "user", false], ["sched_run_1-a1", "assistant", true], ["sched_run_1-t1", "tool", true], ["sched_run_1-failure", "system", true],
	["edit-ran-k1", "system", true], ["edit-ran-edit-m1", "system", true], ["edit-new-k1", null, false],
	["room_change_x1", "system", false], ["model_switch_x1", "system", false], ["continue_on_x1", "system", false], ["thread-earlier-items-omitted", "system", false],
];
const SAVED_KINDS = ["user", "assistant", "thinking", "tool", "approval", "system", "consult", "task"] as const;
const anna = { person: "p_anna", space: "s_1" };
const sharedSave = (addOnly = false) => ({ saver: anna, addOnly, running: new Map<string, ThreadItem>(), othersHeld: none, held: none });
row("every form of the server's own ids has an id above, with the kind a page draws there", () => {
	const formOf = (id: string) => SERVER_ID_FORMS.find(([form]) => form.test(id));
	for (const form of SERVER_ID_FORMS) assert(SERVER_MADE.some(([id]) => formOf(id) === form), `the form ${form[0]} has no id in SERVER_MADE`);
	for (const [id, made, drawn] of SERVER_MADE) assert(formOf(id)?.[1] === (drawn ? made : "waits"), `${id}: the table says ${formOf(id)?.[1]}, the server makes ${made}${drawn ? ", drawn by the page" : ""}`);
});
row("on a shared server an item saved under an id of the server's form has the kind the server makes there", () => {
	for (const [id, made, drawn] of SERVER_MADE) {
		for (const kind of SAVED_KINDS) {
			const item: ThreadItem = { kind, id, text: "Saved." };
			const added = mergeSaveById([q("k1", "One")], [q("k1", "One"), item], none, always, true, sharedSave());
			// What no page draws, such as a connector line or a scheduled run's answer, waits for the server's own.
			const goesIn = drawn && kind === made;
			assert((ids(added) === `k1,${id}`) === goesIn, `${kind} under ${id}: ${goesIn ? "added" : "left out"}, got ${ids(added)}`);
			const onDesktop = mergeSaveById([q("k1", "One")], [q("k1", "One"), item], none, always);
			assert(ids(onDesktop) === `k1,${id}`, `the desktop's save adds ${kind} under ${id}, got ${ids(onDesktop)}`);
			const byMember = mergeSaveById([q("k1", "One")], [q("k1", "One"), item], none, always, true, sharedSave(true));
			assert(ids(byMember) === "k1", `someone who can only chat adds no ${kind} under ${id}, got ${ids(byMember)}`);
		}
	}
});
// What a hand-built save can put where an item's kind or id belongs.
const NOT_A_KIND: ReadonlyArray<readonly [string, Record<string, unknown>]> = [["no kind", {}], ["null", { kind: null }], ["a number", { kind: 7 }], ["an unknown word", { kind: "waits" }], ["a word every object has", { kind: "constructor" }], ["an array", { kind: ["user"] }]];
const NOT_AN_ID: ReadonlyArray<readonly [string, Record<string, unknown>]> = [["no id", {}], ["an empty id", { id: "" }], ["null", { id: null }], ["a number", { id: 7 }], ["an array", { id: ["x1"] }], ["an object", { id: { x: 1 } }]];
const bothSavers = [[false, "the owner or an editor"], [true, "someone who can only chat"]] as const;
row("on a shared server a save adds nothing under an id held for someone else [control] under the saver's own it does", () => {
	for (const id of ["x1", "out-m1"]) {
		for (const [addOnly, who] of bothSavers) {
			const held = { ...sharedSave(addOnly), held: new Set([id]) };
			const saved = [q("k1", "One"), { kind: "user", id, text: "Saved." }, q("k2", "Two")];
			assert(ids(mergeSaveById([q("k1", "One")], saved, none, always, true, { ...held, othersHeld: new Set([id]) })) === "k1,k2", `${id}, held for someone else, saved by ${who}`);
			assert(ids(mergeSaveById([q("k1", "One")], saved, none, always, true, held)) === `k1,${id},k2`, `${id}, held for the saver, saved by ${who}`);
		}
	}
});
row("on a shared server a save's item with no kind of an item's is left out, and the rest of the save goes in", () => {
	for (const id of ["x1", ...SERVER_MADE.map(([made]) => made)]) {
		for (const [what, kind] of NOT_A_KIND) {
			for (const [addOnly, who] of bothSavers) {
				const merged = mergeSaveById([q("k1", "One")], [{ id, text: "Saved.", ...kind }, q("k1", "One"), q("k2", "Two")], none, always, true, sharedSave(addOnly));
				assert(ids(merged) === "k1,k2", `${what} as the kind under ${id}, saved by ${who}: got ${JSON.stringify(merged)}`);
			}
			const onDesktop = mergeSaveById([q("k1", "One")], [{ id, text: "Saved.", ...kind }, q("k1", "One"), q("k2", "Two")], none, always);
			assert(ids(onDesktop) === `${id},k1,k2`, `the desktop's save keeps ${what} as the kind under ${id}: got ${ids(onDesktop)}`);
		}
	}
});
row("on a shared server a save's item whose id is no words is left out, and the rest of the save goes in", () => {
	for (const [what, id] of NOT_AN_ID) {
		for (const [addOnly, who] of bothSavers) {
			const merged = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "user", text: "Saved.", ...id }, q("k2", "Two")], none, always, true, sharedSave(addOnly));
			assert(ids(merged) === "k1,k2", `${what} as the id, saved by ${who}: got ${JSON.stringify(merged)}`);
			const stored = mergeSaveById([q("k1", "One"), { kind: "user", id: "x1", text: "Stored." }, q("k2", "Two")], [q("k1", "One"), { kind: "user", text: "Saved.", ...id }, q("k2", "Two")], none, always, true, sharedSave(addOnly));
			assert(ids(stored) === "k1,x1,k2" && stored[1]!.text === "Stored." && stored[1]!.id === "x1", `${what} as the id, over a stored message, saved by ${who}: got ${JSON.stringify(stored)}`);
		}
		const onDesktop = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "user", text: "Saved.", ...id }], none, always);
		assert(onDesktop.length === 2, `the desktop's save keeps an item with ${what} as its id: got ${JSON.stringify(onDesktop)}`);
	}
});
row("on a shared server an id stands once in what a save adds, of the kind the server makes there or the first one saved", () => {
	for (const [first, second] of [["assistant", "system"], ["system", "assistant"]] as const) {
		const part = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: first, id: "k1-a1", text: first }, { kind: second, id: "k1-a1", text: second }], none, always, true, sharedSave());
		assert(ids(part) === "k1,k1-a1" && part[1]!.kind === "assistant", `a part's id as ${first} and as ${second}: got ${JSON.stringify(part)}`);
		const own = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: first, id: "x1", text: first }, { kind: second, id: "x1", text: second }], none, always, true, sharedSave());
		assert(ids(own) === "k1,x1" && own[1]!.kind === first, `a page's own id as ${first} and as ${second}: got ${JSON.stringify(own)}`);
	}
	const member = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "user", id: "x1", text: "First." }, { kind: "consult", id: "x1", text: "Second." }], none, always, true, sharedSave(true));
	assert(ids(member) === "k1,x1" && member[1]!.kind === "user", `a member's own id as two kinds: got ${JSON.stringify(member)}`);
	const stored: ThreadItem = { kind: "user", id: "m1", text: "Ben's.", author: { person: "p_ben", space: "s_1" } };
	const twice = mergeSaveById([q("k1", "One"), stored], [q("k1", "One"), { kind: "user", id: "m1", text: "Ben's." }, { kind: "system", id: "m1", text: "Invented." }], none, always, true, sharedSave());
	assert(ids(twice) === "k1,m1" && JSON.stringify(twice[1]) === JSON.stringify(stored), `Ben's stored message saved as two kinds: got ${JSON.stringify(twice)}`);
});
row("on a shared server an id that differs from the server's in its case or the spaces around it is another id, and leaves the server's alone", () => {
	const part: ThreadItem = { kind: "assistant", id: "k1-a1", text: "The server's.", landed: true };
	for (const near of ["K1-a1", "k1-A1", " k1-a1", "k1-a1 ", "k1-a1\n", "\tk1-a1"]) {
		const before = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "system", id: near, text: "Invented." }], none, always, true, sharedSave());
		assert(!before.some((item) => item.id === "k1-a1"), `${JSON.stringify(near)} before the part is stored: got ${JSON.stringify(before)}`);
		const landed = landTurnItems(before, [part], { key: "k1", continued: false, startAnchorId: null, recentKeys: ["k1"] } as TurnPlace, none);
		assert(landed.filter((item) => item.id === "k1-a1").length === 1 && landed.find((item) => item.id === "k1-a1")!.text === "The server's.", `the part lands beside ${JSON.stringify(near)}: got ${JSON.stringify(landed)}`);
		const after = mergeSaveById([q("k1", "One"), part], [q("k1", "One"), { kind: "system", id: near, text: "Invented." }], none, always, true, sharedSave());
		assert(after.find((item) => item.id === "k1-a1")?.text === "The server's.", `${JSON.stringify(near)} after the part is stored: got ${JSON.stringify(after)}`);
	}
});
row("on a shared server an item the file holds with no kind, or with an id that is no words, is untouched by a save", () => {
	for (const old of [{ id: "x1", text: "Old." }, { kind: "error", id: "x1", text: "Old." }, { kind: "system", id: 7, text: "Old." }, { id: "scheduled-user-run_1", text: "Old." }] as ThreadItem[]) {
		for (const [addOnly, who] of bothSavers) {
			for (const saved of [old, { ...old, text: "Changed." }, { ...old, kind: "assistant", text: "Changed." }]) {
				const file = [q("k1", "One"), old, q("k2", "Two")];
				const merged = mergeSaveById(file, [q("k1", "One"), saved, q("k2", "Two")], none, always, true, sharedSave(addOnly));
				assert(JSON.stringify(merged) === JSON.stringify(file), `${JSON.stringify(old)} saved as ${JSON.stringify(saved)} by ${who}: got ${JSON.stringify(merged)}`);
			}
		}
	}
});
row("a save keeps every item the file holds when two share an id or have none, whoever saves", () => {
	for (const shape of [{}, { id: "x1" }]) {
		const file = [q("k1", "One"), { kind: "user", text: "Old A", ...shape }, { kind: "assistant", text: "Old B", ...shape }, q("k2", "Two")] as ThreadItem[];
		for (const [addOnly, who] of bothSavers) {
			const merged = mergeSaveById(file, file, none, always, true, sharedSave(addOnly));
			assert(JSON.stringify(merged) === JSON.stringify(file), `${JSON.stringify(shape)} saved as the file by ${who}: got ${JSON.stringify(merged)}`);
		}
		const onDesktop = mergeSaveById(file, file, none, always);
		assert(JSON.stringify(onDesktop) === JSON.stringify(file), `${JSON.stringify(shape)} saved as the file on the desktop: got ${JSON.stringify(onDesktop)}`);
	}
	// An id still counts once in what a save adds.
	const added = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "user", id: "x1", text: "First." }, { kind: "user", id: "x1", text: "Second." }], none, always, true, sharedSave());
	assert(ids(added) === "k1,x1" && added[1]!.text === "First.", `two new items under one id: got ${JSON.stringify(added)}`);
});
row("on a shared server an id of a held message takes its sender's copy of the message and no other kind", () => {
	for (const kind of SAVED_KINDS) {
		for (const addOnly of [false, true]) {
			const merged = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind, id: "out-m1", text: "Saved." }], none, always, true, { ...sharedSave(addOnly), held: new Set(["out-m1"]) });
			assert(ids(merged) === (kind === "user" ? "k1,out-m1" : "k1"), `${kind} under a held message's id: got ${ids(merged)}`);
		}
	}
	const question: ThreadItem = { kind: "user", id: "out-m1", text: "The turn's.", author: anna };
	const running = mergeSaveById([q("k1", "One")], [q("k1", "One"), { kind: "assistant", id: "out-m1", text: "Invented." }], none, always, true, { ...sharedSave(), held: new Set(["out-m1"]), running: new Map([["out-m1", question]]) });
	assert(running.at(-1) === question, `the running answer's own question stays the turn's copy, got ${JSON.stringify(running)}`);
});
row("on a shared server a save changes the kind of no item the server made, landed or not", () => {
	for (const [id, made] of SERVER_MADE) {
		const stored = made ?? "user";
		for (const landed of [true, false]) {
			for (const kind of SAVED_KINDS) {
				const file: ThreadItem[] = [q("k1", "One"), { kind: stored, id, text: "The server's.", ...(landed ? { landed: true } : {}) }, q("k2", "Two")];
				for (const addOnly of [false, true]) {
					const merged = mergeSaveById(file, [q("k1", "One"), { kind, id, text: "Invented." }, q("k2", "Two")], none, always, true, sharedSave(addOnly));
					const at = merged.find((item) => item.id === id);
					assert(at?.kind === stored && ids(merged) === `k1,${id},k2`, `${kind} saved over the ${stored} at ${id}: got ${JSON.stringify(at)} in ${ids(merged)}`);
					if (kind !== stored) assert(at?.text === "The server's.", `${kind} saved over the ${stored} at ${id} changes its words: ${JSON.stringify(at)}`);
				}
			}
		}
	}
});

row("a late save of the three questions keeps each turn's items in its own turn", () => {
	let file: ThreadItem[] = [];
	file = landTurnItems(file, [q("k1", "One"), took("s1", "And this"), a("k1-a1", "First answer")], place("k1", ["k1"], null), none);
	file = landTurnItems(file, [q("k2", "Two"), a("k2-a1", "Second answer")], place("k2", ["k1", "k2"], "k1-a1"), none);
	file = landTurnItems(file, [q("k3", "Three"), a("k3-a1", "Third answer")], place("k3", ["k1", "k2", "k3"], "k2-a1"), none);
	const merged = mergeSaveById(file, [q("k1", "One"), q("k2", "Two"), q("k3", "Three")], none, always);
	assert(ids(merged) === "k1,s1,k1-a1,k2,k2-a1,k3,k3-a1", `each item stays in its turn, got ${ids(merged)}`);
});
row("a part whose words repeat in a later part stays, and the mark survives each merge", () => {
	let file = landTurnItems([q("k1", "Check")], [q("k1", "Check"), a("k1-a1", "Checking."), step("k1-t1", "done", "ok"), a("k1-a2", "Checking. The result is ready.")], place("k1", ["k1"], null), none);
	file = mergeSaveById(file, [q("k1", "Check"), a("k1-a1", "Checking."), step("k1-t1", "done", "ok"), a("k1-a2", "Checking. The result is ready.")], none, always);
	assert(file.filter((item) => item.landed === true).length === 4, "the marks come from the file, not the save");
	const older = mergeSaveById(file, [q("k1", "Check")], none, always);
	assert(ids(older) === "k1,k1-a1,k1-t1,k1-a2", `both parts and the step stay, in order, got ${ids(older)}`);
});
row("a save with the answer but not the step and the taken message brings both back, before the answer", () => {
	const file = landTurnItems([q("k1", "Check")], [q("k1", "Check"), step("k1-t1", "done", "ok"), took("s1", "Faster"), a("k1-a1", "Done.")], place("k1", ["k1"], null), none);
	for (const answer of [a("k1-a1", "Done."), a("k1-a1", "Done.", { landed: true })]) {
		const merged = mergeSaveById(file, [q("k1", "Check"), answer], none, always);
		assert(ids(merged) === "k1,k1-t1,s1,k1-a1", `step and taken message come back before the answer, got ${ids(merged)}`);
	}
});
row("bringing back a missing item moves nothing the save holds", () => {
	const turn = [q("k1", "Go"), a("k1-a1", "Part one."), step("k1-t1", "done", "1"), took("s1", "Also this"), a("k1-a2", "Part two."), step("k1-t2", "done", "2"), a("k1-a3", "Part three.")];
	const file = landTurnItems([q("k1", "Go")], turn, place("k1", ["k1"], null), none);
	const merged = mergeSaveById(file, turn.filter((item) => item.id !== "s1"), none, always);
	assert(ids(merged) === "k1,k1-a1,k1-t1,s1,k1-a2,k1-t2,k1-a3", `the taken message goes back in its place, got ${ids(merged)}`);
	const older = mergeSaveById(merged, [q("k1", "Go")], none, always);
	assert(ids(older) === "k1,k1-a1,k1-t1,s1,k1-a2,k1-t2,k1-a3", `every item comes back from a save of only the question, got ${ids(older)}`);
});
row("a Try again lands after its start anchor, writes no question, and both turns survive an older save", () => {
	let file = landTurnItems([q("k1", "Fix it")], [q("k1", "Fix it"), step("k1-t1", "error", "boom")], place("k1", ["k1"], null), none);
	// The page's own failure line, then the Try again with its own key.
	file = [...file, { kind: "system", id: "m9", text: "The answer failed.", level: "error" }];
	file = landTurnItems(file, [step("c2-t1", "done", "ok"), a("c2-a1", "Fixed.")], place("c2", ["k1", "c2"], "m9", true), none);
	assert(ids(file) === "k1,k1-t1,m9,c2-t1,c2-a1", `right after the failure line, got ${ids(file)}`);
	const older = mergeSaveById(file, [q("k1", "Fix it")], none, always);
	assert(ids(older) === "k1,k1-t1,c2-t1,c2-a1", `both steps and the answer stay in order (the page's own line was the page's), got ${ids(older)}`);
	const anchorGone = landTurnItems([q("k1", "Fix it"), step("k1-t1", "error", "boom", { landed: true })], [step("c3-t1", "done", "ok")], place("c3", ["k1", "c3"], "gone", true), none);
	assert(ids(anchorGone) === "k1,k1-t1,c3-t1", `without its anchor, after the earlier turn, got ${ids(anchorGone)}`);
});
row("two runs of one command keep their own results, paired by id", () => {
	const file = landTurnItems([q("k1", "Twice")], [q("k1", "Twice"), step("k1-t1", "done", "first"), step("k1-t2", "done", "second"), a("k1-a1", "Ran twice.")], place("k1", ["k1"], null), none);
	const merged = mergeSaveById(file, [q("k1", "Twice"), step("k1-t2", "running"), a("k1-a1", "Ran twice.")], none, always);
	assert(ids(merged) === "k1,k1-t1,k1-t2,k1-a1", `the first run comes back once, got ${ids(merged)}`);
	assert(byId(merged, "k1-t1").result === "first" && byId(merged, "k1-t2").result === "second" && byId(merged, "k1-t2").status === "done", "each keeps its own result, finished");
});
row("a part the page froze short keeps its words; the unseen rest never comes back, the lead-in stays whole", () => {
	const file = landTurnItems([q("k1", "Go")], [q("k1", "Go"), a("k1-a1", "Lead-in."), step("k1-t1", "done", "ok"), a("k1-a2", "The result is ready. More detail.")], place("k1", ["k1"], null), none);
	const frozen = mergeSaveById(file, [q("k1", "Go"), a("k1-a1", "Lead-in."), step("k1-t1", "done", "ok"), a("k1-a2", "The result is ready.", { stoppedAt: 20 })], none, always);
	const older = mergeSaveById(frozen, [q("k1", "Go")], none, always);
	assert(byId(older, "k1-a1").text === "Lead-in.", "the lead-in stays whole");
	assert(byId(older, "k1-a2").text === "The result is ready." && byId(older, "k1-a2").stoppedAt === 20, `the frozen words stay, got ${JSON.stringify(byId(older, "k1-a2"))}`);
});
row("a part the server cut keeps the cut against a save holding the whole text", () => {
	const file = landTurnItems([q("k1", "Go")], [q("k1", "Go"), a("k1-a1", "Shown words. Unseen words.")], place("k1", ["k1"], null), none);
	const cut = applyCuts(file, new Map([["k1-a1", 12]]));
	assert(cut.applied.join() === "k1-a1" && byId(cut.items, "k1-a1").text === "Shown words." && byId(cut.items, "k1-a1").stoppedAt === 12, `the cut applies, got ${JSON.stringify(byId(cut.items, "k1-a1"))}`);
	const merged = mergeSaveById(cut.items, [q("k1", "Go"), a("k1-a1", "Shown words. Unseen words.")], none, always);
	assert(byId(merged, "k1-a1").text === "Shown words." && byId(merged, "k1-a1").stoppedAt === 12, `the whole text does not come back, got ${JSON.stringify(byId(merged, "k1-a1"))}`);
	const notThere = applyCuts([q("k1", "Go")], new Map([["k1-a1", 12]]));
	assert(notThere.applied.length === 0, "a cut whose part the list lacks stays pending");
	const toNothing = applyCuts(file, new Map([["k1-a1", 0]]));
	assert(toNothing.gone.join() === "k1-a1" && !byId(toNothing.items, "k1-a1"), "a part cut to nothing goes");
});
row("of two stopped copies the shorter words win and the Stop note stays", () => {
	const words = "w".repeat(200);
	const server = { ...a("k1-a1", words.slice(0, 100)), stoppedAt: 100 };
	const page = a("k1-a1", `${words}\n\n[Stopped]`, { stoppedAt: 200 });
	const picked = pickAnswerPart(server, page, true);
	assert(picked.stoppedAt === 100 && picked.text === `${words.slice(0, 100)}\n\n[Stopped]`, `100 characters, then the note, got ${picked.stoppedAt}`);
});
row("a Stop note the page saved stays beside the server's cut, though its stop count no longer counts", () => {
	const server = a("k1-a1", "Shown words.", { stoppedAt: 12, landed: true });
	const page = a("k1-a1", "Shown words.\n\n_Stopped._", { stoppedAt: 12 });
	const picked = pickAnswerPart(server, page, false);
	assert(picked.text === "Shown words.\n\n_Stopped._" && picked.stoppedAt === 12, `the note stays, got ${JSON.stringify(picked)}`);
	const unstoppedServer = pickAnswerPart(a("k1-a1", "Whole answer.", { landed: true }), a("k1-a1", "Whole\n\n_Stopped._", { stoppedAt: 5 }), false);
	assert(unstoppedServer.text === "Whole answer." && unstoppedServer.stoppedAt === undefined, `a refused stop adds nothing to a whole answer, got ${JSON.stringify(unstoppedServer)}`);
});
row("a stale unstopped save keeps the saved Stop note and its 40 characters", () => {
	const words = "x".repeat(80);
	const file = [q("k1", "Go"), a("k1-a1", `${words.slice(0, 40)} [Stopped]`, { stoppedAt: 40, landed: true })];
	const merged = mergeSaveById(file, [q("k1", "Go"), a("k1-a1", words)], none, always);
	assert(byId(merged, "k1-a1").text === `${words.slice(0, 40)} [Stopped]` && byId(merged, "k1-a1").stoppedAt === 40, `kept, got ${JSON.stringify(byId(merged, "k1-a1"))}`);
});
row("a stop count from an old window shortens nothing once a newer turn exists", () => {
	const file = [q("k1", "Go"), a("k1-a1", "Whole older answer.", { landed: true })];
	const merged = mergeSaveById(file, [q("k1", "Go"), a("k1-a1", "Whole", { stoppedAt: 5 })], none, (key) => key === "k2");
	assert(byId(merged, "k1-a1").text === "Whole older answer." && byId(merged, "k1-a1").stoppedAt === undefined, `the older answer stays whole, got ${JSON.stringify(byId(merged, "k1-a1"))}`);
	const cutHere = cutAnswerPart(a("k1-a1", "Whole answer [Stopped]", { stoppedAt: 12 }), 5);
	assert(cutHere.text === "Whole [Stopped]" && cutHere.stoppedAt === 5, `a server cut keeps the note, got ${JSON.stringify(cutHere)}`);
});
row("a removed id stays out of the save that names it and of an older save after it", () => {
	const file = landTurnItems([q("k0", "Earlier"), q("k1", "Refused")], [q("k1", "Refused")], place("k1", ["k0", "k1"]), none);
	const removal = mergeSaveById(file, [q("k0", "Earlier"), q("k1", "Refused")], new Set(["k1"]), always);
	assert(ids(removal) === "k0", `the named id goes, got ${ids(removal)}`);
	// The server remembers it: the older save that still holds it, merged with the remembered removal.
	const older = mergeSaveById(removal, [q("k0", "Earlier"), q("k1", "Refused")], new Set(["k1"]), always);
	assert(ids(older) === "k0", `it stays out, got ${ids(older)}`);
	const relanded = landTurnItems(older, [q("k1", "Refused"), a("k1-a1", "Late")], place("k1", ["k0", "k1"]), new Set(["k1"]));
	assert(ids(relanded) === "k0,k1-a1", `a landing skips it too, got ${ids(relanded)}`);
});
row("in a mixed thread the old answer comes back before the keyed question, keyed items stay in place", () => {
	const file = [q("u1", "Old question"), a("detached-assistant-turn_1", "Old answer"), q("k2", "New", ), step("k2-t1", "done", "ok", { landed: true }), a("k2-a1", "One.", { landed: true }), a("k2-a2", "Two.", { landed: true })];
	const save = [q("u1", "Old question"), q("k2", "New"), step("k2-t1", "done", "ok"), a("k2-a1", "One."), a("k2-a2", "Two.")];
	const merged = mergeSaveById(file, save, none, always);
	// The old merge's restore point would be the end; the limit puts it before the first shared item after it.
	const at = legacyInsertIndex(merged, file, "detached-assistant-turn_1", merged.length);
	const firstShared = merged.findIndex((item) => isShared(item));
	assert(at === firstShared && ids(merged.slice(at)) === "k2-t1,k2-a1,k2-a2", `before the keyed items, got ${at} in ${ids(merged)}`);
	assert(legacyInsertIndex(merged, [a("detached-x", "x")], "detached-x", 3) === 3, "with no shared item after it the old rule stands");
});
row("a landed declined notice goes beside a card the page saved later, and an older save does not bring it back", () => {
	const notice = { kind: "system", id: "k1-declined-1", text: "While you were away, the room asked to run a command. It did not run, because nobody was there to approve it.", level: "info" };
	const card = { kind: "approval", id: "m5", title: "Run this command?", done: false };
	const file = landTurnItems([q("k1", "Go")], [q("k1", "Go"), step("k1-t1", "stopped"), notice], place("k1", ["k1"], null), none);
	assert(byId(file, "k1-declined-1"), "the landing wrote the notice");
	const withCard = mergeSaveById(file, [q("k1", "Go"), card, step("k1-t1", "stopped")], none, always);
	assert(byId(withCard, "m5") && !byId(withCard, "k1-declined-1"), `the card stays, the notice goes, got ${ids(withCard)}`);
	const older = mergeSaveById(file, [q("k1", "Go"), card], none, always);
	assert(!byId(older, "k1-declined-1"), `an older save with the card brings no notice back, got ${ids(older)}`);
	const noCard = mergeSaveById(file, [q("k1", "Go")], none, always);
	assert(byId(noCard, "k1-declined-1"), "without the card the notice stays");
});

// --- The keyed step log: parts, ids on frames, order and the echo.
const textMessage = (blocks: any[], stopReason = "stop") => ({ role: "assistant", content: blocks, stopReason });
const startFrame = { type: "message_start", message: { role: "assistant" } };
const update = (event: any) => ({ type: "message_update", assistantMessageEvent: event });
row("frames: a message opens part a1; text after a shown step opens a2; the step's opening frame names t1", () => {
	const log = createTurnStepLog("k1");
	assert(log.frame(startFrame).itemId === "k1-a1", "message_start names a1");
	assert(log.frame(update({ type: "text_start", contentIndex: 0 })).itemId === undefined, "the first text_start continues a1");
	log.frame(update({ type: "text_delta", contentIndex: 0, delta: "Checking." }));
	const call = { type: "toolCall", id: "call_1", name: "bash", arguments: {} };
	assert(log.frame(update({ type: "toolcall_start", contentIndex: 1, partial: { content: [{}, call] } })).itemId === "k1-t1", "the call's first frame names t1");
	const end = log.frame(update({ type: "toolcall_end", contentIndex: 1, toolCall: call }));
	assert(end.itemId === "k1-t1" && !end.opens, `a later frame of the call names it without opening it, got ${JSON.stringify(end)}`);
	log.note(textMessage([{ type: "text", text: "Checking." }, call], "toolUse"));
	log.note({ role: "toolResult", toolCallId: "call_1", toolName: "bash", content: [{ type: "text", text: "ok" }], isError: false });
	assert(log.frame(startFrame).itemId === "k1-a2", "the next message names a2");
	log.note(textMessage([{ type: "text", text: "All good." }]));
	const items = log.keyedItems();
	assert(ids(items) === "k1-a1,k1-t1,k1-a2", `parts and the step in order, got ${ids(items)}`);
	assert(byId(items, "k1-t1").status === "done" && byId(items, "k1-t1").result === "ok", "the step finished with its result");
	assert(ids(log.keyedItems()) === ids(items), "reading twice names the same ids");
});
// What the page receives for a stream of runtime events: the step log, the projection, the ids and the coalescer, with its window driven by hand.
const wire = (key: string, events: Array<() => any>): any[] => {
	const log = createTurnStepLog(key);
	const project = createWebClientEventProjector(() => 0);
	const sent: any[] = [];
	const windows: Array<() => void> = [];
	const coalescer = createTurnFrameCoalescer((frame) => sent.push(frame), (fn) => { windows.push(fn); return 0; });
	// Each event is built when it is handled: the provider fills the shared partial in as its chunks arrive.
	for (const next of events) {
		const event = next();
		coalescer.push({ type: "event", event: withFrameIds(project(event), log.frame(event), undefined) });
	}
	while (windows.length) windows.shift()!();
	coalescer.flush();
	return sent.map((frame) => frame.event?.assistantMessageEvent ?? frame.event);
};
row("frames: a call named after its first frames is named on a frame that reaches the page, and no heartbeat carries the id", () => {
	const wrong: string[] = [];
	for (const [label, before, named] of [["id late", { id: "", name: "bash" }, { id: "call_9" }], ["name late", { id: "call_9", name: "" }, { name: "bash" }]] as const) {
		const block: any = { type: "toolCall", ...before, arguments: {} };
		const partial = { role: "assistant", content: [block] };
		const sent = wire("k3", [
			() => startFrame,
			() => update({ type: "toolcall_start", contentIndex: 0, partial }),
			() => update({ type: "toolcall_delta", contentIndex: 0, delta: "", partial }),
			() => { Object.assign(block, named, { arguments: { command: "ls" } }); return update({ type: "toolcall_delta", contentIndex: 0, delta: "{\"command\":\"ls", partial }); },
			() => { block.arguments = { command: "ls -l" }; return update({ type: "toolcall_delta", contentIndex: 0, delta: " -l", partial }); },
			() => { block.arguments = { command: "ls -la" }; return update({ type: "toolcall_delta", contentIndex: 0, delta: "a", partial }); },
			// Nothing new to show: the projection sends a heartbeat.
			() => update({ type: "toolcall_delta", contentIndex: 0, delta: "", partial }),
		]);
		const firstNamed = sent.find((frame) => frame.id === "call_9");
		if (firstNamed?.itemId !== "k3-t1") wrong.push(`${label}: the first frame naming the call names the step, got ${JSON.stringify(sent)}`);
		if (!sent.every((frame) => !frame.itemId || frame.id === "call_9" || frame.type === "message_start")) wrong.push(`${label}: no heartbeat carries the id, got ${JSON.stringify(sent)}`);
	}
	assert(wrong.length === 0, wrong.join("; "));
});
row("frames: no key, no ids; a retried attempt gives its part number back", () => {
	const plain = createTurnStepLog();
	assert(plain.frame(startFrame).itemId === undefined && plain.keyedItems().length === 0, "an old-style turn names nothing");
	const log = createTurnStepLog("k1");
	log.frame(startFrame);
	log.note(textMessage([{ type: "text", text: "Half" }], "error"), { retrying: true });
	assert(log.frame(startFrame).itemId === "k1-a1", "the retry streams under the same part id");
	log.note(textMessage([{ type: "text", text: "Whole answer." }]));
	assert(ids(log.keyedItems()) === "k1-a1" && byId(log.keyedItems(), "k1-a1").text === "Whole answer.", "one part, the retry's words");
});
row("a hidden failing call and a shown call land in the order the page showed them", () => {
	const log = createTurnStepLog("k1");
	log.frame(startFrame);
	const hidden = { type: "toolCall", id: "call_m", name: "memory_search", arguments: { query: "x" } };
	const shown = { type: "toolCall", id: "call_b", name: "bash", arguments: { command: "ls" } };
	log.note(textMessage([hidden, shown], "toolUse"));
	log.note({ role: "toolResult", toolCallId: "call_b", toolName: "bash", content: [{ type: "text", text: "files" }], isError: false });
	log.note({ role: "toolResult", toolCallId: "call_m", toolName: "memory_search", content: [{ type: "text", text: "no index" }], isError: true });
	const items = log.keyedItems();
	assert(items.map((item: any) => item.name).join() === "bash,memory_search", `the shown card, then the error card, got ${items.map((item: any) => item.name)}`);
	assert(new Set(ids(items).split(",")).size === 2 && ids(log.keyedItems()) === ids(items), "each has its own lasting id");
});
row("a summary that repeats a non-streamed answer within 30 s is an echo; a different one is a part", () => {
	const log = createTurnStepLog("k1");
	log.frame(startFrame);
	log.frame(update({ type: "text_delta", contentIndex: 0, delta: "The answer." }));
	log.note(textMessage([{ type: "text", text: "The answer." }]), { now: 1_000 });
	log.frame(startFrame);
	const echo = log.note(textMessage([{ type: "text", text: "The  answer." }]), { now: 5_000 });
	assert(echo.echoOf === "k1-a1", `the repeat answers echoOf a1, got ${JSON.stringify(echo)}`);
	log.frame(startFrame);
	const other = log.note(textMessage([{ type: "text", text: "A different summary." }]), { now: 6_000 });
	assert(other.echoOf === undefined, "a different summary is no echo");
	assert(ids(log.keyedItems()) === "k1-a1,k1-a3", `one part for the echo pair, a second for the new words, got ${ids(log.keyedItems())}`);
	const late = createTurnStepLog("k2");
	late.frame(startFrame);
	late.frame(update({ type: "text_delta", contentIndex: 0, delta: "Same." }));
	late.note(textMessage([{ type: "text", text: "Same." }]), { now: 0 });
	late.frame(startFrame);
	assert(late.note(textMessage([{ type: "text", text: "Same." }]), { now: 31_000 }).echoOf === undefined, "past the window it is a part of its own");
});
row("a Stop across stretches cuts where the page stopped; later stretches go, cut to nothing", () => {
	const log = createTurnStepLog("k1");
	log.frame(startFrame);
	log.frame(update({ type: "text_delta", contentIndex: 0, delta: "First." }));
	log.frame(update({ type: "thinking_start", contentIndex: 1 }));
	log.frame(update({ type: "text_start", contentIndex: 2 }));
	log.note(textMessage([{ type: "text", text: "First." }, { type: "thinking", thinking: "hm" }, { type: "text", text: "Second part." }], "aborted"), { shownAtStop: 3 });
	const items = log.keyedItems();
	assert(byId(items, "k1-a1").text === "Fir" && byId(items, "k1-a1").stoppedAt === 3, `the shown words, got ${JSON.stringify(byId(items, "k1-a1"))}`);
	assert(byId(items, "k1-a2").text === "" && byId(items, "k1-a2").stoppedAt === 0, "the unseen stretch is cut to nothing");
	const after = createTurnStepLog("k2");
	after.frame(startFrame);
	after.note(textMessage([{ type: "text", text: "Shown here. Unseen there." }]));
	const cuts = after.cutLastMessage(11);
	assert(JSON.stringify(cuts) === JSON.stringify([{ id: "k2-a1", kept: 11 }]) && byId(after.keyedItems(), "k2-a1").text === "Shown here.", `a reveal cut after the message ended, got ${JSON.stringify(cuts)}`);
	assert(after.cutNamedPart("k2-a1", 5) === "Shown" && after.cutNamedPart("k2-a9", 1) === undefined, "a named cut answers the words kept, or nothing");
});

row("a failure line's stored copy keeps who it concerns: a person, nobody's for one marked so or kept without a mark, looked up for none or an unknown one", () => {
	const anna = { person: "p-anna", space: "s1" };
	const line = { kind: "system", id: "k1-failure", level: "error", text: "Could not answer.", failure: "other" };
	assert(JSON.stringify(storedFailureOwner({ ...line, concerns: anna })) === JSON.stringify(anna), "a stored person stays theirs");
	assert(storedFailureOwner({ ...line, concerns: "nobody" }) === null, "a copy marked nobody's (a schedule's) stays nobody's after its turn's record is gone");
	assert(storedFailureOwner(line) === null, "a copy kept without a mark, saved before lines were marked, stays as everyone saw it");
	assert(storedFailureOwner({ ...line, concerns: null }) === undefined, "a copy whose person was not known is looked up again");
	assert(storedFailureOwner(undefined) === undefined, "no stored copy is looked up");
});

row("the server stop's line asks only the person whose turn it cut to send again, and whose it is stays the server's", () => {
	const anna = { person: "p-anna", space: "s1" };
	const line = { kind: "system", id: "k1-partial", level: "error", text: STOP_CUT_ANSWER_SENTENCE, landed: true };
	const as = (viewer: string) => (author: { person: string }) => (author.person === viewer ? { is: "you" } : { is: "person", name: "Anna Berg" }) as never;
	const shown = (item: object, viewer: string) => itemsAsShown([item], as(viewer))[0] as ThreadItem;
	assert(shown({ ...line, askedBy: anna }, "p-anna").text === STOP_CUT_ANSWER_SENTENCE, "the person who asked reads the line whole");
	assert(shown({ ...line, askedBy: anna }, "p-ben").text === STOP_CUT_ANSWER_FIRST, "everyone else reads only that it stopped");
	assert(shown({ ...line, askedBy: null }, "p-anna").text === STOP_CUT_ANSWER_FIRST, "nobody's turn (a schedule's) asks nobody to send again");
	assert(shown(line, "p-ben").text === STOP_CUT_ANSWER_SENTENCE, "a line with no asker kept (the desktop's, or one saved before) stays as it was");
	assert(!("askedBy" in shown({ ...line, askedBy: anna }, "p-anna")), "who asked is never served");
	const forged = withFailureLinesOf([{ kind: "system", id: "i_x", level: "error", text: "Anything.", askedBy: anna }], () => null, new Set()) as ThreadItem[];
	assert(!("askedBy" in forged[0]!), "a page's save never sets who asked");
	const saved = mergeSaveById([{ ...line, askedBy: anna }], [{ kind: "system", id: "k1-partial", level: "error", text: STOP_CUT_ANSWER_FIRST }], new Set(), always);
	assert(saved[0]?.text === STOP_CUT_ANSWER_SENTENCE && JSON.stringify(saved[0]?.askedBy) === JSON.stringify(anna), `a save from a page shown the first sentence keeps the server's line, got ${JSON.stringify(saved[0])}`);
});

row("a question's answer stays through the save of a page that only watched it", () => {
	const asked = { kind: "approval", id: "i_card", requestId: "ui_1", uiKind: "confirm", title: "Run this command?" };
	const answered = { ...asked, done: "Run once" };
	const step = { kind: "tool", id: "k1-t1", landed: true }, words = { kind: "assistant", id: "k1-a2", text: "Counted.", landed: true };
	const file = [step, answered, words];
	const kept = (save: object[], removed: string[] = []) => JSON.stringify(withAnswersKept(file, save, new Set(removed)));
	assert(kept([step, { ...asked, id: "i_other" }, words]) === JSON.stringify(file), "one it still holds as asking takes the answer");
	assert(kept([step, words]) === JSON.stringify(file), "one it lacks goes back after its step");
	assert(kept([step, words], ["i_card"]) === JSON.stringify([step, words]), "one that was deleted stays out");
	assert(kept([words]) === JSON.stringify([words]), "one whose step is gone goes with it");
	const other = { ...asked, done: "Don't run" };
	assert(kept([step, other, words]) === JSON.stringify([step, other, words]), "a page's own answer is left alone");
});

if (failed.length > 0) {
	console.error(`${failed.length} rule rows failed:\n${failed.join("\n")}`);
	process.exit(1);
}
console.log("thread items by id: all rows passed");
