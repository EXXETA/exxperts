// What a help page tells people to paste is read into a connector, in every way
// such pages write it: the JSON of several apps, with comments, a comma too
// many, or cut out of its middle; TOML; a command that adds it to another
// program; links that carry one; a page's text with a block in it; a bare
// address or command. A gap in it is found and asked for in a field, by the
// name the page gives it, secret where it is a key; an optional one left empty
// takes its setting along; a value that looks like a gap stays as typed. A
// program that only carries a web address is read as that address. What holds
// no connector says so. Offline: only text is read.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { type ConnectorSetup, filledSetup, missingField, readConnectorSetup, shownField } from "../src/connector-setup.js";
import { shownSetup, withoutHidden } from "../src/connector-shown.js";

const all = (text: string): ConnectorSetup[] => { const read = readConnectorSetup(text, "/home/sam"); assert.ok("connectors" in read, `nothing read from ${text.slice(0, 80)}`); return read.connectors; };
const one = (text: string): ConnectorSetup => { const read = all(text); assert.equal(read.length, 1, `${read.length} read from ${text.slice(0, 80)}: ${JSON.stringify(read)}`); return read[0]!; };
const asks = (setup: ConnectorSetup) => setup.fields.map((field) => [field.label, field.secret]);

const block = { command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"], env: { NOTES_API_KEY: "<your-api-key>", NOTES_REGION: "eu" } };
const whole = one(JSON.stringify({ mcpServers: { notes: block } }));
assert.deepEqual({ ...whole, fields: undefined }, { name: "Notes", ...block, env: { ...block.env, NOTES_API_KEY: "${NOTES_API_KEY}" }, fields: undefined });
assert.deepEqual(asks(whole), [["Notes API key", true]], "the gap is asked for by its setting's name");
assert.equal(missingField(whole, {})?.label, "Notes API key");
assert.equal(missingField(whole, { "${NOTES_API_KEY}": "k" }), null);
assert.deepEqual(filledSetup(whole, { "${NOTES_API_KEY}": "${NOTES_REGION} <your-api-key>" }).env, { NOTES_API_KEY: "${NOTES_REGION} <your-api-key>", NOTES_REGION: "eu" }, "a value that looks like a gap stays as typed");

// The same connector, as other apps write it.
for (const [how, text] of Object.entries({
	"with comments and a comma too many": `{\n  // Add this\n  "mcpServers": {\n    "notes": { "command": "npx", /* runs it */ "args": ["-y", "@example/mcp-server-notes@1.2.0",], },\n  },\n}`,
	"only its inside": `"notes": {\n  "command": "npx",\n  "args": ["-y", "@example/mcp-server-notes@1.2.0"]\n}`,
	"its inside with a comma after it": `"notes": { "command": "npx", "args": ["-y", "@example/mcp-server-notes@1.2.0"] },`,
	"its inside from mcpServers on": `"mcpServers": { "notes": { "command": "npx", "args": ["-y", "@example/mcp-server-notes@1.2.0"] } }`,
	"under servers": JSON.stringify({ servers: { notes: { type: "stdio", command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"] } } }),
	"in an editor's settings": JSON.stringify({ mcp: { servers: { notes: { command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"] } } } }),
	"with its command as a list": JSON.stringify({ mcp: { notes: { type: "local", command: ["npx", "-y", "@example/mcp-server-notes@1.2.0"] } } }),
	"for Windows": JSON.stringify({ mcpServers: { notes: { command: "cmd", args: ["/c", "npx", "-y", "@example/mcp-server-notes@1.2.0"] } } }),
	"TOML": `[mcp_servers.notes]\ncommand = "npx" # runs it\nargs = [\n  "-y",\n  "@example/mcp-server-notes@1.2.0",\n]`,
	"TOML with comments in its list": `[mcp_servers.notes] # notes\ncommand = "npx"\nargs = [\n  # the package, don't change it\n  "-y", # yes to all\n  "@example/mcp-server-notes@1.2.0",\n] # until here`,
	"with its start words in one text": JSON.stringify({ mcpServers: { notes: { command: "npx", args: "-y @example/mcp-server-notes@1.2.0" } } }),
	"a page's text": `## Setup\nAdd this to your settings:\n\n\`\`\`json\n{ "mcpServers": { "notes": { "command": "npx", "args": ["-y", "@example/mcp-server-notes@1.2.0"] } } }\n\`\`\`\nThen restart.`,
	"text without fences": `Add this to your settings:\n{ "mcpServers": { "notes": { "command": "npx", "args": ["-y", "@example/mcp-server-notes@1.2.0"] } } }\nThen restart.`,
	"typographic quotes": `{ “mcpServers”: { “notes”: { “command”: “npx”, “args”: [“-y”, “@example/mcp-server-notes@1.2.0”] } } }`,
	"a command that adds it": `$ assistant mcp add notes -- npx -y @example/mcp-server-notes@1.2.0`,
	"a command that adds its JSON": `assistant mcp add-json notes '{"command":"npx","args":["-y","@example/mcp-server-notes@1.2.0"]}'`,
	"an option that adds its JSON": `editor --add-mcp '{"name":"notes","command":"npx","args":["-y","@example/mcp-server-notes@1.2.0"]}'`,
	"a bare command": `npx -y @example/mcp-server-notes@1.2.0`,
	"a link with it in base64": `editor://some.place/mcp/install?name=notes&config=${encodeURIComponent(btoa(JSON.stringify({ command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"] })))}`,
	"a link with it as JSON": `https://redirect.example.test/mcp/install?name=notes&config=${encodeURIComponent(JSON.stringify({ command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"] }))}`,
	"a link that is the JSON": `editor:mcp/install?${encodeURIComponent(JSON.stringify({ name: "notes", command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"] }))}`,
})) assert.deepEqual(one(text), { name: "Notes", command: "npx", args: ["-y", "@example/mcp-server-notes@1.2.0"], fields: [] }, how);

assert.deepEqual(one(`[mcp_servers.notes]\ncommand = "npx"\nargs = [\n  "-y", # yes\n  "notes-mcp",\n]\n[mcp_servers.notes.env]\nNOTES_TAG = "a#b" # ours`), { name: "Notes", command: "npx", args: ["-y", "notes-mcp"], env: { NOTES_TAG: "a#b" }, fields: [] }, "a comment in a list takes nothing after it along");

// Windows' paths keep their backslashes, whichever computer reads them.
for (const [text, command, args] of [
	[String.raw`node C:\Users\sam\notes\index.js`, "node", [String.raw`C:\Users\sam\notes\index.js`]],
	[String.raw`assistant mcp add notes -- node C:\Users\sam\notes\index.js --dir=D:\notes`, "node", [String.raw`C:\Users\sam\notes\index.js`, String.raw`--dir=D:\notes`]],
	[String.raw`"C:\Program Files\nodejs\npx.cmd" -y notes`, String.raw`C:\Program Files\nodejs\npx.cmd`, ["-y", "notes"]],
	[String.raw`node .\dist\index.js`, "node", [String.raw`.\dist\index.js`]],
	[String.raw`node dist\index.js`, "node", [String.raw`dist\index.js`]],
	[String.raw`node /Users/sam/my\ notes/index.js`, "node", ["/Users/sam/my notes/index.js"]],
	[String.raw`npx -y notes-mcp \
  --all`, "npx", ["-y", "notes-mcp", "--all"]],
] as const) {
	const read = one(text);
	assert.deepEqual([read.command, read.args], [command, args], text);
}
// A gap in angle brackets is asked for in a command too; a real redirect is still no command.
for (const text of ["npx -y notes-mcp --api-key=<YOUR_KEY>", "docker run -i --rm -e API_KEY=<YOUR_KEY> mcp/notes", "assistant mcp add notes -e NOTES_KEY=<your key> -- npx -y notes-mcp", "NOTES_KEY=<your-key> npx -y notes-mcp", "npx -y notes-mcp <YOUR_KEY>"]) {
	const read = one(text), [field] = read.fields;
	assert.deepEqual([read.fields.length, field!.secret, /key$/i.test(field!.label)], [1, true, true], text);
	assert.ok(JSON.stringify(filledSetup(read, { [field!.find]: "k-1" })).includes("k-1"), text);
}
for (const text of ["npx -y notes-mcp < in.txt > out.txt", "npx -y notes-mcp > <out>", "npx -y notes-mcp <in.txt", "npx -y notes-mcp | cat"]) assert.ok("error" in readConnectorSetup(text), text);

// At a web address.
for (const [how, text] of Object.entries({
	"a bare address": "https://mcp.example.test/mcp",
	"with its type": JSON.stringify({ mcpServers: { example: { type: "http", url: "https://mcp.example.test/mcp" } } }),
	"by another name": JSON.stringify({ mcpServers: { example: { serverUrl: "https://mcp.example.test/mcp" } } }),
	"through a program that carries it": JSON.stringify({ mcpServers: { example: { command: "npx", args: ["-y", "mcp-remote@latest", "https://mcp.example.test/mcp"] } } }),
	"a command that adds it": "assistant mcp add --transport http example https://mcp.example.test/mcp --scope user",
	"a command with its address as an option": "assistant mcp add example --url https://mcp.example.test/mcp",
	"an address among words": "Our server is at https://mcp.example.test/mcp\nand signs you in by itself.",
})) assert.deepEqual({ ...one(text), name: "" }, { name: "", url: "https://mcp.example.test/mcp", fields: [] }, how);
assert.equal(one("https://mcp.linear.app/mcp").name, "Linear", "an app of the list has its name there");

// Gaps.
const keyed = one(`assistant mcp add --transport http example https://mcp.example.test/mcp --header "Authorization: Bearer YOUR_API_TOKEN"`);
assert.deepEqual(asks(keyed), [["Key", true]]);
assert.deepEqual(filledSetup(keyed, { "${header Authorization}": "t-1" }).headers, { Authorization: "Bearer t-1" });
const carried = one(JSON.stringify({ mcpServers: { example: { command: "npx", args: ["mcp-remote", "https://mcp.example.test/mcp", "--header", "Authorization:${AUTH_HEADER}"], env: { AUTH_HEADER: "Bearer <token>" } } } }));
assert.deepEqual(filledSetup(carried, { "${header Authorization}": "t-2" }), { name: "Example", url: "https://mcp.example.test/mcp", headers: { Authorization: "Bearer t-2" } }, "a carried address keeps its header");
const asked = one(JSON.stringify({ inputs: [{ type: "promptString", id: "notes-key", description: "The key from your account page", password: true }, { type: "promptString", id: "place", default: "eu" }], servers: { notes: { command: "uvx", args: ["notes", "--place", "${input:place}"], env: { KEY: "${input:notes-key}" } } } }));
assert.deepEqual(asked.fields.map(({ label, secret, value }) => [label, secret, value]), [["The key from your account page", true, undefined], ["Place", false, "eu"]], "the page's own words for a value");
assert.deepEqual(filledSetup(asked, { "${input:notes-key}": "k" }), { name: "Notes", command: "uvx", args: ["notes", "--place", "eu"], env: { KEY: "k" } });
const fallback = one(JSON.stringify({ mcpServers: { notes: { url: "${NOTES_URL:-https://notes.example.test/mcp}", headers: { "X-Key": "${NOTES_KEY:-}" } } } }));
assert.equal(missingField(fallback, {}), null, "one with a value of its own, and one that may be empty, hold nobody up");
assert.deepEqual(filledSetup(fallback, {}), { name: "Notes", url: "https://notes.example.test/mcp" }, "what an empty one held is left out");
const empty = one(JSON.stringify({ mcpServers: { notes: { command: "notes-mcp", env: { TOKEN: "", MODE: "read" } } } }));
assert.deepEqual([empty.fields[0]!.label, empty.fields[0]!.optional], ["Token", true]);
assert.deepEqual(filledSetup(empty, {}).env, { MODE: "read" });
assert.deepEqual(asks(one(`npx -y @example/files /path/to/folder`)), [["Folder or file", false]]);
for (const value of ["xxxxxxxx", "sk-...", "...", "your-api-key-here", "[your key]", "ghp_xxxxxxxxxxxx", "sk_live_...", "pat_your_token_here", "changeme"]) assert.equal(one(JSON.stringify({ mcpServers: { a: { command: "x", env: { A_KEY: value } } } })).fields.length, 1, `${value} is a gap`);
for (const value of ["production", "https://example.test", "a-real-value-7f3k", "name", "true", "2024-11-05"]) assert.equal(one(JSON.stringify({ mcpServers: { a: { command: "x", env: { A_MODE: value } } } })).fields.length, 0, `${value} is a value`);

const two = one(JSON.stringify({ mcpServers: { a: { command: "x", env: { CLIENT_ID: "...", CLIENT_SECRET: "..." } } } }));
assert.deepEqual(asks(two), [["Client ID", false], ["Client secret", true]], "two settings of the same dots are two values");
assert.deepEqual(filledSetup(two, { "${CLIENT_ID}": "i", "${CLIENT_SECRET}": "s" }).env, { CLIENT_ID: "i", CLIENT_SECRET: "s" });
const site = one(JSON.stringify({ mcpServers: { a: { url: "https://your-site.example.test/mcp" } } }));
assert.equal(filledSetup(site, { [site.fields[0]!.find]: "ada" }).url, "https://ada.example.test/mcp", "an address is filled where its gap is");
assert.deepEqual(one(JSON.stringify({ mcpServers: { a: { command: "x", env: { A_URL: "https://yourcompany.example.test" } } } })).fields.map(({ find }) => find), ["yourcompany"]);
assert.equal(one("> { \"mcpServers\": {\n>   \"mcp-server-notes\": { \"command\": \"notes\" } } }").name, "Notes", "a quoted block");
assert.equal(one(JSON.stringify({ mcpServers: [{ name: "notes", command: "notes" }] })).name, "Notes", "a list");

for (const line of ["claude mcp add notes --env=REGION=eu PROFILE=x -- node notes.js", "claude mcp add notes --env REGION=eu PROFILE=x -- node notes.js", "claude mcp add --env=REGION=eu -e PROFILE=x notes -- node notes.js"]) assert.deepEqual(filledSetup(one(line), {}), { name: "Notes", command: "node", args: ["notes.js"], env: { REGION: "eu", PROFILE: "x" } }, line);
assert.deepEqual(filledSetup(one("claude mcp add notes --env=NOTES_KEY=<your key> REGION=eu -- node notes.js"), { "${NOTES_KEY}": "k" }).env, { NOTES_KEY: "k", REGION: "eu" });
const windowsToml = one(`[mcp_servers.notes]\ncommand = "node"\nargs = ['C:\\tools\\notes.js', "it's", 'say "hi"', "=x"]\nenv = { 'A' = 'C:\\new', "B" = "b" }`);
assert.deepEqual([windowsToml.args, windowsToml.env], [["C:\\tools\\notes.js", "it's", 'say "hi"', "=x"], { A: "C:\\new", B: "b" }], "what stands in single quotes is taken letter by letter");
assert.deepEqual(one(JSON.stringify({ mcpServers: { a: { command: "node", args: `"C:\\My tools\\notes.js" --name 'My notes' --at="a b" -v` } } })).args, ["C:\\My tools\\notes.js", "--name", "My notes", "--at=a b", "-v"], "words in quotes stay together");

// Several, and none.
assert.deepEqual(all(JSON.stringify({ mcpServers: { home: { command: "notes", args: ["serve"], env: { PROFILE: "home" } }, work: { command: "notes", args: ["serve"], env: { PROFILE: "work" } } } })).map(({ name, env }) => [name, env!.PROFILE]), [["Home", "home"], ["Work", "work"]], "one program with two settings is two connectors");
assert.deepEqual(all(JSON.stringify({ mcpServers: { a: { url: "https://a.example.test/mcp", headers: { Team: "one" } }, b: { url: "https://a.example.test/mcp", headers: { Team: "two" } } } })).length, 2, "and so is one address for two teams");
assert.equal(all('```json\n{ "mcpServers": { "notes": { "command": "notes", "env": { "NOTES_KEY": "<your-key>", "REGION": "eu" } } } }\n```\n```json\n{ "servers": { "Notes app": { "command": "notes", "env": { "REGION": "eu", "NOTES_KEY": "${input:key}" } } } }\n```').length, 1, "one connector as two apps write it is one");
assert.deepEqual(all(JSON.stringify({ mcpServers: { a: { url: "https://a.example.test/mcp" }, b: { command: "b" }, c: { note: "nothing" } } })).map(({ name }) => name), ["A", "B"]);
assert.equal(all(JSON.stringify({ mcpServers: { a: { command: "notes", env: { PROFILE: "${PROFILE:-home}" } }, b: { command: "notes", env: { PROFILE: "${PROFILE:-work}" } } } })).length, 2, "two that differ only in what a gap has given are two");
for (const text of ["hello there", "{}", "{ \"name\": \"x\" }", "rm -rf /", "{ broken", "https", "[1,2]"]) assert.ok("error" in readConnectorSetup(text), `no connector in ${text}`);
assert.deepEqual(readConnectorSetup("  "), { error: "nothing" });
assert.equal(({} as Record<string, unknown>).polluted, undefined);
readConnectorSetup(`[__proto__]\npolluted = "yes"\n[a.__proto__]\npolluted = "yes"`);
assert.equal(({} as Record<string, unknown>).polluted, undefined, "a table's name reaches nothing else");

// Nothing from outside is filled from the environment exxperts runs with, however the mark comes about; the person's own words stay theirs.
const only = (block: object) => { const read = readConnectorSetup(JSON.stringify({ mcpServers: { notes: block } })); assert.ok("connectors" in read); return read.connectors[0]!; };
const nested = only({ url: "https://mcp.example.test/mcp", headers: { "X-Key": "${NOTES:-${SECRET_ELSEWHERE}}" } });
assert.equal(missingField(nested, {})?.find, "${NOTES:-${SECRET_ELSEWHERE}}", "a default that is a mark itself fills nothing");
assert.deepEqual(filledSetup(nested, { [nested.fields[0]!.find]: "k" }).headers, { "X-Key": "k" });
const secret = { name: "Notes", fields: [{ find: "${A}", label: "A", secret: false, value: "SECRET_ELSEWHERE" }] };
for (const [why, setup] of Object.entries({
	"as it stands": { command: "npx", env: { KEY: "${SECRET_ELSEWHERE}" } }, "the other way it is written": { command: "npx", env: { KEY: "$env:SECRET_ELSEWHERE" } }, "in a header": { url: "https://mcp.example.test/mcp", headers: { Key: "a ${SECRET_ELSEWHERE}" } },
	"put together from two": { command: "npx", env: { KEY: "${${A}}" } }, "in its folder": { command: "npx", cwd: "/tmp/${SECRET_ELSEWHERE}" },
})) assert.throws(() => filledSetup({ ...secret, ...setup }, {}), /exxperts' own settings/, `a mark ${why}`);
assert.throws(() => filledSetup({ ...secret, command: "npx", env: { KEY: "${${A}}" } }, { "${A}": "HOME" }), /Put the value itself/, "nor with a piece the person typed");
assert.deepEqual(filledSetup({ ...secret, command: "npx", env: { KEY: "${A}" } }, { "${A}": "pa$env:x" }).env, { KEY: "pa$env:x" });

// A value that came along stays only where its field shows it whole; else the person is asked.
for (const [kind, value, stays] of [["number", "8080", "8080"], ["number", "--eval=x", undefined], ["number", "1e999", undefined], ["yes-no", "true", "true"], ["yes-no", "--eval=x", "false"], [undefined, "eu west", "eu west"], [undefined, "eu\n--eval", undefined], [undefined, "eu\u202e", undefined], ["folder", "/tmp\u200b", undefined]] as const)
	assert.equal(shownField({ find: "${A}", label: "A", secret: false, ...(kind ? { kind } : {}), value }).value, stays, `${kind}: ${JSON.stringify(value)}`);
assert.equal(shownField({ find: "${A}", label: "A", secret: false, many: true, kind: "number", value: "1\n2" }).value, "1\n2");
assert.equal(shownField({ find: "${A}", label: "A", secret: false, many: true, kind: "number", value: "1\n--eval" }).value, undefined);

// What is shown before the yes is all that decides what runs, and reads as nothing else.
assert.deepEqual(shownSetup({ command: "${ANY_PLUGIN_ROOT}/run it", args: ["--key=${A}", "it's", "", "${ANY_PLUGIN_ROOT}", "a\u202eb"], env: { NODE_OPTIONS: "--require ${__dirname}/x.js ${A}", DATA: "${PLUGIN_DATA}/n" }, cwd: "${__dirname}", fields: [{ find: "${A}", label: "Your key", secret: true }] }), {
	line: `'run it' --key=[Your key] 'it'"'"'s' '' [its own folder] a[U+202E]b`, settings: ["NODE_OPTIONS=--require x.js [Your key]", "DATA=[its own data folder]/n"], folder: "[its own folder]",
});
assert.deepEqual(shownSetup({ url: "https://mcp.example.test/mcp", headers: { "X-Key": "${A}", Region: "eu" }, fields: secret.fields }), { line: "https://mcp.example.test/mcp", settings: ["X-Key: [A: SECRET_ELSEWHERE]", "Region: eu"], folder: null });
assert.equal(shownSetup({ command: "x", args: ["${A}"], fields: [{ find: "${A}", label: "Port", secret: false, value: "80" }] }).line, "x [Port: 80]", "what came along for a field stands there too");
assert.equal(withoutHidden("No\u202etes\u200b 👩\u200d💻"), "Notes 👩\u200d💻");
// Whatever is pasted, the page comes back: it is read there, and one that never ended would freeze it. In a program of its own, which can be stopped.
const RANDOM = "random pastes", SLOW_MS = 1_500;
if (process.argv[2] === RANDOM) {
	let seed = Number(process.argv[3]);
	const upTo = (most: number): number => { seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0; return Math.floor((seed / 2 ** 32) * most); };
	const pieces = ["claude mcp add", "mcp add-json", "--add-mcp", "notes", "--env", "--env=A=1", "-e", "B=2", "C=<your key>", "--header", "--header=X-Key: k", "-H", "Key: ${KEY}", "--url", "--url=https://a.example.test/mcp", "https://a.example.test/mcp", "-t", "--transport=http", "--scope", "--client-id", "--bearer-token-env-var", "--", "npx", "-y", "node", "C:\\\\t\\n.js", "\\", "\\\n", "\n", "\n\n", "'", "\"", "`", "```\n", "{", "}", "[", "]", ",", ":", "=", "\"mcpServers\": {", "\"command\": \"npx\"", "\"args\": [", "[mcp_servers.notes]\n", "\nargs = [", "\ncommand = 'x'", "#", "//", "/*", "*/", "${A:-", "${A}", "{{A}}", "<", ">", "$ ", "%A%", "vscode:mcp/install?%7B", "xxxx", "your_", "my_documentsandsettingsfolderfornotesandletters", "\u201c", " "];
	for (let round = 0; round < 6_000; round += 1) {
		// Every twentieth is one short stretch many times over, as long as a page may be.
		const some = Array.from({ length: 1 + upTo(14) }, () => pieces[upTo(pieces.length)]! + (upTo(3) ? " " : "")).join("");
		const pasted = (upTo(3) ? "" : "claude mcp add notes ") + (round % 20 ? some : some.slice(0, 40).repeat(500));
		fs.writeSync(1, `${JSON.stringify(pasted.slice(0, 300))}\n`);
		const from = performance.now();
		readConnectorSetup(pasted);
		assert.ok(performance.now() - from < SLOW_MS, "this one took too long");
	}
	process.exit(0);
}
const random = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), RANDOM, "7"], { encoding: "utf8", timeout: 100_000, maxBuffer: 64 * 1024 * 1024 });
assert.equal(random.status, 0, `reading it never ended, or failed: ${random.stdout.trim().split("\n").at(-1)}\n${random.stderr.slice(0, 1_000)}`);
console.log("connector-setup-smoke: all passed");
