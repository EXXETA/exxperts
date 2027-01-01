// Connector setups as help pages print them, pasted whole with odd words in them, cut off anywhere, twice over and damaged.
// Only text is read, nothing is started.
//
//   npx tsx scripts/fuzz/odd-connectors.ts [seed] [seconds]
//
// What counts as a find: a whole setup read with other words than it holds, a setup cut off that is read as a connector with
// fewer arguments, settings or headers than the page printed and nothing said, a reader that throws or takes over 2 s.
import { filledSetup, readConnectorSetup } from "../../src/connector-setup.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "30"] = process.argv.slice(2);
const random = seeded(`${seed}/connectors`), finds = new Map<string, number>();
const find = (key: string, what: string) => { finds.set(key, (finds.get(key) ?? 0) + 1); if (finds.get(key) === 1) console.log("FIND", key, "|", what.slice(0, 1_100)); };
const VALUES = ["eu", "a b", "https://a.example.test/x//y", "a,]b", "a,}b", "/* no comment */", "// no comment", "# no comment", "C:\\Users\\Sam\\notes", "\\\\server\\share", "it's", 'say "hi"', "a=b=c", "--flag", "", "0", "true", "{}", "[]", "ä ö 名前", "a\tb", "*.pdf", "%PATH%", "```", "'", "“quoted”", ...ODD_TEXTS.filter((text) => text.length < 200 && !/[\u0000-\u001f\ud800-\udfff]/.test(text))];
const read = (text: string) => { const began = performance.now(); try { const got = readConnectorSetup(text, "/home/sam"); if (performance.now() - began > 2_000) find("slow", `${Math.round(performance.now() - began)} ms for ${text.length} signs: ${text.slice(0, 200)}`); return got; } catch (error) { find(`throws ${(error as Error).name}`, `${(error as Error).message} for ${text.slice(0, 600)}`); return { error: "unreadable" as const }; } };
let did = 0, taken = 0, cut = 0, cutTaken = 0, damaged = 0;
for (const until = Date.now() + Number(seconds) * 1_000; Date.now() < until;) {
	did += 1;
	const web = random.chance(0.4), some = () => random.chance(0.6) ? `plain${random.int(99)}` : random.pick(VALUES);
	const entry: any = web
		? { url: "https://mcp.example.test/mcp", headers: Object.fromEntries(Array.from({ length: 1 + random.int(3) }, (_, n) => [`X-Head-${n}`, some()])) }
		: { command: "npx", args: ["-y", "@example/notes@1.2.0", ...Array.from({ length: random.int(4) }, some)], env: Object.fromEntries(Array.from({ length: random.int(4) }, (_, n) => [`NOTES_${"ABCD"[n]}`, some()])) };
	const block = { mcpServers: { notes: entry } }, space = random.pick([undefined, 2, "\t"]), json = JSON.stringify(block, null, space);
	const text = random.pick([(it: string) => it, (it: string) => `Add this:\n\n\`\`\`json\n${it}\n\`\`\`\nThen restart.`, (it: string) => `Add this to your settings:\n${it}\nThen restart.`, (it: string) => it.replaceAll("\n", "\r\n"), (it: string) => it.replace(/\n/g, "\n> ").replace(/^/, "> ")])(json);
	const wanted = (web ? { url: entry.url, headers: entry.headers } : { command: entry.command, args: entry.args, env: entry.env }) as any;
	const odd = JSON.stringify(entry).includes("```") && text !== json; // a fence inside a fence is no whole block any more
	const got = read(text);
	const same = (one: any): string | null => {
		const filled: any = filledSetup(one, Object.fromEntries(one.fields.map((field: any) => [field.find, field.value ?? field.find])));
		if (web) return filled.url === wanted.url && Object.entries(wanted.headers as Record<string, string>).every(([key, value]) => !value.trim() || (filled.headers?.[key] ?? "") === value) ? null : JSON.stringify(filled);
		return JSON.stringify(filled.args) === JSON.stringify(wanted.args) && Object.entries(wanted.env as Record<string, string>).every(([key, value]) => !value.trim() || (filled.env?.[key] ?? "") === value) ? null : JSON.stringify(filled);
	};
	const hasGap = (one: any) => one.fields.length > 0;
	if ("error" in got) { if (!odd) find("a whole setup isn't read", text); }
	else {
		taken += 1;
		let is: string | null = null;
		try { is = hasGap(got.connectors[0]) ? null : same(got.connectors[0]); } catch (error) { is = `refused: ${(error as Error).message}`; }
		if (got.connectors.length !== 1 && !odd) find(`one setup read as ${got.connectors.length}`, `${text} => ${JSON.stringify(got.connectors)}`);
		else if (is && !odd) find("read with other words", `${JSON.stringify(entry)} => ${is}`);
	}
	// Cut off where a person's marking ended too early.
	const part = text.slice(0, 20 + random.int(Math.max(1, text.length - 20)));
	cut += 1;
	const half = read(part);
	if (!("error" in half)) for (const one of half.connectors) { cutTaken += 1; if (!hasGap(one)) { let is: string | null = null; try { is = same(one); } catch { is = null; } if (is) find(web ? "a cut web setup is taken as whole" : "a cut program setup is taken as whole", `${part} => ${is}; the whole one: ${JSON.stringify(wanted)}`); } }
	// Damaged: signs swapped, doubled or left out. It must only not throw or stand still.
	const signs = [...text];
	for (let n = random.int(6); n >= 0; n -= 1) signs.splice(random.int(signs.length), random.int(3), random.pick(["{", "}", "[", "]", '"', "'", ",", ":", "\\", "/*", "//", "```", "<", "$", "${", "\n", " ", "\u0000", "=", "[mcp_servers.x]"]).repeat(random.chance(0.02) ? 20_000 : 1));
	damaged += 1; read(signs.join("")); if (random.chance(0.02)) read(text.repeat(1 + random.int(60)));
}
console.log(`seed ${seed}: ${did} setups, ${taken} read; ${cut} cut off, of which ${cutTaken} connectors read; ${damaged} damaged; ${finds.size} kinds of finds ${JSON.stringify([...finds])}`);
process.exit(0);
