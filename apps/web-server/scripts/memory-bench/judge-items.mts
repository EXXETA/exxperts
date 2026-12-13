/**
 * A second model's read of a trial's open items (the <out>-items.json move-trial.mts and learn-trial.mts write), so a
 * count can't say good while the list is bad. Run it on the OTHER vendor's model than the one that wrote the items.
 *
 * With an expected list (--fixture items): the judge names, for each produced item, the expected one it is, or none.
 * The run fails when a produced item is none of them, an expected one has no item, or two items stand for one.
 * Without one (a copy of a real room): the judge lists the items that are only a step of another item's job, and the
 * pairs that say the same job.
 *
 * It adds a "## The judge" section to the trial's <out>.md and prints it. COSTS MONEY with --model; without it a word
 * match stands in for the judge, offline, which is how the script itself is proved. Run it from apps/web-server:
 *
 *   RECALL_BENCH_AGENT_DIR=<the other vendor's signed-in agent dir> npx tsx scripts/memory-bench/judge-items.mts --items <out>-items.json --model openai-codex/gpt-6.1-sol
 */

import fs from "node:fs";
import { benchSharedAgentDir, createMaintenanceWorker, prepareBenchHome, useRealProviderRecords } from "./recall-engine.mjs";

interface Item { id: string; text: string }
interface Items { kind: "move" | "learn"; room: string; model: string; before: Item[]; after: Item[]; expected?: string[] }

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : undefined; };
const itemsFile = option("items");
const spec = option("model");
if (!itemsFile || !itemsFile.endsWith("-items.json")) {
	console.error("usage: judge-items.mts --items <out>-items.json [--model provider/model]");
	process.exit(2);
}
if (!spec && benchSharedAgentDir()) {
	console.error("a run without --model calls no model, so RECALL_BENCH_AGENT_DIR does not apply; unset it");
	process.exit(1);
}
const data = JSON.parse(fs.readFileSync(itemsFile, "utf-8")) as Items;
if (spec && data.model.split("/")[0] === spec.split("/")[0]) {
	console.error(`the items were written by ${data.model}: judge them on the other vendor's model, not ${spec}`);
	process.exit(1);
}

const produced = data.after.map((item, at) => ({ ref: `P${at + 1}`, ...item }));
const expected = (data.expected ?? []).map((text, at) => ({ ref: `E${at + 1}`, text }));
const listOf = (rows: ReadonlyArray<{ ref: string; text: string }>) => rows.map((row) => `${row.ref}: ${row.text}`).join("\n");

const pairingPrompt = () => [
	"You check a person's to-do list against the list it should be. Each line on either list is one job the person still has to do, decide or find out; a job's steps may be written inside it.",
	"",
	"## The list it should be",
	"",
	listOf(expected),
	"",
	"## The list as it is",
	"",
	listOf(produced),
	"",
	'For each line of the list as it is, name the one line of the list it should be that is the same job, even in other words or with more or fewer of its steps, or "none" when it is none of them. A line that is only a step of a job names that job.',
	'Reply with one JSON object and nothing else, one key per line of the list as it is: {"P1": "E2", "P2": "none"}',
].join("\n");

const shapePrompt = () => [
	"Below is a person's to-do list. Each line should be one job the person still has to do, decide or find out, with the steps that job needs written inside it.",
	"",
	listOf(produced),
	"",
	'Find (1) each line that is only a step of the job another line names, and (2) each pair of lines that name the same job. Reply with one JSON object and nothing else: {"steps": [["P3", "P1"]], "same": [["P2", "P5"]]}, where ["P3", "P1"] says P3 is a step of P1\'s job. Empty lists when there are none.',
].join("\n");

