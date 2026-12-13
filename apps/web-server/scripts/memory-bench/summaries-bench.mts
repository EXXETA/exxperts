/**
 * A room's old Remember summaries become notes by themselves (memory-summaries-to-notes.ts). Are those notes as good as
 * the ones Memorize makes of the same summaries?
 *
 * Two rooms hold the same 20 invented summaries. One is converted the new way; the other is Memorized through the
 * product's own routes: the first read, the run, the save. Both are scored against the answer key below, and both sets
 * of notes are written out to be read. The tokens, the price and the time are the calls' own, from the usage log.
 *
 * The scores count words, so they find a lost fact, never a clumsy sentence: read the notes too.
 *
 * COSTS MONEY with --model: every call is a real one. Without it a stand-in model answers, offline, which is how the
 * script itself is proved. Run it from apps/web-server:
 *
 *   npx tsx scripts/memory-bench/summaries-bench.mts
 *   RECALL_BENCH_AGENT_DIR=<signed-in agent dir> npx tsx scripts/memory-bench/summaries-bench.mts --model anthropic/claude-sonnet-5-5
 *
 * Options: --model provider/model; --memory-model provider/model (both rooms' Memory model, which Memorize runs on
 * and the conversion does not, else the provider's usual one; without --model, only an openai-compatible/<id>, which
 * the stand-in answers);
 * --out <file> (default results/summaries-<day>.md). A real run reads the sign-in the other benches read (README.md).
 */

import fs from "node:fs";
import path from "node:path";
import { type LearnModel, learnRooms, startLearnModel, SUMMARIES_TASK, writeLearnModelSettings } from "../smoke-learn-model.js";
import { sessionFromPrompt } from "./fold-models.mjs";
import { benchMemoryModelFromEnv, benchSharedAgentDir, localDay, prepareBenchHome, resultsDir, SIGN_IN_FROM_HOME_FLAG, useRealProviderRecords } from "./recall-engine.mjs";
import { block, KEEP, NOISE, STALE, SUMMARIES } from "./twenty-summaries.mjs";

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : undefined; };
const spec = option("model");
// The stand-in run writes its own model records into the agent dir, so it never runs on a shared, signed-in one.
if (!spec && benchSharedAgentDir()) {
	console.error("a run without --model writes its own model records, so RECALL_BENCH_AGENT_DIR does not apply; unset it");
	process.exit(1);
}
if (option("memory-model")) process.env.RECALL_BENCH_MEMORY_MODEL = option("memory-model");
const memoryModel = benchMemoryModelFromEnv();
const STAND_IN_PROVIDER = "openai-compatible";
// The stand-in answers only its own provider's models: a Memory model on another would make real, paid calls.
if (!spec && memoryModel && memoryModel.provider !== STAND_IN_PROVIDER) {
	console.error(`a run without --model answers on the stand-in, so --memory-model must name the stand-in's provider (${STAND_IN_PROVIDER}/<id>); give --model for a real run`);
	process.exit(1);
}

// --- The model ----------------------------------------------------------------------------------------------------

