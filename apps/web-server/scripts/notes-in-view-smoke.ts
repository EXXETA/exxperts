// Notes in view shrink to fit, on the desktop: a room whose notes are more than
// a 36K model reads at once starts on a start text with its notes cut from the
// bottom of the one ranking (rankEntriesForDemotion: here every note is a fact
// of one age, so the largest leave first), pinned notes and open items kept,
// and a line telling the assistant memory_recall finds the rest. Nothing
// leaves the memory file: memory_recall and the room's search still find a cut
// note. An empty conversation's start text is rebuilt cut when it binds on that
// model, and then passes the start check that refused it whole. The chat's line
// is written once per room and model. A room whose rules and instructions alone
// are more than the model reads is refused in the desktop's words. Last, the
// same process as a shared server: nothing is cut, and today's refusal stays.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useScratchHome } from "./size-limit-setup.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "notes-in-view-home-"));
const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "notes-in-view-cwd-"));
// A state home the shell passes in stands for a real profile: the smoke never writes there.
const sentinelHome = fs.mkdtempSync(path.join(os.tmpdir(), "notes-in-view-sentinel-"));
const sentinelProfile = path.join(sentinelHome, ".exxperts", "app", "persistent-agent-ai-profile.json");
fs.mkdirSync(path.dirname(sentinelProfile), { recursive: true });
fs.writeFileSync(sentinelProfile, JSON.stringify({ profileId: "someone-elses-choice" }));
process.env.EXXPERTS_STATE_HOME = sentinelHome;
useScratchHome(tempHome);
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(smokeAppDir, { recursive: true });
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));

const {
	assertPersistentAgentBootPromptFitsWindow,
	buildPersistentAgentBootContext,
	createPersistentAgentFromScaffoldInput,
	createPersistentAgentInstance,
	createPersistentAgentPiSessionJsonlThreadRuntime,
	getPersistentAgentThread,
	refreshEmptyPersistentAgentThreadBootSnapshot,
	writePersistentAgentRuntimeState,
	writePersistentAgentThread,
} = await import("../src/persistent-agents.js");
const { readPersistentAgentBootPromptSnapshot } = await import("../src/persistent-agent-conversation-model.js");
const { checkpointPromptTokenBudget } = await import("../src/persistent-agent-boot.js");
const { writePersistentAgentAiProfileState } = await import("../src/persistent-agent-ai-profile-state.js");
const { appendFewerNotesLine } = await import("../src/room-change-line.js");
const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
const { loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { search } = await import("../src/memory-search-index.js");
const { estimateTokens } = await import("../src/token-estimate.js");
const { MORE_NOTES_LINE } = await import("../src/notes-in-view.js");
const { CHAT_MIN, MARK_FLOOR, RUNTIME_RESERVE, roomNumbers, startTextFit, startTextTokens } = await import("../src/room-shortening-numbers.js");
const { roomToolListTokens } = await import("../src/room-tool-tokens.js");
const { resolvePersistentRoomEffectiveWorkspacePolicy } = await import("../src/persistent-room-workspace-policy.js");
const { FEWER_NOTES_LINE, rulesDontFitLine } = await import("../../web-ui/src/memory-surface-copy.js");
writePersistentAgentAiProfileState("openai-compatible");

const model = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" };
const SMALL = { contextWindow: 36_000, maxOutputTokens: 8_192 };
const MID = { contextWindow: 49_152, maxOutputTokens: 8_192 };
const LARGE = { contextWindow: 400_000, maxOutputTokens: 32_000 };
const TINY = { contextWindow: 4_096, maxOutputTokens: 1_024 };

const failures: string[] = [];
function check(condition: unknown, message: string): void {
	if (!condition) failures.push(message);
	else console.log(`  ok  ${message}`);
}

// Each note carries one word no other note has, so a search names it alone.
const wordOf = (n: number) => `marker${String.fromCharCode(97 + Math.floor(n / 26))}${String.fromCharCode(97 + (n % 26))}`;
const filler = (chars: number) => {
	let out = "";
	while (out.length < chars) out += "the supplier confirmed the delivery terms again ";
	return out.slice(0, chars);
};
type Note = { id: string; word: string; chars: number; pinned?: boolean; item?: "open" };
// Fifty facts of one age, each larger than the one before, a pinned note and an open item larger than any of them.
const facts: Note[] = Array.from({ length: 50 }, (_, i) => ({ id: `m-${String(i + 1).padStart(4, "0")}`, word: wordOf(i), chars: 1_400 + i * 40 }));
const pinned: Note = { id: "m-0100", word: wordOf(100), chars: 3_380, pinned: true };
const openItem: Note = { id: "m-0101", word: wordOf(101), chars: 3_380, item: "open" };

function memoryFile(roomId: string, factCount = facts.length): string {
	const block = (note: Note) => [
		`<!-- e: id=${note.id} kind=${note.item ? "item" : "fact"} saved=2026-01-01${note.pinned ? " pinned=true" : ""}${note.item ? ` status=${note.item}` : ""} -->`,
		`- ${note.word}: ${filler(note.chars)}`,
		"",
	].join("\n");
	return [
		"<!-- exxeta:l1b schema_version=1 -->",
		"",
		"## Chronos",
		"",
		`- Persistent agent id: ${roomId}`,
		"",
		"## Deep Memory",
		"",
		"<!-- entries: next=200 -->",
		"",
		"### Suppliers",
		"",
		[...facts.slice(0, factCount), pinned].map(block).join("\n"),
		"## Active Items",
		"",
		block(openItem),
		"## Recent Context",
		"",
		"No checkpointed sessions yet.",
		"",
	].join("\n");
}

function seedRoom(displayName: string, file: (roomId: string) => string = memoryFile): string {
	const roomId = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
	const instance = createPersistentAgentInstance(roomId);
	fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), file(roomId), "utf-8");
	return roomId;
}