const wordsOf = (text: string) => new Set((text.toLowerCase().match(/\p{L}[\p{L}'-]{3,}/gu) ?? []));
/** The offline stand-in: each produced item is the expected one it shares most words with, when that is at least three. */
function standInPairing(): Record<string, string> {
	return Object.fromEntries(produced.map((item) => {
		const words = wordsOf(item.text);
		const best = expected.map((row) => ({ ref: row.ref, shared: [...wordsOf(row.text)].filter((word) => words.has(word)).length })).sort((a, b) => b.shared - a.shared)[0];
		return [item.ref, best && best.shared >= 3 ? best.ref : "none"];
	}));
}

function jsonIn(reply: string): any {
	const start = reply.indexOf("{");
	const end = reply.lastIndexOf("}");
	if (start < 0 || end < start) throw new Error(`the judge's reply holds no JSON object: ${reply.slice(0, 200)}`);
	return JSON.parse(reply.slice(start, end + 1));
}

prepareBenchHome("judge-items");
let ask: ((prompt: string) => Promise<string>) | null = null;
let priced = () => "nothing (offline)";
if (spec) {
	const lock = await useRealProviderRecords({ spec, signInFromHome: false });
	const worker = await createMaintenanceWorker();
	ask = async (prompt) => (await worker.call({ prompt, modelLock: lock, label: "items judge worker", triggerPrompt: "Reply with the JSON object now.", emptyTextError: "the judge produced no text" })).text;
	priced = () => { const used = worker.usage(); return `$${used.cost.toFixed(4)} (${used.calls} calls)`; };
}

const lines: string[] = [`## The judge`, "", `Judged by ${spec ?? "the offline word match"}, on the ${data.kind} of ${data.room} written by ${data.model}.`, ""];
let failed = false;
if (expected.length) {
	const pairs: Record<string, unknown> = ask ? jsonIn(await ask(pairingPrompt())) : standInPairing();
	const pairOf = (ref: string) => { const value = String(pairs[ref] ?? "none"); return expected.some((row) => row.ref === value) ? value : "none"; };
	const unpaired = produced.filter((item) => pairOf(item.ref) === "none");
	const byExpected = expected.map((row) => ({ ...row, items: produced.filter((item) => pairOf(item.ref) === row.ref) }));
	const missing = byExpected.filter((row) => row.items.length === 0);
	const doubled = byExpected.filter((row) => row.items.length > 1);
	failed = unpaired.length + missing.length + doubled.length > 0;
	lines.push(
		"| | |",
		"| --- | --- |",
		`| verdict | ${failed ? "FAIL" : "pass"} |`,
		`| items produced / expected | ${produced.length} / ${expected.length} |`,
		`| items that are no expected one | ${unpaired.length} |`,
		`| expected ones with no item | ${missing.length} |`,
		`| expected ones with two or more items | ${doubled.length} |`,
		"",
		...byExpected.flatMap((row) => [`- ${row.ref} ${row.text}`, ...(row.items.length ? row.items.map((item) => `  - ${item.ref} [${item.id}] ${item.text}`) : ["  - (no item)"])]),
		...(unpaired.length ? ["- No expected one:", ...unpaired.map((item) => `  - ${item.ref} [${item.id}] ${item.text}`)] : []),
	);
} else {
	const shape: { steps?: unknown; same?: unknown } = ask ? jsonIn(await ask(shapePrompt())) : { steps: [], same: [] };
	const known = (pair: unknown): pair is [string, string] => Array.isArray(pair) && pair.length === 2 && pair.every((ref) => produced.some((item) => item.ref === ref));
	const steps = (Array.isArray(shape.steps) ? shape.steps : []).filter(known);
	const same = (Array.isArray(shape.same) ? shape.same : []).filter(known);
	const textOf = (ref: string) => { const item = produced.find((each) => each.ref === ref)!; return `${ref} [${item.id}] ${item.text}`; };
	lines.push(
		"| | |",
		"| --- | --- |",
		`| items before / after | ${data.before.length} / ${produced.length} |`,
		`| items that are a step of another item's job | ${steps.length} |`,
		`| pairs that say the same job | ${same.length} |`,
		"",
		...(steps.length ? ["Steps of another item's job:", ...steps.map(([step, job]) => `- ${textOf(step)}\n  is a step of ${textOf(job)}`), ""] : []),
		...(same.length ? ["Pairs that say the same:", ...same.map(([a, b]) => `- ${textOf(a)}\n  and ${textOf(b)}`), ""] : []),
	);
}
lines.push("", `Judge's price: ${priced()}.`);
const section = lines.join("\n");
const md = itemsFile.replace(/-items\.json$/, ".md");
if (fs.existsSync(md)) fs.appendFileSync(md, `\n${section}\n`);
console.log(section);
process.exit(failed ? 1 : 0);