const home = prepareBenchHome("summaries-bench");
let chat = { provider: STAND_IN_PROVIDER, model: "synthetic-model" };
const standIn: LearnModel = await startLearnModel();
if (spec) {
	chat = await useRealProviderRecords({ spec, signInFromHome: argv.includes(SIGN_IN_FROM_HOME_FLAG) });
} else {
	writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR!, appDir: path.join(home.home, ".exxperts", "app"), url: standIn.url, models: [chat, ...(memoryModel ? [memoryModel] : [])].map((lock) => ({ id: lock.model, contextWindow: 200_000 })) });
	const ops = (list: object[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;
	const bullets = (text: string) => [...text.matchAll(/^- (.+)$/gm)].map((row) => row[1]);
	standIn.replyFor = ({ prompt }) => ops(prompt.includes(SUMMARIES_TASK)
		? prompt.slice(prompt.indexOf("## The summaries")).split(/\n(?=\[M\d+ · )/).flatMap((part) => {
			const ref = /\[(M\d+) · /.exec(part)?.[1];
			return ref ? bullets(part).map((text) => ({ op: "add", topic: "Harbour Café", text, sources: [ref] })) : [];
		})
		: []);
	standIn.otherReplyFor = (prompt) => {
		if (prompt.includes("## Material: The Session To Fold")) return ops(bullets(sessionFromPrompt(prompt)).map((text) => ({ op: "add", topic: "Harbour Café", kind: "fact", text: `- ${text}` })));
		return "## What these sessions leave behind\n\n- The Harbour Café account.";
	};
}

// --- The two ways ----------------------------------------------------------------------------------------------------

const kit = await learnRooms({ root: home.root, cwd: home.threadCwd, chat, model: standIn });
const { convertSummariesAfterAnswer, summariesSettledForTests } = await import("../../src/memory-summaries-to-notes.js");
const { recentContextSessions } = await import("../../src/absorb-consolidation.js");
const { loadMemoryDocument } = await import("../../src/memory-entries-store.js");
const { estimateTokens } = await import("../../src/token-estimate.js");
const { loadUsage } = await import("../../src/usage-log.js");
const { writeRoomModels } = await import("../../src/room-models.js");
await import("../../src/room-fold-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../../src/server-app.js");
app.log.level = "silent";

async function ask(method: "GET" | "POST", url: string, payload?: object): Promise<any> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	if (answer.statusCode >= 300) throw new Error(`${method} ${url} answered ${answer.statusCode}: ${answer.body.slice(0, 400)}`);
	return JSON.parse(answer.body);
}

function plantedRoom(label: string, memory: boolean): string {
	const room = kit.makeRoom(label, { memory });
	// As a person picks it in the room's settings: the row Memorize reads its model from.
	if (memoryModel) writeRoomModels(room.agentId, { memory: memoryModel });
	const file = path.join(home.root, room.agentId, "L1b", "current.md");
	const text = fs.readFileSync(file, "utf-8");
	const at = text.search(/^## Recent Context\s*$/m);
	if (at < 0) throw new Error("the room's memory has no Recent Context");
	fs.writeFileSync(file, `${text.slice(0, at)}## Recent Context\n\n${SUMMARIES.map(block).join("\n\n")}\n`);
	if (memory) convertSummariesAfterAnswer(room.agentId, room.threadId, chat);
	return room.agentId;
}

async function memorize(agentId: string): Promise<void> {
	const base = `/api/persistent-agents/${agentId}/absorb`;
	const read = await ask("POST", `${base}/assess`, {});
	const { runId } = await ask("POST", `${base}/propose`, { assessmentMarkdown: read.assessmentMarkdown });
	let run = await ask("GET", `${base}/runs/${runId}`);
	for (const until = Date.now() + 60 * 60_000; ["prepass", "folding", "budget"].includes(run.state); run = await ask("GET", `${base}/runs/${runId}`)) {
		if (Date.now() > until) throw new Error("the Memorize took over an hour");
		await new Promise((resolve) => setTimeout(resolve, spec ? 1_000 : 20));
	}
	if (run.state !== "ready") throw new Error(`the Memorize ended "${run.state}": ${run.error ?? run.stop?.cause ?? ""}`);
	await ask("POST", `${base}/approve`, { runId });
}

// --- The scores ----------------------------------------------------------------------------------------------------

interface Outcome { way: string; agentId: string; seconds: number; notes: string[] }
const has = (note: string, words: readonly string[]) => words.every((word) => note.toLowerCase().includes(word.toLowerCase()));

function rowsOf({ agentId, seconds, notes }: Outcome): Array<[string, string]> {
	const lost = KEEP.filter((words) => !notes.some((note) => has(note, words)));
	const stale = STALE.filter(([old, now]) => notes.some((note) => has(note, old) && !has(note, now)));
	const spent = loadUsage().filter((row) => row.agent === agentId);
	const sum = (of: (row: (typeof spent)[number]) => number) => spent.reduce((total, row) => total + of(row), 0);
	const left = recentContextSessions(loadMemoryDocument(agentId, { migrate: "in-memory" }).doc.recentContext).length;
	return [
		["facts kept", `${KEEP.length - lost.length} of ${KEEP.length}`],
		["lost", lost.map((words) => words.join(" + ")).join("; ") || "none"],
		["old values still said", stale.map(([old]) => old.join(" + ")).join("; ") || "none"],
		["small talk kept", NOISE.filter((word) => notes.some((note) => has(note, [word]))).join("; ") || "none"],
		["facts said in more than one note", String(KEEP.filter((words) => notes.filter((note) => has(note, words)).length > 1).length)],
		["notes", `${notes.length}, about ${estimateTokens(notes.join("\n"))} tokens`],
		["summaries still waiting", String(left)],
		["models", [...new Set(spent.map((row) => `${row.provider}/${row.model}`))].join(", ") || "none"],
		["calls", String(spent.length)],
		["tokens read and written", `${sum((row) => row.input + row.cacheRead + row.cacheWrite)} and ${sum((row) => row.output)}`],
		["price", `$${sum((row) => row.cost).toFixed(4)}`],
		["seconds", seconds.toFixed(1)],
	];
}

async function measured(way: string, run: () => Promise<string>): Promise<Outcome> {
	const from = Date.now();
	const agentId = await run();
	return { way, agentId, seconds: (Date.now() - from) / 1000, notes: kit.notesOf(agentId).map((note) => note.text) };
}

try {
	const outcomes = [
		await measured("By itself", async () => { const agentId = plantedRoom("converted", true); await summariesSettledForTests(); return agentId; }),
		await measured("Memorize", async () => { const agentId = plantedRoom("memorized", false); await memorize(agentId); return agentId; }),
	];
	const rows = outcomes.map(rowsOf);
	const table = [`| | ${outcomes.map((outcome) => outcome.way).join(" | ")} |`, "| --- | --- | --- |", ...rows[0].map(([label], at) => `| ${label} | ${rows.map((row) => row[at][1]).join(" | ")} |`)].join("\n");
	const report = [`# 20 old summaries as notes, on ${spec ?? "the stand-in model"}`, table, ...outcomes.map((outcome) => `## ${outcome.way}\n\n${outcome.notes.map((note) => `- ${note.replace(/^[-*] /, "").replace(/\n/g, "\n  ")}`).join("\n")}`)].join("\n\n");
	const out = path.resolve(option("out") ?? path.join(resultsDir(), `summaries-${localDay(new Date())}.md`));
	fs.mkdirSync(path.dirname(out), { recursive: true });
	fs.writeFileSync(out, `${report}\n`);
	console.log(`${table}\n\nThe notes themselves: ${out}`);
} finally {
	standIn.close();
	fs.rmSync(home.home, { recursive: true, force: true });
}
process.exit(0);