/** Seventy facts of about 12,000 characters: more than a 200K model's start text holds. */
function manyNotesFile(roomId: string): string {
	const note = (n: number) => [`<!-- e: id=m-${String(n + 1).padStart(4, "0")} kind=fact saved=2026-01-01 -->`, `- note ${n}: ${filler(12_000)}`, ""].join("\n");
	return ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", "<!-- entries: next=100 -->", "", "### Suppliers", "", Array.from({ length: 70 }, (_, n) => note(n)).join("\n"), "## Active Items", "", "## Recent Context", "", "No checkpointed sessions yet.", ""].join("\n");
}

const memoryLayer = (boot: { layers: Array<{ id: string; content: string }> }) => boot.layers.find((layer) => layer.id === "l1b")!.content;
const shownIn = (text: string, note: Note) => text.includes(note.word);
const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const contract = (roomId: string, conversationId = "fit-smoke") => ({ agentId: roomId, conversationId, sessionId: null, model });
/** The room's numbers on a window for this start text and the room's tool list, as the runtime counts the chat's room. */
const numbersOn = (window: { contextWindow: number }, systemPrompt: string, roomId: string, conversationId = "fit-smoke") =>
	roomNumbers({ ...model, contextWindow: window.contextWindow }, startTextTokens(systemPrompt, roomToolListTokens(roomId, resolvePersistentRoomEffectiveWorkspacePolicy(roomId, conversationId))));

try {
	const roomId = seedRoom("Notes In View Room");
	const instance = createPersistentAgentInstance(roomId);
	const memoryPath = instance.l1bCurrentPath(instance.readAgentJson());
	const before = sha(memoryPath);
	const budget = checkpointPromptTokenBudget(SMALL, model);

	// --- 1. The whole start text on a model that reads it all: nothing cut -------------------------
	const large = buildPersistentAgentBootContext(contract(roomId), { window: LARGE });
	check(large.notesCut === 0 && [...facts, pinned, openItem].every((note) => shownIn(memoryLayer(large), note)) && !large.systemPrompt.includes(MORE_NOTES_LINE), "on a model that reads every note at once, the start text holds them all and no line");
	check(estimateTokens(large.systemPrompt) > budget, `the whole start text is more than the 36K model's budget (${estimateTokens(large.systemPrompt)} > ${budget})`);

	// --- 2. Notes are cut from the bottom of the ranking: on a 48K model some, on a 36K model every fact ------
	const mid = buildPersistentAgentBootContext(contract(roomId), { window: MID });
	const midLayer = memoryLayer(mid);
	const midCut = facts.filter((note) => !shownIn(midLayer, note));
	const midKept = facts.filter((note) => shownIn(midLayer, note));
	check(mid.notesCut > 0 && mid.notesCut === midCut.length && midKept.length > 0, `on a 48K model some notes are cut, and the count says how many (${mid.notesCut}, ${midCut.length} facts gone, ${midKept.length} kept)`);
	check(Math.max(...midKept.map((note) => note.chars)) < Math.min(...midCut.map((note) => note.chars)), "the largest facts leave first: every fact kept is smaller than every fact cut");
	const small = buildPersistentAgentBootContext(contract(roomId), { window: SMALL });
	const layer = memoryLayer(small);
	const cut = facts.filter((note) => !shownIn(layer, note));
	check(small.notesCut > 0 && small.notesCut === cut.length, `on a 36K model notes are cut, and the count says how many (${small.notesCut}, ${cut.length} facts gone)`);
	check(shownIn(layer, pinned) && shownIn(layer, openItem), "the pinned note and the open item stay while they fit, though each is larger than any fact");
	check(layer.includes(MORE_NOTES_LINE), "the start text says more notes exist and that memory_recall finds them");
	check(layer.includes(` Left out: ${cut.length} on Suppliers. To read a topic's notes, give memory_recall the topic and an empty query.`), "and under which topic they are, with how to open it");
	const smallNumbers = numbersOn(SMALL, small.systemPrompt, roomId);
	check(smallNumbers.chatRoom >= MARK_FLOOR, `the cut start text, its tools counted, leaves the chat its floor under the runtime's limit (${smallNumbers.chatRoom} >= ${MARK_FLOOR})`);
	check(sha(memoryPath) === before, "the memory file is the same byte for byte: nothing left memory");

	// --- 3. A cut note is still found -----------------------------------------------------------------
	const lost = cut[cut.length - 1]!;
	const recall = createPersistentRoomMemoryRecallTool({ roomId, runtimeCwd: tempCwd });
	const recalled = await recall.execute("recall-1", { query: lost.word } as never, undefined as never, undefined as never, undefined as never);
	const recalledText = JSON.stringify(recalled.content);
	check(recalledText.includes(lost.word), `memory_recall finds a cut note by its word (${lost.word})`);
	const opened = JSON.stringify((await recall.execute("recall-topic", { query: "", topic: "Suppliers", sources: ["notes"] } as never, undefined as never, undefined as never, undefined as never)).content);
	check(facts.filter((note) => opened.includes(note.word)).length > 1, "memory_recall opens the topic with no words to look for");
	const corpus = loadRoomCorpus(roomId);
	check(search(corpus.index, lost.word).some((hit) => JSON.stringify(hit).includes(lost.word)), "the room's search finds the same cut note");

	// --- 4. An empty conversation, as a bind checks it -------------------------------------------------
	// A room is never refused where main's check answers it, and one main refuses is refused only where, with every
	// note cut, the chat would have less room than a shortening needs (CHAT_MIN).
	const emptyThread = (room: string, threadId: string) => {
		writePersistentAgentThread(room, threadId, { state: "active", origin: "launcher", model, items: [] } as never, {
			createRuntime: ({ model: threadModel }: { model: typeof model }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: room, threadId, model: threadModel, cwd: tempCwd }),
		} as never);
		writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: threadId, model });
	};
	const refusalOf = (room: string, threadId: string, systemPrompt: string, window: { contextWindow: number; maxOutputTokens: number }): Error | null => {
		try {
			assertPersistentAgentBootPromptFitsWindow({ agentId: room, conversationId: threadId, model, systemPrompt, window });
			return null;
		} catch (error) {
			return error as Error;
		}
	};
	const snapshotOf = (room: string, threadId: string) => readPersistentAgentBootPromptSnapshot(room, getPersistentAgentThread(room, threadId)!.runtime as never);

	// 4a. On 64K, a room main refuses: refused whole, rebuilt cut, then accepted.
	const bigRoom = seedRoom("Many Notes Room", manyNotesFile);
	const WIDE = { contextWindow: 65_536, maxOutputTokens: 8_192 };
	emptyThread(bigRoom, "pi_fit_wide_0001");
	const wideWhole = refusalOf(bigRoom, "pi_fit_wide_0001", snapshotOf(bigRoom, "pi_fit_wide_0001"), WIDE);
	check(wideWhole && !/Memorize|Review|Maintain/.test(wideWhole.message), `on 64K a start text built whole that main refuses is refused, naming no Memorize, Review or Maintain (${wideWhole?.message.slice(0, 120)})`);
	const wideRefresh = refreshEmptyPersistentAgentThreadBootSnapshot(bigRoom, "pi_fit_wide_0001", { window: WIDE });
	check((wideRefresh?.rebuilt?.notesCut ?? 0) > 0, `binding on 64K rebuilds it with notes cut (${wideRefresh?.rebuilt?.notesCut})`);
	const wideRebuilt = refusalOf(bigRoom, "pi_fit_wide_0001", snapshotOf(bigRoom, "pi_fit_wide_0001"), WIDE);
	check(wideRebuilt === null, `the rebuilt start text passes the start check on 64K (${wideRebuilt?.message ?? "accepted"})`);

	// 4b. On 36K, a room main answers: it still answers, with its notes cut so the chat keeps its room.
	const answeredRoom = seedRoom("Some Notes Room", (id) => memoryFile(id, 20));
	emptyThread(answeredRoom, "pi_fit_some_0001");
	const someWhole = snapshotOf(answeredRoom, "pi_fit_some_0001");
	check(estimateTokens(someWhole) <= budget && refusalOf(answeredRoom, "pi_fit_some_0001", someWhole, SMALL) === null, `on 36K a room whose whole start text main answers is accepted (${estimateTokens(someWhole)} <= ${budget})`);
	const someRefresh = refreshEmptyPersistentAgentThreadBootSnapshot(answeredRoom, "pi_fit_some_0001", { window: SMALL });
	check((someRefresh?.rebuilt?.notesCut ?? 0) > 0 && refusalOf(answeredRoom, "pi_fit_some_0001", snapshotOf(answeredRoom, "pi_fit_some_0001"), SMALL) === null, `bound on 36K it is rebuilt with notes cut and still accepted (${someRefresh?.rebuilt?.notesCut} cut)`);

	// 4c. On 36K, a room main refuses: refused, whole or cut.
	const threadId = "pi_fit_empty_0001";
	emptyThread(roomId, threadId);
	const whole = snapshotOf(roomId, threadId);
	check(estimateTokens(whole) > budget && refusalOf(roomId, threadId, whole, SMALL) !== null, `on 36K a room whose whole start text main refuses is refused (${estimateTokens(whole)} > ${budget})`);
	const refresh = refreshEmptyPersistentAgentThreadBootSnapshot(roomId, threadId, { window: SMALL });
	check(refresh?.rebuilt && refresh.rebuilt.notesCut === small.notesCut, `binding on the 36K model rebuilds the empty conversation's start text with the same notes cut (${refresh?.rebuilt?.notesCut})`);
	const rebuiltRefusal = refusalOf(roomId, threadId, snapshotOf(roomId, threadId), SMALL);
	check(rebuiltRefusal?.message === rulesDontFitLine("GPT-5.5"), `cut, it is still refused, since even with every note cut the chat would have less room than a shortening needs (${rebuiltRefusal?.message})`);
	check(refreshEmptyPersistentAgentThreadBootSnapshot(roomId, threadId, { window: SMALL })?.rebuilt === null, "a second bind on the same model rebuilds nothing");

	// 4d. At the smallest chat: a window that leaves this room's chat CHAT_MIN with every note cut answers; one token less is refused.
	const fixed = buildPersistentAgentBootContext(contract(roomId, threadId), { floor: true }).notesFloorTokens!;
	const tools = roomToolListTokens(roomId, resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId));
	const edge = fixed + tools + RUNTIME_RESERVE + CHAT_MIN;
	const atEdge = { contextWindow: edge, maxOutputTokens: 8_192 };
	const underEdge = { contextWindow: edge - 1, maxOutputTokens: 8_192 };
	check(startTextFit({ ...model, contextWindow: edge }, tools, checkpointPromptTokenBudget(atEdge, model)).chatMinLimit === fixed && estimateTokens(whole) > checkpointPromptTokenBudget(atEdge, model), `at ${edge} the room's fixed part leaves the chat exactly CHAT_MIN (${CHAT_MIN}), and main refuses its whole start text`);
	const edgeBuilt = buildPersistentAgentBootContext(contract(roomId, threadId), { window: atEdge });
	check(refusalOf(roomId, threadId, edgeBuilt.systemPrompt, atEdge) === null, `at the smallest chat (${edge}) the room answers`);
	const underBuilt = buildPersistentAgentBootContext(contract(roomId, threadId), { window: underEdge });
	check(refusalOf(roomId, threadId, underBuilt.systemPrompt, underEdge)?.message === rulesDontFitLine("GPT-5.5"), `one token under (${edge - 1}) it is refused in the desktop's words`);

	// --- 5. The chat's line: once per room and model --------------------------------------------------
	const lines = () => (getPersistentAgentThread(roomId, threadId)!.items as Array<{ kind?: string; text?: string }>).filter((item) => item.kind === "system" && item.text === FEWER_NOTES_LINE).length;
	appendFewerNotesLine(roomId, threadId, model);
	appendFewerNotesLine(roomId, threadId, model);
	check(lines() === 1, `the line shows once for the model, however often it binds (${lines()})`);
	appendFewerNotesLine(roomId, threadId, { provider: model.provider, model: "gpt-5.5-mini" });
	check(lines() === 2, `another model gets its own line (${lines()})`);

	// --- 6. Rules and instructions alone more than the model reads: refused in the desktop's words ----
	const tiny = buildPersistentAgentBootContext(contract(roomId), { window: TINY });
	let rulesRefusal: Error | null = null;
	try {
		assertPersistentAgentBootPromptFitsWindow({ agentId: roomId, conversationId: "fit-smoke-tiny", model, systemPrompt: tiny.systemPrompt, window: TINY });
	} catch (error) {
		rulesRefusal = error as Error;
	}
	check(rulesRefusal?.message === rulesDontFitLine("GPT-5.5"), `with every note cut, the rules and instructions alone are refused in the desktop's words (${rulesRefusal?.message})`);
	check(rulesRefusal?.message === "GPT-5.5 can't read this room's rules and instructions at once. Continue on a model that can read more at once.", "the words, as the owner reads them");

	// --- 8. At 32K, 64K, 128K and 200K: after a cut the chat keeps its floor under the runtime's limit, or, with every
	// note cut, what the rules, instructions and tools leave ---------------------------------------------------------
	const memoryEntries = (boot: { layers: Array<{ id: string; content: string }> }) => (memoryLayer(boot).match(/^- note \d+:/gm) ?? []).length;
	for (const contextWindow of [32_768, 65_536, 131_072, 200_000]) {
		const window = { contextWindow, maxOutputTokens: 8_192 };
		const boot = buildPersistentAgentBootContext(contract(bigRoom), { window });
		const numbers = numbersOn(window, boot.systemPrompt, bigRoom);
		const noneLeft = memoryEntries(boot) === 0;
		check(boot.notesCut > 0 && (numbers.chatRoom >= MARK_FLOOR || noneLeft), `at ${contextWindow}: notes cut (${boot.notesCut}), and the chat keeps ${numbers.chatRoom} under the runtime's limit, its floor ${MARK_FLOOR}${noneLeft ? " or every note cut" : ""}`);
		const gate = refusalOf(bigRoom, "fit-smoke", boot.systemPrompt, window);
		check(contextWindow === 32_768 || gate === null, `at ${contextWindow}: the start text cut to fit passes the start check (${gate?.message ?? "accepted"})`);
		console.log(`  at ${contextWindow}: start text and tools ${numbers.startText}, notes kept ${memoryEntries(boot)} of 70, chat room ${numbers.chatRoom}`);
	}

	// --- 9. A window that leaves the chat less than its floor with no note in it: the notes keep a share, the pinned first --
	{
		const NARROW = { contextWindow: 32_000, maxOutputTokens: 8_192 };
		const lines = (notes: string[]) => (roomId: string) => ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", "<!-- entries: next=900 -->", "", "### General", "", notes.map((text, n) => `<!-- e: id=m-${String(n + 1).padStart(4, "0")} kind=fact saved=2026-12-0${1 + (n % 9)}${n === 1 ? " pinned=true" : ""} -->\n- ${text}\n`).join("\n"), "## Active Items", "", "## Recent Context", "", "No checkpointed sessions yet.", ""].join("\n");
		const two = ["My dentist is Dr. Kunz.", "I'm allergic to peanuts."];
		// Instructions fill what is left, as more tools would, down to a chat of about 5,000 tokens.
		const narrow = (name: string, notes: string[], chat: number) => {
			const room = seedRoom(name, lines(notes));
			const tools = roomToolListTokens(room, resolvePersistentRoomEffectiveWorkspacePolicy(room, "fit-smoke"));
			const bare = buildPersistentAgentBootContext(contract(room), { floor: true }).notesFloorTokens!;
			const spare = startTextFit({ ...model, contextWindow: NARROW.contextWindow }, tools, checkpointPromptTokenBudget(NARROW, model)).promptLimit - bare - chat;
			fs.appendFileSync(createPersistentAgentInstance(room).l1aPath(createPersistentAgentInstance(room).readAgentJson()!), `\n${"Word. ".repeat(Math.ceil(Math.max(0, spare) / 2))}`);
			return { boot: buildPersistentAgentBootContext(contract(room), { window: NARROW }), room };
		};
		const few = narrow("Narrow Few", two, 5_000);
		const left = numbersOn(NARROW, few.boot.systemPrompt, few.room).chatRoom;
		check(left < MARK_FLOOR && few.boot.notesCut === 0 && two.every((note) => memoryLayer(few.boot).includes(note)) && !memoryLayer(few.boot).includes(MORE_NOTES_LINE), `at 32000 a room with two notes shows both, with ${left} left for the chat (${few.boot.notesCut} cut)`);
		const many = narrow("Narrow Many", [...Array.from({ length: 300 }, (_, n) => `Shelf ${n} holds the boxes for order ${1_000 + n}, back from the printer.`)], 5_000);
		const shown = (memoryLayer(many.boot).match(/^- Shelf \d+/gm) ?? []).length;
		const chat = numbersOn(NARROW, many.boot.systemPrompt, many.room).chatRoom;
		check(shown > 10 && shown < 300 && memoryLayer(many.boot).includes("Shelf 1 holds") && chat > 3_000, `one with 300 shows some, the pinned one among them, and leaves the chat most of its room (${shown} shown, ${chat} left)`);
		check(/Left out: \d+ on General\./.test(memoryLayer(many.boot)), "and says which topic the others are on");
	}

	// --- 7. A shared server: nothing cut, today's refusal ---------------------------------------------
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	const shared = buildPersistentAgentBootContext(contract(roomId), { window: SMALL });
	check(shared.notesCut === 0 && [...facts, pinned, openItem].every((note) => shownIn(memoryLayer(shared), note)), "on a shared server the start text holds every note, whatever the window");
	let sharedRefusal: Error | null = null;
	try {
		assertPersistentAgentBootPromptFitsWindow({ agentId: roomId, conversationId: "fit-smoke-shared", model, systemPrompt: shared.systemPrompt, window: SMALL });
	} catch (error) {
		sharedRefusal = error as Error;
	}
	check(sharedRefusal && /do not fit the usable window of GPT-5\.5/.test(sharedRefusal.message) && /Maintain/.test(sharedRefusal.message), `on a shared server today's refusal stays, naming Maintain (${sharedRefusal?.message.slice(0, 120)})`);
} catch (error) {
	failures.push(`threw: ${(error as Error).stack ?? error}`);
} finally {
	if (fs.readFileSync(sentinelProfile, "utf-8") !== JSON.stringify({ profileId: "someone-elses-choice" })) failures.push("the smoke wrote into the state home the shell passed in");
	fs.rmSync(tempHome, { recursive: true, force: true });
	fs.rmSync(tempCwd, { recursive: true, force: true });
	fs.rmSync(sentinelHome, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.error(`notes-in-view smoke: FAIL\n- ${failures.join("\n- ")}`);
	process.exitCode = 1;
} else {
	console.log("notes-in-view smoke: ok");
}
